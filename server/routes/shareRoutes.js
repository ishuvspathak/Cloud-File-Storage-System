const express = require('express');
const path = require('node:path');
const shareService = require('../services/shareService');
const { getStorageProvider } = require('../storage');
const { requireAuth } = require('../middleware/auth');
const { sharePublicLimiter } = require('../middleware/rateLimiter');
const { FORCE_ATTACHMENT_EXTENSIONS } = require('../utils/fileValidation');
const { buildContentDisposition } = require('../utils/pathSecurity');

const router = express.Router();

// Public share resolution endpoints (rate-limited, no user auth required)
router.get('/public/:token', sharePublicLimiter, (req, res, next) => {
  try {
    const metadata = shareService.getPublicShareMetadata(req.params.token);
    res.json({ share: metadata });
  } catch (err) {
    next(err);
  }
});

async function streamPublicShare(req, res, next, password, mode) {
  try {
    const row = shareService.authorizePublicShareAccess({
      token: req.params.token,
      password,
      mode
    });

    const provider = getStorageProvider(row.file_storage_driver);
    const stream = await provider.getObjectStream(row.file_storage_key);

    const ext = path.extname(row.file_name).toLowerCase();
    const wantsInline = mode === 'preview' && !FORCE_ATTACHMENT_EXTENSIONS.has(ext);
    const disposition = wantsInline ? 'inline' : 'attachment';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', row.file_mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(row.file_size_bytes));
    res.setHeader('Content-Disposition', buildContentDisposition(disposition, row.file_name));
    res.setHeader('Cache-Control', 'private, no-store');

    stream.on('error', (err) => next(err));
    stream.pipe(res);
  } catch (err) {
    next(err);
  }
}

router.get('/public/:token/content', sharePublicLimiter, (req, res, next) => {
  const mode = req.query.mode === 'preview' ? 'preview' : 'download';
  const password = req.headers['x-share-password'] || '';
  return streamPublicShare(req, res, next, password, mode);
});

router.post('/public/:token/content', sharePublicLimiter, (req, res, next) => {
  const mode = req.body?.mode === 'preview' ? 'preview' : 'download';
  const password = req.body?.password || req.headers['x-share-password'] || '';
  return streamPublicShare(req, res, next, password, mode);
});

// Authenticated share management endpoints
router.use(requireAuth);

router.get('/', (req, res, next) => {
  try {
    const shares = shareService.listUserShares(req.user.id);
    res.json({ shares });
  } catch (err) {
    next(err);
  }
});

router.post('/', (req, res, next) => {
  try {
    const { fileId, permission, password, expiresInHours, maxAccessCount } = req.body || {};
    const share = shareService.createShareLink({
      userId: req.user.id,
      fileId,
      permission,
      password,
      expiresInHours,
      maxAccessCount,
      ipAddress: req.ip
    });
    res.status(201).json({ share });
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', (req, res, next) => {
  try {
    const { permission } = req.body || {};
    const share = shareService.updateSharePermission(req.user.id, req.params.id, permission, req.ip);
    res.json({ share });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', (req, res, next) => {
  try {
    shareService.revokeShareLink(req.user.id, req.params.id, req.ip);
    res.json({ message: 'Share link revoked.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
