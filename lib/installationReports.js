// An installation can have several report files. They are kept in the one `installationReport` column: a plain file name when there is
// one (as before), a JSON list of file names when there are more. These helpers are safe to use on the screen as well as on the server.
export function parseReports(value) {
  const v = String(value ?? "").trim();
  if (!v) return [];
  if (v.startsWith("[")) {
    try { const list = JSON.parse(v); if (Array.isArray(list)) return list.map((x) => String(x || "").trim()).filter(Boolean); } catch { /* a plain name */ }
  }
  return [v];
}
export function joinReports(list) {
  const clean = [...new Set((Array.isArray(list) ? list : []).map((x) => String(x || "").trim()).filter(Boolean))];
  if (!clean.length) return "";
  return clean.length === 1 ? clean[0] : JSON.stringify(clean);
}
