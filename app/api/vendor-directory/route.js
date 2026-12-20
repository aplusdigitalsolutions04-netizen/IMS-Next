import { NextResponse } from "next/server";
import { authenticateRequest, requireAuth, requireCompany, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { loadVendors, fieldsFor } from "@/lib/vendorDirectory";

const canSeeBank = (user) => user.role === "Admin" || !!user.permissions?.includes("stat_vendor");

// All vendors of Vendor Master (live) with this page's own changes on top. Bank details only for Admin / people who may open Vendor Master.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireAuth(user);
  requireCompany(user);
  requirePermission(user, "vendorDirectory", "You do not have permission to open Vendor Details.");
  const bank = canSeeBank(user);
  return NextResponse.json({ fields: fieldsFor(bank).map((f) => ({ key: f.key, label: f.label, bank: !!f.bank })), vendors: await loadVendors(user.companyId, bank) });
});
