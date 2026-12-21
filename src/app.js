'use strict';
const path = require('node:path');
const express = require('express');
const { buildApi } = require('./api');

function buildApp(pool) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', buildApi(pool));
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: 0 }));
  return app;
}

module.exports = { buildApp };
