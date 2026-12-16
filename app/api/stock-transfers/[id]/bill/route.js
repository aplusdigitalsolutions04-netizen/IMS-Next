import { NextResponse } from "next/server";
import { authenticateRequest, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { saveUploadedFile } from "@/lib/upload";
import { completeBilling } from "@/lib/stockTransfer";
import { actorOf, mapTransferErrors, authorizeTransferBilling, companyName, notifyCompany } from "@/lib/stockTransferApi";

const MAX_BYTES = 15 * 1024 * 1024;
const OK_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];

async function saveIfGiven(form, field, folder, company) {
  const file = form.get(field);
  if (!file || typeof file.arrayBuffer !== "function" || !file.size) return null;
  if (!OK_TYPES.includes(file.type)) throw new ApiError(400, "Upload a PDF or an image.");
  if (file.size > MAX_BYTES) throw new ApiError(400, "A file is too large (15 MB maximum).");
  return (await saveUploadedFile(file, { folder, companyName: company }))?.filename || null;
}

// Billing files the invoice (+ optional challan and e-way bill) and the model-wise prices. multipart/form-data.
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  authorizeTransferBilling(user);
  const { id } = await params;
  const form = await request.formData();
  let prices = {};
  try { prices = JSON.parse(String(form.get("prices") || "{}")); } catch { throw new ApiError(400, "The prices could not be read."); }

  const company = await companyName(user.companyId);
  const invoiceFile = await saveIfGiven(form, "invoice", "invoice", company);
  const challanFile = await saveIfGiven(form, "challan", "challan", company);
  const ewayBillFile = await saveIfGiven(form, "ewayBill", "ewayBill", company);

  const r = await mapTransferErrors(() => completeBilling({
    guid: id, companyGuid: user.companyId, actor: actorOf(user), invoiceNo: form.get("invoiceNo"), invoiceDate: form.get("invoiceDate"),
    invoiceFile, challanFile, ewayBillFile, prices,
  }));
  await notifyCompany({ companyGuid: r.toCompanyGuid, flag: "allow_approve_stock_transfer", link: "/stockTransferIncoming", title: "C-S Transfer to Approve", message: `${company} sent ${r.transferNo}. Check the items and serial numbers, then approve.` });
  return NextResponse.json({ message: "Billing done. The receiving company can now approve." });
});
