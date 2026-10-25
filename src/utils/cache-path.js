const os = require("os");
const path = require("path");

function getDefaultCacheRoot() {
    return path.join(os.tmpdir(), "streamforge-cache");
}

module.exports = { getDefaultCacheRoot };
