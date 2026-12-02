const multer = require('multer');
const config = require('../config/env');

const fileUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxFileSizeBytes,
    files: 20
  }
});

const chunkUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 1
  }
});

module.exports = {
  fileUploadMiddleware,
  chunkUploadMiddleware
};
