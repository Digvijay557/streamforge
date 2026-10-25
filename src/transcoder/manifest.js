const fs = require("fs");
const path = require("path");
const { getDefaultCacheRoot } = require("../utils/cache-path");


function getSegmentDurations(m3u8FilePath) {
    return fs.readFileSync(m3u8FilePath, 'utf8')
        .split('\n')
        .filter(line => line.startsWith('#EXTINF:'))
        .map(line => parseFloat(line.split(':')[1]));
}

function getAverageBandwidth(segmentDirectory, duration) {
    if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error(`Invalid video duration for bitrate calculation: ${duration}`);
    }

    let totalBytes = 0;
    let segmentCount = 0;

    for (const entry of fs.readdirSync(segmentDirectory, { withFileTypes: true })) {
        if (!entry.isFile() || path.extname(entry.name).toLowerCase() !== ".m4s") {
            continue;
        }

        totalBytes += fs.statSync(path.join(segmentDirectory, entry.name)).size;
        segmentCount++;
    }

    if (segmentCount === 0) {
        // Completed segments may already have been uploaded to object storage
        // and removed from the local work directory. Fall back to the ladder's
        // configured bitrate when there are no local samples to measure.
        const quality = Number(path.basename(segmentDirectory));
        const fallback = QUALITY_INFO[quality]?.bandwidth;
        if (Number.isFinite(fallback) && fallback > 0) return fallback;
        throw new Error(`No media segments found in ${segmentDirectory}`);
    }

    return Math.ceil((totalBytes * 8) / duration);
}

    const QUALITY_INFO = {
    1080: { width: 1920, height: 1080, bandwidth: 5000000 },
    720:  { width: 1280, height: 720,  bandwidth: 2800000 },
    480:  { width: 854,  height: 480,  bandwidth: 1400000 },
    360:  { width: 640,  height: 360,  bandwidth: 800000 },
    240:  { width: 426,  height: 240,  bandwidth: 400000 },
    144:  { width: 256,  height: 144,  bandwidth: 200000 }
};


function generateManifest(videoName,qualities,duration,cacheRoot = getDefaultCacheRoot()) {
    if (!qualities.length) {
    throw new Error("No qualities provided.");
}
    const segmentDurations = getSegmentDurations(path.join(cacheRoot, videoName, qualities[0].toString(), "index.m3u8"));
    const MAX_SEGMENTS = 2000;

if (segmentDurations.length > MAX_SEGMENTS) {
    return false;
}
    const manifest = {
        version:1,
        type: "vod",
        init: "init.mp4",

        video :{
            name:videoName,
            duration,
        },
        qualities: [],
        segments: segmentDurations
    }


    for (const quality of qualities) {
        const info = QUALITY_INFO[quality];
        if(!info){
            throw new Error(`Unsupported quality: ${quality}`);
        }
        const qualitySegmentDirectory = path.join(
            cacheRoot,
            videoName,
            quality.toString()
        );
        manifest.qualities.push({
            id: quality,
            ...info,
            bandwidth: getAverageBandwidth(qualitySegmentDirectory, duration)
        });
    }

        fs.writeFileSync(
        path.join(cacheRoot, videoName, "manifest.sf"),
        JSON.stringify(manifest, null, 2)
        
    );
    return true;

}

module.exports = {
    generateManifest,
    QUALITY_INFO
};
