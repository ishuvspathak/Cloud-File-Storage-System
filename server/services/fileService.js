const path = require('node:path');
const config = require('../config/env');
const { getDb } = require('../db/connection');
const { getStorageProvider } = require('../storage');
const { generateId, sha256Buffer } = require('../utils/crypto');
const { sanitizeDisplayName } = require('../utils/pathSecurity');
const { validateUploadedFile } = require('../utils/fileValidation');
const {
  ValidationError,
  NotFoundError,
  QuotaExceededError
} = require('../utils/errors');
const { assertFolderOwned, collectDescendantFolderIds } = require('./folderService');
const { recordAuditLog } = require('./auditService');

function formatFile(row) {
  return {
    id: row.id,
    folderId: row.folder_id,
    name: row.name,
    originalName: row.original_name,
    mimeType: row.mime_type,
    category: row.category,
    extension: row.extension,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    storageDriver: row.storage_driver,
    currentVersion: row.current_version,
    isTrashed: Boolean(row.is_trashed),
    trashedAt: row.trashed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function assertQuotaAvailable(db, userId, additionalBytes) {
  const user = db.prepare('SELECT quota_bytes, storage_used_bytes FROM users WHERE id = ?').get(userId);
  if (!user) throw new NotFoundError('User not found.');
  if (user.storage_used_bytes + additionalBytes > user.quota_bytes) {
    throw new QuotaExceededError(
      `Storage quota exceeded (${user.storage_used_bytes + additionalBytes} bytes requested, limit is ${user.quota_bytes} bytes).`
    );
  }
}

function buildStorageKey(userId, fileId, versionNumber, extension) {
  const safeExt = extension && /^\.[a-zA-Z0-9]{1,16}$/.test(extension) ? extension.toLowerCase() : '';
  return `users/${userId}/${fileId}/v${versionNumber}_${generateId()}${safeExt}`;
}

async function uploadFile({ userId, folderId = null, originalName, mimeType, buffer, ipAddress = '' }) {
  const db = getDb();
  const cleanName = sanitizeDisplayName(originalName, 'File name');
  if (folderId) {
    assertFolderOwned(db, userId, folderId);
  }

  const headBuffer = buffer.subarray(0, Math.min(buffer.length, 64));
  const validation = validateUploadedFile({
    originalName: cleanName,
    mimeType,
    size: buffer.length,
    headBuffer,
    maxFileSizeBytes: config.maxFileSizeBytes
  });

  assertQuotaAvailable(db, userId, buffer.length);

  const sha256 = sha256Buffer(buffer);
  const existingDuplicate = db.prepare(`
    SELECT id, name, folder_id FROM files
    WHERE user_id = ? AND sha256 = ? AND is_trashed = 0
    LIMIT 1
  `).get(userId, sha256);

  const fileId = generateId();
  const versionId = generateId();
  const storageKey = buildStorageKey(userId, fileId, 1, validation.extension);
  const provider = getStorageProvider();

  await provider.putObject(storageKey, buffer, { mimeType: validation.mimeType });

  const now = new Date().toISOString();
  try {
    db.exec('BEGIN;');
    assertQuotaAvailable(db, userId, buffer.length);

    db.prepare(`
      INSERT INTO files (
        id, user_id, folder_id, name, original_name, mime_type, category, extension,
        size_bytes, sha256, storage_driver, storage_key, current_version, is_trashed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
    `).run(
      fileId,
      userId,
      folderId || null,
      cleanName,
      cleanName,
      validation.mimeType,
      validation.category,
      validation.extension,
      buffer.length,
      sha256,
      provider.driverName,
      storageKey,
      now,
      now
    );

    db.prepare(`
      INSERT INTO file_versions (
        id, file_id, user_id, version_number, size_bytes, mime_type, sha256, storage_driver, storage_key, created_at
      ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `).run(
      versionId,
      fileId,
      userId,
      buffer.length,
      validation.mimeType,
      sha256,
      provider.driverName,
      storageKey,
      now
    );

    db.prepare('UPDATE users SET storage_used_bytes = storage_used_bytes + ?, updated_at = ? WHERE id = ?')
      .run(buffer.length, now, userId);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    await provider.deleteObject(storageKey).catch(() => {});
    throw err;
  }

  recordAuditLog({
    userId,
    action: 'file.upload',
    resourceType: 'file',
    resourceId: fileId,
    metadata: { name: cleanName, sizeBytes: buffer.length, category: validation.category },
    ipAddress
  });

  const saved = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
  return {
    file: formatFile(saved),
    duplicateDetected: existingDuplicate
      ? { id: existingDuplicate.id, name: existingDuplicate.name, folderId: existingDuplicate.folder_id }
      : null
  };
}

async function uploadNewVersion({ userId, fileId, originalName, mimeType, buffer, ipAddress = '' }) {
  const db = getDb();
  const file = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(fileId, userId);
  if (!file) throw new NotFoundError('File not found.');
  if (file.is_trashed) throw new ValidationError('Restore the file from recycle bin before uploading a new version.');

  const cleanName = sanitizeDisplayName(originalName || file.name, 'File name');
  const headBuffer = buffer.subarray(0, Math.min(buffer.length, 64));
  const validation = validateUploadedFile({
    originalName: cleanName,
    mimeType,
    size: buffer.length,
    headBuffer,
    maxFileSizeBytes: config.maxFileSizeBytes
  });

  assertQuotaAvailable(db, userId, buffer.length);

  const maxRow = db.prepare('SELECT COALESCE(MAX(version_number), 0) AS max_ver FROM file_versions WHERE file_id = ?').get(fileId);
  const nextVersion = maxRow.max_ver + 1;
  const sha256 = sha256Buffer(buffer);
  const storageKey = buildStorageKey(userId, fileId, nextVersion, validation.extension || path.extname(file.name));
  const provider = getStorageProvider();

  await provider.putObject(storageKey, buffer, { mimeType: validation.mimeType });

  const now = new Date().toISOString();
  try {
    db.exec('BEGIN;');
    assertQuotaAvailable(db, userId, buffer.length);

    db.prepare(`
      INSERT INTO file_versions (
        id, file_id, user_id, version_number, size_bytes, mime_type, sha256, storage_driver, storage_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateId(),
      fileId,
      userId,
      nextVersion,
      buffer.length,
      validation.mimeType,
      sha256,
      provider.driverName,
      storageKey,
      now
    );

    db.prepare(`
      UPDATE files
      SET mime_type = ?, category = ?, size_bytes = ?, sha256 = ?,
          storage_driver = ?, storage_key = ?, current_version = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(
      validation.mimeType,
      validation.category,
      buffer.length,
      sha256,
      provider.driverName,
      storageKey,
      nextVersion,
      now,
      fileId,
      userId
    );

    db.prepare('UPDATE users SET storage_used_bytes = storage_used_bytes + ?, updated_at = ? WHERE id = ?')
      .run(buffer.length, now, userId);

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    await provider.deleteObject(storageKey).catch(() => {});
    throw err;
  }

  recordAuditLog({
    userId,
    action: 'file.version_upload',
    resourceType: 'file',
    resourceId: fileId,
    metadata: { version: nextVersion, sizeBytes: buffer.length },
    ipAddress
  });

  return formatFile(db.prepare('SELECT * FROM files WHERE id = ?').get(fileId));
}

function listFiles({
  userId,
  folderId = null,
  allFolders = false,
  search = '',
  category = 'all',
  sortBy = 'created_at',
  sortOrder = 'desc',
  trashed = false,
  page = 1,
  limit = 20
}) {
  const db = getDb();
  const safePage = Math.max(Number.parseInt(page, 10) || 1, 1);
  const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 20, 1), 100);
  const offset = (safePage - 1) * safeLimit;

  const sortColumns = {
    name: 'LOWER(name)',
    size: 'size_bytes',
    size_bytes: 'size_bytes',
    created_at: 'created_at',
    updated_at: 'updated_at',
    category: 'category'
  };
  const orderCol = sortColumns[sortBy] || 'created_at';
  const orderDir = String(sortOrder).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const clauses = ['user_id = ?', 'is_trashed = ?'];
  const params = [userId, trashed ? 1 : 0];

  if (!trashed && !allFolders && !search) {
    if (folderId) {
      clauses.push('folder_id = ?');
      params.push(folderId);
    } else {
      clauses.push('folder_id IS NULL');
    }
  } else if (!trashed && folderId && allFolders === false && search) {
    clauses.push('folder_id = ?');
    params.push(folderId);
  }

  if (category && category !== 'all') {
    clauses.push('category = ?');
    params.push(category);
  }

  if (search && search.trim()) {
    const escaped = search.trim().replace(/[%_\\]/g, '\\$&');
    clauses.push("LOWER(name) LIKE LOWER(?) ESCAPE '\\'");
    params.push(`%${escaped}%`);
  }

  const whereSql = clauses.join(' AND ');
  const countRow = db.prepare(`SELECT COUNT(*) AS total FROM files WHERE ${whereSql}`).get(...params);
  const total = countRow.total;

  const rows = db.prepare(`
    SELECT * FROM files
    WHERE ${whereSql}
    ORDER BY ${orderCol} ${orderDir}
    LIMIT ? OFFSET ?
  `).all(...params, safeLimit, offset);

  return {
    items: rows.map(formatFile),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(Math.ceil(total / safeLimit), 1)
    }
  };
}

