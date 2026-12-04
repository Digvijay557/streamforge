const {
  createTranscodeQueue,
  getTranscodeJobId,
} = require('../queue/transcode.queue');

async function main() {
  const queue = createTranscodeQueue();

  const videoName = 'demo10.mp4';

  const job = await queue.add(
    'transcode',
    {
  videoName,
  videoPath: `/${videoName}`,
  requestedBy: 'manual-test',
},
    {
      jobId: getTranscodeJobId(videoName),
    }
  );

  console.log('Job added:', job.id);

  await queue.close();
}

main().catch((error) => {
  console.error('Could not add test job:', error);
  process.exitCode = 1;
});
