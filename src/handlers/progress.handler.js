const {
    onProgress,
    offProgress
} = require("../services/progress.manager");

function progressHandler(req, res) {

    const videoPath = req.path.slice(0, -"/progress".length);
    console.log("progress" + videoPath);
    // SSE headers
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    // Send headers immediately
    res.flushHeaders();

    const listener = (progress) => {
        res.write(`data: ${JSON.stringify(progress)}\n\n`);
    };
    console.log("progressss" + videoPath);
    
    onProgress(videoPath,listener);

    // For a GET request, IncomingMessage "close" can fire as soon as the
    // request has been fully read (which is immediately for SSE). Listen on
    // the response instead so the progress subscription stays alive until
    // the EventSource client actually disconnects.
    res.on("close", () => {
        offProgress(videoPath,listener);
    });
}

module.exports = progressHandler;
