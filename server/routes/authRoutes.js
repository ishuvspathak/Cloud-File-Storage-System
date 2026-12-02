const express = require('express');
const authService = require('../services/authService');
const { requireAuth, setSessionCookie, clearSessionCookie } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');

const router = express.Router();

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || '';
}

router.post('/register', authLimiter, (req, res, next) => {
  try {
    const { name, email, password, bio } = req.body || {};
    const result = authService.register({
      name,
      email,
      password,
      bio,
      ipAddress: getClientIp(req),
      userAgent: req.headers['user-agent'] || ''
    });

    setSessionCookie(res, result.token, result.expiresAt);
    res.status(201).json({
      user: result.user,
      token: result.token,
      sessionId: result.sessionId,
      expiresAt: result.expiresAt
    });
  } catch (err) {
    next(err);
  }
});

router.post('/login', authLimiter, (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const result = authService.login({
      email,
      password,
      ipAddress: getClientIp(req),
      userAgent: req.headers['user-agent'] || ''
    });

    setSessionCookie(res, result.token, result.expiresAt);
    res.json({
      user: result.user,
      token: result.token,
      sessionId: result.sessionId,
      expiresAt: result.expiresAt
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', requireAuth, (req, res, next) => {
  try {
    authService.logout(req.sessionId, req.user.id, getClientIp(req));
    clearSessionCookie(res);
    res.json({ message: 'Logged out successfully.' });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user, sessionId: req.sessionId });
});

router.patch('/profile', requireAuth, (req, res, next) => {
  try {
    const { name, bio } = req.body || {};
    const updated = authService.updateProfile(req.user.id, { name, bio }, getClientIp(req));
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', requireAuth, (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    authService.changePassword(
      req.user.id,
      req.sessionId,
      { currentPassword, newPassword },
      getClientIp(req)
    );
    res.json({ message: 'Password updated and other active sessions revoked.' });
  } catch (err) {
    next(err);
  }
});

router.post('/forgot-password', authLimiter, (req, res, next) => {
  try {
    const { email } = req.body || {};
    const result = authService.requestPasswordReset(email, getClientIp(req));
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', authLimiter, (req, res, next) => {
  try {
    const { token, newPassword } = req.body || {};
    authService.resetPasswordWithToken({ token, newPassword }, getClientIp(req));
    res.json({ message: 'Password has been reset. You can now sign in.' });
  } catch (err) {
    next(err);
  }
});

router.get('/sessions', requireAuth, (req, res, next) => {
  try {
    const sessions = authService.listSessions(req.user.id, req.sessionId);
    res.json({ sessions });
  } catch (err) {
    next(err);
  }
});

router.delete('/sessions/:sessionId', requireAuth, (req, res, next) => {
  try {
    authService.revokeSession(req.user.id, req.params.sessionId, getClientIp(req));
    if (req.params.sessionId === req.sessionId) {
      clearSessionCookie(res);
    }
    res.json({ message: 'Session revoked.' });
  } catch (err) {
    next(err);
  }
});

router.delete('/account', requireAuth, async (req, res, next) => {
  try {
    const { password } = req.body || {};
    await authService.deleteAccount(req.user.id, password, getClientIp(req));
    clearSessionCookie(res);
    res.json({ message: 'Account and all stored files permanently deleted.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
