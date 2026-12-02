const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const config = require('../config/env');
const { getDb } = require('../db/connection');
const { generateId } = require('../utils/crypto');
const { sanitizeDisplayName, resolveSafeStoragePath } = require('../utils/pathSecurity');
const { BLOCKED_EXTENSIONS, ALLOWED_EXTENSIONS } = require('../utils/fileValidation');
const { ValidationError, NotFoundError, QuotaExceededError } = require('../utils/errors');
const { assertFolderOwned } = require('./folderService');
const { uploadFile } = require('./fileService');

function getSessionDir(uploadId) {
  return resolveSafeStoragePath(config.tempUploadDir, uploadId);
}

function initChunkedUpload({ userId, folderId = null, filename, mimeType = 'application/octet-stream', totalSize, chunkSize }) {
  const db = getDb();
  const cleanName = sanitizeDisplayName(filename, 'File name');
  if (folderId) {
    assertFolderOwned(db, userId, folderId);
  }

  const parsedTotalSize = Number(totalSize);
  const parsedChunkSize = Number(chunkSize) || config.chunkSizeBytes;

  if (!Number.isFinite(parsedTotalSize) || parsedTotalSize <= 0) {
    throw new ValidationError('Invalid total file size.');
  }
  if (parsedTotalSize > config.maxFileSizeBytes) {
    throw new ValidationError(`File size exceeds maximum upload limit of ${Math.round(config.maxFileSizeBytes / (1024 * 1024))} MB.`);
  }
  if (!Number.isFinite(parsedChunkSize) || parsedChunkSize <= 0 || parsedChunkSize > 20 * 1024 * 1024) {
    throw new ValidationError('Invalid chunk size.');
  }

  const ext = path.extname(cleanName).toLowerCase();
  if (BLOCKED_EXTENSIONS.has(ext) || (ext && !ALLOWED_EXTENSIONS.has(ext))) {
    throw new ValidationError(`File extension "${ext}" is not permitted.`);
  }

  const user = db.prepare('SELECT quota_bytes, storage_used_bytes FROM users WHERE id = ?').get(userId);
  if (!user) throw new NotFoundError('User not found.');
  if (user.storage_used_bytes + parsedTotalSize > user.quota_bytes) {
    throw new QuotaExceededError('Insufficient storage quota for this upload.');
  }

  const totalChunks = Math.ceil(parsedTotalSize / parsedChunkSize);
  const uploadId = generateId();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 2 * 3600 * 1000).toISOString();

  fs.mkdirSync(getSessionDir(uploadId), { recursive: true });

  db.prepare(`
    INSERT INTO upload_sessions (
      id, user_id, folder_id, filename, mime_type, total_size, chunk_size, total_chunks, uploaded_chunks, status, expires_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 'pending', ?, ?)
  `).run(
    uploadId,
    userId,
    folderId || null,
    cleanName,
    mimeType,
    parsedTotalSize,
    parsedChunkSize,
    totalChunks,
    expiresAt,
    now.toISOString()
  );

  return {
    uploadId,
    filename: cleanName,
    totalSize: parsedTotalSize,
    chunkSize: parsedChunkSize,
    totalChunks,
    expiresAt
  };
}

async function receiveChunk({ userId, uploadId, chunkIndex, buffer }) {
  const db = getDb();
  const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?').get(uploadId, userId);
  if (!session || session.status !== 'pending') {
    throw new NotFoundError('Active upload session not found.');
  }
  if (session.expires_at <= new Date().toISOString()) {
    throw new ValidationError('Upload session has expired.');
  }

  const idx = Number.parseInt(chunkIndex, 10);
  if (!Number.isInteger(idx) || idx < 0 || idx >= session.total_chunks) {
    throw new ValidationError('Invalid chunk index.');
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ValidationError('Empty chunk payload.');
  }

  const isLastChunk = idx === session.total_chunks - 1;
  const expectedChunkBytes = isLastChunk
    ? session.total_size - (session.total_chunks - 1) * session.chunk_size
    : session.chunk_size;

  if (buffer.length > session.chunk_size) {
    throw new ValidationError(`Chunk size (${buffer.length} bytes) exceeds declared chunk limit (${session.chunk_size} bytes).`);
  }
  if (buffer.length > expectedChunkBytes) {
    throw new ValidationError(`Chunk size (${buffer.length} bytes) exceeds remaining file size (${expectedChunkBytes} bytes expected for chunk ${idx}).`);
  }
  if (buffer.length !== expectedChunkBytes) {
    throw new ValidationError(`Invalid chunk size: expected ${expectedChunkBytes} bytes for chunk ${idx}, received ${buffer.length}.`);
  }

  const chunkPath = resolveSafeStoragePath(config.tempUploadDir, `${uploadId}/chunk_${idx}`);
  await fsp.mkdir(path.dirname(chunkPath), { recursive: true });
  await fsp.writeFile(chunkPath, buffer);

  const uploaded = new Set(JSON.parse(session.uploaded_chunks || '[]'));
  uploaded.add(idx);
  const sortedChunks = Array.from(uploaded).sort((a, b) => a - b);

  db.prepare('UPDATE upload_sessions SET uploaded_chunks = ? WHERE id = ?')
    .run(JSON.stringify(sortedChunks), uploadId);

  return {
    uploadId,
    chunkIndex: idx,
    uploadedChunks: sortedChunks,
    totalChunks: session.total_chunks
  };
}

async function completeChunkedUpload({ userId, uploadId, ipAddress = '' }) {
  const db = getDb();
  const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ? AND user_id = ?').get(uploadId, userId);
  if (!session || session.status !== 'pending') {
    throw new NotFoundError('Active upload session not found.');
  }

  const uploaded = new Set(JSON.parse(session.uploaded_chunks || '[]'));
  if (uploaded.size !== session.total_chunks) {
    throw new ValidationError(`Missing chunks: uploaded ${uploaded.size} of ${session.total_chunks}.`);
  }

  const buffers = [];
  let assembledSize = 0;
  for (let i = 0; i < session.total_chunks; i++) {
    const chunkPath = resolveSafeStoragePath(config.tempUploadDir, `${uploadId}/chunk_${i}`);
    const chunkBuf = await fsp.readFile(chunkPath);
    assembledSize += chunkBuf.length;
    buffers.push(chunkBuf);
  }

  if (assembledSize !== session.total_size) {
    throw new ValidationError(`Assembled size (${assembledSize}) does not match declared size (${session.total_size}).`);
  }

  const fullBuffer = Buffer.concat(buffers, assembledSize);
  const result = await uploadFile({
    userId,
    folderId: session.folder_id,
    originalName: session.filename,
    mimeType: session.mime_type,
    buffer: fullBuffer,
    ipAddress
  });

  db.prepare("UPDATE upload_sessions SET status = 'completed' WHERE id = ?").run(uploadId);
  await fsp.rm(getSessionDir(uploadId), { recursive: true, force: true }).catch(() => {});

  return result;
}

async function abortChunkedUpload(userId, uploadId) {
  const db = getDb();
  const session = db.prepare('SELECT id FROM upload_sessions WHERE id = ? AND user_id = ?').get(uploadId, userId);
  if (!session) throw new NotFoundError('Upload session not found.');

  db.prepare("UPDATE upload_sessions SET status = 'aborted' WHERE id = ?").run(uploadId);
  await fsp.rm(getSessionDir(uploadId), { recursive: true, force: true }).catch(() => {});
}

module.exports = {
  initChunkedUpload,
  receiveChunk,
  completeChunkedUpload,
  abortChunkedUpload
};
