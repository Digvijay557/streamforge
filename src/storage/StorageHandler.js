const S3Storage = require('./providers/s3');
const LocalStorage = require('./providers/local')
class Storage {
  constructor(provider, config) {
    const make = Storage.providers[provider];
    if (!make) throw new Error(`Unknown storage provider: ${provider}`);
    this.impl = make(config);
  }

  read(key)                         { return this.impl.read(key); }            // returns string
  download(key, localPath)          { return this.impl.download(key, localPath); }
  upload(localPath, key, opts = {}) { return this.impl.upload(localPath, key, opts); }
  exists(key)                       { return this.impl.exists(key); }
  head(key)                         { return this.impl.head(key); }
  list(folderPath)                  { return this.impl.list(folderPath); }
  stream(key)                       { return this.impl.stream(key); }
  presignedUrl(key, expiresIn)      { return this.impl.presignedUrl(key, expiresIn); }
  publicUrl(key)                    { return this.impl.publicUrl(key); }
}

Storage.providers = {
  s3: (cfg) => new S3Storage(cfg),
  r2: (cfg) => new S3Storage(cfg),
  local: (cfg) => new LocalStorage(cfg),
};

module.exports = Storage;
