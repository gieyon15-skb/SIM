'use strict';
// Loads a backup made by src/backup.js into an EMPTY database (no parts yet).
// Usage: node src/restore.js <file.json.gz>
const fs = require('node:fs');
const zlib = require('node:zlib');
const { createPool, tx } = require('./db');
const { migrate } = require('./migrate');
const { TABLES } = require('./backup');

async function restore(pool, file) {
  const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
  if (data.app !== 'sim') throw new Error('Not a Parts Inventory backup');
  await migrate(pool, () => {});
  await tx(pool, async (c) => {
    const used = await c.query('SELECT (SELECT count(*) FROM parts) + (SELECT count(*) FROM stock_movements) AS n');
    if (used.rows[0].n > 0) throw new Error('This database already has data. Restore only into an empty one.');
    // Remove the starting presets (shelves, makes, part names) for each table the backup holds.
    for (const t of [...TABLES].reverse()) if (data.tables[t]) await c.query(`DELETE FROM ${t}`);
    for (const t of TABLES) {
      const rows = data.tables[t] || [];
      if (!rows.length) continue;
      // Movements are replayed in order, so the trigger rebuilds stock_levels exactly.
      await c.query(`INSERT INTO ${t} OVERRIDING SYSTEM VALUE
                     SELECT * FROM json_populate_recordset(NULL::${t}, $1)`, [JSON.stringify(rows)]);
    }
    // Move id counters past the restored rows.
    const ids = await c.query(`SELECT table_name, column_name FROM information_schema.columns
                               WHERE table_schema = 'public' AND is_identity = 'YES'`);
    for (const { table_name: t, column_name: col } of ids.rows) {
      await c.query(`SELECT setval(pg_get_serial_sequence('${t}', '${col}'),
                     COALESCE(MAX(${col}), 1), MAX(${col}) IS NOT NULL) FROM ${t}`);
    }
  });
}

module.exports = { restore };

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Usage: node src/restore.js <backup file>'); process.exit(1); }
  const pool = createPool();
  restore(pool, file)
    .then(() => console.log('Restore done.'))
    .catch((err) => { console.error('Restore failed:', err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
