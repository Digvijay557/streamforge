const { QueueEvents } = require('bullmq');

const { createRedisConnection } = require('./redis');
const { TRANSCODE_QUEUE_NAME } = require('./transcode.queue');
const { emitProgress } = require('../services/progress.manager');

function createProgressEventBridge(redisConfig = {}) {
  const queueEvents = new QueueEvents(TRANSCODE_QUEUE_NAME, {
    connection: createRedisConnection(redisConfig),
  });

  queueEvents.on('progress', ({ jobId, data }) => {
    if (!data?.videoPath) {
      console.warn('Progress event has no video path:', jobId);
      return;
    }

    emitProgress(data.videoPath, data);
  });

  queueEvents.on('error', (error) => {
    console.error('[StreamForge] Queue event error:', error);
  });

  return queueEvents;
}

module.exports = { createProgressEventBridge };