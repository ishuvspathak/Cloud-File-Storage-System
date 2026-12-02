const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const StorageProvider = require('./StorageProvider');
const { resolveSafeStoragePath } = require('../utils/pathSecurity');

/**
 * Local disk storage adapter with path-traversal enforcement and atomic writes.
 */
class LocalStorageProvider extends StorageProvider {
  constructor(rootDir) {
    super('local');
    this.rootDir = path.resolve(rootDir);
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  async putObject(storageKey, data) {
    const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
    await fsp.mkdir(path.dirname(targetPath), { recursive: true });

    const tempPath = `${targetPath}.${Date.now()}.part`;
    try {
      if (Buffer.isBuffer(data)) {
        await fsp.writeFile(tempPath, data);
      } else if (typeof data === 'string') {
        await fsp.copyFile(data, tempPath);
      } else {
        throw new Error('Unsupported data type for LocalStorageProvider.putObject.');
      }
      await fsp.rename(tempPath, targetPath);
      return { storageKey, driver: this.driverName };
    } catch (err) {
      await fsp.rm(tempPath, { force: true }).catch(() => {});
      throw err;
    }
  }

  async getObjectStream(storageKey, rangeOptions = null) {
    const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
    await fsp.access(targetPath, fs.constants.R_OK);
    if (rangeOptions && Number.isFinite(rangeOptions.start) && Number.isFinite(rangeOptions.end)) {
      return fs.createReadStream(targetPath, { start: rangeOptions.start, end: rangeOptions.end });
    }
    return fs.createReadStream(targetPath);
  }

  async getObjectBuffer(storageKey) {
    const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
    return fsp.readFile(targetPath);
  }

  async deleteObject(storageKey) {
    const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
    await fsp.rm(targetPath, { force: true });
  }

  async exists(storageKey) {
    try {
      const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
      await fsp.access(targetPath, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  async healthCheck() {
    await fsp.mkdir(this.rootDir, { recursive: true });
    await fsp.access(this.rootDir, fs.constants.R_OK | fs.constants.W_OK);
    return { ok: true, driver: this.driverName };
  }
}

module.exports = LocalStorageProvider;
