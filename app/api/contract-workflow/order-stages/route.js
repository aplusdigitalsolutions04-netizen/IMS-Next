import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, hasAllCompaniesAccess, ApiError } from "@/lib/auth";
import { withErrorHandling, parseJsonBody } from "@/lib/apiResponse";
import { isWorkflowAdmin } from "@/lib/contractWorkflow";
import {
  getOrderStageSettings, saveOrderStageSettings, getOrderStageStats, syncOrderStageTasks, runOrderStageTimers,
} from "@/lib/orderStageTasks";

// Billing and Dispatch steps that follow a confirmed draft order (see lib/orderStageTasks.js).
// GET  -> today's numbers for anyone who can see contracts; the settings and the employee list only for an admin.
// PUT  -> admin only: who does Billing and Dispatch, the days allowed and the daily targets.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "contracts", "You do not have permission to access contracts.");
  try {
    await syncOrderStageTasks(user.companyId);
    await runOrderStageTimers(user.companyId);
  } catch (err) {
    console.error("[orderStages] sync failed:", err.message);
  }
  const stats = await getOrderStageStats(user.companyId);
  if (!isWorkflowAdmin(user)) return NextResponse.json({ stats });

  const settings = await getOrderStageSettings(user.companyId);
  const [employees] = hasAllCompaniesAccess(user)
    ? await mysqlPool.query("SELECT userid, username, fullName FROM users ORDER BY username ASC")
    : await mysqlPool.query(
        `SELECT DISTINCT u.userid, u.username, u.fullName FROM users u
         LEFT JOIN user_companies uc ON uc.userGuid = u.userid
         WHERE u.allCompaniesAccess = 1 OR uc.companyGuid = ?
         ORDER BY u.username ASC`, [user.companyId]
      );
  return NextResponse.json({ stats, settings, employees: employees.map((e) => ({ id: e.userid, name: e.fullName || e.username })) });
});

export const PUT = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  if (!isWorkflowAdmin(user)) throw new ApiError(403, "Only an admin can set up Billing and Dispatch.");
  const body = await parseJsonBody(request);
  await saveOrderStageSettings(user.companyId, body || {});
  // pick up orders that are already waiting, so the person does not have to wait for the timer
  syncOrderStageTasks(user.companyId).catch((e) => console.error("[orderStages] sync failed:", e.message));
  return NextResponse.json({ message: "Billing and Dispatch settings saved" });
});
