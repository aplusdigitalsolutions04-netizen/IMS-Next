import { mysqlPool } from "@/lib/db";
import { createNotification } from "@/lib/notifications";

// Daily reminder for Billing: orders that were delivered more than 7 days ago and whose payment is still not recorded.
// One notification per company per day (to everyone who can edit Billing), saying how many and how old. Started from instrumentation.js.
const OVERDUE_DAYS = 7;

export async function sendPaymentPendingReminders() {
  const [rows] = await mysqlPool.query(
    `SELECT o.companyGuid,
            COUNT(*) AS n,
            MAX(DATEDIFF(CURDATE(), DATE(COALESCE(ol.deliveredDate, ol.lastDeliveryDate, o.dispatchDate, o.createdAt)))) AS oldest
       FROM orders o JOIN order_logistics ol ON ol.orderGuid = o.guid AND ol.companyGuid = o.companyGuid
      WHERE o.isDeleted = 0 AND o.status = 'Payment Pending'
        AND DATEDIFF(CURDATE(), DATE(COALESCE(ol.deliveredDate, ol.lastDeliveryDate, o.dispatchDate, o.createdAt))) > ?
      GROUP BY o.companyGuid`,
    [OVERDUE_DAYS]
  );
  let sent = 0;
  for (const r of rows) {
    // once a day per company
    const [[already]] = await mysqlPool.query(
      "SELECT COUNT(*) AS c FROM notifications WHERE companyGuid = ? AND title = 'Payment pending for 7+ days' AND DATE(createdAt) = CURDATE()", [r.companyGuid]);
    if (already.c > 0) continue;
    await createNotification(mysqlPool, {
      targetEditFlag: "allow_edit_billing",
      title: "Payment pending for 7+ days",
      message: `${r.n} delivered order${Number(r.n) > 1 ? "s are" : " is"} still waiting for payment for more than ${OVERDUE_DAYS} days (oldest: ${r.oldest} days). Open Billing > Pending Payment.`,
      type: "warning",
      priority: "high",
      link: "/billing",
      companyGuid: r.companyGuid,
    });
    sent += 1;
  }
  return { companies: rows.length, sent };
}
