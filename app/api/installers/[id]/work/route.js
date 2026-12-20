import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureInstallerTables, loadInstallerWork, summarizeWork } from "@/lib/installerMaster";

// One technician's work: every installation he did or is doing (past work), the distinct addresses, and a state-wise breakdown. Read-only.
export const GET = withErrorHandling(async (request, { params }) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "clientMaster", "You do not have permission to view Installer Master.");
  await ensureInstallerTables();
  const { id } = await params;
  const [[inst]] = await mysqlPool.query("SELECT guid FROM installer_master WHERE guid = ? AND companyGuid = ? AND isActive = 1", [id, user.companyId]);
  if (!inst) throw new ApiError(404, "Installer not found.");
  const jobs = (await loadInstallerWork(user.companyId)).get(id) || [];
  const live = jobs.filter((j) => !j.cancelled);

  const addressMap = new Map();
  for (const j of live) {
    if (!j.address) continue;
    const key = j.address.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 80);
    const a = addressMap.get(key) || { address: j.address, pincode: j.pincode, state: j.state, jobs: 0, last: null };
    a.jobs += 1;
    const when = j.installationDate || j.scheduledDate || null;
    if (when && (!a.last || new Date(when) > new Date(a.last))) a.last = when;
    addressMap.set(key, a);
  }
  const stateMap = new Map();
  for (const j of live) {
    const k = j.state || "Not mentioned";
    const s = stateMap.get(k) || { state: k, jobs: 0, done: 0, open: 0, charges: 0 };
    s.jobs += 1;
    if (j.status.toLowerCase() === "completed") s.done += 1; else s.open += 1;
    s.charges += Number(j.charges) || 0;
    stateMap.set(k, s);
  }
  return NextResponse.json({
    summary: summarizeWork(jobs),
    jobs,
    addresses: [...addressMap.values()].sort((a, b) => b.jobs - a.jobs),
    states: [...stateMap.values()].sort((a, b) => b.jobs - a.jobs),
  });
});
