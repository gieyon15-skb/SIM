'use strict';
const { Pool, types } = require('pg');
const config = require('./config');

// Return bigint ids and counts as JS numbers (safe for this app's sizes),
// and keep numeric money as strings so nothing is rounded by floats.
types.setTypeParser(20, (v) => Number(v));

function createPool(connectionString = config.databaseUrl) {
  return new Pool({ connectionString, max: 10 });
}

// Run fn(client) inside a transaction.
async function tx(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { createPool, tx };
