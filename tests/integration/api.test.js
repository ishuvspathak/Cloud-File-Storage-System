const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

// Configure isolated test environment before requiring app modules
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cfss-int-'));
process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_PATH = path.join(tempDir, 'storage');
process.env.TEMP_UPLOAD_DIR = path.join(tempDir, 'tmp');
process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef';

const { createConnection, setDb, closeDb } = require('../../server/db/connection');
const { resetStorageProviders } = require('../../server/storage');
const { createApp } = require('../../server/app');

let app;
let adminToken;
let userToken;
let userId;

test.before(() => {
  const db = createConnection(':memory:');
  setDb(db);
  resetStorageProviders();
  app = createApp();
});

test.after(() => {
  closeDb();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('Health endpoint reports database and local storage operational', async () => {
  const res = await request(app).get('/api/v1/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.body.database, 'connected');
  assert.equal(res.body.storage.driver, 'local');
});

test('Authentication: registration, RBAC roles, login, profile, sessions, and password recovery', async () => {
  // Reject weak password
  const weakRes = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Weak User', email: 'weak@example.com', password: 'password' });
  assert.equal(weakRes.status, 400);

  // First registered user receives admin role
  const regAdmin = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Admin Owner', email: 'admin@example.com', password: 'AdminPass123' });
  assert.equal(regAdmin.status, 201);
  assert.equal(regAdmin.body.user.role, 'admin');
  adminToken = regAdmin.body.token;

  // Second registered user receives standard user role
  const regUser = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Alice User', email: 'alice@example.com', password: 'AlicePass123' });
  assert.equal(regUser.status, 201);
  assert.equal(regUser.body.user.role, 'user');
  userToken = regUser.body.token;
  userId = regUser.body.user.id;

  // Duplicate email fails
  const dupRes = await request(app)
    .post('/api/v1/auth/register')
    .send({ name: 'Alice Two', email: 'alice@example.com', password: 'AlicePass123' });
  assert.equal(dupRes.status, 409);

  // Unauthenticated access rejected
  const unauthRes = await request(app).get('/api/v1/files');
  assert.equal(unauthRes.status, 401);

  // Update profile
  const profRes = await request(app)
    .patch('/api/v1/auth/profile')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ name: 'Alice Updated', bio: 'Cloud Engineer' });
  assert.equal(profRes.status, 200);
  assert.equal(profRes.body.user.name, 'Alice Updated');

  // Password reset flow
  const forgotRes = await request(app)
    .post('/api/v1/auth/forgot-password')
    .send({ email: 'alice@example.com' });
  assert.equal(forgotRes.status, 200);
  assert.ok(forgotRes.body.recoveryToken);

  const resetRes = await request(app)
    .post('/api/v1/auth/reset-password')
    .send({ token: forgotRes.body.recoveryToken, newPassword: 'AliceNewPass123' });
  assert.equal(resetRes.status, 200);

  // Old session token revoked after reset
  const staleRes = await request(app)
    .get('/api/v1/auth/me')
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(staleRes.status, 401);

  // Re-login with new password
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'alice@example.com', password: 'AliceNewPass123' });
  assert.equal(loginRes.status, 200);
  userToken = loginRes.body.token;
});

test('CSRF protection rejects cookie-authenticated mutating requests without X-Requested-With', async () => {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'alice@example.com', password: 'AliceNewPass123' });
  const cookieHeader = loginRes.headers['set-cookie'];
  assert.ok(cookieHeader);

  const blocked = await request(app)
    .post('/api/v1/folders')
    .set('Cookie', cookieHeader)
    .send({ name: 'ShouldFail' });
  assert.equal(blocked.status, 403);

  const allowed = await request(app)
    .post('/api/v1/folders')
    .set('Cookie', cookieHeader)
    .set('X-Requested-With', 'XMLHttpRequest')
    .send({ name: 'AllowedViaCsrfHeader' });
  assert.equal(allowed.status, 201);
});

