require('dotenv').config();
const { getDefaultCacheRoot } = require('../utils/cache-path');

// Shared by the Express process and the BullMQ worker process. Keep secrets in
// environment variables so they are not copied into Redis job payloads.
const runtimeConfig = {
  cache: process.env.STREAMFORGE_CACHE || getDefaultCacheRoot(),
  localStorage: process.env.STREAMFORGE_LOCAL_STORAGE !== 'false',
  source: process.env.STREAMFORGE_SOURCE || 'test-vids',
  storage: {
    provider: process.env.STREAMFORGE_STORAGE_PROVIDER || 'r2',
    config: {
      region: process.env.R2_REGION || 'auto',
      bucket: process.env.R2_BUCKET || '',
      endpoint: process.env.R2_ENDPOINT || undefined,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
      },
    },
  },
};

module.exports = runtimeConfig;
