const path = require('node:path');
const { ValidationError } = require('./errors');

// Executable / dangerous active script extensions blocked from upload
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.com', '.msi', '.scr', '.pif',
  '.sh', '.bash', '.zsh', '.ps1', '.psm1', '.vbs', '.vbe', '.wsf',
  '.jar', '.app', '.deb', '.rpm', '.hta', '.cpl'
]);

// Extensions allowed by default for a secure cloud file storage workspace
const ALLOWED_EXTENSIONS = new Set([
  // Documents & Text
  '.pdf', '.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.yaml', '.yml',
  '.log', '.ini', '.conf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.odt', '.ods', '.odp', '.rtf',
  // Images
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.svg',
  // Audio & Video
  '.mp4', '.webm', '.mov', '.avi', '.mkv', '.mp3', '.wav', '.ogg', '.flac', '.m4a',
  // Archives
  '.zip', '.tar', '.gz', '.7z', '.rar',
  // Source / Data
  '.js', '.ts', '.css', '.html', '.htm', '.py', '.java', '.c', '.cpp', '.h',
  '.go', '.rs', '.sql', '.env'
]);

// Extensions that must NEVER be served inline (to eliminate stored XSS via SVG/HTML)
const FORCE_ATTACHMENT_EXTENSIONS = new Set([
  '.html', '.htm', '.xhtml', '.svg', '.xml', '.js', '.mjs', '.cjs', '.css'
]);

const EXTENSION_MIME_MAP = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};

/**
 * Inspect file header bytes to detect spoofed dangerous executables (MZ, ELF, Mach-O, shebang).
 */
function containsDangerousMagicBytes(buffer) {
  if (!buffer || buffer.length < 4) return false;
  // Windows PE/MZ executable
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) return true;
  // Linux ELF binary
  if (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) return true;
  // Mach-O binaries
  const hex4 = buffer.subarray(0, 4).toString('hex');
  if (['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe'].includes(hex4)) return true;
  return false;
}

/**
 * Detect basic binary file signature from leading bytes when possible.
 */
function detectMagicMime(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return 'image/gif';
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) return 'application/pdf';
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05)) return 'application/zip';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

function classifyFileCategory(ext, mimeType) {
  const lowerExt = (ext || '').toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase();

  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.svg'].includes(lowerExt) || lowerMime.startsWith('image/')) {
    return 'image';
  }
  if (['.mp4', '.webm', '.mov', '.avi', '.mkv'].includes(lowerExt) || lowerMime.startsWith('video/')) {
    return 'video';
  }
  if (['.mp3', '.wav', '.ogg', '.flac', '.m4a'].includes(lowerExt) || lowerMime.startsWith('audio/')) {
    return 'audio';
  }
  if (['.zip', '.tar', '.gz', '.7z', '.rar'].includes(lowerExt)) {
    return 'archive';
  }
  if (['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.odt', '.ods', '.odp', '.rtf', '.txt', '.md', '.csv'].includes(lowerExt)) {
    return 'document';
  }
  if (['.js', '.ts', '.css', '.html', '.htm', '.json', '.xml', '.yaml', '.yml', '.py', '.java', '.c', '.cpp', '.h', '.go', '.rs', '.sql'].includes(lowerExt)) {
    return 'code';
  }
  return 'other';
}

function validateUploadedFile({ originalName, mimeType, size, headBuffer, maxFileSizeBytes }) {
  if (!originalName || typeof originalName !== 'string') {
    throw new ValidationError('Missing file name.');
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw new ValidationError('Uploaded file cannot be empty.');
  }
  if (size > maxFileSizeBytes) {
    const maxMb = Math.round(maxFileSizeBytes / (1024 * 1024));
    throw new ValidationError(`File exceeds the maximum allowed size of ${maxMb} MB.`);
  }

  const ext = path.extname(originalName).toLowerCase();
  if (BLOCKED_EXTENSIONS.has(ext)) {
    throw new ValidationError(`File type "${ext}" is blocked for security reasons.`);
  }
  if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
    throw new ValidationError(`File extension "${ext}" is not permitted.`);
  }

  if (containsDangerousMagicBytes(headBuffer)) {
    throw new ValidationError('Executable binary signatures are not permitted.');
  }

  const magicMime = detectMagicMime(headBuffer);
  // Check strict mismatch for claimed images/PDFs
  if (ext === '.pdf' && magicMime && magicMime !== 'application/pdf') {
    throw new ValidationError('File content does not match PDF signature.');
  }
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext) && magicMime && !magicMime.startsWith('image/')) {
    throw new ValidationError('File content does not match claimed image format.');
  }

  const resolvedMime = EXTENSION_MIME_MAP[ext] || magicMime || mimeType || 'application/octet-stream';
  const category = classifyFileCategory(ext, resolvedMime);

  return {
    extension: ext,
    mimeType: resolvedMime,
    category,
    previewSafeInline: !FORCE_ATTACHMENT_EXTENSIONS.has(ext) && (
      category === 'image' && ext !== '.svg' ||
      ext === '.pdf' ||
      category === 'video' ||
      category === 'audio' ||
      ['.txt', '.md', '.csv', '.json', '.log', '.yaml', '.yml'].includes(ext)
    )
  };
}

module.exports = {
  BLOCKED_EXTENSIONS,
  ALLOWED_EXTENSIONS,
  FORCE_ATTACHMENT_EXTENSIONS,
  validateUploadedFile,
  classifyFileCategory,
  containsDangerousMagicBytes,
  detectMagicMime
};
