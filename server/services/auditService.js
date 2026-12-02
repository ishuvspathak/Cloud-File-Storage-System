const { getDb } = require('../db/connection');
const { generateId } = require('../utils/crypto');

function recordAuditLog({ userId = null, action, resourceType, resourceId = null, metadata = {}, ipAddress = '' }) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO audit_logs (id, user_id, action, resource_type, resource_id, metadata_json, ip_address, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    generateId(),
    userId,
    action,
    resourceType,
    resourceId,
    JSON.stringify(metadata || {}),
    ipAddress || '',
    new Date().toISOString()
  );
}

function listAuditLogs(userId, limit = 25) {
  const db = getDb();
  const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 25, 1), 100);
  const rows = db.prepare(`
    SELECT id, action, resource_type, resource_id, metadata_json, ip_address, created_at
    FROM audit_logs
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(userId, safeLimit);

  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    metadata: safeParseJson(row.metadata_json),
    ipAddress: row.ip_address,
    createdAt: row.created_at
  }));
}

function safeParseJson(raw) {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

module.exports = {
  recordAuditLog,
  listAuditLogs
};
