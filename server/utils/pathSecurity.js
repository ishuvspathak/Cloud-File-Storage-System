const path = require('node:path');
const { ValidationError, ForbiddenError } = require('./errors');

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/g;
const INVALID_FILENAME_CHARS_RE = /[<>:"/\\|?*]/g;
const RESERVED_WINDOWS_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
]);

/**
 * Sanitize a user-supplied file or folder name for safe storage metadata display.
 * Rejects path traversal tokens, null bytes, and empty names.
 */
function sanitizeDisplayName(rawName, label = 'Name') {
  if (typeof rawName !== 'string') {
    throw new ValidationError(`${label} must be a string.`);
  }
  if (rawName.includes('\0')) {
    throw new ValidationError(`${label} contains invalid null bytes.`);
  }

  // Strip directory components if a client sends a path
  const baseName = rawName.split(/[/\\]/).pop() || '';
  const cleaned = baseName
    .replace(CONTROL_CHARS_RE, '')
    .replace(INVALID_FILENAME_CHARS_RE, '_')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new ValidationError(`${label} is invalid or empty.`);
  }

  const stem = cleaned.split('.')[0].toUpperCase();
  if (RESERVED_WINDOWS_NAMES.has(stem)) {
    throw new ValidationError(`${label} uses a reserved system name.`);
  }

  if (cleaned.length > 200) {
    throw new ValidationError(`${label} must not exceed 200 characters.`);
  }

  return cleaned;
}

/**
 * Resolve an internal storage key safely inside baseRoot, preventing directory traversal.
 */
function resolveSafeStoragePath(baseRoot, storageKey) {
  if (typeof storageKey !== 'string' || !storageKey || storageKey.includes('\0')) {
    throw new ForbiddenError('Invalid storage key.');
  }
  if (path.isAbsolute(storageKey) || /^[a-zA-Z]:/.test(storageKey)) {
    throw new ForbiddenError('Absolute storage keys are not allowed.');
  }

  const normalizedKey = storageKey.replace(/\\/g, '/');
  const segments = normalizedKey.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new ForbiddenError('Path traversal detected in storage key.');
  }

  const resolvedRoot = path.resolve(baseRoot);
  const resolvedTarget = path.resolve(resolvedRoot, ...segments);

  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    throw new ForbiddenError('Resolved path escapes storage root.');
  }

  return resolvedTarget;
}

/**
 * Encode Content-Disposition safely (ASCII fallback + UTF-8 filename*).
 */
function buildContentDisposition(dispositionType, filename) {
  const safeAscii = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename);
  return `${dispositionType}; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

module.exports = {
  sanitizeDisplayName,
  resolveSafeStoragePath,
  buildContentDisposition
};