function getFileOwned(userId, fileId, { allowTrashed = false } = {}) {
  const db = getDb();
  const row = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(fileId, userId);
  if (!row) throw new NotFoundError('File not found.');
  if (!allowTrashed && row.is_trashed) {
    throw new NotFoundError('File is in the recycle bin.');
  }
  return row;
}

function listVersions(userId, fileId) {
  const db = getDb();
  getFileOwned(userId, fileId, { allowTrashed: true });
  const rows = db.prepare(`
    SELECT id, file_id, version_number, size_bytes, mime_type, sha256, storage_driver, created_at
    FROM file_versions
    WHERE file_id = ? AND user_id = ?
    ORDER BY version_number DESC
  `).all(fileId, userId);

  return rows.map((r) => ({
    id: r.id,
    fileId: r.file_id,
    versionNumber: r.version_number,
    sizeBytes: r.size_bytes,
    mimeType: r.mime_type,
    sha256: r.sha256,
    storageDriver: r.storage_driver,
    createdAt: r.created_at
  }));
}

function getVersionForDownload(userId, fileId, versionNumber = null) {
  const db = getDb();
  const file = getFileOwned(userId, fileId, { allowTrashed: true });
  const targetVersion = versionNumber ? Number.parseInt(versionNumber, 10) : file.current_version;
  const version = db.prepare(`
    SELECT * FROM file_versions WHERE file_id = ? AND user_id = ? AND version_number = ?
  `).get(fileId, userId, targetVersion);

  if (!version) throw new NotFoundError('Requested file version not found.');
  return { file, version };
}

