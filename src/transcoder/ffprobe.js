const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const { QUALITY_INFO } = require("./manifest");
const { getDefaultCacheRoot } = require("../utils/cache-path");

function planQualities(height) {
    if (!Number.isFinite(height) || height <= 0) {
        throw new Error(`Invalid source height: ${height}`);
    }

    const LADDER = [1080, 720, 480, 360, 240, 144];
    
    
        const qualities = LADDER.filter((q) => height >= q);
        

    if (qualities.length === 0) {
        qualities.push(height);
    }

    return qualities;
}

async function getVideoInfo(videoPath, cacheDirectory = getDefaultCacheRoot(), sourceVideoName = path.parse(String(videoPath).split('?')[0]).name) {

    return new Promise((resolve, reject) => {
        execFile("ffprobe", [
            "-v", "quiet",
            "-print_format", "json",
            "-show_format",
            "-show_streams",
            videoPath,
        ], (error, stdout, stderr) => {

                if (error) {
                    // Do not log stderr here: for remote inputs it can contain a signed URL.
                    return reject(new Error(`ffprobe failed for ${sourceVideoName} (exit ${error.code ?? 'unknown'})`));
                }

            try {
                if  (!stdout.trim())return reject(new Error('ffprobe returned no output'));

                let info;
                try {
                    info = JSON.parse(stdout);
                } catch (err) {
                    console.error("[StreamForge] Invalid ffprobe JSON output:", err.message);
                    return reject(err);
                }

                const videoName = sourceVideoName;
                const video = (info.streams || []).find(stream => stream.codec_type === 'video') || null;
                const audio = (info.streams || []).find(stream => stream.codec_type === 'audio') || null;
                if (!video && !audio) {
                    return reject(new Error("Video or audio stream not found."));
                }

                const meta = {
                    videoName,
                    duration: info.format && info.format.duration,
                    qualities: video ? planQualities(video.height) : [],
                };
                meta.qualityBitrates = Object.fromEntries(
                    meta.qualities
                        .filter(quality => QUALITY_INFO[quality])
                        .map(quality => [quality, QUALITY_INFO[quality].bandwidth])
                );
                console.log("meta uwu:" + meta);
                console.log(meta);
                const metaDirectory = path.join(cacheDirectory, videoName);
                fs.mkdirSync(metaDirectory, { recursive: true });
                fs.writeFileSync(
                    path.join(metaDirectory, "meta.sf"),
                    JSON.stringify(meta, null, 2)
                );

                resolve(
                    meta
                );
            } catch (err) {
                console.error("[StreamForge] Failed to process ffprobe output:", err.message);
                reject(err);
            }

        });

    });

}

module.exports = {
    getVideoInfo
};
