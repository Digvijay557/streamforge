const fs = require("fs");
const path = require("path");
const { getDefaultCacheRoot } = require("../utils/cache-path");

function createMasterPlaylist(videoName, quality, cacheRoot = getDefaultCacheRoot()) {
    if (!videoName) {
    throw new Error("No videoName provided.");
}



const masterPath = path.join(cacheRoot, videoName, "master.m3u8");
let content = fs.existsSync(masterPath)
    ? fs.readFileSync(masterPath, "utf8")
    : "#EXTM3U\n\n";

    const bandwidthMap = {
        1080: 5000000,
        720: 2800000,
        480: 1400000,
        360: 800000,
        240: 400000,
        144: 200000
    };

    const resolutionMap = {
        1080: "1920x1080",
        720: "1280x720",
        480: "854x480",
        360: "640x360",
        240: "426x240",
        144: "256x144"
    };

  if (!bandwidthMap[quality] || !resolutionMap[quality]) {
      throw new Error(`Unsupported quality: ${quality}`);
    }

    if (content.split(/\r?\n/).some((line) => {
        const playlist = line.trim();
        return playlist === `${quality}/index.m3u8` ||
            playlist.endsWith(`/${quality}/index.m3u8`);
    })) {
        return;
    }

    if (!content.startsWith("#EXTM3U")) {
        content = `#EXTM3U\n\n${content}`;
    }

    content += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidthMap[quality]},RESOLUTION=${resolutionMap[quality]}\n`;
    content += `${quality}/index.m3u8\n\n`;

    try{
        fs.writeFileSync(masterPath, content);
    }catch (err) {
        console.error("[StreamForge] Failed to write master playlist.");
        console.error(err);

        throw new Error("Failed to create master.m3u8.");
    }

    }

module.exports = {
    createMasterPlaylist
}; 
