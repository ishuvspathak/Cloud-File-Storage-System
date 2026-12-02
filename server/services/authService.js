const config = require('../config/env');
const { getDb } = require('../db/connection');
const { getStorageProvider } = require('../storage');
const {
  hashSecret,
  verifySecret,
  generateToken,
  hashToken,
  generateId
} = require('../utils/crypto');
const {
  ValidationError,
  AuthError,
  ConflictError,
  NotFoundError
} = require('../utils/errors');
const { recordAuditLog } = require('./auditService');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sanitizeUser(userRow) {
  if (!userRow) return null;
  return {
    id: userRow.id,
    name: userRow.name,
    email: userRow.email,
    role: userRow.role,
    quotaBytes: userRow.quota_bytes,
    storageUsedBytes: userRow.storage_used_bytes,
    bio: userRow.bio || '',
    createdAt: userRow.created_at,
    updatedAt: userRow.updated_at
  };
}

function validatePasswordPolicy(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    throw new ValidationError('Password must be between 8 and 128 characters.');
  }
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  if (!hasUpper || !hasLower || !hasDigit) {
    throw new ValidationError('Password must include at least one uppercase letter, one lowercase letter, and one number.');
  }
}

function validateEmail(email) {
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim()) || email.trim().length > 254) {
    throw new ValidationError('Please provide a valid email address.');
  }
  return email.trim().toLowerCase();
}

function validateName(name) {
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 100) {
    throw new ValidationError('Name must be between 2 and 100 characters.');
  }
  return name.trim();
}

function createSessionRecord(db, userId, { ipAddress = '', userAgent = '' } = {}) {
  const sessionId = generateId();
  const rawToken = generateToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.sessionTtlHours * 3600 * 1000);

  db.prepare(`
    INSERT INTO sessions (id, user_id, token_hash, user_agent, ip_address, expires_at, last_active_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sessionId,
    userId,
    tokenHash,
    String(userAgent || '').slice(0, 300),
    String(ipAddress || '').slice(0, 64),
    expiresAt.toISOString(),
    now.toISOString(),
    now.toISOString()
  );

  return {
    sessionId,
    token: rawToken,
    expiresAt: expiresAt.toISOString()
  };
}

function register({ name, email, password, bio = '', ipAddress = '', userAgent = '' }) {
  const db = getDb();
  const cleanName = validateName(name);
  const cleanEmail = validateEmail(email);
  validatePasswordPolicy(password);
  const cleanBio = typeof bio === 'string' ? bio.trim().slice(0, 500) : '';

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
  if (existing) {
    throw new ConflictError('An account with this email already exists.');
  }

  const userCountRow = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  const assignedRole = userCountRow.count === 0 ? 'admin' : 'user';
  const now = new Date().toISOString();
  const userId = generateId();
  const passwordHash = hashSecret(password);

  db.exec('BEGIN;');
  let session;
  try {
    db.prepare(`
      INSERT INTO users (id, name, email, password_hash, role, quota_bytes, storage_used_bytes, bio, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      userId,
      cleanName,
      cleanEmail,
      passwordHash,
      assignedRole,
      config.defaultUserQuotaBytes,
      cleanBio,
      now,
      now
    );

    session = createSessionRecord(db, userId, { ipAddress, userAgent });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  recordAuditLog({
    userId,
    action: 'user.register',
    resourceType: 'user',
    resourceId: userId,
    metadata: { role: assignedRole },
    ipAddress
  });

  return {
    user: sanitizeUser(user),
    token: session.token,
    sessionId: session.sessionId,
    expiresAt: session.expiresAt
  };
}

function login({ email, password, ipAddress = '', userAgent = '' }) {
  const db = getDb();
  const cleanEmail = validateEmail(email);
  if (typeof password !== 'string' || !password) {
    throw new ValidationError('Password is required.');
  }

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
  if (!user || !verifySecret(password, user.password_hash)) {
    throw new AuthError('Invalid email or password.');
  }

  const session = createSessionRecord(db, user.id, { ipAddress, userAgent });
  recordAuditLog({
    userId: user.id,
    action: 'user.login',
    resourceType: 'session',
    resourceId: session.sessionId,
    ipAddress
  });

  return {
    user: sanitizeUser(user),
    token: session.token,
    sessionId: session.sessionId,
    expiresAt: session.expiresAt
  };
}

function verifySessionToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const db = getDb();
  const tokenHash = hashToken(rawToken);
  const nowIso = new Date().toISOString();

  const row = db.prepare(`
    SELECT
      s.id AS session_id,
      s.expires_at AS session_expires_at,
      s.revoked_at AS session_revoked_at,
      u.*
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash);

  if (!row || row.session_revoked_at || row.session_expires_at <= nowIso) {
    return null;
  }

  db.prepare('UPDATE sessions SET last_active_at = ? WHERE id = ?').run(nowIso, row.session_id);

  return {
    sessionId: row.session_id,
    user: sanitizeUser(row)
  };
}

function logout(sessionId, userId, ipAddress = '') {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?').run(now, sessionId, userId);
  recordAuditLog({
    userId,
    action: 'user.logout',
    resourceType: 'session',
    resourceId: sessionId,
    ipAddress
  });
}

function listSessions(userId, currentSessionId) {
  const db = getDb();
  const now = new Date().toISOString();
  const rows = db.prepare(`
    SELECT id, user_agent, ip_address, expires_at, last_active_at, created_at
    FROM sessions
    WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?
    ORDER BY last_active_at DESC
  `).all(userId, now);

  return rows.map((row) => ({
    id: row.id,
    userAgent: row.user_agent,
    ipAddress: row.ip_address,
    expiresAt: row.expires_at,
    lastActiveAt: row.last_active_at,
    createdAt: row.created_at,
    isCurrent: row.id === currentSessionId
  }));
}

function revokeSession(userId, targetSessionId, ipAddress = '') {
  const db = getDb();
  const now = new Date().toISOString();
  const res = db.prepare(`
    UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL
  `).run(now, targetSessionId, userId);

  if (res.changes === 0) {
    throw new NotFoundError('Active session not found.');
  }

  recordAuditLog({
    userId,
    action: 'session.revoke',
    resourceType: 'session',
    resourceId: targetSessionId,
    ipAddress
  });
}

function updateProfile(userId, { name, bio }, ipAddress = '') {
  const db = getDb();
  const cleanName = name !== undefined ? validateName(name) : undefined;
  const cleanBio = bio !== undefined ? String(bio).trim().slice(0, 500) : undefined;

  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!existing) throw new NotFoundError('User not found.');

  const nextName = cleanName !== undefined ? cleanName : existing.name;
  const nextBio = cleanBio !== undefined ? cleanBio : existing.bio;
  const now = new Date().toISOString();

  db.prepare('UPDATE users SET name = ?, bio = ?, updated_at = ? WHERE id = ?').run(
    nextName,
    nextBio,
    now,
    userId
  );

  recordAuditLog({
    userId,
    action: 'user.profile_update',
    resourceType: 'user',
    resourceId: userId,
    ipAddress
  });

  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  return sanitizeUser(updated);
}

function changePassword(userId, currentSessionId, { currentPassword, newPassword }, ipAddress = '') {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) throw new NotFoundError('User not found.');

  if (!verifySecret(currentPassword, user.password_hash)) {
    throw new AuthError('Current password is incorrect.');
  }

  validatePasswordPolicy(newPassword);
  const newHash = hashSecret(newPassword);
  const now = new Date().toISOString();

  db.exec('BEGIN;');
  try {
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(newHash, now, userId);
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL')
      .run(now, userId, currentSessionId || '');
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  recordAuditLog({
    userId,
    action: 'user.password_change',
    resourceType: 'user',
    resourceId: userId,
    ipAddress
  });
}

function requestPasswordReset(email, ipAddress = '') {
  const db = getDb();
  const cleanEmail = validateEmail(email);
  const user = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);

  // Uniform response prevents email enumeration
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  if (!user) {
    return {
      message: 'If an account matches that email, a password recovery token has been generated.',
      expiresAt
    };
  }

  const rawToken = generateToken(24);
  const tokenHash = hashToken(rawToken);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO password_resets (id, user_id, token_hash, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(generateId(), user.id, tokenHash, expiresAt, now);

  recordAuditLog({
    userId: user.id,
    action: 'user.password_reset_request',
    resourceType: 'user',
    resourceId: user.id,
    ipAddress
  });

  const response = {
    message: 'If an account matches that email, a password recovery token has been generated.',
    expiresAt
  };

  // Expose token only in non-production environments where no SMTP server is configured
  if (!config.isProduction) {
    response.recoveryToken = rawToken;
  }

  return response;
}

function resetPasswordWithToken({ token, newPassword }, ipAddress = '') {
  if (!token || typeof token !== 'string') {
    throw new ValidationError('Recovery token is required.');
  }
  validatePasswordPolicy(newPassword);

  const db = getDb();
  const tokenHash = hashToken(token.trim());
  const now = new Date().toISOString();

  const row = db.prepare(`
    SELECT * FROM password_resets
    WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
  `).get(tokenHash, now);

  if (!row) {
    throw new ValidationError('Invalid or expired password recovery token.');
  }

  const newHash = hashSecret(newPassword);
  db.exec('BEGIN;');
  try {
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(newHash, now, row.user_id);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(now, row.id);
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(now, row.user_id);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  recordAuditLog({
    userId: row.user_id,
    action: 'user.password_reset_complete',
    resourceType: 'user',
    resourceId: row.user_id,
    ipAddress
  });
}

async function deleteAccount(userId, password, ipAddress = '') {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user) throw new NotFoundError('User not found.');
  if (!verifySecret(password, user.password_hash)) {
    throw new AuthError('Password confirmation failed.');
  }

  const versions = db.prepare(`
    SELECT storage_driver, storage_key FROM file_versions WHERE user_id = ?
  `).all(userId);

  for (const v of versions) {
    try {
      const provider = getStorageProvider(v.storage_driver);
      await provider.deleteObject(v.storage_key);
    } catch {
      // Best-effort physical object cleanup before deleting account rows
    }
  }

  recordAuditLog({
    userId: null,
    action: 'user.account_deleted',
    resourceType: 'user',
    resourceId: userId,
    ipAddress
  });

  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}

module.exports = {
  sanitizeUser,
  validatePasswordPolicy,
  register,
  login,
  verifySessionToken,
  logout,
  listSessions,
  revokeSession,
  updateProfile,
  changePassword,
  requestPasswordReset,
  resetPasswordWithToken,
  deleteAccount
};
