const { getVideoInfo } = require('./ffprobe');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { createMasterPlaylist } = require('./hls');
const { rewritePlaylist } = require('./rewrite');
const { emitProgress, clearProgress } = require("../services/progress.manager");
const { generateManifest } = require('./manifest');
const { validateStorage } = require('./validator');
const FFMPEG_TIMEOUT_MS = 30 * 60 * 1000;
const HLS_SEGMENT_TARGET_SECONDS = 6;
const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v']);
const { spawn } = require("child_process");
const { watch } = require('chokidar');
const pLimit = require('p-limit').default;
const { getDefaultCacheRoot } = require("../utils/cache-path");
const activeTranscodes = new Map();
const completedTranscodes = new Map();

async function ensureDir(dirPath) {
    await fsp.mkdir(dirPath, { recursive: true });
}

function getSegmentNumbers(playlistContent) {
    return [...playlistContent.matchAll(/segment_(\d+)\.m4s/g)]
        .map((match) => Number(match[1]));
}

function getSegmentDurations(playlistContent) {
    return [...playlistContent.matchAll(/^#EXTINF:([\d.]+),/gm)]
        .map((match) => Number(match[1]));
}

function hasContiguousSegments(segmentNumbers) {
    return segmentNumbers.length > 0 &&
        segmentNumbers[0] === 0 &&
        segmentNumbers.every(
        (segment, index) => index === 0 || segment === segmentNumbers[index - 1] + 1
    );
}

async function exists(p) {
    try { await fsp.access(p); return true; }
    catch (e) { if (e.code === 'ENOENT') return false; throw e; }
}

const segPath = (dir, n) => path.join(dir, `segment_${String(n).padStart(3, '0')}.m4s`);

// `present(file)` = on disk OR already uploaded (ledger)
async function isQualityComplete(outputDir, present, expectedDuration) {
    let playlist;
    try { playlist = await fsp.readFile(path.join(outputDir, 'index.m3u8'), 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return false; throw e; }

    if (!playlist.startsWith('#EXTM3U') || !playlist.includes('#EXT-X-ENDLIST')) return false;

    const nums = getSegmentNumbers(playlist);
    if (!hasContiguousSegments(nums)) return false;

    // guards against a playlist that was closed early (aborted ffmpeg, truncated source)
    const total = getSegmentDurations(playlist).reduce((a, b) => a + b, 0);
    if (Math.abs(total - expectedDuration) > 10) return false;

    if (!(await exists(path.join(outputDir, 'init.mp4')))) return false;
    const checks = await Promise.all(nums.map((n) => present(segPath(outputDir, n))));
    return checks.every(Boolean);
}

async function getStartsegment(outputDir, present, keepLocalFiles = false) {
    const reset = async () => {
        if (!keepLocalFiles) {
            await removeDirSafely(outputDir);
        }
        await ensureDir(outputDir);
        return { segment: 0, seconds: 0 };
    };

    let playlist;
    try { playlist = await fsp.readFile(path.join(outputDir, 'index.m3u8'), 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return { segment: 0, seconds: 0 }; throw e; }

    if (!playlist.startsWith('#EXTM3U')) return reset();

    const nums = getSegmentNumbers(playlist);
    const durs = getSegmentDurations(playlist);

    const hasInit = await exists(path.join(outputDir, 'init.mp4'));
    if (!hasInit || nums.length === 0 || durs.length !== nums.length) return reset();

    // Keep only the valid continuous prefix. If any segment is missing from
    // S3/local storage, FFmpeg resumes at that exact index and rewrites the
    // remainder of the rendition instead of discarding earlier good segments.
    let prefixCount = 0;
    while (prefixCount < nums.length) {
        if (
            nums[prefixCount] !== prefixCount ||
            !Number.isFinite(durs[prefixCount]) ||
            durs[prefixCount] <= 0 ||
            !(await present(segPath(outputDir, prefixCount)))
        ) break;
        prefixCount++;
    }

    if (prefixCount === 0) return reset();

    const lines = playlist.split(/\r?\n/);
    const firstSegmentLine = lines.findIndex((line) => /^#EXTINF:/.test(line));
    const header = (firstSegmentLine < 0 ? lines : lines.slice(0, firstSegmentLine))
        .filter((line) => !line.startsWith('#EXT-X-ENDLIST'));
    const segmentBlocks = [];
    let block = null;
    for (const line of lines.slice(firstSegmentLine < 0 ? lines.length : firstSegmentLine)) {
        if (line.startsWith('#EXT-X-ENDLIST')) continue;
        if (/^#EXTINF:/.test(line)) {
            if (block) segmentBlocks.push(block);
            block = [line];
        } else if (block) {
            block.push(line);
        }
    }
    if (block) segmentBlocks.push(block);

    const trimmedPlaylist = [...header, ...segmentBlocks.slice(0, prefixCount).flat()]
        .filter((line, index, all) => line !== '' || index < all.length - 1)
        .join('\n');
    await fsp.writeFile(path.join(outputDir, 'index.m3u8'), trimmedPlaylist, 'utf8');

    const startSegment = prefixCount;
    if (!keepLocalFiles) {
        for (const e of await fsp.readdir(outputDir, { withFileTypes: true })) {
            const match = e.isFile() && e.name.match(/^segment_(\d+)\.m4s$/);
            if (match && Number(match[1]) >= startSegment) {
                await fsp.rm(path.join(outputDir, e.name), { force: true });
            }
        }
    }

    return {
        segment: startSegment,
        seconds: durs.slice(0, prefixCount).reduce((a, b) => a + b, 0)
    };
}

async function assertReadableVideoFile(filepath) {
    if (!filepath || typeof filepath !== 'string') {
        throw new Error('filepath must be a non-empty string');
    }

    const ext = path.extname(filepath).toLowerCase();
    // Let ffprobe/ffmpeg detect extensionless cloud objects from their content.
    if (ext && !ALLOWED_EXTENSIONS.has(ext)) {
        throw new Error(`Unsupported file extension: ${ext || '(none)'}`);
    }

    let stat;
    try {
        stat = await fsp.stat(filepath);
    } catch (err) {
        if (err.code === 'ENOENT') {
            throw new Error(`File does not exist: ${filepath}`);
        }
        throw err;
    }

    if (!stat.isFile()) {
        throw new Error(`Path is not a regular file: ${filepath}`);
    }
    if (stat.size === 0) {
        throw new Error(`File is empty: ${filepath}`);
    }

    try {
        await fsp.access(filepath, fs.constants.R_OK);
    } catch {
        throw new Error(`File is not readable (permissions): ${filepath}`);
    }
}


async function removeDirSafely(dirPath) {
    try {
        await fsp.rm(dirPath, { recursive: true, force: true });
    } catch (err) {
        console.warn(`Failed to clean up ${dirPath}:`, err.message);
    }
}

/**
 * Runs a single ffmpeg rendition using spawn (array args — no shell
 * involved, so filenames/paths can never be interpreted as shell syntax).
 */
// 
// FFmpeg's HLS muxer finds the playlist directory by splitting on "/" only. With Windows
// "\\" paths a relative -hls_fmp4_init_filename therefore lands in the process working
// directory (the repo root) instead of beside index.m3u8, and the finished rendition is
// then judged incomplete (no init.mp4 -> validation fails -> the whole encode restarts).
// So: hand FFmpeg forward-slash absolute paths AND run it inside the rendition directory,
// which makes the relative init.mp4 land in outputDir under either interpretation.
const toFfmpegPath = (p) => path.resolve(p).split(path.sep).join('/');

async function generateHLSforQuality(videoPath, quality, outputDir, onProgress, signal, present, keepLocalFiles = false) {
    const height = parseInt(quality, 10);
    if (!Number.isInteger(height) || height <= 0) throw new Error(`Invalid quality: ${quality}`);

    await ensureDir(outputDir);
    const { segment: startSegment, seconds: startSeconds } = await getStartsegment(outputDir, present, keepLocalFiles);
    const resuming = startSeconds > 0;

    const args = [
        '-y', '-nostdin',
        '-progress', 'pipe:1', '-nostats',
        ...(resuming ? ['-ss', String(startSeconds)] : []),
        '-i', toFfmpegPath(videoPath),
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', `scale=-2:${height}`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
        '-sc_threshold', '0',
        '-force_key_frames', 'expr:gte(t,n_forced*6)',
        '-c:a', 'aac', '-b:a', '128k',
        ...(resuming ? ['-output_ts_offset', String(startSeconds)] : []),
        '-hls_time', '6',
        '-hls_list_size', '0',
        '-hls_playlist_type', 'event',
        '-hls_flags', 'append_list+independent_segments',
        '-hls_segment_type', 'fmp4',
        '-start_number', String(startSegment),
        '-hls_fmp4_init_filename', 'init.mp4',
        '-hls_segment_filename', toFfmpegPath(path.join(outputDir, 'segment_%03d.m4s')),
        toFfmpegPath(path.join(outputDir, 'index.m3u8')),
    ];
    console.info('[StreamForge] ffmpeg start', { quality, startSegment, resuming, outputDir });

    return new Promise((resolve, reject) => {
        // SIGKILL on abort: SIGTERM makes ffmpeg write #EXT-X-ENDLIST on a partial playlist
        const child = spawn('ffmpeg', args, {
            stdio: ['ignore', 'pipe', 'pipe'],
            cwd: outputDir,
            signal,
            killSignal: 'SIGKILL',
        });

        let stderr = '';
        let timedOut = false;
        let timer;
        const arm = () => {                       // idle timeout: resets on every progress tick
            clearTimeout(timer);
            timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, FFMPEG_TIMEOUT_MS);
        };
        arm();

        let buf = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
            arm();
            buf += chunk;
            let nl;
            while ((nl = buf.indexOf('\n')) !== -1) {
                const line = buf.slice(0, nl).trim();
                buf = buf.slice(nl + 1);
                if (line.startsWith('out_time_us=')) {
                    const us = Number(line.slice(12));
                    if (Number.isFinite(us) && us >= 0) onProgress?.(us / 1e6, startSeconds);
                }
            }
        });

        child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });

        child.on('close', (code) => {
            clearTimeout(timer);
            if (timedOut) return reject(new Error(`ffmpeg stalled for ${FFMPEG_TIMEOUT_MS}ms (${quality})`));
            if (code === 0) {
                // A rendition without init.mp4 can never validate or play; fail here with the reason.
                return fsp.access(path.join(outputDir, 'init.mp4')).then(resolve, () => reject(new Error(
                    `ffmpeg finished ${quality}p but ${path.join(outputDir, 'init.mp4')} was not created ` +
                    `(check for a stray init.mp4 in ${process.cwd()})`
                )));
            }
            reject(new Error(`ffmpeg exited with code ${code} for ${quality}\n${stderr}`));
        });

        child.on('error', (err) => {
            clearTimeout(timer);
            if (err.code === 'ENOENT') return reject(new Error('ffmpeg binary not found on PATH'));
            reject(err.name === 'AbortError' ? err : new Error(`Failed to spawn ffmpeg: ${err.message}`));
        });
    });
}



