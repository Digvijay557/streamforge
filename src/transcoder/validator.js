function normalizeKey(key) {
    return String(key).replace(/\\/g, "/").replace(/^\/+/, "");
}

function parsePlaylistSegments(playlist) {
    return String(playlist || "").split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /segment_\d+\.m4s$/.test(line))
        .map((line) => Number(line.match(/segment_(\d+)\.m4s$/)?.[1]))
        .filter(Number.isInteger);
}

async function validateStorage(storage, folderPath, qualities, numberOfSegments) {
    if (!storage || typeof storage.list !== "function") {
        throw new Error("Storage provider must implement list(folderPath) for storage validation.");
    }
    if (!Array.isArray(qualities) || qualities.length === 0) {
        throw new Error("At least one quality is required for storage validation.");
    }

    const prefix = String(folderPath || "").replace(/^\/+|\/+$/g, "") + "/";
    const keys = (await storage.list(prefix)).map(normalizeKey);
    const keySet = new Set(keys);
    const renditionStates = [];

    for (const quality of qualities) {
        const qualityPrefix = prefix + quality + "/";
        const segmentPattern = new RegExp("^" + qualityPrefix.replace(/[.]/g, "\\.") + "segment_(\\d+)\\.m4s$");
        const uploadedSegments = keys.map((key) => Number(key.match(segmentPattern)?.[1]))
            .filter(Number.isInteger)
            .sort((a, b) => a - b);

        let contiguousSegments = 0;
        while (uploadedSegments[contiguousSegments] === contiguousSegments) contiguousSegments++;

        const initKey = qualityPrefix + "init.mp4";
        const playlistKey = qualityPrefix + "index.m3u8";
        const hasInit = keySet.has(initKey);
        const hasPlaylist = keySet.has(playlistKey);
        let playlistSegments = [];
        let playlistEnded = false;

        if (hasPlaylist && typeof storage.read === "function") {
            try {
                const playlist = await storage.read(playlistKey);
                playlistSegments = parsePlaylistSegments(playlist);
                playlistEnded = String(playlist).includes("#EXT-X-ENDLIST");
            } catch (err) {
                console.warn("[StreamForge] Could not read validation playlist " + playlistKey + ": " + err.message);
            }
        }

        const missingSegments = playlistSegments.filter((segment) =>
            !keySet.has(qualityPrefix + "segment_" + String(segment).padStart(3, "0") + ".m4s")
        );
        const playlistIsContiguous = playlistSegments.length > 0 &&
            playlistSegments.every((segment, index) => segment === index);

        renditionStates.push({
            quality,
            uploadedSegments,
            playlistSegments,
            lastUploadedSegment: uploadedSegments.length ? uploadedSegments[uploadedSegments.length - 1] : null,
            lastContiguousSegment: contiguousSegments > 0 ? contiguousSegments - 1 : null,
            resumeSegment: contiguousSegments,
            contiguousSegments,
            expectedSegments: playlistSegments.length || numberOfSegments || null,
            missingSegments,
            hasInit,
            hasPlaylist,
            playlistEnded,
            playlistIsContiguous,
            complete: hasInit && hasPlaylist && playlistEnded && playlistIsContiguous && missingSegments.length === 0,
        });
    }

    const hasManifest = keySet.has(prefix + "manifest.sf");
    const hasMasterPlaylist = keySet.has(prefix + "master.m3u8");
    const complete = renditionStates.every((state) => state.complete) &&
        (hasManifest || hasMasterPlaylist);

    if (!complete) {
        console.info("[StreamForge] Storage validation found incomplete output", {
            prefix,
            keyCount: keys.length,
            sampleKeys: keys.slice(0, 20),
            qualities: renditionStates.map((state) => ({
                quality: state.quality,
                uploadedSegments: state.uploadedSegments,
                playlistSegments: state.playlistSegments,
                missingSegments: state.missingSegments,
                playlistIsContiguous: state.playlistIsContiguous,
                hasInit: state.hasInit,
                hasPlaylist: state.hasPlaylist,
                playlistEnded: state.playlistEnded,
                complete: state.complete,
            })),
            hasManifest,
            hasMasterPlaylist,
        });
    }

    return {
        prefix,
        keys,
        qualities: renditionStates,
        hasManifest,
        hasMasterPlaylist,
        complete,
        protocol: hasManifest ? "sf" : (hasMasterPlaylist ? "hls" : null),
    };
}

module.exports = { validateStorage };
