'use strict';
const os = require('node:os');
const config = require('./config');
const { createPool } = require('./db');
const { migrate } = require('./migrate');
const { buildApp } = require('./app');

async function main() {
  const pool = createPool();
  try {
    await migrate(pool); // keeps the database in step with the code after every update
  } catch (err) {
    console.error('Could not prepare the database:', err.message);
    console.error('Check DATABASE_URL in .env and that PostgreSQL is running.');
    process.exit(1);
  }
  const app = buildApp(pool);
  app.listen(config.port, config.host, () => {
    console.log(`Parts inventory is running on port ${config.port}.`);
    console.log(`On this PC:  http://localhost:${config.port}`);
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`On the shop network:  http://${a.address}:${config.port}`);
      }
    }
  });
}

main();
