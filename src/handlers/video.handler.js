const path = require("path");
const fsp = require("fs/promises");
const { resolveSourceFile } = require("../storage/source");
const { QueueEvents } = require('bullmq');
const {
    createTranscodeQueue,
    getTranscodeJobId,
    TRANSCODE_QUEUE_NAME,
} = require('../queue/transcode.queue');
const { createRedisConnection } = require('../queue/redis');
let nextVideoRequestId = 0;

const transcodeQueue = createTranscodeQueue();
const transcodeQueueEvents = new QueueEvents(TRANSCODE_QUEUE_NAME, {
    connection: createRedisConnection(),
});

async function videoHandler(req, res, config = {}, storage) {
    const requestId = ++nextVideoRequestId;
    try {
        let videoFile = decodeURIComponent(req.path.split("/").pop() || "");
        if (!videoFile || path.basename(videoFile) !== videoFile || videoFile === "." || videoFile === "..") {
            return res.status(400).json({ error: "Invalid video name." });
        }

        const videoName = path.parse(videoFile).name;
        console.info("[StreamForge] Video request received", { requestId, videoFile });
        const source = await resolveSourceFile(videoFile, config, storage);
        if (!source) return res.status(404).json({ error: `Video not found: ${videoFile}` });

        const videoPath = `/${videoFile}`;
        const jobId = getTranscodeJobId(videoName);

        // A BullMQ completed record can outlive the R2 output. If the output
        // was manually deleted, discard that stale completed job so the next
        // request creates a fresh transcode instead of returning a dead result.
        const existingJob = await transcodeQueue.getJob(jobId);
        if (existingJob) {
            const state = await existingJob.getState();
            if (state === 'completed') {
                const manifestExists = typeof storage?.exists === 'function'
                    ? await storage.exists(`.streamforge/${videoName}/manifest.sf`)
                    : false;
                if (!manifestExists) {
                    console.warn('[StreamForge] Removing stale completed transcode job', {
                        videoName,
                        jobId,
                    });
                    await existingJob.remove();
                }
            }
        }

        const job = await transcodeQueue.add(
            'transcode',
            {
                videoFile,
                videoName,
                videoPath,
                runTranscode: true,
            },
            { jobId }
        );
        console.info('[StreamForge] Joining or creating transcode job', {
            requestId,
            videoName,
            jobId: job.id,
        });

        const result = await job.waitUntilFinished(transcodeQueueEvents);

        console.info("[StreamForge] Video response is ready", {
            requestId,
            videoName,
            skipped: Boolean(result.skipped),
            protocol: result.protocol,
            workerJobId: job.id,
            fullTranscodeCompleted: true,
        });
        
        const protocol = result.protocol;
        console.log("proto" + protocol);
        const entryPoint = protocol === "sf" ? "manifest.sf" : "master.m3u8";
        const key = `.streamforge/${videoName}/${entryPoint}`;
        const localEntryPoint = path.join(
            path.resolve(config.cache),
            videoName,
            entryPoint
        );
        const content = result.localReady && config.localStorage === true
            ? await fsp.readFile(localEntryPoint, "utf8")
            : await storage.read(key);

        if (content == null) {
            throw new Error(`Generated entry point is missing from storage: ${key}`);
        }
        if (protocol === "sf") {
            try {
                const manifest = JSON.parse(content);
                console.info('[StreamForge] Serving SF manifest', {
                    videoName,
                    qualities: manifest.qualities?.map((entry) => entry.id) || [],
                });
            } catch (error) {
                console.warn('[StreamForge] Generated SF manifest is invalid JSON', {
                    videoName,
                    error: error.message,
                });
            }
        }
        if (res.destroyed || res.writableEnded) return;

        res.setHeader('Cache-Control', 'no-store');
        res.type(protocol === "sf"
            ? "application/vnd.streamforge.manifest+json"
            : "application/vnd.apple.mpegurl");
        return res.send(content);

    } catch (err) {
        console.error(`[StreamForge] Video handler failed (requestId=${requestId}):`, err);

        if (!res.headersSent) {
            return res.status(500).json({
                error: "Internal Server Error",
                requestId
            });
        }

        res.destroy(err);
    }
}

module.exports = videoHandler;
