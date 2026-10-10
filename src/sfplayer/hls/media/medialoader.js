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
        this.MAX_RETRIES = 5;
        this.loading = false;
        this.quality = quality;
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
        const target = Number.isFinite(segment) ? Math.floor(segment) : 0;
        this.currentSegment = this.segmentCount === 0
            ? 0
            : Math.max(0, Math.min(target, this.segmentCount - 1));
    }

async loadNext() {
    let lastError;

    if (this.loading) return false;
    if (this.currentSegment >= this.segmentCount) return false;

    this.loading = true;
    const skipNextQualityDecision = this.skipNextQualityDecision;
    this.skipNextQualityDecision = false;

    try {
        for (let attempt = 1; attempt <= this.MAX_RETRIES; attempt++) {
            try {
                // ── ABR: decide quality BEFORE building the URL ──────────
                if (this.qualityDecider && this.video && !skipNextQualityDecision) {
                    const bandwidthEstimate = this.bandwidthEstimator.getBandwidthEstimate();
                    const segment = this.playlist.segments[this.currentSegment];
                    const segmentDurationSeconds = typeof segment === "number" ? segment : Number(segment?.duration);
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
                    if (decision.quality !== this.quality) {
                        // Quality tier changed — each tier has its own init
                        // segment (different codec params/SPS-PPS), so we
                        // must fetch + append the new one before appending
                        // any segment from the new tier, or decode breaks.
                        const initUrl = `/streamforge/stream/${this.playlist.video.name}/${decision.quality}/init.mp4`;
                        const { response: initResponse } = await this.network.request(initUrl);
                        const initBytes = await initResponse.arrayBuffer();
                        console.info("[SFPlayer][MSE] init append started", {
                            fromQuality: this.quality,
                            toQuality: decision.quality,
                            bytes: initBytes.byteLength
                        });
                        await this.mediaEngine.append(initBytes);
                        console.info("[SFPlayer][MSE] init append completed", {
                            quality: decision.quality
                        });
                    }

                    this.quality = decision.quality;
                }
                // ──────────────────────────────────────────────────────────

                let index = this.currentSegment;
                const url = this.getSegmentURL(index);

                this.onSegmentRequest?.(index);

                
                const startTime = performance.now();
                const { response } = await this.network.request(url);
                const bytes = await response.arrayBuffer();
                const durationMs = performance.now() - startTime;
                console.log("DuratoinM: " + durationMs);
                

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
                await this.mediaEngine.append(bytes);
                console.info("[SFPlayer][MSE] segment append completed", {
                    segmentIndex: index,
                    quality: this.quality
                });

                this.currentSegment++;

                return true;
            } catch (err) {
                console.warn("[SFPlayer][SegmentLoader] segment attempt failed", {
                    attempt,
                    segmentIndex: this.currentSegment,
                    quality: this.quality,
                    name: err?.name,
                    message: err?.message
                });
                lastError = err;
                if (attempt === this.MAX_RETRIES) {
                    throw err;
                }
            }
        }
    } finally {
        this.loading = false;
    }

    throw lastError;
}

    seekTo(index) {
        this.currentSegment = Math.max(0, Math.min(index, this.segmentCount - 1));
    }

    getLastLoadedSegment() {
        return this.currentSegment - 1;
    }

    isFinished() {
        return this.currentSegment >= this.segmentCount;
    }
}
