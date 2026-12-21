'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Load .env from the project folder if present (Node 20.12+ has loadEnvFile).
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

module.exports = {
  databaseUrl: process.env.DATABASE_URL || 'postgres://sim:sim@localhost:5432/sim',
  port: Number(process.env.PORT) || 3000,
  host: process.env.HOST || '0.0.0.0',
};
