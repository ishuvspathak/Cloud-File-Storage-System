const express = require('express');
const analyticsService = require('../services/analyticsService');
const { recordAuditLog } = require('../services/auditService');
const { getDb } = require('../db/connection');
const { sanitizeUser } = require('../services/authService');
const { requireAuth, requireRole } = require('../middleware/auth');
const { ValidationError, NotFoundError } = require('../utils/errors');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res, next) => {
  try {
    const analytics = analyticsService.getUserAnalytics(req.user.id);
    res.json(analytics);
  } catch (err) {
    next(err);
  }
});

router.get('/admin/overview', requireRole('admin'), (req, res, next) => {
  try {
    const db = getDb();
    const system = analyticsService.getSystemAnalytics();
    const users = db.prepare('SELECT * FROM users ORDER BY created_at DESC').all().map(sanitizeUser);
    res.json({ system, users });
  } catch (err) {
    next(err);
  }
});

router.patch('/admin/users/:id/quota', requireRole('admin'), (req, res, next) => {
  try {
    const { quotaBytes, role } = req.body || {};
    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    if (!user) throw new NotFoundError('User not found.');

    let nextQuota = user.quota_bytes;
    if (quotaBytes !== undefined) {
      if (typeof quotaBytes !== 'number' || !Number.isInteger(quotaBytes) || quotaBytes < 0) {
        throw new ValidationError('quotaBytes must be a valid non-negative integer.');
      }
      nextQuota = quotaBytes;
    }

    const nextRole = role !== undefined ? role : user.role;
    if (!['user', 'admin'].includes(nextRole)) {
      throw new ValidationError('Role must be "user" or "admin".');
    }

    db.prepare('UPDATE users SET quota_bytes = ?, role = ?, updated_at = ? WHERE id = ?')
      .run(nextQuota, nextRole, new Date().toISOString(), req.params.id);

    recordAuditLog({
      userId: req.user.id,
      action: 'admin.user_update',
      resourceType: 'user',
      resourceId: req.params.id,
      metadata: {
        previousQuotaBytes: user.quota_bytes,
        nextQuotaBytes: nextQuota,
        previousRole: user.role,
        nextRole
      },
      ipAddress: req.ip
    });

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