function restoreVersion(userId, fileId, versionNumber, ipAddress = '') {
  const db = getDb();
  const file = getFileOwned(userId, fileId);
  const targetVerNum = Number.parseInt(versionNumber, 10);
  const targetVersion = db.prepare(`
    SELECT * FROM file_versions WHERE file_id = ? AND user_id = ? AND version_number = ?
  `).get(fileId, userId, targetVerNum);

  if (!targetVersion) {
    throw new NotFoundError('File version not found.');
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE files
    SET mime_type = ?, size_bytes = ?, sha256 = ?, storage_driver = ?, storage_key = ?,
        current_version = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    targetVersion.mime_type,
    targetVersion.size_bytes,
    targetVersion.sha256,
    targetVersion.storage_driver,
    targetVersion.storage_key,
    targetVersion.version_number,
    now,
    fileId,
    userId
  );

  recordAuditLog({
    userId,
    action: 'file.version_restore',
    resourceType: 'file',
    resourceId: fileId,
    metadata: { restoredVersion: targetVerNum, previousVersion: file.current_version },
    ipAddress
  });

  return formatFile(db.prepare('SELECT * FROM files WHERE id = ?').get(fileId));
}

function renameFile(userId, fileId, newName, ipAddress = '') {
  const db = getDb();
  const file = getFileOwned(userId, fileId);
  const cleanName = sanitizeDisplayName(newName, 'File name');
  const now = new Date().toISOString();

  db.prepare('UPDATE files SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(cleanName, now, fileId, userId);

  recordAuditLog({
    userId,
    action: 'file.rename',
    resourceType: 'file',
    resourceId: fileId,
    metadata: { from: file.name, to: cleanName },
    ipAddress
  });

  return formatFile(db.prepare('SELECT * FROM files WHERE id = ?').get(fileId));
}

function moveFile(userId, fileId, targetFolderId = null, ipAddress = '') {
  const db = getDb();
  getFileOwned(userId, fileId);
  if (targetFolderId) {
    assertFolderOwned(db, userId, targetFolderId);
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE files SET folder_id = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(targetFolderId || null, now, fileId, userId);

  recordAuditLog({
    userId,
    action: 'file.move',
    resourceType: 'file',
    resourceId: fileId,
    metadata: { targetFolderId: targetFolderId || null },
    ipAddress
  });

  return formatFile(db.prepare('SELECT * FROM files WHERE id = ?').get(fileId));
}

function trashFile(userId, fileId, ipAddress = '') {
  const db = getDb();
  getFileOwned(userId, fileId);
  const now = new Date().toISOString();

  db.prepare('UPDATE files SET is_trashed = 1, trashed_at = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(now, now, fileId, userId);

  recordAuditLog({
    userId,
    action: 'file.trash',
    resourceType: 'file',
    resourceId: fileId,
    ipAddress
  });
}

function restoreFile(userId, fileId, ipAddress = '') {
  const db = getDb();
  const file = getFileOwned(userId, fileId, { allowTrashed: true });
  const now = new Date().toISOString();

  let nextFolderId = file.folder_id;
  if (nextFolderId) {
    const folder = db.prepare('SELECT id, is_trashed FROM folders WHERE id = ? AND user_id = ?').get(nextFolderId, userId);
    if (!folder || folder.is_trashed) {
      nextFolderId = null;
    }
  }

  db.prepare('UPDATE files SET folder_id = ?, is_trashed = 0, trashed_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(nextFolderId, now, fileId, userId);

  recordAuditLog({
    userId,
    action: 'file.restore',
    resourceType: 'file',
    resourceId: fileId,
    ipAddress
  });

  return formatFile(db.prepare('SELECT * FROM files WHERE id = ?').get(fileId));
}

async function deleteFilePermanently(userId, fileId, ipAddress = '') {
  const db = getDb();
  const file = getFileOwned(userId, fileId, { allowTrashed: true });
  const versions = db.prepare('SELECT storage_driver, storage_key, size_bytes FROM file_versions WHERE file_id = ? AND user_id = ?')
    .all(fileId, userId);

  const totalBytesReclaimed = versions.reduce((sum, v) => sum + (v.size_bytes || 0), 0);

  for (const v of versions) {
    try {
      const provider = getStorageProvider(v.storage_driver);
      await provider.deleteObject(v.storage_key);
    } catch {
      // Continue deleting remaining versions
    }
  }

  const now = new Date().toISOString();
  db.exec('BEGIN;');
  try {
    db.prepare('DELETE FROM files WHERE id = ? AND user_id = ?').run(fileId, userId);
    db.prepare('UPDATE users SET storage_used_bytes = MAX(0, storage_used_bytes - ?), updated_at = ? WHERE id = ?')
      .run(totalBytesReclaimed, now, userId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  recordAuditLog({
    userId,
    action: 'file.delete_permanent',
    resourceType: 'file',
    resourceId: fileId,
    metadata: { name: file.name, reclaimedBytes: totalBytesReclaimed },
    ipAddress
  });

  return { reclaimedBytes: totalBytesReclaimed };
}

async function deleteFolderPermanently(userId, folderId, ipAddress = '') {
  const db = getDb();
  assertFolderOwned(db, userId, folderId, { allowTrashed: true });
  const folderIds = collectDescendantFolderIds(db, userId, folderId);

  let totalReclaimed = 0;
  for (const id of folderIds) {
    const filesInFolder = db.prepare('SELECT id FROM files WHERE folder_id = ? AND user_id = ?').all(id, userId);
    for (const f of filesInFolder) {
      const res = await deleteFilePermanently(userId, f.id, ipAddress);
      totalReclaimed += res.reclaimedBytes;
    }
  }

  db.prepare('DELETE FROM folders WHERE id = ? AND user_id = ?').run(folderId, userId);
  recordAuditLog({
    userId,
    action: 'folder.delete_permanent',
    resourceType: 'folder',
    resourceId: folderId,
    metadata: { reclaimedBytes: totalReclaimed },
    ipAddress
  });

  return { reclaimedBytes: totalReclaimed };
}

async function emptyTrash(userId, ipAddress = '') {
  const db = getDb();
  const trashedFiles = db.prepare('SELECT id FROM files WHERE user_id = ? AND is_trashed = 1').all(userId);
  let reclaimedBytes = 0;

  for (const f of trashedFiles) {
    const res = await deleteFilePermanently(userId, f.id, ipAddress);
    reclaimedBytes += res.reclaimedBytes;
  }

  db.prepare('DELETE FROM folders WHERE user_id = ? AND is_trashed = 1').run(userId);

  recordAuditLog({
    userId,
    action: 'trash.empty',
    resourceType: 'user',
    resourceId: userId,
    metadata: { deletedFiles: trashedFiles.length, reclaimedBytes },
    ipAddress
  });

  return { deletedFiles: trashedFiles.length, reclaimedBytes };
}

function findDuplicates(userId) {
  const db = getDb();
  const groups = db.prepare(`
    SELECT sha256, COUNT(*) AS count, SUM(size_bytes) AS total_bytes, MAX(size_bytes) AS single_size
    FROM files
    WHERE user_id = ? AND is_trashed = 0
    GROUP BY sha256
    HAVING COUNT(*) > 1
    ORDER BY total_bytes DESC
  `).all(userId);

  return groups.map((group) => {
    const files = db.prepare(`
      SELECT * FROM files WHERE user_id = ? AND sha256 = ? AND is_trashed = 0 ORDER BY created_at ASC
    `).all(userId, group.sha256).map(formatFile);

    return {
      sha256: group.sha256,
      count: group.count,
      wastedBytes: group.total_bytes - group.single_size,
      files
    };
  });
}

module.exports = {
  formatFile,
  uploadFile,
  uploadNewVersion,
  listFiles,
  getFileOwned,
  listVersions,
  getVersionForDownload,
  restoreVersion,
  renameFile,
  moveFile,
  trashFile,
  restoreFile,
  deleteFilePermanently,
  deleteFolderPermanently,
  emptyTrash,
  findDuplicates
};
