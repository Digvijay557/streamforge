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
        source: "test-vids",
        storage: {
            provider: "r2",
             config: {
                region: "auto",
                bucket: "diggu-pvtt",
                credentials: {
                    accessKeyId: "76fa944be6d6f0c1873047e38b2b1698",
                    secretAccessKey: "8bb321a775fd2e5bd47e0f625e7e81da840babe3537f0d9f2264e6cd8c00ab9f",
                },
                endpoint: "https://bffaecfd011cab0b55f97354e71d11af.r2.cloudflarestorage.com"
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
