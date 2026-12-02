const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const LocalStorageProvider = require('../../server/storage/LocalStorageProvider');

test('LocalStorageProvider stores, reads, verifies, and deletes objects safely', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cfss-provider-'));
  try {
    const provider = new LocalStorageProvider(tempRoot);
    const key = 'users/u1/file1/v1_test.txt';
    const payload = Buffer.from('Cloud Storage Payload');

    await provider.putObject(key, payload);
    assert.equal(await provider.exists(key), true);

    const readBack = await provider.getObjectBuffer(key);
    assert.deepEqual(readBack, payload);

    const health = await provider.healthCheck();
    assert.equal(health.ok, true);
    assert.equal(health.driver, 'local');

    await provider.deleteObject(key);
    assert.equal(await provider.exists(key), false);

    await assert.rejects(() => provider.putObject('../escape.txt', payload), /traversal/i);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
