import BandwidthEstimator from "../../ABR/bandwidthEstimator.js";
import QualityDecider from "../../ABR/QualityDecider.js";
import BufferMonitor from "../../ABR/BufferMoniter.js"
export class SegmentLoader {
    constructor(
        network,
        mediaEngine,
        onSegmentRequest,
        protocol,
        SOURCE,
        quality,
        video,          
        qualityLadder 
    ) {
        this.network = network;
        this.mediaEngine = mediaEngine;
        this.onSegmentRequest = onSegmentRequest;

        this.protocol = protocol;
        this.playlist = SOURCE;

        this.currentSegment = 0;
        this.loading = false;
        this.destroyed = false;
        this.activeSegmentController = null;
        this.manualQualityRevision = 0;
        this.manualSwitchPending = false;
        this.loadCompletionPromise = Promise.resolve();
        this.resolveLoadCompletion = null;
        this.segmentQualityIndices = new Map();
        this.quality = quality;
        this.appendedInitQuality = quality;
        // Synchronized transcoding keeps every rendition on the same segment
        // timeline, so Auto and manual switches can use segment boundaries.
        this.safeAutoQuality = quality;
        this.allowRenditionSwitching = true;
        this.avgdownloadtime = 0;
        
        this.video = video;

        // ABR only wired for "sf" protocol — HLS variant switching works
        // differently (index-based, not a `quality` string) and isn't
        // covered by this ABR engine yet.
        if (this.protocol === "sf" && qualityLadder) {
            this.bandwidthEstimator = new BandwidthEstimator();
            this.qualityDecider = new QualityDecider(qualityLadder);


            // Keep the decider aligned with the rendition used to start playback.
            // Its ladder is bitrate-sorted, so the manifest/menu index is not valid here.
            const initialQualityIndex = this.qualityDecider.qualityArray.findIndex(
                tier => String(tier.quality) === String(quality)
            );
            if (initialQualityIndex >= 0) {
                this.qualityDecider.currentQualityIndex = initialQualityIndex;
            }
        }
    }


    getSegmentURL(index) {
        if (this.protocol === "hls") {
            return this.playlist.segments[index].uri;
        }
        return `/streamforge/stream/${this.playlist.video.name}/${this.quality}/segment_${
            index.toString().padStart(3, "0")
        }.m4s`;
    }

    get segmentCount() {
        return this.playlist?.segments?.length ?? this.playlist?.segmentCount ?? 0;
    }

    setPlaylist(playlist) {
        this.playlist = playlist;
        this.seekToSegment(this.currentSegment);
    }

    seekToSegment(segment = 0) {
        if (this.qualityDecider) this.qualityDecider.aborted = false;
        const target = Number.isFinite(segment) ? Math.floor(segment) : 0;
        if(target == this.currentSegment)return;    
        this.currentSegment = this.segmentCount === 0
            ? 0
            : Math.max(0, Math.min(target, this.segmentCount - 1));
    }

    setManualQuality(index) {
        const requestedQuality = this.qualityDecider?.qualityArray[index]?.quality;
        if (!this.allowRenditionSwitching && String(requestedQuality) !== String(this.safeAutoQuality)) {
            console.warn("[SFPlayer][ABR] manual rendition switching is disabled until timestamp-aligned output is available", {
                requestedQuality,
                playingQuality: this.safeAutoQuality,
            });
            return false;
        }
        if (!this.qualityDecider?.setManualQuality(index)) return false;

        this.manualQualityRevision++;
        if (this.loading) {
            this.manualSwitchPending = true;
            this.network.abort(this.activeSegmentController, "Manual quality changed");
        }
        return true;
    }

    async waitForLoad() {
        await this.loadCompletionPromise;
    }

