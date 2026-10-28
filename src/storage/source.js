const fs = require("fs/promises");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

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
    const cacheDirectory = path.resolve(config.sourceCache || path.join(os.tmpdir(), "streamforge-sources"));
    const localSource = config.sourceType === "local" || config.storage?.provider === "local" || !storage;
    console.log(cacheDirectory);
    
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
            fingerprint: sourceFingerprint({ size: stat.size, lastModified: stat.mtimeMs }),
        };
    }

    if (typeof storage.download !== "function" || typeof storage.head !== "function") {
        throw new Error("Cloud storage must implement head(key) and download(key, localPath).");
    }

    const prefix = normalizePrefix(config.source ?? config.storage?.source);
    const key = [prefix, videoFile].filter(Boolean).join("/");
    console.log(key);
    
    const details = await storage.head(key);
    console.log(details);
    
    if (!details) return null;

    const hash = crypto.createHash("sha256").update(key).digest("hex");
    const localPath = path.join(cacheDirectory, ".sources", hash, path.basename(videoFile));
    const fingerprint = sourceFingerprint(details);
    const fingerprintPath = `${localPath}.source.json`;

    let cachedFingerprint;
    try {
        cachedFingerprint = JSON.parse(await fs.readFile(fingerprintPath, "utf8"));
    } catch { /* source has not been staged, or the sidecar is stale */ }

    if (JSON.stringify(cachedFingerprint) !== JSON.stringify(fingerprint)) {
        await storage.download(key, localPath);
        await fs.writeFile(fingerprintPath, JSON.stringify(fingerprint), "utf8");
    }

    return { path: localPath, key, fingerprint };
}

module.exports = { resolveSourceFile, sourceFingerprint };
