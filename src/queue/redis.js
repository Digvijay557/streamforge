const IORedis = require('ioredis');

/**
 * Make a dedicated Redis connection for one BullMQ component.
 *
 * Each Queue, Worker, and QueueEvents instance should receive its own
 * connection because BullMQ uses blocking Redis commands internally.
 */
function createRedisConnection(config = {}) {
    const redis = config.redis || config;

    return new IORedis({
        host: redis.host || process.env.REDIS_HOST || '127.0.0.1',
        port: Number(redis.port || process.env.REDIS_PORT || 6379),
        ...(redis.username ? { username: redis.username } : {}),
        ...(redis.password ? { password: redis.password } : {}),
        ...(redis.tls ? { tls: redis.tls === true ? {} : redis.tls } : {}),
        // BullMQ workers must not fail a job merely because Redis briefly
        // reconnects. The worker handles its own reconnect lifecycle.
        maxRetriesPerRequest: null,
    });
}

module.exports = { createRedisConnection };
