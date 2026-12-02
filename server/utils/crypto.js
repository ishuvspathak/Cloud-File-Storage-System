const crypto = require('node:crypto');

const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

/**
 * Hash a password or secret using scrypt with a per-secret random 16-byte salt.
 * Format: scrypt$<saltHex>$<hashHex>
 */
function hashSecret(plainText) {
  if (typeof plainText !== 'string' || plainText.length === 0) {
    throw new Error('Cannot hash empty secret.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainText, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verify a plaintext password against a stored scrypt hash in constant time.
 */
function verifySecret(plainText, storedHash) {
  if (typeof plainText !== 'string' || typeof storedHash !== 'string') {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, originalHex] = parts;
  if (!salt || !originalHex) return false;

  const expectedBuffer = Buffer.from(originalHex, 'hex');
  const derivedBuffer = crypto.scryptSync(plainText, salt, expectedBuffer.length, SCRYPT_PARAMS);

  if (expectedBuffer.length !== derivedBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuffer, derivedBuffer);
}

function generateToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function generateId() {
  return crypto.randomUUID();
}

module.exports = {
  hashSecret,
  verifySecret,
  generateToken,
  hashToken,
  sha256Buffer,
  generateId
};
