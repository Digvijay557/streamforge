const { Worker } = require('bullmq');
const { createRedisConnection } = require('../queue/redis');
const { TRANSCODE_QUEUE_NAME } = require('../queue/transcode.queue');
const { setTimeout: wait } = require('node:timers/promises');

const worker = new Worker(
  TRANSCODE_QUEUE_NAME,
  async (job) => {
    console.log('Worker received:', job.id, job.data);

for (const percent of [0, 25, 50, 75, 100]) {
  const progress = {
  videoPath: job.data.videoPath,
  stage: 'testing',
  percent,
};;

  await job.updateProgress(progress);
  console.log('Progress saved:', progress);

  if (percent < 100) {
    await wait(1000*percent);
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