    #sleep = (retry) => new Promise(resolve => setTimeout(resolve, Math.min(1000 * 2 ** (retry - 1), 10000)));

async loadNext() {
    if (this.loading) return false;
if (this.destroyed) return false;
if (this.currentSegment >= this.segmentCount) return false;

this.loading = true;
this.loadCompletionPromise = new Promise(resolve => {
    this.resolveLoadCompletion = resolve;
});
const requestedSegment = this.currentSegment;
const skipNextQualityDecision = this.skipNextQualityDecision;
    this.skipNextQualityDecision = false;

    try {
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            let abandoned = false;
            try {
                const index = requestedSegment;
                const segment = this.playlist.segments[index];
                const segmentDurationSeconds = typeof segment === "number"
                    ? segment
                    : Number(segment?.duration);

                // ── ABR: decide quality BEFORE building the URL ──────────
                if (this.qualityDecider && this.video && !skipNextQualityDecision) {
                    const bandwidthEstimate = this.bandwidthEstimator.getBandwidthEstimate();
                    console.log("uwuuwuw: " + segmentDurationSeconds);
                    
                    const bufferAheadSeconds = BufferMonitor.getBufferAheadSeconds(this.video);
                    console.log("1uwuuwuw: " + segmentDurationSeconds);
                    const decision = this.qualityDecider.decideNextQuality(this.video, bandwidthEstimate , segmentDurationSeconds);
                    console.info("[SFPlayer][ABR] quality decision", {
                        mode: this.qualityDecider.Auto ? "auto" : "manual",
                        currentQuality: this.quality,
                        selectedQuality: decision?.quality,
                        selectedIndex: decision?.index,
                        bandwidthEstimateBps: bandwidthEstimate,
                        bufferAheadSeconds
                    });
                    console.log("DECISION RAW:", decision);  

                    
                     console.log(
        "bandwidth estimate:", bandwidthEstimate,
        "buffer ahead:", bufferAheadSeconds,
        "reason:", decision.quality
    );
                    const selectedQuality = decision.quality;
                    if (selectedQuality !== this.appendedInitQuality) {
                        // Quality tier changed — each tier has its own init
                        // segment (different codec params/SPS-PPS), so we
                        // must fetch + append the new one before appending
                        // any segment from the new tier, or decode breaks.
                        const initUrl = `/streamforge/stream/${this.playlist.video.name}/${selectedQuality}/init.mp4`;
                        const { response: initResponse } = await this.network.request(
                            initUrl,
                            undefined,
                            controller => {
                                this.activeSegmentController = controller;
                            }
                        );
                        const initBytes = await initResponse.arrayBuffer();
                        this.activeSegmentController = null;
                        console.info("[SFPlayer][MSE] init append started", {
                            fromQuality: this.appendedInitQuality,
                            toQuality: selectedQuality,
                            bytes: initBytes.byteLength
                        });
                        await this.mediaEngine.appendInit(initBytes);
                        this.appendedInitQuality = selectedQuality;
                        if (this.manualSwitchPending) return false;
                        console.info("[SFPlayer][MSE] init append completed", {
                            quality: selectedQuality
                        });
                    }

                    this.quality = selectedQuality;
                }
                // ──────────────────────────────────────────────────────────

                if (this.destroyed || this.currentSegment !== requestedSegment) return false;
                if (this.manualSwitchPending) return false;

                const url = this.getSegmentURL(index);
                const requestQualityRevision = this.manualQualityRevision;
                const appendedQuality = this.quality;

                this.onSegmentRequest?.(index);

                const startTime = performance.now();
                const { response } = await this.network.request(
                    url,
                    undefined,
                    controller => {
                        this.activeSegmentController = controller;
                    }
                );
                const controller = this.activeSegmentController;
                if (requestQualityRevision !== this.manualQualityRevision || this.manualSwitchPending) {
                    this.network.abort(controller, "Manual quality changed");
                    return false;
                }
                if (!response) {


                    
                    throw new Error("No HTTP response received for segment request");
                }

                let bytes;
                let durationMs = 0;
                const header = Number(response.headers.get("Content-Length"));
                const estimatedBitrate = this.qualityDecider
                    ?.qualityArray[this.qualityDecider.currentQualityIndex]?.bitrate;
                const estimatedTotal = Number.isFinite(estimatedBitrate) && Number.isFinite(segmentDurationSeconds)
                    ? estimatedBitrate * segmentDurationSeconds / 8
                    : 0;
                const total = Number.isFinite(header) && header > 0 ? header : estimatedTotal;
                let received = 0;
                let cancelTimer;

                const checkForSlowDownload = () => {
                    if (
                        abandoned ||
                        !this.qualityDecider?.Auto ||
                        this.destroyed ||
                        this.currentSegment !== requestedSegment ||
                        this.qualityDecider.currentQualityIndex <= 0 ||
                        this.currentSegment <= 1
                    ) {
                        return;
                    }

                    const elapsedMs = performance.now() - startTime;
                    if (elapsedMs <= 2000 || total <= 0 || received / total >= 0.8) return;

                    const speedBps = received > 0 ? received * 8 * 1000 / elapsedMs : 0;
                    const timeLeft = speedBps > 0
                        ? Math.max(total - received, 0) / (speedBps / 8)
                        : Infinity;
                    const bufferNow = BufferMonitor.getBufferAheadSeconds(this.video);
                    if (timeLeft <= bufferNow - 5) return;

                    abandoned = true;
                    this.qualityDecider.abortBandwidthEstimate = speedBps;
                    if (received > 0) {
                        this.bandwidthEstimator.recordSegmentDownload(received, elapsedMs);
                    }
                    console.log("ABORTED");
                    this.qualityDecider.aborted = true;
                    this.network.abort(controller, "abandoned");
                };

                try {
                    cancelTimer = setInterval(checkForSlowDownload, 500);
                    if (response.body && typeof response.body.getReader === "function") {
                        const reader = response.body.getReader();
                        const chunks = [];

                        while (true) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            chunks.push(value);
                            received += value.length;
                            checkForSlowDownload();
                            if (abandoned) break;
                        }

                        if (!abandoned) {
                            bytes = new Uint8Array(received);
                            let offset = 0;
                            for (const chunk of chunks) {
                                bytes.set(chunk, offset);
                                offset += chunk.length;
                            }
                        }
                    } else {
                        bytes = new Uint8Array(await response.arrayBuffer());
                    }
                } finally {
                    clearInterval(cancelTimer);
                }

                this.activeSegmentController = null;
                if (requestQualityRevision !== this.manualQualityRevision || this.manualSwitchPending) {
                    return false;
                }

                if (abandoned) {
                    if (this.destroyed || this.currentSegment !== requestedSegment) return false;
                    attempt--;
                    continue;
                }

                durationMs = performance.now() - startTime;

                if (this.bandwidthEstimator) {
                    this.bandwidthEstimator.recordSegmentDownload(bytes.byteLength, durationMs);
                    const sampleBps = durationMs > 0
                        ? (bytes.byteLength * 8 * 1000) / durationMs
                        : Infinity;
                    console.info("[SFPlayer][Bandwidth] segment sample", {
                        segmentIndex: index,
                        bytes: bytes.byteLength,
                        durationMs,
                        sampleBps,
                        fastEstimateBps: this.bandwidthEstimator.fastEstimate,
                        slowEstimateBps: this.bandwidthEstimator.slowEstimate,
                        estimateBps: this.bandwidthEstimator.getBandwidthEstimate(),
                        valid: Number.isFinite(sampleBps) && sampleBps > 0
                    });
                }
                // ──────────────────────────────────────────────────────────
                
                console.info("[SFPlayer][MSE] segment append started", {
                    segmentIndex: index,
                    quality: this.quality,
                    bytes: bytes.byteLength
                });
                if (this.destroyed || this.currentSegment !== requestedSegment) return false;
                await this.mediaEngine.append(bytes);
                this.qualityDecider?.recordSuccessfulDownload();
                console.info("[SFPlayer][MSE] segment append completed", {
                    segmentIndex: index,
                    quality: appendedQuality
                });

                const appendedQualityIndex = this.qualityDecider?.qualityArray.findIndex(
                    tier => String(tier.quality) === String(appendedQuality)
                );
                if (appendedQualityIndex !== undefined && appendedQualityIndex >= 0) {
                    this.segmentQualityIndices.set(index, appendedQualityIndex);
                }
                this.currentSegment++;

                return true;
            } catch (err) {
               if (this.manualSwitchPending) return false;
               if (abandoned) {
                    if (this.destroyed || this.currentSegment !== requestedSegment) return false;
                    attempt--;
                    continue;
                }
                console.warn("[SFPlayer][SegmentLoader] segment attempt failed", {
                    attempt,
                    maxAttempts,
                    segmentIndex: this.currentSegment,
                    quality: this.quality,
                    name: err?.name,
                    message: err?.message
                });
                if (attempt >= maxAttempts) {
                    throw new Error(
                        `Segment ${this.currentSegment} failed after ${maxAttempts} attempts: ${err?.message || err}`,
                        { cause: err }
                    );
                }
                await this.#sleep(attempt);
                if (this.destroyed || this.currentSegment !== requestedSegment) return false;
            }
        }
    } finally {
        this.activeSegmentController = null;
        this.loading = false;
        this.manualSwitchPending = false;
        this.resolveLoadCompletion?.();
        this.resolveLoadCompletion = null;
    }
}

    seekTo(index) {
        if (this.qualityDecider) this.qualityDecider.aborted = false;
        this.currentSegment = Math.max(0, Math.min(index, this.segmentCount - 1));
    }

    destroy() {
        this.destroyed = true;
        this.network.abortAll("SegmentLoader destroyed");
    }

    getLastLoadedSegment() {
        return this.currentSegment - 1;
    }

    isFinished() {
        return this.currentSegment >= this.segmentCount;
    }
}
