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
        source: "test-vid",
        storage: {
            provider: "s3",
            config: {
                region: "ap-southeast-2",
                bucket: "diggu-private27062007",
                credentials: {
                    accessKeyId: "AKIAZ5YTBLB7EFUIDTAZ",
                    secretAccessKey: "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",
                },
            },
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