test('Folders, multi-file upload, search, pagination, versioning, duplicates, and IDOR protection', async () => {
  // Create folder hierarchy
  const parentFolder = await request(app)
    .post('/api/v1/folders')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ name: 'Projects' });
  assert.equal(parentFolder.status, 201);

  const childFolder = await request(app)
    .post('/api/v1/folders')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ name: '2026', parentId: parentFolder.body.folder.id });
  assert.equal(childFolder.status, 201);

  // Cycle check: moving parent into child fails
  const cycleRes = await request(app)
    .patch(`/api/v1/folders/${parentFolder.body.folder.id}`)
    .set('Authorization', `Bearer ${userToken}`)
    .send({ parentId: childFolder.body.folder.id });
  assert.equal(cycleRes.status, 400);

  // Breadcrumbs check
  const crumbsRes = await request(app)
    .get(`/api/v1/folders/${childFolder.body.folder.id}/breadcrumbs`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(crumbsRes.status, 200);
  assert.deepEqual(crumbsRes.body.breadcrumbs.map((b) => b.name), ['Projects', '2026']);

  // Upload multiple files
  const uploadRes = await request(app)
    .post('/api/v1/files/upload')
    .set('Authorization', `Bearer ${userToken}`)
    .field('folderId', childFolder.body.folder.id)
    .attach('files', Buffer.from('First document content'), 'doc1.txt')
    .attach('files', Buffer.from('First document content'), 'doc1-copy.txt');
  assert.equal(uploadRes.status, 201);
  assert.equal(uploadRes.body.uploaded.length, 2);
  assert.equal(uploadRes.body.duplicates.length, 1);

  const fileId = uploadRes.body.uploaded[0].id;

  // Duplicate list right after uploading identical content
  const dupListBefore = await request(app)
    .get('/api/v1/files/duplicates')
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(dupListBefore.status, 200);
  assert.ok(dupListBefore.body.duplicates.length >= 1);

  // Blocked executable extension fails validation
  const exeRes = await request(app)
    .post('/api/v1/files/upload')
    .set('Authorization', `Bearer ${userToken}`)
    .attach('files', Buffer.from('MZ\x90\x00'), 'malware.exe');
  assert.equal(exeRes.status, 400);

  // IDOR test: admin user cannot read or download Alice's private file
  const idorRes = await request(app)
    .get(`/api/v1/files/${fileId}/download`)
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(idorRes.status, 404);

  // Download with security headers
  const dlRes = await request(app)
    .get(`/api/v1/files/${fileId}/download`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(dlRes.status, 200);
  assert.equal(dlRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(dlRes.text, 'First document content');

  // Upload version 2, restore version 1, then upload version 3 (no version collision!)
  const v2Res = await request(app)
    .post(`/api/v1/files/${fileId}/versions`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('file', Buffer.from('Second version content'), 'doc1.txt');
  assert.equal(v2Res.status, 201);
  assert.equal(v2Res.body.file.currentVersion, 2);

  const restoreV1 = await request(app)
    .post(`/api/v1/files/${fileId}/versions/1/restore`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(restoreV1.status, 200);
  assert.equal(restoreV1.body.file.currentVersion, 1);

  const v3Res = await request(app)
    .post(`/api/v1/files/${fileId}/versions`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('file', Buffer.from('Third version content'), 'doc1.txt');
  assert.equal(v3Res.status, 201);
  assert.equal(v3Res.body.file.currentVersion, 3);

  // Search and pagination
  const searchRes = await request(app)
    .get('/api/v1/files?allFolders=true&search=doc1&page=1&limit=1')
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.body.items.length, 1);
  assert.equal(searchRes.body.pagination.total, 2);
  assert.equal(searchRes.body.pagination.totalPages, 2);
});

test('Chunked upload assembles multi-part file accurately', async () => {
  const initRes = await request(app)
    .post('/api/v1/files/uploads/init')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ filename: 'chunked.txt', mimeType: 'text/plain', totalSize: 12, chunkSize: 6 });
  assert.equal(initRes.status, 201);
  const { uploadId } = initRes.body;

  const c0 = await request(app)
    .put(`/api/v1/files/uploads/${uploadId}/chunks/0`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('chunk', Buffer.from('Hello '), 'chunk_0');
  assert.equal(c0.status, 200);

  const c1 = await request(app)
    .put(`/api/v1/files/uploads/${uploadId}/chunks/1`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('chunk', Buffer.from('Chunks'), 'chunk_1');
  assert.equal(c1.status, 200);

  const doneRes = await request(app)
    .post(`/api/v1/files/uploads/${uploadId}/complete`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(doneRes.status, 201);
  assert.equal(doneRes.body.file.name, 'chunked.txt');

  const dlRes = await request(app)
    .get(`/api/v1/files/${doneRes.body.file.id}/download`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(dlRes.text, 'Hello Chunks');
});

test('File sharing enforces read-only, password protection, access limits, and revocation', async () => {
  const up = await request(app)
    .post('/api/v1/files/upload')
    .set('Authorization', `Bearer ${userToken}`)
    .attach('files', Buffer.from('Shared secret text'), 'shared.txt');
  const fileId = up.body.uploaded[0].id;

  // Read-only password-protected share with max 2 accesses
  const shareRes = await request(app)
    .post('/api/v1/shares')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ fileId, permission: 'view', password: 'share-secret', expiresInHours: 24, maxAccessCount: 2 });
  assert.equal(shareRes.status, 201);
  const token = shareRes.body.share.token;
  const shareId = shareRes.body.share.id;

  const metaRes = await request(app).get(`/api/v1/shares/public/${token}`);
  assert.equal(metaRes.status, 200);
  assert.equal(metaRes.body.share.requiresPassword, true);
  assert.equal(metaRes.body.share.permission, 'view');

  // Download blocked for read-only share
  const dlBlocked = await request(app)
    .post(`/api/v1/shares/public/${token}/content`)
    .send({ password: 'share-secret', mode: 'download' });
  assert.equal(dlBlocked.status, 403);

  // Wrong password rejected
  const badPw = await request(app)
    .post(`/api/v1/shares/public/${token}/content`)
    .send({ password: 'wrong', mode: 'preview' });
  assert.equal(badPw.status, 401);

  // Valid preview succeeds and increments counter
  const okPreview = await request(app)
    .post(`/api/v1/shares/public/${token}/content`)
    .send({ password: 'share-secret', mode: 'preview' });
  assert.equal(okPreview.status, 200);
  assert.equal(okPreview.text, 'Shared secret text');

  // Revoke link
  const revokeRes = await request(app)
    .delete(`/api/v1/shares/${shareId}`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(revokeRes.status, 200);

  const afterRevoke = await request(app).get(`/api/v1/shares/public/${token}`);
  assert.equal(afterRevoke.status, 403);
});

test('Recycle bin, quota enforcement, analytics, and admin RBAC work end-to-end', async () => {
  // Normal user cannot access admin overview
  const nonAdmin = await request(app)
    .get('/api/v1/analytics/admin/overview')
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(nonAdmin.status, 403);

  // Admin can inspect overview and set a 1 MB quota for Alice
  const adminOverview = await request(app)
    .get('/api/v1/analytics/admin/overview')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminOverview.status, 200);
  assert.equal(adminOverview.body.system.totalUsers, 2);

  const quotaRes = await request(app)
    .patch(`/api/v1/analytics/admin/users/${userId}/quota`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ quotaBytes: 1024 * 1024 });
  assert.equal(quotaRes.status, 200);

  // Attempting to upload > 1 MB fails with 413 QUOTA_EXCEEDED
  const bigRes = await request(app)
    .post('/api/v1/files/upload')
    .set('Authorization', `Bearer ${userToken}`)
    .attach('files', Buffer.alloc(1024 * 1024, 65), 'too-big.txt');
  assert.equal(bigRes.status, 413);

  // Trash and empty trash
  const listBefore = await request(app)
    .get('/api/v1/files?allFolders=true')
    .set('Authorization', `Bearer ${userToken}`);
  const targetId = listBefore.body.items[0].id;

  const trashRes = await request(app)
    .delete(`/api/v1/files/${targetId}`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(trashRes.status, 200);

  const emptyRes = await request(app)
    .post('/api/v1/files/trash/empty')
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(emptyRes.status, 200);
  assert.ok(emptyRes.body.reclaimedBytes > 0);

  const analyticsRes = await request(app)
    .get('/api/v1/analytics')
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(analyticsRes.status, 200);
  assert.ok(analyticsRes.body.recentActivity.length > 0);
});

test('Chunked upload rejects oversized and mismatched chunks before writing to disk', async () => {
  const initRes = await request(app)
    .post('/api/v1/files/uploads/init')
    .set('Authorization', `Bearer ${userToken}`)
    .send({ filename: 'validated-chunks.txt', mimeType: 'text/plain', totalSize: 10, chunkSize: 6 });
  assert.equal(initRes.status, 201);
  const { uploadId } = initRes.body;

  // Oversized chunk exceeding chunkSize (7 > 6)
  const oversized = await request(app)
    .put(`/api/v1/files/uploads/${uploadId}/chunks/0`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('chunk', Buffer.from('1234567'), 'chunk_0');
  assert.equal(oversized.status, 400);
  assert.equal(fs.existsSync(path.join(tempDir, 'tmp', uploadId, 'chunk_0')), false);

  // Undersized non-final chunk (3 != 6)
  const undersized = await request(app)
    .put(`/api/v1/files/uploads/${uploadId}/chunks/0`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('chunk', Buffer.from('123'), 'chunk_0');
  assert.equal(undersized.status, 400);
  assert.equal(fs.existsSync(path.join(tempDir, 'tmp', uploadId, 'chunk_0')), false);

  // Valid first chunk (6 bytes)
  const valid0 = await request(app)
    .put(`/api/v1/files/uploads/${uploadId}/chunks/0`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('chunk', Buffer.from('123456'), 'chunk_0');
  assert.equal(valid0.status, 200);

  // Final chunk exceeding remaining bytes (6 > 4)
  const overflowLast = await request(app)
    .put(`/api/v1/files/uploads/${uploadId}/chunks/1`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('chunk', Buffer.from('789012'), 'chunk_1');
  assert.equal(overflowLast.status, 400);
  assert.equal(fs.existsSync(path.join(tempDir, 'tmp', uploadId, 'chunk_1')), false);

  // Valid final chunk (4 bytes)
  const valid1 = await request(app)
    .put(`/api/v1/files/uploads/${uploadId}/chunks/1`)
    .set('Authorization', `Bearer ${userToken}`)
    .attach('chunk', Buffer.from('7890'), 'chunk_1');
  assert.equal(valid1.status, 200);

  const complete = await request(app)
    .post(`/api/v1/files/uploads/${uploadId}/complete`)
    .set('Authorization', `Bearer ${userToken}`);
  assert.equal(complete.status, 201);
  assert.equal(complete.body.file.sizeBytes, 10);
});

test('Admin quota and role updates enforce non-negative integer validation and emit audit logs', async () => {
  const negativeRes = await request(app)
    .patch(`/api/v1/analytics/admin/users/${userId}/quota`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ quotaBytes: -10 });
  assert.equal(negativeRes.status, 400);

  const floatRes = await request(app)
    .patch(`/api/v1/analytics/admin/users/${userId}/quota`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ quotaBytes: 1024.5 });
  assert.equal(floatRes.status, 400);

  const stringRes = await request(app)
    .patch(`/api/v1/analytics/admin/users/${userId}/quota`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ quotaBytes: '2048' });
  assert.equal(stringRes.status, 400);

  // Valid zero quota + role update
  const zeroOk = await request(app)
    .patch(`/api/v1/analytics/admin/users/${userId}/quota`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ quotaBytes: 0, role: 'user' });
  assert.equal(zeroOk.status, 200);
  assert.equal(zeroOk.body.user.quotaBytes, 0);

  // Restore 2 MB quota
  const restoreQuota = await request(app)
    .patch(`/api/v1/analytics/admin/users/${userId}/quota`)
    .set('Authorization', `Bearer ${adminToken}`)
    .send({ quotaBytes: 2 * 1024 * 1024 });
  assert.equal(restoreQuota.status, 200);

  const adminAnalytics = await request(app)
    .get('/api/v1/analytics')
    .set('Authorization', `Bearer ${adminToken}`);
  assert.equal(adminAnalytics.status, 200);
  const adminAudits = adminAnalytics.body.recentActivity.filter((a) => a.action === 'admin.user_update');
  assert.ok(adminAudits.length >= 2);
  assert.equal(adminAudits[0].resourceId, userId);
  assert.equal(adminAudits[0].metadata.nextQuotaBytes, 2 * 1024 * 1024);
});
