import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite, authorizeMasterDelete, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { ensureEcomSkuTable, ensureEcomOrderTables } from "@/lib/ecomMigration";
import { assertVariantInCompany } from "@/lib/ecomHelpers";

export const PUT = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomSkuMaster", { isCreate: false, denyMessage: "You do not have permission to edit SKUs." });
  await ensureEcomSkuTable();
  const { id } = await params;

  const [[cur]] = await mysqlPool.query("SELECT * FROM ecom_sku_master WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!cur) throw new ApiError(404, "SKU not found.");

  const body = await parseJsonBody(request);
  const sets = [];
  const vals = [];
  if (body.sku !== undefined) {
    const sku = String(body.sku).trim();
    if (!sku) throw new ApiError(400, "SKU cannot be empty.");
    if (sku !== cur.sku) {
      const [dup] = await mysqlPool.query(
        "SELECT guid FROM ecom_sku_master WHERE companyGuid = ? AND platform = ? AND sku = ? AND guid <> ?",
        [user.companyId, cur.platform, sku, id]
      );
      if (dup.length) throw new ApiError(400, `SKU "${sku}" already exists for ${cur.platform}.`);
    }
    sets.push("sku = ?"); vals.push(sku);
  }
  if (body.productName !== undefined) {
    const name = String(body.productName).trim();
    if (!name) throw new ApiError(400, "Product name cannot be empty.");
    sets.push("productName = ?"); vals.push(name.slice(0, 500));
  }
  if (body.pickNote !== undefined) { sets.push("pickNote = ?"); vals.push(String(body.pickNote || "").trim().slice(0, 255) || null); }
  if (body.asin !== undefined) { sets.push("asin = ?"); vals.push(String(body.asin || "").trim().toUpperCase() || null); }
  if (body.isActive !== undefined) { sets.push("isActive = ?"); vals.push(body.isActive ? 1 : 0); }
  // itemVariantId: a variant id links the SKU, null / "" unlinks it again.
  if (body.itemVariantId !== undefined) {
    const variantId = body.itemVariantId || null;
    if (variantId) await assertVariantInCompany(variantId, user.companyId);
    sets.push("itemVariantId = ?"); vals.push(variantId);
  }
  if (!sets.length) return NextResponse.json({ message: "Nothing to update" });

  await mysqlPool.query(`UPDATE ecom_sku_master SET ${sets.join(", ")} WHERE guid = ? AND companyGuid = ?`, [...vals, id, user.companyId]);
  return NextResponse.json({ message: "SKU updated" });
});

// Soft delete: the SKU is hidden from the list and from pickers; orders that already use it keep showing it.
// Its remembered "product title -> SKU" matches are dropped so new orders do not link to a hidden SKU.
// A SKU read again from an invoice is brought back automatically. Restore: POST .../restore.
export const DELETE = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterDelete(user, "ecomSkuMaster", "You do not have permission to delete SKUs.");
  await ensureEcomSkuTable();
  await ensureEcomOrderTables();
  const { id } = await params;

  const [[cur]] = await mysqlPool.query("SELECT guid, deletedAt FROM ecom_sku_master WHERE guid = ? AND companyGuid = ?", [id, user.companyId]);
  if (!cur) throw new ApiError(404, "SKU not found.");
  if (cur.deletedAt) throw new ApiError(409, "This SKU is already deleted.");
  await mysqlPool.query("DELETE FROM ecom_sku_mappings WHERE skuGuid = ? AND companyGuid = ?", [id, user.companyId]);
  await mysqlPool.query("UPDATE ecom_sku_master SET deletedAt = NOW(), deletedBy = ? WHERE guid = ?", [user.username || user.fullName || "user", id]);
  return NextResponse.json({ message: "SKU deleted" });
});
