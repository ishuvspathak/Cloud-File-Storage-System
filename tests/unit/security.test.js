const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { sanitizeDisplayName, resolveSafeStoragePath } = require('../../server/utils/pathSecurity');
const { validateUploadedFile } = require('../../server/utils/fileValidation');

test('sanitizeDisplayName strips directory components and rejects unsafe names', () => {
  assert.equal(sanitizeDisplayName('../../report.pdf'), 'report.pdf');
  assert.equal(sanitizeDisplayName('  my:file*name?.txt '), 'my_file_name_.txt');
  assert.throws(() => sanitizeDisplayName('..'), /invalid or empty/i);
  assert.throws(() => sanitizeDisplayName('CON.txt'), /reserved system name/i);
  assert.throws(() => sanitizeDisplayName('bad\0name.txt'), /null bytes/i);
});

test('resolveSafeStoragePath prevents directory traversal and absolute escapes', () => {
  const root = path.resolve('/tmp/cfss-storage-test');
  const safe = resolveSafeStoragePath(root, 'users/u1/f1/v1.txt');
  assert.ok(safe.startsWith(root));

  assert.throws(() => resolveSafeStoragePath(root, '../etc/passwd'), /traversal/i);
  assert.throws(() => resolveSafeStoragePath(root, 'users/../../secret'), /traversal/i);
  assert.throws(() => resolveSafeStoragePath(root, '/etc/passwd'), /Absolute/i);
  assert.throws(() => resolveSafeStoragePath(root, 'C:\\Windows\\System32'), /Absolute/i);
});

test('validateUploadedFile enforces blocked extensions, magic bytes, and size limits', () => {
  const maxBytes = 1024 * 1024;

  const validTxt = validateUploadedFile({
    originalName: 'notes.txt',
    mimeType: 'text/plain',
    size: 12,
    headBuffer: Buffer.from('Hello cloud!'),
    maxFileSizeBytes: maxBytes
  });
  assert.equal(validTxt.category, 'document');
  assert.equal(validTxt.previewSafeInline, true);

  const htmlFile = validateUploadedFile({
    originalName: 'page.html',
    mimeType: 'text/html',
    size: 20,
    headBuffer: Buffer.from('<h1>Hi</h1>'),
    maxFileSizeBytes: maxBytes
  });
  assert.equal(htmlFile.previewSafeInline, false);

  assert.throws(() => validateUploadedFile({
    originalName: 'payload.exe',
    mimeType: 'application/octet-stream',
    size: 100,
    headBuffer: Buffer.from('MZ\x90\x00'),
    maxFileSizeBytes: maxBytes
  }), /blocked/i);

  // Spoofed Windows PE executable disguised as .png
  assert.throws(() => validateUploadedFile({
    originalName: 'avatar.png',
    mimeType: 'image/png',
    size: 100,
    headBuffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
    maxFileSizeBytes: maxBytes
  }), /Executable binary/i);

  // Oversized file
  assert.throws(() => validateUploadedFile({
    originalName: 'big.txt',
    mimeType: 'text/plain',
    size: maxBytes + 1,
    headBuffer: Buffer.from('abcd'),
    maxFileSizeBytes: maxBytes
  }), /exceeds/i);
});
