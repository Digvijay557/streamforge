const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

class LocalStorage {
  constructor(config = {}) {
    // StorageHandler passes provider config as an object. A string root is also
    // accepted for direct use in small scripts.
    const configuredRoot = typeof config === 'string' ? config : config.root;
    this.root = path.resolve(configuredRoot || '.streamforge');
  }

  normalizeKey(key) {
    let normalized = String(key || '').replace(/\\/g, '/').replace(/^\/+/, '');
    // Keep the same .streamforge/<videoName>/ key namespace as cloud storage
    // while mapping it directly beneath the configured local storage root.
    if (normalized === '.streamforge') normalized = '';
    else if (normalized.startsWith('.streamforge/')) normalized = normalized.slice('.streamforge/'.length);

    const parts = normalized.split('/').filter(Boolean);
    if (parts.some((part) => part === '.' || part === '..')) {
      throw new Error(`Invalid local storage key: ${key}`);
    }
    return parts.join(path.sep);
  }

  resolveKey(key) {
    const filePath = path.resolve(this.root, this.normalizeKey(key));
    const relative = path.relative(this.root, filePath);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`Local storage key escapes configured root: ${key}`);
    }
    return filePath;
  }

  async read(key) {
    try {
      return await fsp.readFile(this.resolveKey(key), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async stream(key) {
    const filePath = this.resolveKey(key);
    try {
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) return null;
      const stream = fs.createReadStream(filePath);
      stream.contentLength = stat.size;
      return stream;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async download(key, localPath) {
    const sourcePath = this.resolveKey(key);
    await fsp.mkdir(path.dirname(localPath), { recursive: true });
    if (path.resolve(sourcePath) !== path.resolve(localPath)) {
      await fsp.copyFile(sourcePath, localPath);
    }
    return localPath;
  }

  async exists(key) {
    try {
      const stat = await fsp.stat(this.resolveKey(key));
      return stat.isFile();
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  async head(key) {
    try {
      const stat = await fsp.stat(this.resolveKey(key));
      if (!stat.isFile()) return null;
      return {
        etag: null,
        size: stat.size,
        lastModified: stat.mtime.toISOString(),
      };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  }

  async list(folderPath = '') {
    const normalizedFolder = String(folderPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const mapsVideoNamespace = normalizedFolder === '.streamforge' || normalizedFolder.startsWith('.streamforge/');
    const basePath = this.resolveKey(normalizedFolder);
    const output = [];

    const walk = async (directory) => {
      let entries;
      try {
        entries = await fsp.readdir(directory, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
      }

      for (const entry of entries) {
        const entryPath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
          await walk(entryPath);
        } else if (entry.isFile()) {
          const relative = path.relative(this.root, entryPath).split(path.sep).join('/');
          output.push(mapsVideoNamespace ? `.streamforge/${relative}` : relative);
        }
      }
    };

    await walk(basePath);
    return output;
  }

  async upload(localPath, key) {
    const destination = this.resolveKey(key);
    await fsp.mkdir(path.dirname(destination), { recursive: true });
    if (path.resolve(localPath) !== destination) {
      await fsp.copyFile(localPath, destination);
    }
    return destination;
  }
}

module.exports = LocalStorage;
