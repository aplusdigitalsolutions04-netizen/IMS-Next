// One-off: copies rows from gem_contracts.contracts into <dest>.contracts.
// Run once against newdb, then again with prod credentials for the live DB.
// Usage: node scripts/migrate_gem_contracts.js
const mysql = require('mysql2/promise');

// Edit these connection details for each run (newdb vs live).
const SOURCE = { host: 'localhost', user: 'Rahul', password: 'Rahul@3820', database: 'gem_contracts' };
const DEST   = { host: 'localhost', user: 'Rahul', password: 'Rahul@3820', database: 'newdb' };

async function migrate() {
  const source = await mysql.createConnection(SOURCE);
  const dest = await mysql.createConnection(DEST);

  try {
    const [rows] = await source.query('SELECT * FROM contracts');
    if (rows.length === 0) {
      console.log('No rows found in source contracts table.');
      return;
    }

    // Only insert columns that exist on the destination table too, so
    // schema drift between the two DBs (e.g. an extra column on one side)
    // doesn't fail the whole batch.
    const [destCols] = await dest.query(
      'SELECT column_name FROM information_schema.columns WHERE table_schema = ? AND table_name = ?',
      [DEST.database, 'contracts']
    );
    const destColSet = new Set(destCols.map((r) => r.column_name));
    const cols = Object.keys(rows[0]).filter((c) => destColSet.has(c));

    const placeholders = cols.map(() => '?').join(',');
    const query = `INSERT IGNORE INTO contracts (${cols.map((c) => `\`${c}\``).join(',')}) VALUES (${placeholders})`;

    let count = 0;
    for (const r of rows) {
      const [result] = await dest.query(query, cols.map((c) => r[c]));
      if (result.affectedRows > 0) count++;
    }
    console.log(`Copied ${count}/${rows.length} rows into ${DEST.database}.contracts`);
  } finally {
    await source.end();
    await dest.end();
  }
}

migrate().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
