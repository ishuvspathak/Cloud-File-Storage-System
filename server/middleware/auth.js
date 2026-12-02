const config = require('../config/env');
const { verifySessionToken } = require('../services/authService');
const { AuthError, ForbiddenError } = require('../utils/errors');

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function extractSessionToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return { token: authHeader.slice(7).trim(), source: 'bearer' };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[config.cookieName]) {
    return { token: cookies[config.cookieName], source: 'cookie' };
  }
  return { token: null, source: null };
}

function isMutatingMethod(method) {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method).toUpperCase());
}

/**
 * Verify CSRF custom-header / same-origin guarantee when cookie auth is used on mutating routes.
 */
function checkCookieCsrf(req) {
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith && requestedWith.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host || config.corsOrigins.includes(origin)) {
        return true;
      }
    } catch {
      return false;
    }
  }
  // Allow same-host tools only when neither cross-site origin nor missing XMLHttpRequest in non-browser tests
  return !origin && Boolean(requestedWith);
}

function requireAuth(req, res, next) {
  const { token, source } = extractSessionToken(req);
  if (!token) {
    return next(new AuthError('Authentication required. Please sign in.'));
  }

  if (source === 'cookie' && isMutatingMethod(req.method) && !checkCookieCsrf(req)) {
    return next(new ForbiddenError('CSRF verification failed. Include X-Requested-With header.'));
  }

  const verified = verifySessionToken(token);
  if (!verified) {
    return next(new AuthError('Session expired or invalid. Please sign in again.'));
  }

  req.user = verified.user;
  req.sessionId = verified.sessionId;
  return next();
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AuthError('Authentication required.'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new ForbiddenError('Insufficient role permissions.'));
    }
    return next();
  };
}

function setSessionCookie(res, token, expiresAtIso) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    expires: new Date(expiresAtIso),
    path: '/'
  });
}

function clearSessionCookie(res) {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.isProduction,
    path: '/'
  });
}

module.exports = {
  parseCookies,
  extractSessionToken,
  requireAuth,
  requireRole,
  setSessionCookie,
  clearSessionCookie
};
