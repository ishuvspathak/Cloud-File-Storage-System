const rateLimit = require('express-rate-limit');
const config = require('../config/env');

function buildLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max: config.isTest && process.env.ENABLE_TEST_RATE_LIMIT !== 'true' ? 10000 : max,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message
      }
    }
  });
}

const apiLimiter = buildLimiter({
  windowMs: config.rateLimitWindowMs,
  max: config.rateLimitMaxRequests,
  message: 'Too many requests. Please slow down and try again shortly.'
});

const authLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: config.authRateLimitMax,
  message: 'Too many authentication attempts. Please wait 15 minutes before retrying.'
});

const sharePublicLimiter = buildLimiter({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: 'Too many public share link attempts. Please try again later.'
});

module.exports = {
  apiLimiter,
  authLimiter,
  sharePublicLimiter
};
