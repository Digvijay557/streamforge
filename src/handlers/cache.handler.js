const fs = require("fs");
const path = require("path");
const { getDefaultCacheRoot } = require("../utils/cache-path");

const MIME_TYPES = {
    ".m3u8": "application/vnd.apple.mpegurl",
    ".m4s": "video/iso.segment",
    ".mp4": "video/mp4",
    ".sf": "application/vnd.streamforge.manifest+json"
};

async function cacheHandler(req, res, config = {}, storage) {
    let relativePath;
    try {
        relativePath = decodeURIComponent(req.path.replace(/^\/stream\//, ""));
    } catch {
        return res.status(400).json({ error: "Invalid stream path." });
    }

    if (!relativePath || path.isAbsolute(relativePath) || relativePath.split(/[\\/]/).includes("..")) {
        return res.status(400).json({ error: "Invalid stream path." });
    }

    const cacheRoot = path.resolve(config.cache || getDefaultCacheRoot());
    const cacheFile = path.resolve(cacheRoot, relativePath);
    if (!cacheFile.startsWith(`${cacheRoot}${path.sep}`)) {
        return res.status(400).json({ error: "Invalid stream path." });
    }

    const ext = path.extname(relativePath);

    res.type(MIME_TYPES[ext] || "application/octet-stream");

    // Retained local transcode files are an opt-in cache. When localStorage is
    // off, read from the configured storage provider even if a stale work file
    // happens to remain in the cache directory.
    const localExists = config.localStorage === true && fs.existsSync(cacheFile);
    const key = `.streamforge/${relativePath.replace(/\\/g, "/")}`;
    const remoteObject = !localExists && typeof storage?.stream === "function"
        ? await storage.stream(key)
        : null;

    if (!localExists && !remoteObject) {
        return res.status(404).json({ error: "Stream object not found." });
    }

    const stream = localExists
        ? fs.createReadStream(cacheFile)
        : (remoteObject.Body || remoteObject);
    const contentLength = remoteObject?.ContentLength ?? remoteObject?.contentLength;
    if (!localExists && contentLength != null) {
        res.setHeader("Content-Length", contentLength);
    }

    stream.on("error", (err) => {
        console.error("Cache stream error:", err);

        if (!res.headersSent) {
            return res.status(500).json({
                error: "Failed to read cached file."
            });
        }

        res.destroy(err);
    });

    res.on("close", () => {
        stream.destroy();
    });

    stream.pipe(res);

    return true;
}

module.exports = cacheHandler;
