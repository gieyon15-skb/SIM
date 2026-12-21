'use strict';
// Creates (or repairs) the app's database user and database. Used by scripts/install.ps1.
// Reads SUPER_URL (a superuser connection) and APP_PASSWORD from the environment.
const { Client } = require('pg');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(url) {
  let lastErr;
  for (let i = 0; i < 30; i++) { // the database service can take a moment to start
    const c = new Client({ connectionString: url });
    try { await c.connect(); return c; } catch (err) { lastErr = err; await sleep(2000); }
  }
  throw lastErr;
}

async function main() {
  const { SUPER_URL, APP_PASSWORD } = process.env;
  if (!SUPER_URL || !APP_PASSWORD) throw new Error('SUPER_URL and APP_PASSWORD must be set');
  const c = await connect(SUPER_URL);
  try {
    const pw = c.escapeLiteral(APP_PASSWORD);
    const role = await c.query("SELECT 1 FROM pg_roles WHERE rolname = 'sim'");
    await c.query(role.rowCount ? `ALTER ROLE sim LOGIN PASSWORD ${pw}` : `CREATE ROLE sim LOGIN PASSWORD ${pw}`);
    const db = await c.query("SELECT 1 FROM pg_database WHERE datname = 'sim'");
    if (!db.rowCount) await c.query("CREATE DATABASE sim OWNER sim ENCODING 'UTF8' TEMPLATE template0");
    console.log('database "sim" ready');
  } finally {
    await c.end();
  }
}

main().catch((err) => { console.error('Database setup failed:', err.message); process.exit(1); });
