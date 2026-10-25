const listeners = new Map();
const latestProgress = new Map();

function emitProgress(videoPath, progress) {
    latestProgress.set(videoPath, progress);
    const videoListeners = listeners.get(videoPath);
    console.log("emitprog"  + videoPath);
    
    if (!videoListeners) return;

    for (const listener of videoListeners) {
        listener(progress);
    }
}

function onProgress(videoPath, listener) {
    console.log("opprgress");
    if (!listeners.has(videoPath)) {
        console.log("opprgress");
        
        listeners.set(videoPath, new Set());
    }

    listeners.get(videoPath).add(listener);
    const latest = latestProgress.get(videoPath);
    if (latest) listener(latest);
}

function offProgress(videoPath, listener) {
    const videoListeners = listeners.get(videoPath);

    if (!videoListeners) return;

    videoListeners.delete(listener);

    if (videoListeners.size === 0) {
        listeners.delete(videoPath);
    }
}

module.exports = {
    emitProgress,
    onProgress,
    offProgress,
    clearProgress: (videoPath) => latestProgress.delete(videoPath),
};
