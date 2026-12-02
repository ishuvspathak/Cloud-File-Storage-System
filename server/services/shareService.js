const { getDb } = require('../db/connection');
const { generateId, generateToken, hashSecret, verifySecret } = require('../utils/crypto');
const { ValidationError, AuthError, ForbiddenError, NotFoundError } = require('../utils/errors');
const { getFileOwned } = require('./fileService');
const { recordAuditLog } = require('./auditService');

function computeShareStatus(row) {
  if (row.revoked_at) return 'revoked';
  if (row.expires_at && row.expires_at <= new Date().toISOString()) return 'expired';
  if (row.max_access_count && row.access_count >= row.max_access_count) return 'limit_reached';
  return 'active';
}

function formatShare(row, file = null) {
  return {
    id: row.id,
    fileId: row.file_id,
    fileName: file ? file.name : row.file_name,
    fileSizeBytes: file ? file.size_bytes : row.file_size_bytes,
    token: row.token,
    permission: row.permission,
    hasPassword: Boolean(row.password_hash),
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    maxAccessCount: row.max_access_count,
    accessCount: row.access_count,
    lastAccessedAt: row.last_accessed_at,
    status: computeShareStatus(row),
    createdAt: row.created_at
  };
}

function createShareLink({
  userId,
  fileId,
  permission = 'download',
  password = null,
  expiresInHours = null,
  maxAccessCount = null,
  ipAddress = ''
}) {
  const db = getDb();
  const file = getFileOwned(userId, fileId);

  if (!['view', 'download'].includes(permission)) {
    throw new ValidationError('Permission must be "view" (read-only preview) or "download".');
  }

  let expiresAt = null;
  if (expiresInHours !== null && expiresInHours !== undefined && expiresInHours !== '') {
    const hours = Number(expiresInHours);
    if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 365) {
      throw new ValidationError('Expiration hours must be between 1 and 8760.');
    }
    expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString();
  }

  let parsedMaxAccess = null;
  if (maxAccessCount !== null && maxAccessCount !== undefined && maxAccessCount !== '') {
    parsedMaxAccess = Number.parseInt(maxAccessCount, 10);
    if (!Number.isInteger(parsedMaxAccess) || parsedMaxAccess <= 0 || parsedMaxAccess > 100000) {
      throw new ValidationError('Max access count must be a positive integer.');
    }
  }

  let passwordHash = null;
  if (password && typeof password === 'string' && password.trim().length > 0) {
    if (password.trim().length < 4) {
      throw new ValidationError('Share password must be at least 4 characters.');
    }
    passwordHash = hashSecret(password.trim());
  }

  const shareId = generateId();
  const token = generateToken(24);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO share_links (
      id, file_id, user_id, token, permission, password_hash, expires_at, max_access_count, access_count, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(shareId, fileId, userId, token, permission, passwordHash, expiresAt, parsedMaxAccess, now);

  recordAuditLog({
    userId,
    action: 'share.create',
    resourceType: 'share_link',
    resourceId: shareId,
    metadata: { fileId, permission, hasPassword: Boolean(passwordHash), expiresAt },
    ipAddress
  });

  const created = db.prepare('SELECT * FROM share_links WHERE id = ?').get(shareId);
  return formatShare(created, file);
}

function listUserShares(userId) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT s.*, f.name AS file_name, f.size_bytes AS file_size_bytes
    FROM share_links s
    JOIN files f ON f.id = s.file_id
    WHERE s.user_id = ? AND f.is_trashed = 0
    ORDER BY s.created_at DESC
  `).all(userId);

  return rows.map((row) => formatShare(row));
}

function revokeShareLink(userId, shareId, ipAddress = '') {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db.prepare(`
    UPDATE share_links SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL
  `).run(now, shareId, userId);

  if (res.changes === 0) {
    throw new NotFoundError('Active share link not found.');
  }

  recordAuditLog({
    userId,
    action: 'share.revoke',
    resourceType: 'share_link',
    resourceId: shareId,
    ipAddress
  });
}

function updateSharePermission(userId, shareId, permission, ipAddress = '') {
  if (!['view', 'download'].includes(permission)) {
    throw new ValidationError('Permission must be "view" or "download".');
  }
  const db = getDb();
  const res = db.prepare(`
    UPDATE share_links SET permission = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL
  `).run(permission, shareId, userId);

  if (res.changes === 0) {
    throw new NotFoundError('Active share link not found.');
  }

  recordAuditLog({
    userId,
    action: 'share.update_permission',
    resourceType: 'share_link',
    resourceId: shareId,
    metadata: { permission },
    ipAddress
  });

  const row = db.prepare(`
    SELECT s.*, f.name AS file_name, f.size_bytes AS file_size_bytes
    FROM share_links s JOIN files f ON f.id = s.file_id
    WHERE s.id = ?
  `).get(shareId);
  return formatShare(row);
}

function lookupActiveShare(token) {
  const db = getDb();
  const row = db.prepare(`
    SELECT
      s.*,
      f.name AS file_name,
      f.mime_type AS file_mime_type,
      f.category AS file_category,
      f.extension AS file_extension,
      f.size_bytes AS file_size_bytes,
      f.storage_driver AS file_storage_driver,
      f.storage_key AS file_storage_key,
      f.is_trashed AS file_is_trashed
    FROM share_links s
    JOIN files f ON f.id = s.file_id
    WHERE s.token = ?
  `).get(token);

  if (!row || row.file_is_trashed) {
    throw new NotFoundError('Shared link does not exist or the file was removed.');
  }
  if (row.revoked_at) {
    throw new ForbiddenError('This sharing link has been revoked.');
  }
  if (row.expires_at && row.expires_at <= new Date().toISOString()) {
    throw new ForbiddenError('This sharing link has expired.');
  }
  if (row.max_access_count && row.access_count >= row.max_access_count) {
    throw new ForbiddenError('This sharing link has reached its maximum access limit.');
  }
  return row;
}

function getPublicShareMetadata(token) {
  const row = lookupActiveShare(token);
  return {
    fileName: row.file_name,
    mimeType: row.file_mime_type,
    category: row.file_category,
    sizeBytes: row.file_size_bytes,
    permission: row.permission,
    requiresPassword: Boolean(row.password_hash),
    expiresAt: row.expires_at,
    accessCount: row.access_count,
    maxAccessCount: row.max_access_count
  };
}

function authorizePublicShareAccess({ token, password = '', mode = 'download' }) {
  const row = lookupActiveShare(token);

  if (mode === 'download' && row.permission === 'view') {
    throw new ForbiddenError('This share link is configured for read-only preview.');
  }

  if (row.password_hash) {
    if (!password || !verifySecret(String(password), row.password_hash)) {
      throw new AuthError('Valid share password is required.');
    }
  }

  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE share_links
    SET access_count = access_count + 1, last_accessed_at = ?
    WHERE id = ?
  `).run(now, row.id);

  return row;
}

module.exports = {
  createShareLink,
  listUserShares,
  revokeShareLink,
  updateSharePermission,
  getPublicShareMetadata,
  authorizePublicShareAccess
};
