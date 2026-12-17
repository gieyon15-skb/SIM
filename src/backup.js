'use strict';
// Saves every table to backups/sim_<date>.json.gz and keeps the newest 30.
// Restore with: node src/restore.js backups\sim_<date>.json.gz
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createPool } = require('./db');

// Load order for restore. stock_levels is left out: it is rebuilt from stock_movements.
const TABLES = ['makes', 'models', 'categories', 'suppliers', 'locations', 'part_types', 'parts', 'part_fitments',
  'part_suppliers', 'stock_counts', 'stock_count_lines', 'stock_movements', 'app_settings'];
const KEEP = 30;

async function backup(pool, dir) {
  const data = { app: 'sim', created_at: new Date().toISOString(), tables: {} };
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); // one consistent snapshot
    data.migrations = (await client.query('SELECT name FROM schema_migrations ORDER BY name')).rows.map((r) => r.name);
    for (const t of TABLES) {
      // The email password stays out of backup files, which may be copied off the PC.
      const where = t === 'app_settings' ? " WHERE key <> 'smtp_pass'" : '';
      data.tables[t] = (await client.query(`SELECT * FROM ${t}${where} ORDER BY 1`)).rows;
    }
    await client.query('COMMIT');
  } finally {
    client.release();
  }
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace('T', '_').replace(':', '');
  const file = path.join(dir, `sim_${stamp}.json.gz`);
  fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(data)));
  const old = fs.readdirSync(dir).filter((f) => /^sim_.*\.json\.gz$/.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
  return file;
}

module.exports = { backup, TABLES };

if (require.main === module) {
  const pool = createPool();
  backup(pool, path.join(__dirname, '..', 'backups'))
    .then((file) => console.log(`Saved ${file}`))
    .catch((err) => { console.error('Backup failed:', err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
