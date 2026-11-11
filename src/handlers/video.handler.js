const path = require("path");
const fsp = require("fs/promises");
const { generateHLS } = require("../transcoder/ffmpeg");
const { resolveSourceFile } = require("../storage/source");
let nextVideoRequestId = 0;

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
        const keepLocalFiles = config?.localStorage === true;
        let resolvePlayable;
        const firstPlayable = new Promise((resolve) => { resolvePlayable = resolve; });
        const generation = generateHLS(
            source.path,
            videoPath,
            storage,
            0,
            config.cache,
            keepLocalFiles,
            source,
            resolvePlayable
        );
        const generationOutcome = generation.then(
            (result) => ({ type: 'complete', result }),
            (error) => {
                console.error('[StreamForge] Background transcode failed', {
                    videoName,
                    error: error.message,
                });
                return { type: 'failed', error };
            }
        );
        const outcome = await Promise.race([
            firstPlayable.then((result) => ({ type: 'playable', result })),
            generationOutcome,
        ]);
        if (outcome.type === 'failed') throw outcome.error;
        const result = outcome.result;

        console.info("[StreamForge] Video response is ready", {
            requestId,
            videoName,
            skipped: Boolean(result.skipped),
            protocol: result.protocol,
            firstPlayableRendition: outcome.type === 'playable',
            fullTranscodeCompleted: outcome.type === 'complete',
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
