const fs = require("fs/promises");
const path = require("path");
const { getVideoInfo } = require("../transcoder/ffprobe");
const { QUALITY_INFO } = require("../transcoder/manifest");

async function metadataHandler(req, res, config = {}) {
    let videoFile;
    try {
        videoFile = decodeURIComponent(req.path.slice("/metadata/".length));
    } catch (err) {
        return res.status(400).json({ error: "Invalid video name." });
    }
    console.log(videoFile);
    

    if (
        !videoFile ||
        path.basename(videoFile) !== videoFile ||
        videoFile === "." ||
        videoFile === ".."
    ) {
        return res.status(400).json({ error: "Invalid video name." });
    }

    if (!config.source) {
        return res.status(500).json({ error: "Video source directory is not configured." });
    }

    const sourceDirectory = path.resolve(config.source);
    const sourcePath = path.resolve(sourceDirectory, videoFile);
    if (!sourcePath.startsWith(`${sourceDirectory}${path.sep}`)) {
        return res.status(400).json({ error: "Invalid video name." });
    }

    const videoName = path.parse(videoFile).name;
    const cacheDirectory = path.resolve(
        config.cache || path.join(process.cwd(), ".streamforge")
    );
    const metadataPath = path.join(cacheDirectory, videoName, "meta.sf");

    try {
        let metadata;
        try {
            metadata = JSON.parse(await fs.readFile(metadataPath, "utf8"));
        } catch (err) {
            if (err.code !== "ENOENT") {
                throw err;
            }

            const sourceStats = await fs.stat(sourcePath).catch(sourceError => {
                if (sourceError.code === "ENOENT") return null;
                throw sourceError;
            });
            if (!sourceStats || !sourceStats.isFile()) {
                return res.status(404).json({ error: `Video not found: ${videoFile}` });
            }

            metadata = await getVideoInfo(sourcePath, cacheDirectory);
        }

        let generatedManifest = null;
        try {
            generatedManifest = JSON.parse(
                await fs.readFile(path.join(cacheDirectory, videoName, "manifest.sf"), "utf8")
            );
        } catch (err) {
            if (err.code !== "ENOENT") {
                throw err;
            }
        }

        const qualityBitrates = Object.fromEntries(
            metadata.qualities
                .map(quality => {
                    const generatedQuality = generatedManifest?.qualities?.find(
                        entry => String(entry.id) === String(quality)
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
        console.error(`[StreamForge] Failed to read metadata for ${videoFile}:`, err);
        return res.status(500).json({ error: "Failed to read video metadata." });
    }
}

module.exports = metadataHandler;
