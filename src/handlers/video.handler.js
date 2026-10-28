const path = require("path");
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
        const result = await generateHLS(
            source.path,
            videoPath,
            storage,
            0,
            config.cache,
            keepLocalFiles
        );
        console.info("[StreamForge] Video request transcode resolved", {
            requestId,
            videoName,
            skipped: Boolean(result.skipped),
            protocol: result.protocol,
        });
        
        const protocol = result.protocol;
        console.log("proto" + protocol);
        const entryPoint = protocol === "sf" ? "manifest.sf" : "master.m3u8";
        const key = `videos/${videoName}/${entryPoint}`;
        const content = await storage.read(key);

        if (content == null) {
            throw new Error(`Generated entry point is missing from storage: ${key}`);
        }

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
