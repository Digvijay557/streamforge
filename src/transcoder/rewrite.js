const fs = require("fs");

module.exports.rewritePlaylist = function (filePath, videoName, quality = null) {


    if (!filePath) {
        throw new Error("filePath is required.");
    }
    if (!videoName) {
        throw new Error("videoName is required.");
    }
    
let content;
    try {
    content = fs.readFileSync(filePath, "utf8");
} catch (err) {
    //console.error("[StreamForge] Failed to read playlist:", filePath);
    throw err;
}

    const lines = content.split("\n");
    const streamBase = `/streamforge/stream/${videoName}/`;

    const updated = lines.map(line => {

        // Master playlist
        if (line.endsWith(".m3u8")) {
            return line.startsWith(streamBase) ? line : `${streamBase}${line}`;
        }

        // Initialization segment
        if (line.startsWith("#EXT-X-MAP:")) {
            return `#EXT-X-MAP:URI="/streamforge/stream/${videoName}/${quality}/init.mp4"`;
        }

        // Media fragments
        if (line.endsWith(".m4s")) {
            const qualityBase = `${streamBase}${quality}/`;
            return line.startsWith(qualityBase) ? line : `${qualityBase}${line}`;
        }

        return line;

    });

    try {
    fs.writeFileSync(filePath, updated.join("\n"));
} catch (err) {
    //console.error("[StreamForge] Failed to write playlist:", filePath);
    throw err;
}
};