import { NextResponse } from "next/server";
import { authenticateRequest, requireCompany, requirePermission, ApiError } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { searchStock } from "@/lib/stockCheck";

// Stock Check: which models are in stock. What is shown (models, exact stock or a status, price with or without tax)
// is decided by the Admin; a price that this person may not see is not sent at all.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requireCompany(user);
  requirePermission(user, "stockCheck", "You do not have permission to use Stock Check.");
  const p = new URL(request.url).searchParams;
  try {
    return NextResponse.json(await searchStock(user, {
      q: (p.get("q") || "").trim().slice(0, 100), brandId: p.get("brandId"), categoryId: p.get("categoryId"),
      inStock: p.get("inStock") === "1", page: p.get("page"), limit: p.get("limit"),
    }));
  } catch (err) { throw err.status ? new ApiError(err.status, err.message) : err; }
});
