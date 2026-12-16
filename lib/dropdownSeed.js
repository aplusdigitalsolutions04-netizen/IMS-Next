import { randomUUID } from "crypto";
import { mysqlPool } from "@/lib/db";

// Masters the app itself needs (like Care Pack): created with their first choices the first time they are read, so they show up in
// Dropdown Masters where the choices can be added, renamed or switched off. The choices are never put back once the list exists.
export const SEEDED_DROPDOWNS = {
  CONTRACT_CANCEL_REASON: { name: "Contract Cancel Reason", options: ["Mutual Cancellation", "Buyer not accepting", "Other reason"] },
  COMMISSION_PAYMENT_MODE: { name: "Commission Payment Mode", options: ["Bank Transfer (NEFT/RTGS/IMPS)", "UPI", "Cheque", "Cash", "Other"] },
};
const done = new Set();
export async function ensureSeededDropdown(code) {
  const def = SEEDED_DROPDOWNS[code];
  if (!def || done.has(code)) return;
  const [[existing]] = await mysqlPool.query("SELECT id FROM dropdown_master WHERE dropdown_code = ?", [code]);
  if (!existing) {
    const [result] = await mysqlPool.query(
      "INSERT INTO dropdown_master (companyGuid, guid, dropdown_code, dropdown_name, fieldType, is_active) VALUES (NULL, ?, ?, ?, 'DROPDOWN', 1)",
      [randomUUID(), code, def.name]
    );
    await mysqlPool.query(
      `INSERT INTO dropdown_option (guid, dropdown_id, option_label, option_value, display_order, is_active) VALUES ${def.options.map(() => "(?, ?, ?, ?, ?, 1)").join(",")}`,
      def.options.flatMap((label, i) => [randomUUID(), result.insertId, label, label, i + 1])
    );
  }
  done.add(code);
}
export const ensureAllSeededDropdowns = async () => { for (const c of Object.keys(SEEDED_DROPDOWNS)) await ensureSeededDropdown(c); };
