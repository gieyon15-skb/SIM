'use strict';
// Applies every db/migrations/*.sql file that has not been applied yet, in name order.
// Safe to run on every update.
const fs = require('node:fs');
const path = require('node:path');
const { createPool, tx } = require('./db');

const DIR = path.join(__dirname, '..', 'db', 'migrations');

async function migrate(pool, log = console.log) {
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();
  let applied = 0;
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(DIR, file), 'utf8');
    await tx(pool, async (c) => {
      await c.query(sql);
      await c.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    });
    log(`applied ${file}`);
    applied++;
  }
  log(applied ? `${applied} migration(s) applied` : 'database is up to date');
  return applied;
}

module.exports = { migrate };

if (require.main === module) {
  const pool = createPool();
  migrate(pool)
    .catch((err) => { console.error('Migration failed:', err.message); process.exitCode = 1; })
    .finally(() => pool.end());
}
