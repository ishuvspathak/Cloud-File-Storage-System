const fsp = require('node:fs/promises');
const { Readable } = require('node:stream');
const { createClient } = require('@supabase/supabase-js');
const StorageProvider = require('./StorageProvider');

/**
 * Optional Supabase Storage adapter (server-side only, never exposed to client).
 */
class SupabaseStorageProvider extends StorageProvider {
  constructor({ url, serviceKey, bucket }) {
    super('supabase');
    if (!url || !serviceKey) {
      throw new Error('SupabaseStorageProvider requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY).');
    }
    this.bucket = bucket || 'file-uploads';
    this.client = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
  }

  async putObject(storageKey, data, options = {}) {
    const buffer = Buffer.isBuffer(data) ? data : await fsp.readFile(data);
    const { error } = await this.client.storage
      .from(this.bucket)
      .upload(storageKey, buffer, {
        contentType: options.mimeType || 'application/octet-stream',
        upsert: true
      });

    if (error) {
      throw new Error(`Supabase upload failed: ${error.message}`);
    }
    return { storageKey, driver: this.driverName };
  }

  async getObjectBuffer(storageKey) {
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .download(storageKey);

    if (error) {
      throw new Error(`Supabase download failed: ${error.message}`);
    }
    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  async getObjectStream(storageKey) {
    const buffer = await this.getObjectBuffer(storageKey);
    return Readable.from(buffer);
  }

  async deleteObject(storageKey) {
    const { error } = await this.client.storage
      .from(this.bucket)
      .remove([storageKey]);
    if (error) {
      throw new Error(`Supabase delete failed: ${error.message}`);
    }
  }

  async exists(storageKey) {
    const parts = storageKey.split('/');
    const fileName = parts.pop();
    const folder = parts.join('/');
    const { data, error } = await this.client.storage
      .from(this.bucket)
      .list(folder, { search: fileName, limit: 1 });
    if (error) return false;
    return Array.isArray(data) && data.some((item) => item.name === fileName);
  }

  async healthCheck() {
    const { error } = await this.client.storage.listBuckets();
    if (error) {
      return { ok: false, driver: this.driverName, error: error.message };
    }
    return { ok: true, driver: this.driverName, bucket: this.bucket };
  }
}

module.exports = SupabaseStorageProvider;
