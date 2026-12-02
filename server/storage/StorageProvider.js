/**
 * Abstract StorageProvider contract.
 * Designed as a reusable adapter interface for pluggable object storage backends.
 */
class StorageProvider {
  constructor(driverName) {
    this.driverName = driverName;
  }

  // eslint-disable-next-line no-unused-vars
  async putObject(storageKey, data, options = {}) {
    throw new Error(`${this.driverName}: putObject() must be implemented.`);
  }

  // eslint-disable-next-line no-unused-vars
  async getObjectStream(storageKey) {
    throw new Error(`${this.driverName}: getObjectStream() must be implemented.`);
  }

  // eslint-disable-next-line no-unused-vars
  async getObjectBuffer(storageKey) {
    throw new Error(`${this.driverName}: getObjectBuffer() must be implemented.`);
  }

  // eslint-disable-next-line no-unused-vars
  async deleteObject(storageKey) {
    throw new Error(`${this.driverName}: deleteObject() must be implemented.`);
  }

  // eslint-disable-next-line no-unused-vars
  async exists(storageKey) {
    throw new Error(`${this.driverName}: exists() must be implemented.`);
  }

  async healthCheck() {
    throw new Error(`${this.driverName}: healthCheck() must be implemented.`);
  }
}

module.exports = StorageProvider;
