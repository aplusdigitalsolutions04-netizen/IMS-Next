import { randomUUID } from "crypto";
import { mysqlPool } from "./db";
import { createNotification } from "./notifications";
import { recordOrderEvent } from "./orderEvents";
import { getDefaultTaskStatus, getTerminalTaskStatusValues } from "./tasksMigration";
import { broadcastRealtimeEvent } from "./realtimeEvents";

// When a courier's tracking says an order is Delivered (the automatic sync), the Delivery Proof (POD) is still missing: the portal shows
// such an order as "POD Pending" until the POD is uploaded in Dispatch. So that it is not forgotten, the sync calls flagPodPending(): it
//   - writes a note on the order (its timeline),
//   - sends a notification, and
//   - creates a task "Upload POD - Order ..." (deadline 2 days) for the Dispatch owner set in Workflow Setup, or for the Admins when none is set.
// Once, per order. The task closes by itself when the POD is uploaded (closePodFollowUp, called from the dispatch update).
let ensured = false;
async function ensureTable() {
  if (ensured) return;
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS pod_followups (
      orderGuid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      taskGuid CHAR(36) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      closedAt DATETIME NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  ensured = true;
}

async function owners(companyGuid) {
  const [[s]] = await mysqlPool.query("SELECT dispatchAssigneeGuid FROM order_stage_settings WHERE companyGuid = ?", [companyGuid]).catch(() => [[null]]);
  if (s?.dispatchAssigneeGuid) return [String(s.dispatchAssigneeGuid)];
  const [rows] = await mysqlPool.query(
    `SELECT DISTINCT u.userid FROM users u LEFT JOIN user_companies uc ON uc.userGuid = u.userid
     WHERE u.role = 'Admin' AND (u.allCompaniesAccess = 1 OR uc.companyGuid = ?)`, [companyGuid]
  );
  return rows.map((r) => String(r.userid));
}

export async function flagPodPending({ companyGuid, orderGuid, source = "courier tracking" }) {
  try {
    await ensureTable();
    const [[o]] = await mysqlPool.query(
      `SELECT o.orderid, ol.podFilename, ol.deliveredDate FROM orders o LEFT JOIN order_logistics ol ON ol.orderGuid = o.guid WHERE o.guid = ? AND o.companyGuid = ?`,
      [orderGuid, companyGuid]
    );
    if (!o || (o.podFilename && String(o.podFilename).trim())) return false; // already has its POD
    const [ins] = await mysqlPool.query("INSERT IGNORE INTO pod_followups (orderGuid, companyGuid) VALUES (?, ?)", [orderGuid, companyGuid]);
    if (!ins.affectedRows) return false; // already flagged once

    const ref = o.orderid || orderGuid;
    const when = o.deliveredDate ? new Date(o.deliveredDate).toLocaleDateString("en-IN") : "";
    const people = await owners(companyGuid);

    recordOrderEvent({
      companyGuid, orderGuid, type: "pod-pending", title: "Delivered according to the courier: POD is pending",
      detail: `The courier tracking shows this order as delivered${when ? ` on ${when}` : ""}. Upload the Delivery Proof (POD) in Dispatch to complete it.`, actor: source,
    });

    if (people.length) {
      const taskGuid = randomUUID();
      await mysqlPool.query(
        `INSERT INTO tasks (guid, companyGuid, title, description, priority, status, assignedBy, relatedType, relatedId, deadline)
         VALUES (?,?,?,?,?,?,?,?,?, DATE_ADD(NOW(), INTERVAL 2 DAY))`,
        [taskGuid, companyGuid, `Upload POD - Order ${ref}`.slice(0, 250),
          `The courier shows order ${ref} as Delivered${when ? ` on ${when}` : ""}, but its Delivery Proof (POD) is not uploaded. Open Dispatch > POD Pending, upload the POD, and the order can be completed. This task closes by itself when the POD is uploaded.`,
          "High", await getDefaultTaskStatus(), people[0], "Order", String(ref)]
      );
      for (const g of people) await mysqlPool.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [taskGuid, g]);
      await mysqlPool.query("UPDATE pod_followups SET taskGuid = ? WHERE orderGuid = ?", [taskGuid, orderGuid]);
    }
    for (const g of people) {
      await createNotification(mysqlPool, {
        targetUserGuid: g, title: "Delivered - upload the POD",
        message: `Order ${ref} shows Delivered${when ? ` (${when})` : ""} on the courier's tracking. Please upload its POD in Dispatch.`,
        type: "warning", priority: "high", link: "/tasks", companyGuid,
      });
    }
    broadcastRealtimeEvent(companyGuid, "tasks");
    return true;
  } catch (err) {
    console.error("[pod-followup] could not flag the order:", err.message);
    return false;
  }
}