async function walk(dir) {
    const out = [];
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...(await walk(p)));
        else out.push(p);
    }
    return out;
}

async function withRetry(fn, attempts = 3) {
    for (let n = 1; ; n++) {
        try { return await fn(); }
        catch (e) {
            if (n >= attempts) throw e;
            await new Promise((r) => setTimeout(r, 500 * 2 ** n));
        }
    }
}


async function createSegmentUploader({ root, storage, keyOf, keepLocalFiles = false }) {
    const limit = pLimit(5);
    const ac = new AbortController();
    const ledgerPath = path.join(root, 'uploaded.sf');
    const uploaded = new Set();
    try {
        (await fsp.readFile(ledgerPath, 'utf8')).split('\n').filter(Boolean).forEach((k) => uploaded.add(k));
    } catch { /* first run */ }

    const queued = new Set();
    const lastSeen = new Map();
    const playlistQueues = new Map();
    const jobs = [];
    let failure = null;
    let closed = false;

    const fail = (e) => {
        if (!failure) failure = e;
        ac.abort(); // stops ffmpeg
    };

    const recordUploadedKey = async (key) => {
        uploaded.add(key);
        await fsp.appendFile(ledgerPath, key + '\n');
    };

    const publishPlaylist = async (playlistPath) => {
        const playlistKey = keyOf(playlistPath);
        const previous = playlistQueues.get(playlistPath) || Promise.resolve();
        const next = previous.catch(() => {}).then(async () => {
            if (await exists(playlistPath)) {
                await withRetry(() => storage.upload(playlistPath, playlistKey));
                await recordUploadedKey(playlistKey);
            }
        });
        playlistQueues.set(playlistPath, next);
        await next;
    };

    const send = async (file, { remove }) => {
        const key = keyOf(file);
        if (remove && path.extname(file).toLowerCase() === '.m4s') {
            // Publish the init segment before media, then publish the updated
            // event playlist after its completed segment is safely in S3. This
            // leaves enough remote state to resume after a process restart.
            const initPath = path.join(path.dirname(file), 'init.mp4');
            const initKey = keyOf(initPath);
            if (!uploaded.has(initKey) && await exists(initPath)) {
                await withRetry(() => storage.upload(initPath, initKey));
                await recordUploadedKey(initKey);
            }
        }
        await withRetry(() => storage.upload(file, key));
        await recordUploadedKey(key);
        if (remove && path.extname(file).toLowerCase() === '.m4s') {
            await publishPlaylist(path.join(path.dirname(file), 'index.m3u8'));
        }
        if (!keepLocalFiles && remove) await fsp.unlink(file);
    };

    const enqueueSegment = (file) => {
        if (queued.has(file)) return;
        queued.add(file);
        jobs.push(
            limit(async () => {
                if (failure || closed) return;
                await send(file, { remove: true });
            }).catch(fail)
        );
    };

    // a segment is finished once the next one in the same folder appears
    const watcher = watch(root, { ignoreInitial: true, depth: 2 });
    watcher.on('add', (p) => {
        if (path.extname(p) !== '.m4s') return;
        const dir = path.dirname(p);
        const prev = lastSeen.get(dir);
        lastSeen.set(dir, p);
        if (prev) enqueueSegment(prev);
    });
    watcher.on('error', fail);
    const ready = new Promise((resolve) => watcher.once('ready', resolve));

    return {
        signal: ac.signal,
        ready,
        uploaded,
        get failure() { return failure; },

        // call after ffmpeg is done: uploads the last segment of each quality
        async finishSegments() {
            await watcher.close();
            for (const f of await walk(root)) {
                if (path.extname(f) === '.m4s') enqueueSegment(f);
            }
            await Promise.all(jobs);
            if (failure) throw failure;
        },

        uploadFile: (file) => limit(() => send(file, { remove: false })),

        async close() {
            closed = true;
            await watcher.close();
            await Promise.allSettled(jobs);
        },
    };
}

