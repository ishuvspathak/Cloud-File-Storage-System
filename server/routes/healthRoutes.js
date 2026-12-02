const express = require('express');
const config = require('../config/env');
const { getDb } = require('../db/connection');
const { getStorageProvider } = require('../storage');

const router = express.Router();

router.get('/', async (req, res) => {
  let dbOk = false;
  try {
    getDb().prepare('SELECT 1 AS ok').get();
    dbOk = true;
  } catch {
    dbOk = false;
  }

  let storageHealth = { ok: false, driver: config.storageDriver };
  try {
    storageHealth = await getStorageProvider().healthCheck();
  } catch (err) {
    storageHealth = { ok: false, driver: config.storageDriver, error: err.message };
  }

  const healthy = dbOk && storageHealth.ok;
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    database: dbOk ? 'connected' : 'error',
    storage: storageHealth,
    timestamp: new Date().toISOString()
  });
});

module.exports = router;
