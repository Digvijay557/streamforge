const fs = require("fs/promises");
const path = require("path");

function normalizePrefix(prefix) {
    return String(prefix || "").replace(/^\/+|\/+$/g, "");
}

function sourceFingerprint(details) {
    if (details?.etag) {
        return { etag: details.etag, size: details.size ?? null };
    }
    return { size: details.size ?? null, lastModified: details.lastModified ?? null };
}

async function resolveSourceFile(videoFile, config = {}, storage) {
    const localSource = config.sourceType === "local" || config.storage?.provider === "local" || !storage;
    if (localSource) {
        if (!config.source) throw new Error("Video source directory or storage prefix is not configured.");
        const sourceDirectory = path.resolve(config.source);
        const sourcePath = path.resolve(sourceDirectory, videoFile);
        if (!sourcePath.startsWith(`${sourceDirectory}${path.sep}`)) {
            throw new Error("Invalid video source path.");
        }
        const stat = await fs.stat(sourcePath).catch((err) => {
            if (err.code === "ENOENT") return null;
            throw err;
        });
        if (!stat?.isFile()) return null;
        return {
            path: sourcePath,
            key: null,
            fingerprint: { size: stat.size, mtimeMs: stat.mtimeMs },
            videoName: path.parse(videoFile).name,
            remote: false,
        };
    }

    if (typeof storage.head !== "function" || typeof storage.presignedUrl !== "function") {
        throw new Error("Cloud storage must implement head(key) and presignedUrl(key).");
    }

    const prefix = normalizePrefix(config.source ?? config.storage?.source);
    const key = [prefix, videoFile].filter(Boolean).join("/");
    const details = await storage.head(key);
    if (!details) return null;
    const fingerprint = sourceFingerprint(details);
    const url = await storage.presignedUrl(key);
    return { path: url, key, fingerprint, size: details.size, videoName: path.parse(videoFile).name, remote: true };
}

module.exports = { resolveSourceFile, sourceFingerprint };
