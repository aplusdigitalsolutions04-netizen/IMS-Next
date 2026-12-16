import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireAuth, requireCompany, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureChallanSchema } from "@/lib/challanMigration";
import { buildChallanDraft, companyLogoDataUrl } from "@/lib/challanDraft";
import { fyOf } from "@/lib/challanCalc";
import { fileChallanAsDocument } from "@/lib/challanPdf";

const ymd = (d) => {
  if (!d) return null;
  const x = new Date(d);
  if (isNaN(x)) return null;
  const p = (n) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};

async function loadSaved(orderGuid, companyGuid) {
  const [[row]] = await mysqlPool.query("SELECT * FROM challans WHERE orderGuid = ? AND companyGuid = ? LIMIT 1", [orderGuid, companyGuid]);
  if (!row) return null;
  let data = {};
  try { data = JSON.parse(row.data); } catch {}
  return { ...row, data };
}

const prefixOf = async (companyGuid) => {
  const [[c]] = await mysqlPool.query("SELECT challanPrefix FROM companies WHERE guid = ?", [companyGuid]);
  return (c?.challanPrefix || "CHALLAN").trim();
};

// The next automatic number: highest N among this company's "<prefix>/<fy>/N" challans + 1
// (numbers typed by hand in another style are ignored by the count).
async function nextNumber(companyGuid, date) {
  const fy = fyOf(date);
  const prefix = await prefixOf(companyGuid);
  const [rows] = await mysqlPool.query("SELECT challanNo FROM challans WHERE companyGuid = ? AND challanNo LIKE ?", [companyGuid, `${prefix}/${fy}/%`]);
  let max = 0;
  for (const r of rows) {
    const n = Number(String(r.challanNo).split("/").pop());
    if (Number.isInteger(n) && n > max) max = n;
  }
  return { fy, seq: max + 1, challanNo: `${prefix}/${fy}/${max + 1}` };
}

// GET  -> the saved challan, or a draft built from the order + Company Master (not saved yet).
// GET ?regenerate=1 -> a fresh draft from the CURRENT order data (keeps the challan number); nothing is saved until POST.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  await ensureChallanSchema();
  const { orderGuid } = await params;
  const regenerate = new URL(request.url).searchParams.get("regenerate") === "1";

  const saved = await loadSaved(orderGuid, user.companyId);
  const logo = await companyLogoDataUrl(user.companyId);
  if (saved && !regenerate) {
    saved.data.company = { ...(saved.data.company || {}), logo };
    return NextResponse.json({ saved: true, challanNo: saved.challanNo, data: saved.data, updatedAt: saved.updatedAt });
  }
  const draft = await buildChallanDraft(orderGuid, user.companyId, saved ? { challanNo: saved.challanNo, date: ymd(saved.challanDate) || undefined } : {});
  draft.company.logo = logo;
  if (!saved) draft.challanNo = (await nextNumber(user.companyId, draft.date)).challanNo;
  return NextResponse.json({ saved: !!saved, challanNo: draft.challanNo, data: draft, isDraft: true });
});

// POST { data } -> saves the (edited) challan. data.challanNo typed by hand is used as is (must be unique in the company); left empty -> automatic (Company prefix / FY / running no.).
export const POST = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  await ensureChallanSchema();
  const { orderGuid } = await params;
  const body = await parseJsonBody(request);
  const data = body?.data;
  if (!data || typeof data !== "object" || !Array.isArray(data.items)) throw new ApiError(400, "Challan data is required.");
  if (!data.items.length) throw new ApiError(400, "A challan needs at least one item.");
  if (data.company) delete data.company.logo; // taken from Company Master each time, not stored in the challan
  const date = ymd(data.date) || ymd(new Date());
  data.date = date;

  const [[order]] = await mysqlPool.query("SELECT guid FROM orders WHERE guid = ? AND companyGuid = ? LIMIT 1", [orderGuid, user.companyId]);
  if (!order) throw new ApiError(404, "Order not found.");

  const saved = await loadSaved(orderGuid, user.companyId);
  // The number can be typed by hand (for now); it just has to be unique within the company.
  const typed = String(data.challanNo || "").trim();
  const fy = fyOf(date);
  let challanNo = typed || saved?.challanNo;
  const dupMsg = `Challan number "${challanNo}" is already used by another challan of this company.`;

  if (saved) {
    data.challanNo = challanNo;
    try {
      await mysqlPool.query("UPDATE challans SET data = ?, challanDate = ?, challanNo = ?, fy = ? WHERE guid = ?", [JSON.stringify(data), date, challanNo, fy, saved.guid]);
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") throw new ApiError(409, dupMsg);
      throw err;
    }
  } else {
    for (let attempt = 0; ; attempt++) {
      let seq = null;
      if (!typed) {
        const next = await nextNumber(user.companyId, date);
        challanNo = next.challanNo;
        seq = next.seq;
      }
      data.challanNo = challanNo;
      try {
        await mysqlPool.query(
          "INSERT INTO challans (guid, companyGuid, orderGuid, fy, seq, challanNo, challanDate, data, createdBy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [randomUUID(), user.companyId, orderGuid, fy, seq, challanNo, date, JSON.stringify(data), String(user.id)]
        );
        break;
      } catch (err) {
        if (err.code !== "ER_DUP_ENTRY") throw err;
        if (typed) throw new ApiError(409, dupMsg);
        // two people saving at once can pick the same automatic number - take the next one
        const again = await loadSaved(orderGuid, user.companyId);
        if (again) { challanNo = again.challanNo; break; }
        if (attempt >= 4) throw err;
      }
    }
  }

  // Vehicle No. and Station live on the order too, so the next challan (and anything else) starts from them.
  await mysqlPool.query("UPDATE orders SET vehicleNo = ?, station = ? WHERE guid = ? AND companyGuid = ?", [data.vehicleNo || null, data.station || null, orderGuid, user.companyId]);
  // The saved challan is also filed as the order's "Challan" document (PDF), replacing its earlier generated copy.
  // A problem here (no Chromium, Drive down) must not undo the save itself - it is reported back instead.
  let docWarning = null;
  try {
    const [[row]] = await mysqlPool.query("SELECT guid, docFilename FROM challans WHERE orderGuid = ? AND companyGuid = ? LIMIT 1", [orderGuid, user.companyId]);
    const docFilename = await fileChallanAsDocument({ data: { ...data, company: { ...(data.company || {}), logo: await companyLogoDataUrl(user.companyId) } }, companyGuid: user.companyId, orderGuid, previousFilename: row?.docFilename });
    await mysqlPool.query("UPDATE challans SET docFilename = ? WHERE guid = ?", [docFilename, row.guid]);
  } catch (err) {
    console.error("[challan] could not file the challan as a document:", err);
    docWarning = `Challan saved, but the PDF could not be added to Documents (${String(err?.message || err).slice(0, 160)}).`;
  }
  return NextResponse.json({ message: "Challan saved.", challanNo, data, docWarning });
});
