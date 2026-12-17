'use strict';
const fs = require('node:fs');
const os = require('node:os');
const util = require('node:util');
const config = require('./config');
const { createPool } = require('./db');
const { migrate } = require('./migrate');
const { buildApp } = require('./app');
const { startScheduler } = require('./digest');

// --log <file>: append all output to a file (used when Windows starts the app in the background).
const logIdx = process.argv.indexOf('--log');
if (logIdx > -1 && process.argv[logIdx + 1]) {
  const out = fs.createWriteStream(process.argv[logIdx + 1], { flags: 'a' });
  const write = (args) => out.write(`${new Date().toISOString()} ${util.format(...args)}\n`);
  console.log = (...a) => write(a);
  console.error = (...a) => write(a);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const pool = createPool();
  pool.on('error', (err) => console.error('Database connection dropped:', err.message));

  // At boot the database may start after the app, so keep trying instead of giving up.
  for (let attempt = 1; ; attempt++) {
    try {
      await migrate(pool);
      break;
    } catch (err) {
      console.error(`Could not prepare the database (try ${attempt}): ${err.message}`);
      if (err.code === '28P01' || err.code === '3D000') {
        console.error('Check DATABASE_URL in .env: the password or database name is wrong.');
      }
      await sleep(5000);
    }
  }

  startScheduler(pool);
  const app = buildApp(pool);
  const server = app.listen(config.port, config.host, () => {
    console.log(`Parts inventory is running on port ${config.port}.`);
    console.log(`On this PC:  http://localhost:${config.port}`);
    for (const addrs of Object.values(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`On the shop network:  http://${a.address}:${config.port}`);
      }
    }
  });
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE'
      ? `Port ${config.port} is already in use. Is the app already running?`
      : err.message);
    process.exit(1);
  });
}

main();