// Segments may be removed locally after upload, so validate playlists against the upload ledger.
async function validateUploaded({ videoRoot, qualities, uploaded, keyOf }) {
    const reject = (reason, details = {}) => {
        console.warn('[StreamForge] Output validation failed', { reason, ...details });
        return false;
    };
    for (const q of qualities) {
        const dir = path.join(videoRoot, `${q}`);
        let text;
        try { text = await fsp.readFile(path.join(dir, 'index.m3u8'), 'utf8'); }
        catch (err) { return reject('playlist unreadable', { quality: q, error: err.code || err.message }); }

        if (!text.includes('#EXT-X-ENDLIST')) return reject('playlist has no #EXT-X-ENDLIST', { quality: q });

        let segCount = 0;
        for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim();
            const map = line.match(/^#EXT-X-MAP:.*URI="([^"]+)"/);
            if (map) {
                const initFile = path.join(dir, path.basename(map[1]));
                if (!fs.existsSync(initFile)) return reject('init segment missing on disk', { quality: q, initFile });
            } else if (line && !line.startsWith('#')) {
                segCount++;
                const key = keyOf(path.join(dir, path.basename(line)));
                if (!uploaded.has(key)) return reject('segment not uploaded', { quality: q, key });
            }
        }
        if (segCount === 0) return reject('playlist lists no segments', { quality: q });
    }
    return true;
}

