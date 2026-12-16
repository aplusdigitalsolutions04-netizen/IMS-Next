import { mysqlPool } from "./db";
import { ensureTasksTable } from "./tasksMigration";

// Lazily creates the tables behind the Contract Approval Workflow the first time it is touched — same
// self-migrating pattern as lib/oemMasterMigration.js / lib/tasksMigration.js.
//   workflow_stage_config    the stages the admin set up (name, who does it, how many days)
//   contract_workflows       one row per contract that went through the workflow
//   contract_workflow_steps  one row per stage of that contract: owner, due date, outcome (timeline + audit)
// Explicit utf8mb4_unicode_ci on every table: users.userid and tasks use it, and joining across collations 500s.
let ensured = false;
export async function ensureWorkflowTables() {
  if (ensured) return;
  await ensureTasksTable();

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS workflow_stage_config (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      name VARCHAR(120) NOT NULL,
      assigneeGuid VARCHAR(36) NULL,
      backupGuid VARCHAR(36) NULL,
      maxDays INT NOT NULL DEFAULT 2,
      sortOrder INT NOT NULL DEFAULT 0,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_wsc_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_workflows (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      contractGuid CHAR(36) NOT NULL,
      contractNumber VARCHAR(100) NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'Running',
      currentStageNo INT NOT NULL DEFAULT 1,
      startedBy VARCHAR(36) NULL,
      startedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      completedAt DATETIME NULL,
      endNote VARCHAR(500) NULL,
      updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cw_contract (contractGuid),
      INDEX idx_cw_company_status (companyGuid, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_workflow_steps (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      workflowGuid CHAR(36) NOT NULL,
      stageNo INT NOT NULL,
      name VARCHAR(120) NOT NULL,
      assigneeGuid VARCHAR(36) NULL,
      maxDays INT NOT NULL DEFAULT 2,
      status VARCHAR(20) NOT NULL DEFAULT 'Open',
      startedAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      dueAt DATETIME NULL,
      completedAt DATETIME NULL,
      completedBy VARCHAR(36) NULL,
      outcome VARCHAR(20) NULL,
      confirmedVia VARCHAR(10) NULL,
      note VARCHAR(1000) NULL,
      taskGuid CHAR(36) NULL,
      lateNotifiedAt DATETIME NULL,
      INDEX idx_cws_workflow (workflowGuid),
      INDEX idx_cws_assignee (assigneeGuid, status),
      INDEX idx_cws_task (taskGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Free-text history of everything that happens to a workflow (started, completed, reassigned, extended ...).
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_workflow_events (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      workflowGuid CHAR(36) NOT NULL,
      stageNo INT NULL,
      type VARCHAR(30) NOT NULL,
      message VARCHAR(500) NOT NULL,
      data TEXT NULL,
      actor VARCHAR(120) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cwe_workflow (workflowGuid, createdAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Which optional buttons a stage shows (JSON list of reject / email / courier / followup; NULL = all). The stage config
  // is the master; every step keeps a copy of what was set when it opened, so an edit never changes a stage in progress.
  // (hiddenActions is the list of buttons switched OFF; allowedActions is the older four-button version, still read.)
  for (const table of ["workflow_stage_config", "contract_workflow_steps"]) {
    for (const column of ["allowedActions", "hiddenActions"]) {
      const [col] = await mysqlPool.query(`SHOW COLUMNS FROM ${table} LIKE '${column}'`);
      if (!col.length) await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT NULL`);
    }
  }

  // What a stage is: normal (a person confirms it), draft (the draft order is made), confirm (the draft order is confirmed in
  // Order Processing), billing, dispatch. The last three finish by themselves when the order moves on. `afterConfirm` (confirm
  // stage only): "billing" sends the confirmed order straight to Billing, anything else leaves it in Order Processing.
  for (const table of ["workflow_stage_config", "contract_workflow_steps"]) {
    const [t] = await mysqlPool.query(`SHOW COLUMNS FROM ${table} LIKE 'stageType'`);
    if (!t.length) await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN stageType VARCHAR(40) NOT NULL DEFAULT 'normal'`);
    else if (/varchar\(12\)/i.test(t[0].Type)) await mysqlPool.query(`ALTER TABLE ${table} MODIFY COLUMN stageType VARCHAR(40) NOT NULL DEFAULT 'normal'`);
    const [a] = await mysqlPool.query(`SHOW COLUMNS FROM ${table} LIKE 'afterConfirm'`);
    if (!a.length) await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN afterConfirm VARCHAR(12) NULL`);
  }

  // "Reminder mail": a stage can also mail its employee when it is almost due and when it is late (a step keeps a copy of the choice).
  for (const table of ["workflow_stage_config", "contract_workflow_steps"]) {
    const [rm] = await mysqlPool.query(`SHOW COLUMNS FROM ${table} LIKE 'reminderMail'`);
    if (!rm.length) await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN reminderMail TINYINT(1) NOT NULL DEFAULT 0`);
  }

  // The kinds of stage the admin can pick from in Workflow Setup ("What this stage does"). Each one says when the stage is
  // finished (a person confirms, or something happens to the order) and what it does when it starts. Edited in Workflow Setup.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS workflow_stage_types (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      typeKey VARCHAR(40) NOT NULL,
      name VARCHAR(80) NOT NULL,
      finishWhen VARCHAR(24) NOT NULL DEFAULT 'manual',
      finishValue VARCHAR(300) NULL,
      startAction VARCHAR(24) NULL,
      sortOrder INT NOT NULL DEFAULT 0,
      UNIQUE KEY uq_wst (companyGuid, typeKey)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // A running step keeps a copy of how its stage finishes, so editing a stage type never changes a stage already in progress.
  for (const [col, ddl] of [["finishWhen", "VARCHAR(24) NULL"], ["finishValue", "VARCHAR(300) NULL"], ["startAction", "VARCHAR(24) NULL"]]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM contract_workflow_steps LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE contract_workflow_steps ADD COLUMN ${col} ${ddl}`);
  }

  // "Client confirmed by" / follow-up methods: Call, Mail, WhatsApp... come from this master (Workflow Setup).
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS workflow_confirm_methods (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      name VARCHAR(40) NOT NULL,
      sortOrder INT NOT NULL DEFAULT 0,
      INDEX idx_wcm_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // The method was stored in a 10-character column; names are now free text up to 40.
  const [viaCol] = await mysqlPool.query("SHOW COLUMNS FROM contract_workflow_steps LIKE 'confirmedVia'");
  if (viaCol.length && /varchar\(10\)/i.test(viaCol[0].Type)) await mysqlPool.query("ALTER TABLE contract_workflow_steps MODIFY COLUMN confirmedVia VARCHAR(60) NULL");

  // Hold keeps the seconds a stage had left (so Resume gives it back); the reminder is sent once per stage.
  for (const [col, ddl] of [["holdSeconds", "INT NULL"], ["reminderSentAt", "DATETIME NULL"], ["backupMovedAt", "DATETIME NULL"]]) {
    const [found] = await mysqlPool.query("SHOW COLUMNS FROM contract_workflow_steps LIKE ?", [col]);
    if (!found.length) await mysqlPool.query(`ALTER TABLE contract_workflow_steps ADD COLUMN ${col} ${ddl}`);
  }

  // Company-wide workflow settings: who gets the "confirm the draft order" task once the client has confirmed.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS workflow_settings (
      companyGuid CHAR(36) NOT NULL PRIMARY KEY,
      orderTaskAssigneeGuid VARCHAR(36) NULL,
      backupAfterLateDays INT NOT NULL DEFAULT 1
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // Added later: move a stage to its backup employee once it is this many days late (0 = never).
  const [lateCol] = await mysqlPool.query("SHOW COLUMNS FROM workflow_settings LIKE 'backupAfterLateDays'");
  if (!lateCol.length) await mysqlPool.query("ALTER TABLE workflow_settings ADD COLUMN backupAfterLateDays INT NOT NULL DEFAULT 1");

  // Employees marked "on leave" until a date: their stages go to the backup employee meanwhile.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS workflow_leave (
      companyGuid CHAR(36) NOT NULL,
      userGuid VARCHAR(36) NOT NULL,
      untilDate DATE NOT NULL,
      note VARCHAR(200) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (companyGuid, userGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // The Draft Order made when the client confirmed.
  const [orderCol] = await mysqlPool.query("SHOW COLUMNS FROM contract_workflows LIKE 'orderGuid'");
  if (!orderCol.length) await mysqlPool.query("ALTER TABLE contract_workflows ADD COLUMN orderGuid CHAR(36) NULL AFTER endNote");

  // Events written before mails and couriers existed have no structured details.
  const [dataCol] = await mysqlPool.query("SHOW COLUMNS FROM contract_workflow_events LIKE 'data'");
  if (!dataCol.length) await mysqlPool.query("ALTER TABLE contract_workflow_events ADD COLUMN data TEXT NULL");

  // A task that belongs to a workflow stage points back at its step, so finishing the task finishes the stage.
  const [found] = await mysqlPool.query("SHOW COLUMNS FROM tasks LIKE 'workflowStepGuid'");
  if (!found.length) await mysqlPool.query("ALTER TABLE tasks ADD COLUMN workflowStepGuid CHAR(36) NULL");

  // Custom buttons the admin defines (a name and what pressing it does) and shows on chosen stages; a stage can also need a document
  // before it can finish. A step keeps a copy of both when it opens.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS workflow_custom_buttons (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      name VARCHAR(60) NOT NULL,
      kind VARCHAR(12) NOT NULL DEFAULT 'note',
      sortOrder INT NOT NULL DEFAULT 0,
      INDEX idx_wcb_company (companyGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  for (const table of ["workflow_stage_config", "contract_workflow_steps"]) {
    const [cb] = await mysqlPool.query(`SHOW COLUMNS FROM ${table} LIKE 'customButtons'`);
    if (!cb.length) await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN customButtons TEXT NULL`);
    const [rd] = await mysqlPool.query(`SHOW COLUMNS FROM ${table} LIKE 'requireDocument'`);
    if (!rd.length) await mysqlPool.query(`ALTER TABLE ${table} ADD COLUMN requireDocument TINYINT(1) NOT NULL DEFAULT 0`);
  }
  // Documents attached to a contract's workflow (a signed PO ...), per stage.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_workflow_documents (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      workflowGuid CHAR(36) NOT NULL,
      stageNo INT NULL,
      filename VARCHAR(255) NOT NULL,
      originalName VARCHAR(255) NULL,
      uploadedBy VARCHAR(36) NULL,
      uploadedByName VARCHAR(120) NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cwd_workflow (workflowGuid, stageNo)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  // The team's conversation on a contract.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS contract_workflow_comments (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      workflowGuid CHAR(36) NOT NULL,
      userGuid VARCHAR(36) NULL,
      userName VARCHAR(120) NULL,
      body VARCHAR(2000) NOT NULL,
      createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cwc_workflow (workflowGuid, createdAt)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // A stage can have several employees; each can be limited to product categories (Item Master categories). A contract goes to the employee
  // whose category matches its products; with no match the work is shared (the employee with the least open work). The first employee is
  // also kept in workflow_stage_config.assigneeGuid, so everything that reads that column keeps working.
  await mysqlPool.query(`
    CREATE TABLE IF NOT EXISTS workflow_stage_assignees (
      guid CHAR(36) NOT NULL PRIMARY KEY,
      companyGuid CHAR(36) NOT NULL,
      stageGuid CHAR(36) NOT NULL,
      userGuid VARCHAR(36) NOT NULL,
      categories TEXT NULL,
      sortOrder INT NOT NULL DEFAULT 0,
      INDEX idx_wsa_stage (stageGuid)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const [bkCol] = await mysqlPool.query("SHOW COLUMNS FROM workflow_stage_assignees LIKE 'backupGuid'");
  if (!bkCol.length) await mysqlPool.query("ALTER TABLE workflow_stage_assignees ADD COLUMN backupGuid VARCHAR(36) NULL");

  ensured = true;
}
