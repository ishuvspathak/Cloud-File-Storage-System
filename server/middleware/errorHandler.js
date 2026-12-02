const multer = require('multer');
const config = require('../config/env');
const logger = require('../utils/logger');
const { AppError } = require('../utils/errors');

function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found.`
    }
  });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof multer.MulterError) {
    let message = 'File upload error.';
    let status = 400;
    if (err.code === 'LIMIT_FILE_SIZE') {
      status = 413;
      message = `File exceeds maximum allowed size (${Math.round(config.maxFileSizeBytes / (1024 * 1024))} MB).`;
    } else if (err.code === 'LIMIT_FILE_COUNT') {
      message = 'Too many files uploaded in a single request.';
    }
    return res.status(status).json({
      error: { code: err.code || 'UPLOAD_ERROR', message }
    });
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {})
      }
    });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.'
      }
    });
  }

  logger.error('Unhandled server error', {
    path: req.originalUrl,
    method: req.method,
    error: err ? err.message : 'Unknown error',
    stack: config.isProduction ? undefined : err?.stack
  });

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: config.isProduction ? 'An unexpected internal error occurred.' : (err?.message || 'Internal Server Error')
    }
  });
}

module.exports = {
  notFoundHandler,
  errorHandler
};
