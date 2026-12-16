import { ensureContractPaymentAuthority } from "@/lib/contractPayAuth";
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, authorizeReadWrite, requireCompany, requirePermission, resolveScopedCompanyGuid, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { broadcastRealtimeEvent } from "@/lib/realtimeEvents";
import { createNotification } from "@/lib/notifications";
import { cleanContactNumber } from "@/lib/aiParse";
import { startWorkflowForContract } from "@/lib/contractWorkflow";
import { confirmHsn } from "@/lib/hsnSuggest";

// Was gated on "orders" (copy-pasted from an Order Processing route) —
// "orders" is a PROTECTED_EDIT_PERMISSIONS tab, so that silently also
// required the unrelated allow_edit_order_processing edit-flag on top of
// "contracts" view access to upload/edit/delete a contract. "contracts"
// isn't protected, so view access alone is enough here (matches
// app/api/orders/draft/route.js's "contracts view access is enough on its
// own" — the two routes should agree on that).
const authorize = (user, method) =>
  authorizeReadWrite(user, method, {
    permission: "contracts",
    adminOnlyDelete: true,
    deleteFlag: "allow_delete_contracts",
    denyMessage: "You do not have permission to manage contracts.",
  });

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  authorize(user, "GET");

  await ensureContractPaymentAuthority();
  const companyGuid = resolveScopedCompanyGuid(user, request);
  const clause = companyGuid ? "AND companyGuid = ?" : "";
  const params = companyGuid ? [companyGuid] : [];

  const [rows] = await mysqlPool.query(
    `SELECT * FROM contracts WHERE isDeleted=0 ${clause} ORDER BY createdAt DESC`,
    params
  );

  // pdfFilename alone isn't proof a file actually exists on Drive — a
  // contract row created by a direct DB insert (skipping Upload Contract)
  // can have that column set to arbitrary text with nothing backing it in
  // drive_files. hasDrivePdf reflects reality so the frontend can offer the
  // "attach PDF" action exactly when there's genuinely nothing to open.
  // Looked up separately (not a SQL JOIN) — contracts.pdfFilename and
  // drive_files.filename don't share a collation on every environment, and
  // comparing across them in SQL 500s with "Illegal mix of collations".
  const filenames = [...new Set(rows.map((r) => r.pdfFilename).filter(Boolean))];
  let driveFilenames = new Set();
  if (filenames.length > 0) {
    const [driveRows] = await mysqlPool.query("SELECT filename FROM drive_files WHERE filename IN (?)", [filenames]);
    driveFilenames = new Set(driveRows.map((r) => r.filename));
  }

  // The contract row's own `status` column only ever holds "Cancelled" (set
  // by the cancel flow) or nothing — everywhere it read as "Active" it was
  // just that column being empty, never a real "still active" check against
  // the order it created. Contracts link to their order by orderid ==
  // contractNumber (see the POST handler above), so look that order's real
  // status up and let the frontend show it instead of a hardcoded "Active".
  let orderStatusByContractNumber = new Map();
  const contractNumbers = [...new Set(rows.map((r) => r.contractNumber).filter(Boolean))];
  if (contractNumbers.length > 0) {
    const [orderRows] = await mysqlPool.query(
      `SELECT orderid, status FROM orders WHERE orderid IN (?) AND isDeleted = 0 ${clause}`,
      companyGuid ? [contractNumbers, companyGuid] : [contractNumbers]
    );
    orderStatusByContractNumber = new Map(orderRows.map((o) => [o.orderid, o.status]));
  }

  // The Contract Group each contract was saved into (a contract lives in at most one group), for the "Group" filter of the list.
  // The group tables may not exist yet when groups were never used: then nobody is in a group.
  const groupOf = new Map();
  try {
    const guids = rows.map((r) => r.guid);
    if (guids.length > 0) {
      const [groupRows] = await mysqlPool.query(
        `SELECT r.sourceGuid, g.guid AS groupGuid, g.name AS groupName FROM contract_group_rows r JOIN contract_groups g ON g.guid = r.groupGuid
          WHERE r.sourceType = 'contract' AND g.isDeleted = 0 AND r.sourceGuid IN (?)`, [guids]);
      for (const g of groupRows) if (!groupOf.has(g.sourceGuid)) groupOf.set(g.sourceGuid, g);
    }
  } catch { /* no group tables yet */ }

  return NextResponse.json(rows.map((r) => ({
    ...r,
    hasDrivePdf: driveFilenames.has(r.pdfFilename),
    orderStatus: orderStatusByContractNumber.get(r.contractNumber) || null,
    groupGuid: groupOf.get(r.guid)?.groupGuid || null,
    groupName: groupOf.get(r.guid)?.groupName || null,
  })));
});

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  authorize(user, "POST");

  const body = await parseJsonBody(request);
  const {
    bidNumber, contractNumber, generatedDate, buyerContact, products, buyerEmail, buyerGstin,
    buyerAddress, deliveryStartAfter, deliveryCompletedBy, deliveryInstructions, ministry, department, organisation,
    officeZone, sellerCompany, sellerContact, sellerGstin, consigneeDesignation, consigneeEmail,
    consigneeContact, consigneeAddress, pdfFilename, tokenUsage, paymentAuthorityEmail,
  } = body;

  if (!contractNumber || !String(contractNumber).trim()) {
    throw new ApiError(400, "Contract Number is required");
  }

  const [dup] = await mysqlPool.query(
    "SELECT guid FROM contracts WHERE contractNumber=? AND companyGuid=? AND isDeleted=0",
    [contractNumber.trim(), user.companyId]
  );
  if (dup.length > 0) throw new ApiError(400, "A contract with this Contract Number already exists");

  // Contracts link to their order only by orderid == contractNumber (set in
  // app/api/orders/draft/route.js when the draft is created — see
  // findLinkedOrder in app/api/contracts/[id]/route.js). If that order
  // already exists, this contract number has already been processed — don't
  // let it be uploaded again.
  const [existingOrder] = await mysqlPool.query(
    "SELECT guid, status FROM orders WHERE orderid=? AND companyGuid=? AND isDeleted=0 LIMIT 1",
    [contractNumber.trim(), user.companyId]
  );
  if (existingOrder.length > 0) {
    throw new ApiError(400, `An order already exists in Order Processing for Contract #${contractNumber.trim()} (status: ${existingOrder[0].status}) — this contract can't be uploaded again.`);
  }

  await ensureContractPaymentAuthority();
  const guid = randomUUID();
  try {
    await mysqlPool.query(
      `INSERT INTO contracts (
        guid, companyGuid, bidNumber, contractNumber, generatedDate, buyerContact, products, buyerEmail, buyerGstin,
        buyerAddress, deliveryStartAfter, deliveryCompletedBy, deliveryInstructions, ministry, department, organisation,
        officeZone, sellerCompany, sellerContact, sellerGstin, consigneeDesignation, consigneeEmail,
        consigneeContact, consigneeAddress, pdfFilename, aiPromptTokens, aiCompletionTokens, aiTotalTokens,
        paymentAuthorityEmail, isDeleted, createdBy, modifiedBy
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`,
      [
        guid, user.companyId, bidNumber || null, contractNumber.trim(), generatedDate || null,
        cleanContactNumber(buyerContact) || null, products || null, buyerEmail || null, buyerGstin || null,
        buyerAddress || null, deliveryStartAfter || null, deliveryCompletedBy || null, deliveryInstructions || null,
        ministry || null, department || null, organisation || null, officeZone || null,
        sellerCompany || null, sellerContact || null, sellerGstin || null, consigneeDesignation || null,
        consigneeEmail || null, consigneeContact || null, consigneeAddress || null, pdfFilename || null,
        tokenUsage?.promptTokens ?? null, tokenUsage?.completionTokens ?? null, tokenUsage?.totalTokens ?? null,
        String(paymentAuthorityEmail || "").trim() || null,
        user.username || user.fullName || "Unknown", user.username || user.fullName || "Unknown",
      ]
    );
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") throw new ApiError(400, "A contract with this Contract Number already exists");
    throw err;
  }

  broadcastRealtimeEvent(user.companyId, "contracts");

  // The HSN codes on this contract count as confirmed (learned after 2 confirmations).
  await confirmHsn(products);

  // Starts the approval workflow if the admin has set one up in Workflow Setup (never fails the upload).
  const workflowGuid = await startWorkflowForContract({ companyGuid: user.companyId, contractGuid: guid, contractNumber: contractNumber.trim(), user });

  await createNotification(mysqlPool, {
    targetRole: "Admin",
    title: "Contract Uploaded",
    message: `Contract #${contractNumber.trim()} was uploaded${organisation ? ` for ${organisation}` : ""} and is ready to create an order draft.`,
    type: "contract-upload",
    priority: "low",
    link: guid,
    companyGuid: user.companyId,
  });

  return NextResponse.json({ message: "Contract saved", guid, workflowStarted: !!workflowGuid });
});
