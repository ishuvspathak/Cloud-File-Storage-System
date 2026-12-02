const { getDb } = require('../db/connection');
const { listAuditLogs } = require('./auditService');
const { findDuplicates } = require('./fileService');

function getUserAnalytics(userId) {
  const db = getDb();
  const user = db.prepare('SELECT quota_bytes, storage_used_bytes FROM users WHERE id = ?').get(userId);
  const quotaBytes = user ? user.quota_bytes : 0;
  const usedBytes = user ? user.storage_used_bytes : 0;
  const remainingBytes = Math.max(0, quotaBytes - usedBytes);
  const usagePercent = quotaBytes > 0 ? Number(((usedBytes / quotaBytes) * 100).toFixed(2)) : 0;

  const fileCounts = db.prepare(`
    SELECT
      SUM(CASE WHEN is_trashed = 0 THEN 1 ELSE 0 END) AS active_files,
      SUM(CASE WHEN is_trashed = 1 THEN 1 ELSE 0 END) AS trashed_files,
      COALESCE(SUM(CASE WHEN is_trashed = 0 THEN size_bytes ELSE 0 END), 0) AS active_head_bytes
    FROM files
    WHERE user_id = ?
  `).get(userId);

  const folderCounts = db.prepare(`
    SELECT COUNT(*) AS active_folders FROM folders WHERE user_id = ? AND is_trashed = 0
  `).get(userId);

  const activeShares = db.prepare(`
    SELECT COUNT(*) AS count FROM share_links s
    JOIN files f ON f.id = s.file_id
    WHERE s.user_id = ? AND s.revoked_at IS NULL AND f.is_trashed = 0
      AND (s.expires_at IS NULL OR s.expires_at > ?)
  `).get(userId, new Date().toISOString());

  const byCategory = db.prepare(`
    SELECT category, COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS total_bytes
    FROM files
    WHERE user_id = ? AND is_trashed = 0
    GROUP BY category
    ORDER BY total_bytes DESC
  `).all(userId);

  const duplicates = findDuplicates(userId);
  const duplicateWastedBytes = duplicates.reduce((sum, g) => sum + g.wastedBytes, 0);

  return {
    quota: {
      quotaBytes,
      usedBytes,
      remainingBytes,
      usagePercent
    },
    counts: {
      activeFiles: fileCounts.active_files || 0,
      trashedFiles: fileCounts.trashed_files || 0,
      activeFolders: folderCounts.active_folders || 0,
      activeShares: activeShares.count || 0,
      duplicateGroups: duplicates.length,
      duplicateWastedBytes
    },
    breakdownByCategory: byCategory.map((row) => ({
      category: row.category,
      count: row.count,
      totalBytes: row.total_bytes
    })),
    recentActivity: listAuditLogs(userId, 12)
  };
}

function getSystemAnalytics() {
  const db = getDb();
  const users = db.prepare('SELECT COUNT(*) AS total_users, COALESCE(SUM(storage_used_bytes), 0) AS total_used_bytes FROM users').get();
  const files = db.prepare('SELECT COUNT(*) AS total_files FROM files WHERE is_trashed = 0').get();
  const shares = db.prepare('SELECT COUNT(*) AS total_shares FROM share_links WHERE revoked_at IS NULL').get();

  return {
    totalUsers: users.total_users,
    totalUsedBytes: users.total_used_bytes,
    totalFiles: files.total_files,
    totalActiveShares: shares.total_shares
  };
}

module.exports = {
  getUserAnalytics,
  getSystemAnalytics
};
