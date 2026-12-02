const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const ROOT_DIR = path.resolve(__dirname, '../..');

function parseIntEnv(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseListEnv(value, fallback = []) {
  if (!value || !value.trim()) return fallback;
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

let sessionSecret = process.env.SESSION_SECRET || '';
if (!sessionSecret) {
  if (isProduction) {
    throw new Error('SESSION_SECRET environment variable must be set in production.');
  }
  // Ephemeral secret for local development/testing when SESSION_SECRET is omitted
  sessionSecret = crypto.randomBytes(32).toString('hex');
}

const config = {
  nodeEnv,
  isProduction,
  isTest,
  port: parseIntEnv(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  rootDir: ROOT_DIR,

  // Database
  dbPath: process.env.DB_PATH
    ? path.resolve(ROOT_DIR, process.env.DB_PATH)
    : path.join(ROOT_DIR, 'data', 'cloud_storage.db'),

  // Storage
  storageDriver: (process.env.STORAGE_DRIVER || 'local').toLowerCase(),
  storageLocalRoot: process.env.STORAGE_LOCAL_PATH
    ? path.resolve(ROOT_DIR, process.env.STORAGE_LOCAL_PATH)
    : path.join(ROOT_DIR, 'storage'),
  tempUploadDir: process.env.TEMP_UPLOAD_DIR
    ? path.resolve(ROOT_DIR, process.env.TEMP_UPLOAD_DIR)
    : path.join(ROOT_DIR, 'storage', '.tmp'),

  // Limits & Quotas
  maxFileSizeBytes: parseIntEnv(process.env.MAX_FILE_SIZE_MB, 50) * 1024 * 1024,
  chunkSizeBytes: parseIntEnv(process.env.CHUNK_SIZE_MB, 5) * 1024 * 1024,
  defaultUserQuotaBytes: parseIntEnv(process.env.DEFAULT_QUOTA_MB, 500) * 1024 * 1024,

  // Security & Auth
  sessionSecret,
  sessionTtlHours: parseIntEnv(process.env.SESSION_TTL_HOURS, 24 * 7),
  cookieName: process.env.SESSION_COOKIE_NAME || 'cfss_session',
  corsOrigins: parseListEnv(process.env.CORS_ORIGINS, ['http://localhost:3000', 'http://127.0.0.1:3000']),
  rateLimitWindowMs: parseIntEnv(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
  rateLimitMaxRequests: parseIntEnv(process.env.RATE_LIMIT_MAX, 300),
  authRateLimitMax: parseIntEnv(process.env.AUTH_RATE_LIMIT_MAX, 20),

  // Optional Supabase Storage Adapter (server-side only; never exposed to client)
  supabase: {
    url: process.env.SUPABASE_URL || '',
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '',
    bucket: process.env.SUPABASE_BUCKET || 'file-uploads'
  },

  // Logging
  logLevel: (process.env.LOG_LEVEL || (isTest ? 'error' : 'info')).toLowerCase()
};

module.exports = config;
