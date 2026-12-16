import { mysqlPool } from "./db";

// A template can be for all companies (no company chosen) or for one or several companies.
//   email_templates.companyGuid       NULL = all companies; otherwise the FIRST chosen company (kept so queries that only
//                                     know the single column still show the template, to that company at least)
//   email_template_companies          every chosen company (the full list)
// "Is this template for company X" is therefore: companyGuid = X OR a row for X in email_template_companies.
// "For all companies" stays: companyGuid IS NULL.

/**
 * SQL for "this template is specifically for company ?", written for the table alias given. Needs the company guid
 * twice as parameters (use forCompanyParams).
 */
export const forCompanySql = (alias = "email_templates") =>
  `(${alias}.companyGuid = ? OR EXISTS (SELECT 1 FROM email_template_companies tc WHERE tc.templateGuid = ${alias}.guid AND tc.companyGuid = ?))`;
export const forCompanyParams = (companyGuid) => [companyGuid, companyGuid];

/** The company guids sent by the form (companyGuids list, or the older single companyGuid), cleaned. */
export function companyGuidsFromBody(body) {
  const list = Array.isArray(body?.companyGuids) ? body.companyGuids : body?.companyGuid ? [body.companyGuid] : [];
  return [...new Set(list.map((g) => String(g || "").trim()).filter(Boolean))];
}

/** Map template guid -> [company guid, ...] (the junction rows plus the older single column). */
export async function companiesOfTemplates(rows) {
  const map = new Map(rows.map((r) => [r.guid, r.companyGuid ? [r.companyGuid] : []]));
  if (!rows.length) return map;
  const [links] = await mysqlPool.query("SELECT templateGuid, companyGuid FROM email_template_companies WHERE templateGuid IN (?)", [rows.map((r) => r.guid)]);
  for (const l of links) {
    const list = map.get(l.templateGuid);
    if (list && !list.includes(l.companyGuid)) list.push(l.companyGuid);
  }
  return map;
}

/** Replace a template's company list. Returns the value for email_templates.companyGuid (first company, or null for all). */
export async function saveTemplateCompanies(templateGuid, companyGuids) {
  await mysqlPool.query("DELETE FROM email_template_companies WHERE templateGuid = ?", [templateGuid]);
  for (const g of companyGuids) {
    await mysqlPool.query("INSERT IGNORE INTO email_template_companies (templateGuid, companyGuid) VALUES (?, ?)", [templateGuid, g]);
  }
  return companyGuids[0] || null;
}
