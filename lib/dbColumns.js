import { mysqlPool } from "./db";

// Looks at one column with SHOW FULL COLUMNS. Unlike information_schema it needs no extra database right, which some hosts (for
// example Hostinger shared hosting) do not give to the app's database user.
export async function columnInfo(table, column) {
  if (!/^\w+$/.test(table)) throw new Error("Bad table name");
  const [rows] = await mysqlPool.query(`SHOW FULL COLUMNS FROM \`${table}\` LIKE ?`, [column]);
  const r = rows[0];
  if (!r) return { exists: false };
  const type = String(r.Type || "");
  const m = /\((\d+)\)/.exec(type);
  return { exists: true, type, length: m ? Number(m[1]) : null, collation: r.Collation || null, charset: r.Collation ? String(r.Collation).split("_")[0] : null, nullable: r.Null === "YES" };
}