// The POD is uploaded: the task of that order is closed.
export async function closePodFollowUp(orderGuid) {
  try {
    await ensureTable();
    const [[f]] = await mysqlPool.query("SELECT taskGuid, companyGuid FROM pod_followups WHERE orderGuid = ? AND closedAt IS NULL", [orderGuid]);
    if (!f) return;
    await mysqlPool.query("UPDATE pod_followups SET closedAt = NOW() WHERE orderGuid = ?", [orderGuid]);
    // the task of older orders is shared by all of them: it closes when the last one has its POD
    const [[{ open }]] = f.taskGuid ? await mysqlPool.query("SELECT COUNT(*) AS open FROM pod_followups WHERE taskGuid = ? AND closedAt IS NULL", [f.taskGuid]) : [[{ open: 0 }]];
    if (f.taskGuid && !Number(open)) {
      const terminal = [...(await getTerminalTaskStatusValues())][0];
      if (terminal) await mysqlPool.query("UPDATE tasks SET status = ?, completedAt = NOW() WHERE guid = ? AND completedAt IS NULL", [terminal, f.taskGuid]);
    }
    broadcastRealtimeEvent(f.companyGuid, "tasks");
  } catch (err) {
    console.error("[pod-followup] could not close the task:", err.message);
  }
}

// Orders that are "POD Pending" by any path (the courier said Delivered earlier, a delivered date was typed, an old order ...) and have not been
// flagged yet. Delivered in the last 30 days: each gets its own task and notification, like flagPodPending. Older ones are not turned into a
// pile of tasks: ONE task for the company lists how many there are and where to find them (Dispatch > POD Pending). Safe to run again and again.
export async function sweepPodPending(companyGuid) {
  try {
    await ensureTable();
    const [rows] = await mysqlPool.query(
      `SELECT o.guid, o.orderid, ol.deliveredDate FROM orders o JOIN order_logistics ol ON ol.orderGuid = o.guid
       LEFT JOIN pod_followups f ON f.orderGuid = o.guid
       WHERE o.companyGuid = ? AND o.isDeleted = 0 AND ol.logisticsStatus IN ('Delivered','Completed') AND (ol.podFilename IS NULL OR TRIM(ol.podFilename) = '') AND f.orderGuid IS NULL
       GROUP BY o.guid, o.orderid, ol.deliveredDate LIMIT 500`, [companyGuid]
    );
    if (!rows.length) return { flagged: 0, older: 0 };
    const cutoff = Date.now() - 30 * 86400000;
    const recent = rows.filter((r) => !r.deliveredDate || new Date(r.deliveredDate).getTime() >= cutoff);
    const older = rows.filter((r) => r.deliveredDate && new Date(r.deliveredDate).getTime() < cutoff);
    let flagged = 0;
    for (const r of recent) if (await flagPodPending({ companyGuid, orderGuid: r.guid, source: "POD check" })) flagged += 1;
    if (older.length) {
      const people = await owners(companyGuid);
      let taskGuid = null;
      if (people.length) {
        taskGuid = randomUUID();
        await mysqlPool.query(
          `INSERT INTO tasks (guid, companyGuid, title, description, priority, status, assignedBy, relatedType, relatedId, deadline)
           VALUES (?,?,?,?,?,?,?,?,?, DATE_ADD(NOW(), INTERVAL 7 DAY))`,
          [taskGuid, companyGuid, `Upload POD for ${older.length} older delivered order${older.length === 1 ? "" : "s"}`,
            `${older.length} order${older.length === 1 ? "" : "s"} delivered more than 30 days ago still ${older.length === 1 ? "has" : "have"} no Delivery Proof (POD). Open Dispatch > POD Pending and upload them: ${older.slice(0, 15).map((r) => r.orderid).join(", ")}${older.length > 15 ? " ..." : ""}. This task closes by itself when the last one has its POD.`,
            "Medium", await getDefaultTaskStatus(), people[0], "Order", "POD Pending"]
        );
        for (const g of people) await mysqlPool.query("INSERT INTO task_assignees (taskGuid, userGuid) VALUES (?, ?)", [taskGuid, g]);
        for (const g of people) await createNotification(mysqlPool, { targetUserGuid: g, title: "Older orders need their POD", message: `${older.length} delivered order${older.length === 1 ? "" : "s"} still ${older.length === 1 ? "has" : "have"} no POD. See Dispatch > POD Pending.`, type: "warning", priority: "medium", link: "/tasks", companyGuid });
      }
      for (const r of older) await mysqlPool.query("INSERT IGNORE INTO pod_followups (orderGuid, companyGuid, taskGuid) VALUES (?, ?, ?)", [r.guid, companyGuid, taskGuid]);
    }
    return { flagged, older: older.length };
  } catch (err) {
    console.error("[pod-followup] sweep failed:", err.message);
    return { flagged: 0, older: 0 };
  }
}
