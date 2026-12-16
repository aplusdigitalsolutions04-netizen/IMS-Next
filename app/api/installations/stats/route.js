import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany } from "@/lib/auth";
import { authorizeInstallations } from "@/lib/installationsAuth";
import { INSTALL_REQUIRED_CONDITION } from "@/lib/installationsQuery";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureInstallationExtras } from "@/lib/installationExtras";
import { extrasTotal } from "@/lib/client/installation";

export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  authorizeInstallations(user, "GET");

  await ensureInstallationExtras();
  // One row per order (an installation is one record per order): its status, how many items it has, the charge per item and the extras.
  const [orders] = await mysqlPool.query(`
    SELECT o.guid, ins.installationStatus AS status, ins.installationCharges AS charge, ins.installationExtras AS extras, COUNT(oi.guid) AS items
    FROM order_items oi JOIN orders o ON oi.orderGuid=o.guid
    JOIN order_installations ins ON o.guid=ins.orderGuid
    WHERE ${INSTALL_REQUIRED_CONDITION} AND o.isDeleted=0 AND oi.companyGuid=?
    GROUP BY o.guid, ins.installationStatus, ins.installationCharges, ins.installationExtras
  `, [user.companyId]);
  const active = orders.filter((o) => o.status !== "Cancelled");
  const completed = orders.filter((o) => o.status === "Completed");
  // revenue = what the completed installations earned: the charge for every item plus the extra lines
  const revenue = completed.reduce((sum, o) => sum + (Number(o.charge) || 0) * Number(o.items) + extrasTotal(o.extras), 0);
  const rows = [{
    totalOrders: active.length,
    totalItems: active.reduce((n, o) => n + Number(o.items), 0),
    pending: orders.filter((o) => o.status === "Pending").length,
    completed: completed.length,
    revenue: Math.round(revenue * 100) / 100,
  }];
  return NextResponse.json(rows[0]);
});
