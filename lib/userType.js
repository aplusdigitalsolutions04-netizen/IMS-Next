import { columnInfo } from "./dbColumns";
import { mysqlPool } from "./db";

// Who a person is: an "employee" (works here; logs in with the password and, when the Admin has switched the login OTP on, the OTP)
// or a "visitor" (came to ask for details, for example to check which models are in stock; logs in with the password only, never an OTP).
// The Admin sets it for each user (User Management). A visitor can never have the Admin role.
export const USER_TYPES = ["employee", "visitor"];
export const normalizeUserType = (v) => (String(v || "").toLowerCase() === "visitor" ? "visitor" : "employee");
/** A visitor is a person the Admin marked as one, or anyone whose role is named "Visitor" (so the two cannot disagree). */
export const isVisitor = (u) => normalizeUserType(u?.userType) === "visitor" || String(u?.role || "").trim().toLowerCase() === "visitor";

let ready = false;
export async function ensureUserTypeColumn() {
  if (ready) return;
  if (!(await columnInfo("users", "userType")).exists) {
    await mysqlPool.query("ALTER TABLE users ADD COLUMN userType VARCHAR(10) NOT NULL DEFAULT 'employee'");
  }
  ready = true;
}
