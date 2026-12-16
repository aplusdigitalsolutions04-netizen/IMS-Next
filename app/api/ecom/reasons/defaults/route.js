import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, authorizeMasterWrite } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureEcomStockOutTables } from "@/lib/ecomMigration";

// Starter reasons, added only when the user asks for them (the list is never filled automatically).
const DEFAULTS = ["Out of stock", "Customer request", "Wrong item ordered", "Better model sent", "Packing damage"];

export const POST = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeMasterWrite(user, "ecomReasons", { isCreate: true, denyMessage: "You do not have permission to add reasons." });
  await ensureEcomStockOutTables();

  let added = 0;
  for (const [n, name] of DEFAULTS.entries()) {
    const [res] = await mysqlPool.query(
      "INSERT IGNORE INTO ecom_reasons (guid, companyGuid, name, sortOrder, createdBy) VALUES (?,?,?,?,?)",
      [randomUUID(), user.companyId, name, n + 1, user.username || null]
    );
    added += res.affectedRows;
  }
  return NextResponse.json({ message: `${added} reason(s) added`, added });
});
