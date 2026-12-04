const { Worker } = require('bullmq');
const { createRedisConnection } = require('../queue/redis');
const { TRANSCODE_QUEUE_NAME } = require('../queue/transcode.queue');
const { setTimeout: wait } = require('node:timers/promises');
const Storage = require('../storage/StorageHandler');
const { resolveSourceFile } = require('../storage/source');
const { generateHLS } = require('../transcoder/ffmpeg');
const runtimeConfig = require('../config/runtime.config');

const worker = new Worker(
  TRANSCODE_QUEUE_NAME,
  async (job) => {
    console.log('Worker received:', job.id, job.data);

    // Keep the small fake job available for queue testing. Real jobs set
    // runTranscode=true and use the same generateHLS pipeline as StreamForge.
    if (job.data.runTranscode) {
      const storage = new Storage(
        runtimeConfig.storage.provider,
        runtimeConfig.storage.config
      );
      const videoFile = job.data.videoFile || job.data.videoName;
      const source = await resolveSourceFile(videoFile, runtimeConfig, storage);
      if (!source) throw new Error(`Source video not found: ${videoFile}`);

      // FFmpeg reports progress synchronously, while Redis updates are async.
      // Serialize them so a late 97% write cannot overwrite a newer 98/99%
      // update in Redis.
      let progressWrites = Promise.resolve();
      const publishProgress = (progress) => {
        progressWrites = progressWrites.then(() => job.updateProgress({
          videoPath: job.data.videoPath || `/${videoFile}`,
          ...progress,
        }));
        return progressWrites;
      };

      const result = await generateHLS(
        source.path,
        job.data.videoPath || `/${videoFile}`,
        storage,
        0,
        runtimeConfig.cache,
        runtimeConfig.localStorage,
        source,
        null,
        publishProgress
      );

      await progressWrites;

      return result;
    }

for (const percent of [0, 25, 50, 75, 100]) {
  const progress = {
  videoPath: job.data.videoPath,
  stage: 'testing',
  percent,
};;

  await job.updateProgress(progress);
  console.log('Progress saved:', progress);

  if (percent < 100) {
    await wait(1000);
  }
}

return {
  message: 'Test job completed',
};
  },
  {
    connection: createRedisConnection(),
    concurrency: 1,
  }
);

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed`);
});

worker.on('failed', (job, error) => {
  console.error(`Job ${job?.id} failed:`, error.message);
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[StreamForge] Worker received ${signal}; finishing active jobs...`);

  try {
    // BullMQ stops taking new jobs and waits for the active job to finish.
    await worker.close();
    console.log('[StreamForge] Worker shut down cleanly');
    process.exitCode = 0;
  } catch (error) {
    console.error('[StreamForge] Worker shutdown failed:', error.message);
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });
