import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireCompany } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { fillHsn, isValidHsn } from "@/lib/hsnSuggest";

// HSN suggestion for one product name (used by Stock In "Create item"): remembered code, Item Master, then AI.
export const POST = withErrorHandling(async (request) => {
  const body = await parseJsonBody(request);
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);

  const productName = String(body.productName || "").trim();
  if (productName.length < 3) return NextResponse.json({ hsnCode: "", source: null });
  const [p] = await fillHsn([{ productName, brand: String(body.brand || ""), model: String(body.model || ""), hsnCode: "" }], user);
  return NextResponse.json({
    hsnCode: isValidHsn(p.hsnCode) ? p.hsnCode : "",
    source: p.hsnSource || null,
    note: p.hsnNote || "",
  });
});
