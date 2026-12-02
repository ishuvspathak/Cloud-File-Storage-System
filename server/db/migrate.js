const { runMigrations } = require('./migrations');
const { closeDb } = require('./connection');
const logger = require('../utils/logger');

try {
  runMigrations();
  logger.info('Database migrations completed successfully.');
} finally {
  closeDb();
}
