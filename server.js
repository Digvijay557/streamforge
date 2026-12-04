// server.js

const express = require("express");
const path = require("path");
const streamforge = require("./src/streamforge"); // Change this if your entry file is different
const { createProgressEventBridge } = require('./src/queue/progress.events');
const runtimeConfig = require('./src/config/runtime.config');
const app = express();

const progressEvents = createProgressEventBridge();

progressEvents.waitUntilReady()
  .then(() => {
    console.log('📡 StreamForge queue progress bridge is connected');
  })
  .catch((error) => {
    console.error('[StreamForge] Could not connect queue progress bridge:', error);
  });

// StreamForge middleware
app.use(
    "/streamforge",
    streamforge(runtimeConfig)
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