// init + segments first, variant playlists next, master/manifest last
const IGNORE = new Set(['meta.sf', 'uploaded.sf']);
const rank = (f) => {
    const b = path.basename(f);
    if (b === 'init.mp4' || b.endsWith('.m4s')) return 0;
    if (b === 'index.m3u8') return 1;
    return 2;
};

async function uploadEntryPoints(uploader, root) {
    const files = (await walk(root)).filter((f) => !IGNORE.has(path.basename(f)));
    for (const r of [0, 1, 2]) {
        await Promise.all(files.filter((f) => rank(f) === r).map((f) => uploader.uploadFile(f)));
    }
}

async function loadVideoInfo(filepath, metaPath, cacheRoot) {
    const st = await fsp.stat(filepath);
    const usable = (v) =>
        v && Number(v.duration) > 0 && Array.isArray(v.qualities) && v.qualities.length > 0;

    try {
        const cached = JSON.parse(await fsp.readFile(metaPath, 'utf8'));
        if (usable(cached) && cached.source?.size === st.size && cached.source?.mtimeMs === st.mtimeMs) {
            return cached;
        }
    } catch { /* missing or corrupt: regenerate */ }

    let info;
    try { info = await getVideoInfo(filepath, cacheRoot); }
    catch (err) { throw new Error(`Failed to read video metadata for ${filepath}: ${err.message}`); }

    info = { ...info, source: { size: st.size, mtimeMs: st.mtimeMs } };
    if (!usable(info)) throw new Error(`No usable video metadata found in ${filepath}`);

    const tmp = `${metaPath}.tmp`;               // atomic write
    await fsp.writeFile(tmp, JSON.stringify(info, null, 2), 'utf8');
    await fsp.rename(tmp, metaPath);
    return info;
}

