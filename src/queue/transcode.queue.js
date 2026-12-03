const { Queue } = require('bullmq');
const { createRedisConnection } = require('./redis');

const TRANSCODE_QUEUE_NAME = 'streamforge-transcode';

function createTranscodeQueue(redisConfig = {}) {
    return new Queue(TRANSCODE_QUEUE_NAME, {
        connection: createRedisConnection(redisConfig),
        defaultJobOptions: {
            attempts: 3,
            backoff: {
                type: 'exponential',
                delay: 5_000,
            },
            removeOnComplete: {
                age: 24 * 60 * 60,
                count: 1_000,
            },
            removeOnFail: false,
        },
    });
}

/**
 * A stable ID ensures simultaneous requests for the same source share one
 * transcode job. BullMQ job IDs cannot contain ':' because it is used in
 * Redis keys.
 */
function getTranscodeJobId(videoName) {
    const safeName = String(videoName)
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 120);

    if (!safeName) throw new Error('A video name is required for a transcode job.');
    return `transcode-${safeName}`;
}

module.exports = {
    TRANSCODE_QUEUE_NAME,
    createTranscodeQueue,
    getTranscodeJobId,
};
