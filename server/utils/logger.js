const config = require('../config/env');

const LEVELS = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3
};

const currentLevel = LEVELS[config.logLevel] ?? LEVELS.info;

function formatLog(level, message, meta = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level: level.toUpperCase(),
    message,
    ...meta
  };
  return JSON.stringify(entry);
}

const logger = {
  error(message, meta) {
    if (currentLevel >= LEVELS.error) {
      console.error(formatLog('error', message, meta));
    }
  },
  warn(message, meta) {
    if (currentLevel >= LEVELS.warn) {
      console.warn(formatLog('warn', message, meta));
    }
  },
  info(message, meta) {
    if (currentLevel >= LEVELS.info) {
      console.log(formatLog('info', message, meta));
    }
  },
  debug(message, meta) {
    if (currentLevel >= LEVELS.debug) {
      console.log(formatLog('debug', message, meta));
    }
  }
};

module.exports = logger;
