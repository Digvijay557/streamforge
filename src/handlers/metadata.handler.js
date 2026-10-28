const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { getVideoInfo } = require("../transcoder/ffprobe");
const { QUALITY_INFO } = require("../transcoder/manifest");
const { resolveSourceFile } = require("../storage/source");
const { getDefaultCacheRoot } = require("../utils/cache-path");

function parseMetadata(value) {
    if (!value) return null;
    try {
        const parsed = typeof value === "string" ? JSON.parse(value) : value;
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
        return null;
    }
}

async function metadataHandler(req, res, config = {}, storage) {
    let videoFile;
    try {
        videoFile = decodeURIComponent(req.path.slice("/metadata/".length));
    } catch {
        return res.status(400).json({ error: "Invalid video name." });
    }

    if (!videoFile || path.basename(videoFile) !== videoFile || videoFile === "." || videoFile === "..") {
        return res.status(400).json({ error: "Invalid video name." });
    }

    const videoName = path.parse(videoFile).name;
    const useLocalStorage = config.localStorage === true;
    const cacheDirectory = path.resolve(config.cache || getDefaultCacheRoot());
    const metadataPath = path.join(cacheDirectory, videoName, "meta.sf");
    console.log(metadataPath);
    console.log(videoFile);
    
    
    try {
        const source = await resolveSourceFile(videoFile, config, storage);
        console.log(source);
        
        if (!source) return res.status(404).json({ error: `Video not found: ${videoFile}` });

        const cloudMetadataKey = source.key
            ? `${String(config.metadataPrefix || "metadata").replace(/^\/+|\/+$/g, "")}/${crypto.createHash("sha256").update(source.key).digest("hex")}.sf`
            : null;

        let metadata = null;
        if (cloudMetadataKey && typeof storage?.read === "function") {
            try {
                metadata = parseMetadata(await storage.read(cloudMetadataKey));
            } catch (err) {
                // Cloud metadata is a cache. A missing GetObject permission or
                // transient S3 failure must not prevent probing the source.
                console.warn("[StreamForge] Cloud metadata cache read failed; falling back to local metadata/ffprobe", {
                    key: cloudMetadataKey,
                    error: err.message,
                });
            }
        }
        if (!metadata && useLocalStorage) {
            metadata = parseMetadata(await fs.readFile(metadataPath, "utf8").catch(() => null));
        }

        const currentFingerprint = JSON.stringify(source.fingerprint);
        if (!metadata || JSON.stringify(metadata.source) !== currentFingerprint) {
            metadata = await getVideoInfo(source.path, cacheDirectory, videoName);
            metadata.source = source.fingerprint;
            await fs.mkdir(path.dirname(metadataPath), { recursive: true });
            await fs.writeFile(metadataPath, JSON.stringify(metadata, null, 2), "utf8");
            if (cloudMetadataKey && typeof storage?.upload === "function") {
                try {
                    await storage.upload(metadataPath, cloudMetadataKey);
                } catch (err) {
                    // The local cache is enough to serve this request. Cloud
                    // cache write access is optional.
                    console.warn("[StreamForge] Cloud metadata cache upload failed; continuing with local metadata", {
                        key: cloudMetadataKey,
                        error: err.message,
                    });
                }
            }
        }

        let generatedManifest = useLocalStorage
            ? parseMetadata(await fs.readFile(
                path.join(cacheDirectory, videoName, "manifest.sf"), "utf8"
            ).catch(() => null))
            : null;
        if (!generatedManifest && typeof storage?.read === "function") {
            try {
                generatedManifest = parseMetadata(await storage.read(`videos/${videoName}/manifest.sf`));
            } catch (err) {
                console.warn("[StreamForge] Generated manifest read failed; using configured bitrate fallback", {
                    videoName,
                    error: err.message,
                });
            }
        }

        const qualityBitrates = Object.fromEntries(
            metadata.qualities
                .map((quality) => {
                    const generatedQuality = generatedManifest?.qualities?.find(
                        (entry) => String(entry.id) === String(quality)
                    );
                    const bitrate = generatedQuality?.bandwidth
                        ?? metadata.qualityBitrates?.[quality]
                        ?? QUALITY_INFO[quality]?.bandwidth;
                    return [quality, bitrate];
                })
                .filter(([, bitrate]) => Number.isFinite(bitrate) && bitrate > 0)
        );

        return res.json({ ...metadata, qualityBitrates });
    } catch (err) {
        // Log the real exception (selected fields only: never the client config/credentials)
        // and give the client an id it can quote to find this line.
        const errorId = crypto.randomBytes(4).toString("hex");
        console.error(`[StreamForge] Metadata handler failed (errorId=${errorId})`, {
            videoFile,
            name: err?.name,
            code: err?.code,
            httpStatus: err?.$metadata?.httpStatusCode,
            message: err?.message,
            stack: err?.stack,
        });
        return res.status(500).json({ error: "Failed to read video metadata.", errorId });
    }
}

module.exports = metadataHandler;