async function generateHLSInternal(filepath, videoPath, storage, retry = 0, cacheRoot = getDefaultCacheRoot(), keepLocalFiles = false) {
    await assertReadableVideoFile(filepath);

    const videoName = path.parse(filepath).name;
    const sourceStat = await fsp.stat(filepath);
    const outputPrefix = `videos/${videoName}/`;
    const completionKey = `${outputPrefix}completion.sf`;
    cacheRoot = path.resolve(cacheRoot || getDefaultCacheRoot());
    const videoRoot = path.join(cacheRoot, videoName);
    await ensureDir(videoRoot);

    const vidinfo = await loadVideoInfo(filepath, path.join(videoRoot, 'meta.sf'), cacheRoot);
    const duration = Number(vidinfo.duration);
    const qualities = vidinfo.qualities;

    // This durable marker is written only after the complete output has been
    // validated and uploaded. It survives backend restarts and avoids
    // re-encoding when playlist validation cannot interpret a valid playlist.
    if (typeof storage?.read === 'function' && typeof storage?.list === 'function') {
        try {
            const markerText = await storage.read(completionKey);
            if (markerText) {
                const marker = JSON.parse(markerText);
                const sameSource = marker.source?.size === sourceStat.size &&
                    marker.source?.mtimeMs === sourceStat.mtimeMs;
                if (sameSource && Array.isArray(marker.requiredKeys) && marker.requiredKeys.length > 0) {
                    const presentKeys = new Set((await storage.list(outputPrefix)).map((key) =>
                        String(key).replace(/^\/+/, '')
                    ));
                    const missingKeys = marker.requiredKeys.filter((key) => !presentKeys.has(key));
                    if (missingKeys.length === 0) {
                        const protocol = marker.protocol === 'sf' ? 'sf' : 'hls';
                        console.info('[StreamForge] Reusing S3 completion marker; output verified', {
                            videoName,
                            objectCount: marker.requiredKeys.length,
                        });
                        emitProgress(videoPath, { stage: 'Finished', percent: 100 });
                        return { videoName, qualities, protocol, skipped: true };
                    }
                    console.warn('[StreamForge] S3 completion marker references missing output objects', {
                        videoName,
                        missingKeys: missingKeys.slice(0, 20),
                    });
                } else {
                    console.info('[StreamForge] Ignoring stale or invalid S3 completion marker', { videoName });
                }
            }
        } catch (err) {
            console.warn('[StreamForge] Could not verify S3 completion marker; running full validation', {
                videoName,
                error: err.message,
            });
        }
    }

    // S3 is the source of truth for resumable output. FFmpeg targets six-second
    // segments, so this count is used as a quick completeness bound; playlist
    // validation still checks the exact durations for locally available output.
    const expectedSegmentCount = Math.ceil(duration / HLS_SEGMENT_TARGET_SECONDS);
    const remoteState = await validateStorage(
        storage,
        `videos/${videoName}`,
        qualities,
        expectedSegmentCount
    );
    console.info("[StreamForge] Existing cloud transcode validation", {
        videoName,
        complete: remoteState.complete,
        expectedSegments: remoteState.qualities.map(({ quality, expectedSegments, uploadedSegments, playlistSegments, missingSegments, contiguousSegments, hasInit, hasPlaylist, playlistEnded, complete }) => ({
            quality,
            expectedSegments,
            uploadedSegments,
            playlistSegments,
            missingSegments,
            contiguousSegments,
            hasInit,
            hasPlaylist,
            playlistEnded,
            complete,
        })),
        hasManifest: remoteState.hasManifest,
        hasMasterPlaylist: remoteState.hasMasterPlaylist,
    });
    if (remoteState.complete) {
        const protocol = remoteState.protocol;
        emitProgress(videoPath, { stage: 'Finished', percent: 100 });
        return { videoName, qualities, protocol, skipped: true, verifiedKeys: remoteState.keys };
    }

    // S3 is incomplete, so this request will perform actual generation work.
    console.info('[StreamForge] Transcode run starting', {
        videoName,
        attempt: retry + 1,
        trigger: retry === 0 ? 'video request' : 'INTERNAL RETRY (previous attempt failed output validation)',
    });
    clearProgress(videoPath);
    emitProgress(videoPath, { stage: 'Starting....', percent: 0 });
    emitProgress(videoPath, { stage: 'Video Information Obtained!!', percent: 0 });

    const keyOf = (f) =>
        `videos/${videoName}/${path.relative(videoRoot, f).split(path.sep).join('/')}`;
    const uploader = await createSegmentUploader({ root: videoRoot, storage, keyOf, keepLocalFiles });
    for (const key of remoteState.keys) uploader.uploaded.add(key);
    const present = async (file) => uploader.uploaded.has(keyOf(file)) || (await exists(file));
    let protocol;
    let valid = false;
    let lastPercent = -1;

    try {
        await uploader.ready; // don't start ffmpeg until the watcher is live

        for (let i = 0; i < qualities.length; i++) {
            const quality = qualities[i];
            const outputDir = path.join(videoRoot, `${quality}`);
            const qualityState = remoteState.qualities.find(
                (state) => String(state.quality) === String(quality)
            );

            // A previous attempt may have uploaded the init and progress
            // playlist, then removed completed local segments. Restore those
            // small control files so getStartsegment can resume from the first
            // segment that is absent in S3.
            if (qualityState?.hasInit && !(await exists(path.join(outputDir, 'init.mp4')))) {
                await storage.download(`${remoteState.prefix}${quality}/init.mp4`, path.join(outputDir, 'init.mp4'));
            }
            if (qualityState?.hasPlaylist && !(await exists(path.join(outputDir, 'index.m3u8')))) {
                await storage.download(`${remoteState.prefix}${quality}/index.m3u8`, path.join(outputDir, 'index.m3u8'));
            }

            await createMasterPlaylist(videoName, quality, cacheRoot);

            if (!(await isQualityComplete(outputDir, present, duration))) {
                await generateHLSforQuality(
                    filepath,
                    quality,
                    outputDir,
                    (current, startSeconds) => {
                        const done = i * duration + startSeconds + current;
                        const percent = Math.min(99, Math.floor((done / (duration * qualities.length)) * 1000) / 10);
                        if (percent !== lastPercent) {
                            lastPercent = percent;
                            emitProgress(videoPath, { stage: 'encoding', quality, percent });
                        }
                    },
                    uploader.signal,
                    present,
                    keepLocalFiles
                );
            }

            // runs even for qualities finished in an earlier run (must be idempotent)
            await rewritePlaylist(path.join(outputDir, 'index.m3u8'), videoName, `${quality}`);
        }

        await rewritePlaylist(path.join(videoRoot, 'master.m3u8'), videoName);

        protocol = (await generateManifest(videoName, qualities, duration, cacheRoot)) ? 'sf' : 'hls';

        await uploader.finishSegments();
        valid = await validateUploaded({ videoRoot, qualities, uploaded: uploader.uploaded, keyOf });

        if (valid) {
            emitProgress(videoPath, { stage: 'uploading', percent: 99 });
            await uploadEntryPoints(uploader, videoRoot);
        }
    } catch (err) {
        throw uploader.failure ?? err;
    } finally {
        await uploader.close(); // always closes the watcher, waits for in-flight uploads
    }

    if (!valid) {
        if (retry >= 3) throw new Error(`Validation failed for ${videoName} after ${retry + 1} attempts`);
        console.warn('[StreamForge] INTERNAL RETRY: discarding local output and re-encoding from 0%', {
            videoName,
            nextAttempt: retry + 2,
            maxAttempts: 4,
        });
        if (!keepLocalFiles) {
            await fsp.rm(videoRoot, { recursive: true, force: true });
        }
        return generateHLSInternal(filepath, videoPath, storage, retry + 1, cacheRoot, keepLocalFiles);
    }

    const requiredKeys = [...uploader.uploaded]
        .filter((key) => key.startsWith(outputPrefix) && key !== completionKey);
    const completionPath = path.join(videoRoot, 'completion.sf');
    await fsp.writeFile(completionPath, JSON.stringify({
        version: 1,
        source: { size: sourceStat.size, mtimeMs: sourceStat.mtimeMs },
        protocol,
        requiredKeys,
    }), 'utf8');
    try {
        await storage.upload(completionPath, completionKey);
    } catch (err) {
        console.warn('[StreamForge] Could not persist S3 completion marker', {
            videoName,
            error: err.message,
        });
    }

    if (!keepLocalFiles) {
        await fsp.rm(videoRoot, { recursive: true, force: true });
    }
    emitProgress(videoPath, { stage: 'Finished', percent: 100 });
    return {
        videoName,
        qualities,
        protocol,
        verifiedKeys: [...uploader.uploaded].filter((key) => key.startsWith(`videos/${videoName}/`)),
    };
}

