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
            provider: "r2",
            config: {
                region: "auto",
                bucket: "diggu-pvt",
                credentials: {
                    accessKeyId: "f4a9768675c5ba2cf16116e09af2c0b7",
                    secretAccessKey: "6a1c2aceab1eabeba155dc76a66f77327997a074e2332b1ddc149ccc5e0b6c60",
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
