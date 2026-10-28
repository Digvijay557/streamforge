// server.js

const express = require("express");
const path = require("path");
const { getDefaultCacheRoot } = require("./src/utils/cache-path");
const streamforge = require("./src/streamforge"); // Change this if your entry file is different

const app = express();

// StreamForge middleware
app.use(
    "/streamforge",
    streamforge({
        cache: getDefaultCacheRoot(),
        localStorage:true,
        source: "videos",
        storage: {
            provider: "local",
            config: {
            }
        }
    })
);

// Serve the player from this same server instead of a workspace live-reload
// server. Transcoding creates and updates files under .streamforge while the
// page is open; a file-watching preview server can mistake those writes for
// source edits and reload the browser during every progress update.
app.use(express.static(path.join(__dirname, "src/sfplayer")));

// Start server
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`🚀 Running on http://localhost:${PORT}`);
});
