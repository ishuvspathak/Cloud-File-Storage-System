const test = require('node:test');
const assert = require('node:assert/strict');
const {
  hashSecret,
  verifySecret,
  generateToken,
  hashToken,
  sha256Buffer
} = require('../../server/utils/crypto');

test('hashSecret and verifySecret validate passwords with scrypt', () => {
  const hash = hashSecret('StrongPass123!');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifySecret('StrongPass123!', hash), true);
  assert.equal(verifySecret('WrongPass123!', hash), false);
  assert.equal(verifySecret('StrongPass123!', 'malformed-hash'), false);
});

test('hashSecret produces unique salts per call', () => {
  const h1 = hashSecret('SameSecret1');
  const h2 = hashSecret('SameSecret1');
  assert.notEqual(h1, h2);
});

test('generateToken and hashToken produce deterministic SHA-256 digests', () => {
  const t1 = generateToken(24);
  const t2 = generateToken(24);
  assert.notEqual(t1, t2);
  assert.equal(hashToken(t1), hashToken(t1));
  assert.equal(hashToken(t1).length, 64);
});

test('sha256Buffer hashes buffers accurately', () => {
  const digest = sha256Buffer(Buffer.from('hello world'));
  assert.equal(digest, 'b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9');
});
