import { NextResponse } from "next/server";
import { mysqlPool } from "@/lib/db";
import { authenticateRequest, requirePermission } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiResponse";
import { ensureAiTables, MODEL, PRICE_USD_PER_1M_INPUT, PRICE_USD_PER_1M_OUTPUT } from "@/lib/aiParse";

const SOURCE_LABELS = {
  "parse-order": "Order AI Parse",
  "parse-file": "Order File AI Parse",
  "contracts-parse": "Contract AI Parse",
  "orders-save-as-contract": "Save Order as Contract",
  "contracts-check-products": "Contract Product Check",
  "stock-transfer-invoice": "C-S Transfer Invoice Reading",
  "stock-in-invoice": "Stock In Invoice Reading",
};
const labelOf = (source) => SOURCE_LABELS[source] || String(source || "").replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

const SUM = `COUNT(*) AS calls, COALESCE(SUM(promptTokens),0) AS promptTokens, COALESCE(SUM(completionTokens),0) AS completionTokens,
  COALESCE(SUM(totalTokens),0) AS totalTokens, COALESCE(SUM(costInr),0) AS costInr`;
const num = (r) => ({
  calls: Number(r.calls) || 0, promptTokens: Number(r.promptTokens) || 0, completionTokens: Number(r.completionTokens) || 0,
  totalTokens: Number(r.totalTokens) || 0, costInr: Number(r.costInr) || 0,
});

// Everything on the AI Settings page that does NOT depend on the filters: how much was used today / yesterday / this month /
// ever, the last 30 days day by day, and who and which feature used it. Rupees are the cost saved with each call.
async function buildOverview() {
  const period = async (where) => num((await mysqlPool.query(`SELECT ${SUM} FROM ai_usage_log ${where}`))[0][0]);
  const periods = {
    today: await period("WHERE createdAt >= CURDATE()"),
    yesterday: await period("WHERE createdAt >= CURDATE() - INTERVAL 1 DAY AND createdAt < CURDATE()"),
    last7: await period("WHERE createdAt >= CURDATE() - INTERVAL 6 DAY"),
    month: await period("WHERE createdAt >= DATE_FORMAT(CURDATE(), '%Y-%m-01')"),
    all: await period(""),
  };

  const [dayRows] = await mysqlPool.query(
    `SELECT DATE_FORMAT(createdAt, '%Y-%m-%d') AS day, ${SUM} FROM ai_usage_log
     WHERE createdAt >= CURDATE() - INTERVAL 29 DAY GROUP BY DATE_FORMAT(createdAt, '%Y-%m-%d')`
  );
  const byDayMap = new Map(dayRows.map((r) => [r.day, num(r)]));
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    days.push({ day: key, ...(byDayMap.get(key) || { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, costInr: 0 }) });
  }

  const [srcRows] = await mysqlPool.query(`SELECT source, ${SUM} FROM ai_usage_log GROUP BY source ORDER BY costInr DESC`);
  const [userRows] = await mysqlPool.query(`SELECT COALESCE(NULLIF(username, ''), '(system)') AS username, ${SUM} FROM ai_usage_log GROUP BY COALESCE(NULLIF(username, ''), '(system)') ORDER BY costInr DESC LIMIT 20`);
  const [[rateRow]] = await mysqlPool.query("SELECT usdInrRate FROM ai_settings ORDER BY id DESC LIMIT 1").catch(() => [[null]]);

  return {
    periods,
    days,
    sources: srcRows.map((r) => ({ source: r.source, sourceLabel: labelOf(r.source), ...num(r) })),
    users: userRows.map((r) => ({ username: r.username, ...num(r) })),
    pricing: { model: MODEL, inputPer1M: PRICE_USD_PER_1M_INPUT, outputPer1M: PRICE_USD_PER_1M_OUTPUT, usdInrRate: Number(rateRow?.usdInrRate) || null },
  };
}

function buildWhere(searchParams) {
  const source = searchParams.get("source");
  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");

  const where = [];
  const params = [];
  if (source) { where.push("source=?"); params.push(source); }
  if (startDate && endDate) { where.push("createdAt BETWEEN ? AND ?"); params.push(`${startDate} 00:00:00`, `${endDate} 23:59:59`); }

  return { whereSql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
}

// "Kab, kaha, kitne tokens" — when, where (which page/feature), and how many
// tokens every OpenAI call used. Every call in lib/aiParse.js logs a row here
// (see logUsage) regardless of which of the 3 AI-parse routes triggered it.
export const GET = withErrorHandling(async (request) => {
  const user = await authenticateRequest(request);
  requirePermission(user, "aiSettings", "Only Admin can view AI usage.");
  await ensureAiTables();

  const { searchParams } = new URL(request.url);
  const { whereSql, params } = buildWhere(searchParams);

  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const limit = Math.min(200, Number(searchParams.get("limit")) || 50);
  const offset = (page - 1) * limit;

  const [[{ total }]] = await mysqlPool.query(`SELECT COUNT(*) as total FROM ai_usage_log ${whereSql}`, params);
  const [rows] = await mysqlPool.query(
    `SELECT id, source, model, promptTokens, completionTokens, totalTokens, costInr, username, companyGuid, createdAt
     FROM ai_usage_log ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const [[summary]] = await mysqlPool.query(
    `SELECT COUNT(*) as totalCalls, COALESCE(SUM(promptTokens),0) as totalPromptTokens,
            COALESCE(SUM(completionTokens),0) as totalCompletionTokens, COALESCE(SUM(totalTokens),0) as totalTokens,
            COALESCE(SUM(costInr),0) as totalCostInr
     FROM ai_usage_log ${whereSql}`,
    params
  );

  const [bySource] = await mysqlPool.query(
    `SELECT source, COUNT(*) as calls, COALESCE(SUM(totalTokens),0) as tokens, COALESCE(SUM(costInr),0) as costInr
     FROM ai_usage_log ${whereSql} GROUP BY source`,
    params
  );

  return NextResponse.json({
    overview: await buildOverview(),
    data: rows.map((r) => ({ ...r, sourceLabel: labelOf(r.source) })),
    total,
    page,
    limit,
    summary,
    bySource: bySource.map((s) => ({ ...s, sourceLabel: labelOf(s.source) })),
  });
});
