const config = require('../config/env');
const StorageProvider = require('./StorageProvider');
const LocalStorageProvider = require('./LocalStorageProvider');
const SupabaseStorageProvider = require('./SupabaseStorageProvider');

const providersCache = new Map();

function createStorageProvider(driver = config.storageDriver, customConfig = {}) {
  const normalized = (driver || 'local').toLowerCase();
  if (normalized === 'supabase') {
    const supa = customConfig.supabase || config.supabase;
    return new SupabaseStorageProvider(supa);
  }
  return new LocalStorageProvider(customConfig.localRoot || config.storageLocalRoot);
}

function getStorageProvider(driver = config.storageDriver) {
  const normalized = (driver || 'local').toLowerCase();
  if (!providersCache.has(normalized)) {
    providersCache.set(normalized, createStorageProvider(normalized));
  }
  return providersCache.get(normalized);
}

function resetStorageProviders() {
  providersCache.clear();
}

module.exports = {
  StorageProvider,
  LocalStorageProvider,
  SupabaseStorageProvider,
  createStorageProvider,
  getStorageProvider,
  resetStorageProviders
};
