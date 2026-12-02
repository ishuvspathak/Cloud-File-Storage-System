const { getDb } = require('../db/connection');
const { generateId } = require('../utils/crypto');
const { sanitizeDisplayName } = require('../utils/pathSecurity');
const { ValidationError, NotFoundError, ConflictError } = require('../utils/errors');
const { recordAuditLog } = require('./auditService');

function formatFolder(row) {
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    isTrashed: Boolean(row.is_trashed),
    trashedAt: row.trashed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function assertFolderOwned(db, userId, folderId, { allowTrashed = false } = {}) {
  if (!folderId) return null;
  const folder = db.prepare('SELECT * FROM folders WHERE id = ? AND user_id = ?').get(folderId, userId);
  if (!folder) {
    throw new NotFoundError('Folder not found.');
  }
  if (!allowTrashed && folder.is_trashed) {
    throw new ValidationError('Target folder is in the recycle bin.');
  }
  return folder;
}

function createFolder({ userId, name, parentId = null, ipAddress = '' }) {
  const db = getDb();
  const cleanName = sanitizeDisplayName(name, 'Folder name');
  if (parentId) {
    assertFolderOwned(db, userId, parentId);
  }

  const duplicate = parentId
    ? db.prepare('SELECT id FROM folders WHERE user_id = ? AND parent_id = ? AND LOWER(name) = LOWER(?) AND is_trashed = 0').get(userId, parentId, cleanName)
    : db.prepare('SELECT id FROM folders WHERE user_id = ? AND parent_id IS NULL AND LOWER(name) = LOWER(?) AND is_trashed = 0').get(userId, cleanName);

  if (duplicate) {
    throw new ConflictError(`A folder named "${cleanName}" already exists here.`);
  }

  const id = generateId();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO folders (id, user_id, parent_id, name, is_trashed, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, ?, ?)
  `).run(id, userId, parentId || null, cleanName, now, now);

  recordAuditLog({
    userId,
    action: 'folder.create',
    resourceType: 'folder',
    resourceId: id,
    metadata: { name: cleanName, parentId: parentId || null },
    ipAddress
  });

  const created = db.prepare('SELECT * FROM folders WHERE id = ?').get(id);
  return formatFolder(created);
}

function listFolders({ userId, parentId = null, includeTrashed = false }) {
  const db = getDb();
  const trashedVal = includeTrashed ? 1 : 0;

  let rows;
  if (includeTrashed) {
    rows = db.prepare(`
      SELECT * FROM folders WHERE user_id = ? AND is_trashed = 1 ORDER BY updated_at DESC
    `).all(userId);
  } else if (parentId) {
    rows = db.prepare(`
      SELECT * FROM folders WHERE user_id = ? AND parent_id = ? AND is_trashed = ? ORDER BY LOWER(name) ASC
    `).all(userId, parentId, trashedVal);
  } else {
    rows = db.prepare(`
      SELECT * FROM folders WHERE user_id = ? AND parent_id IS NULL AND is_trashed = ? ORDER BY LOWER(name) ASC
    `).all(userId, trashedVal);
  }

  return rows.map(formatFolder);
}

function listAllActiveFolders(userId) {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM folders WHERE user_id = ? AND is_trashed = 0 ORDER BY LOWER(name) ASC
  `).all(userId);
  return rows.map(formatFolder);
}

function getBreadcrumbs(userId, folderId) {
  if (!folderId) return [];
  const db = getDb();
  const trail = [];
  const visited = new Set();
  let currentId = folderId;

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const folder = db.prepare('SELECT id, parent_id, name FROM folders WHERE id = ? AND user_id = ?').get(currentId, userId);
    if (!folder) {
      throw new NotFoundError('Folder not found.');
    }
    trail.unshift({ id: folder.id, name: folder.name });
    currentId = folder.parent_id;
  }

  return trail;
}

function renameFolder(userId, folderId, newName, ipAddress = '') {
  const db = getDb();
  const folder = assertFolderOwned(db, userId, folderId);
  const cleanName = sanitizeDisplayName(newName, 'Folder name');

  const duplicate = folder.parent_id
    ? db.prepare('SELECT id FROM folders WHERE user_id = ? AND parent_id = ? AND LOWER(name) = LOWER(?) AND is_trashed = 0 AND id != ?').get(userId, folder.parent_id, cleanName, folderId)
    : db.prepare('SELECT id FROM folders WHERE user_id = ? AND parent_id IS NULL AND LOWER(name) = LOWER(?) AND is_trashed = 0 AND id != ?').get(userId, cleanName, folderId);

  if (duplicate) {
    throw new ConflictError(`A folder named "${cleanName}" already exists here.`);
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE folders SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(cleanName, now, folderId, userId);

  recordAuditLog({
    userId,
    action: 'folder.rename',
    resourceType: 'folder',
    resourceId: folderId,
    metadata: { from: folder.name, to: cleanName },
    ipAddress
  });

  return formatFolder(db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId));
}