module.exports.generateHLS = function generateHLS(filepath, videoPath, storage, retry = 0, cacheRoot = getDefaultCacheRoot(), keepLocalFiles = false) {
    const bucket = storage?.impl?.bucket || "local-storage";
    const activeKey = [bucket, path.resolve(filepath), videoPath].join("|");
    const existingJob = activeTranscodes.get(activeKey);
    if (existingJob) {
        console.info("[StreamForge] Joining existing transcode request", { videoPath, bucket });
        return existingJob;
    }

    const job = (async () => {
        const sourceStat = await fsp.stat(filepath);
        const completedKey = `${activeKey}|${sourceStat.size}|${sourceStat.mtimeMs}`;
        const completed = completedTranscodes.get(completedKey);
        if (completed && typeof storage?.list === "function") {
            try {
                const currentKeys = new Set((await storage.list(`videos/${completed.result.videoName}/`))
                    .map((key) => String(key).replace(/^\/+/, "")));
                const missingKeys = completed.verifiedKeys.filter((key) => !currentKeys.has(key));
                if (missingKeys.length === 0) {
                    console.info("[StreamForge] Reusing completed transcode; verified S3 objects still exist", {
                        videoPath,
                        objectCount: completed.verifiedKeys.length,
                    });
                    emitProgress(videoPath, { stage: "Finished", percent: 100 });
                    return { ...completed.result, skipped: true };
                }
                console.warn("[StreamForge] Completed transcode cache invalidated by missing S3 objects", {
                    videoPath,
                    missingKeys: missingKeys.slice(0, 20),
                });
                completedTranscodes.delete(completedKey);
            } catch (err) {
                console.warn("[StreamForge] Could not verify completed transcode cache; checking storage again", {
                    videoPath,
                    error: err.message,
                });
                completedTranscodes.delete(completedKey);
            }
        }

        console.info('[StreamForge] No reusable result; starting transcode job', { videoPath, bucket });
        const result = await generateHLSInternal(filepath, videoPath, storage, retry, cacheRoot, keepLocalFiles);
        const { verifiedKeys = [], ...publicResult } = result;
        completedTranscodes.set(completedKey, { result: publicResult, verifiedKeys });
        return publicResult;
    })().finally(() => {
        if (activeTranscodes.get(activeKey) === job) activeTranscodes.delete(activeKey);
    });
    activeTranscodes.set(activeKey, job);
    return job;
};
