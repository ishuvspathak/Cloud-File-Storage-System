const config = require('./config/env');
const logger = require('./utils/logger');
const { createApp } = require('./app');
const { closeDb } = require('./db/connection');

const app = createApp();

const server = app.listen(config.port, config.host, () => {
  logger.info('Cloud File Storage System server listening', {
    url: `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`,
    env: config.nodeEnv,
    storageDriver: config.storageDriver
  });
});

function shutdown(signal) {
  logger.info('Graceful shutdown initiated', { signal });
  server.close(() => {
    closeDb();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