function collectDescendantFolderIds(db, userId, rootFolderId) {
  const ids = [rootFolderId];
  const queue = [rootFolderId];
  const getChildren = db.prepare('SELECT id FROM folders WHERE user_id = ? AND parent_id = ?');

  while (queue.length > 0) {
    const current = queue.shift();
    const children = getChildren.all(userId, current);
    for (const child of children) {
      if (!ids.includes(child.id)) {
        ids.push(child.id);
        queue.push(child.id);
      }
    }
  }
  return ids;
}

function moveFolder(userId, folderId, targetParentId = null, ipAddress = '') {
  const db = getDb();
  const folder = assertFolderOwned(db, userId, folderId);
  if (targetParentId) {
    assertFolderOwned(db, userId, targetParentId);
  }

  const descendants = collectDescendantFolderIds(db, userId, folderId);
  if (targetParentId && descendants.includes(targetParentId)) {
    throw new ValidationError('Cannot move a folder into itself or one of its subfolders.');
  }

  const duplicate = targetParentId
    ? db.prepare('SELECT id FROM folders WHERE user_id = ? AND parent_id = ? AND LOWER(name) = LOWER(?) AND is_trashed = 0 AND id != ?').get(userId, targetParentId, folder.name, folderId)
    : db.prepare('SELECT id FROM folders WHERE user_id = ? AND parent_id IS NULL AND LOWER(name) = LOWER(?) AND is_trashed = 0 AND id != ?').get(userId, folder.name, folderId);

  if (duplicate) {
    throw new ConflictError(`A folder named "${folder.name}" already exists in the destination.`);
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE folders SET parent_id = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(targetParentId || null, now, folderId, userId);

  recordAuditLog({
    userId,
    action: 'folder.move',
    resourceType: 'folder',
    resourceId: folderId,
    metadata: { targetParentId: targetParentId || null },
    ipAddress
  });

  return formatFolder(db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId));
}

function trashFolder(userId, folderId, ipAddress = '') {
  const db = getDb();
  assertFolderOwned(db, userId, folderId);
  const folderIds = collectDescendantFolderIds(db, userId, folderId);
  const now = new Date().toISOString();

  db.exec('BEGIN;');
  try {
    const updateFolder = db.prepare('UPDATE folders SET is_trashed = 1, trashed_at = ?, updated_at = ? WHERE id = ? AND user_id = ?');
    const updateFiles = db.prepare('UPDATE files SET is_trashed = 1, trashed_at = ?, updated_at = ? WHERE folder_id = ? AND user_id = ? AND is_trashed = 0');
    for (const id of folderIds) {
      updateFolder.run(now, now, id, userId);
      updateFiles.run(now, now, id, userId);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  recordAuditLog({
    userId,
    action: 'folder.trash',
    resourceType: 'folder',
    resourceId: folderId,
    ipAddress
  });
}

function restoreFolder(userId, folderId, ipAddress = '') {
  const db = getDb();
  const folder = assertFolderOwned(db, userId, folderId, { allowTrashed: true });
  const folderIds = collectDescendantFolderIds(db, userId, folderId);
  const now = new Date().toISOString();

  // If parent folder is trashed or missing, restore into root
  let nextParentId = folder.parent_id;
  if (nextParentId) {
    const parent = db.prepare('SELECT id, is_trashed FROM folders WHERE id = ? AND user_id = ?').get(nextParentId, userId);
    if (!parent || parent.is_trashed) {
      nextParentId = null;
    }
  }

  db.exec('BEGIN;');
  try {
    db.prepare('UPDATE folders SET parent_id = ?, is_trashed = 0, trashed_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(nextParentId, now, folderId, userId);
    const restoreSubFolder = db.prepare('UPDATE folders SET is_trashed = 0, trashed_at = NULL, updated_at = ? WHERE id = ? AND user_id = ?');
    const restoreFiles = db.prepare('UPDATE files SET is_trashed = 0, trashed_at = NULL, updated_at = ? WHERE folder_id = ? AND user_id = ?');
    for (const id of folderIds) {
      if (id !== folderId) {
        restoreSubFolder.run(now, id, userId);
      }
      restoreFiles.run(now, id, userId);
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  recordAuditLog({
    userId,
    action: 'folder.restore',
    resourceType: 'folder',
    resourceId: folderId,
    ipAddress
  });

  return formatFolder(db.prepare('SELECT * FROM folders WHERE id = ?').get(folderId));
}

module.exports = {
  formatFolder,
  assertFolderOwned,
  createFolder,
  listFolders,
  listAllActiveFolders,
  getBreadcrumbs,
  renameFolder,
  moveFolder,
  trashFolder,
  restoreFolder,
  collectDescendantFolderIds
};
