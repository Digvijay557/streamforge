import { parsePlaylist } from "../../parser/Parser.js";
import Network from "../../network/Network.js";
import { Streamforge } from "../streamforge.js";
import { MediaEngine } from "../../media/mediaengine.js"
import { SegmentLoader } from "../../media/medialoader.js"
import renderStyles from '../css/renderStyles.js'
import renderHTML from '../HTML/renderHTML.js'
import renderData from '../HTML/renderData.js'
import cacheElements from "../cacheElements/cacheElements.js";
import bindEvents from "../bindEvents/bindEvents.js";
import playRouter from "../playbackEngine/playRouter.js";
import { insertQualities, safePlay,updateGeneration, updateBuffer, updateProgress,updateVolumeUI } from "../controlFunctions/controlFunctions.js";
import { SFPlayerError, SFPlayerErrorHandler } from "../Errorhandling/SFPlayerError.js";
import getDynamicBufferTarget from "../../../ABR/dynamicBuffer.js"
import { normalizeVideoName } from "../util/normalizeVideoName.mjs";
class SFPlayer extends HTMLElement {

    constructor() {
        super();
        this.controlsTimeout = null;
        this.loaded = false;
        this.network = new Network();
        this.attachShadow({ mode: "open" });
        this.root = this.shadowRoot;
        this.masterPlaylist ={};
        this.qualities = []
        this.playbackSpeed = 1;
        this.isBuffering = false;
        this.MASTER_PLAYLIST_TIMEOUT = 5 * 60 * 1000;
        this.METADATA_TIMEOUT = 5 * 60 * 1000;
        this.errorHandler = new SFPlayerErrorHandler(this);
        this.protocol = null;         
        this.manifest = null;        
        this.currentTimeline = [];
        this.initialQuality = null;
    }
    emit(event, detail = {}) {
        this.dispatchEvent(new CustomEvent(event, { detail, bubbles: true, composed: true }));
    }

    disconnectedCallback() {
        this.segmentLoader?.destroy();
        this.segmentLoader = null;
        this.network.abortAll();
        // Prevent keydown listener leak — every mounted <sf-player>
        // was previously stacking a global document listener that
        // never got cleaned up.
        if (this._onKeydown) {
            document.removeEventListener("keydown", this._onKeydown);
        }
        if (this._onOnline) {
            window.removeEventListener("online", this._onOnline);
        }
        clearTimeout(this.controlsTimeout);

        if (this.video && this._onTimeUpdate) {
            this.video.removeEventListener("timeupdate", this._onTimeUpdate);
        }
        if (this.video && this._onWaitingForBuffer) {
            this.video.removeEventListener("waiting", this._onWaitingForBuffer);
        }
    }
    connectedCallback() {
        this.init();

    }
getQuality(quality) {
    return this.qualities.find(q => q.quality === quality);
}

setQuality(quality) {
    const index = this.qualities.findIndex(
        q => String(q.quality) === String(quality)
    );
    if (index === -1) return false;

    this.currentQualityIndex = index;

    if (this.protocol === "sf") {
        const decider = this.segmentLoader?.qualityDecider;
        if (!decider) return false;

        const deciderIndex = decider.qualityArray.findIndex(
            tier => String(tier.quality) === String(quality)
        );
        if (deciderIndex < 0 || !this.segmentLoader.setManualQuality(deciderIndex)) return false;
        return true;
    }

    if (this.protocol === "hls") {
        return playRouter({
            player: this,
            index,
            status: true,
            protocol: this.protocol,
            quality,
            video: normalizeVideoName(this.getAttribute("video")),
            manifest: this.manifest
        });
    }

    return false;
}
getAvailableQualities(){
    return this.qualities.map(q => q.index);
}
    
    async #onTimeUpdate() {
        if (this.isSwitchingQuality) return;
        if (!this.segmentLoader) return;
        this.video.playbackRate = this.playbackSpeed;
        if (this.segmentLoader.bandwidthEstimator && this.segmentLoader.qualityDecider) {
        this.PREFECT_BUFFER = getDynamicBufferTarget(
            this.segmentLoader.qualityDecider.currentQualityIndex,
            this.segmentLoader.qualityDecider.qualityArray.length,
            this.segmentLoader.bandwidthEstimator
        );
    } else {
        this.PREFECT_BUFFER = 30; // fallback while ABR isn't active yet (e.g. HLS protocol)
    }
    let consecutiveNoGrowthAppends = 0;
    const getBufferedSnapshot = () => {
        const ranges = [...Array(this.video.buffered.length)].map((_, i) => [
            this.video.buffered.start(i),
            this.video.buffered.end(i),
        ]);
        return {
            ranges,
            totalSeconds: ranges.reduce((sum, [start, end]) => sum + end - start, 0),
            furthestEnd: ranges.reduce((furthest, [, end]) => Math.max(furthest, end), 0),
        };
    };
    while (true) {
        if (this.isSwitchingQuality || !this.segmentLoader || this.segmentLoader.loading) {
            return;
            }

            let bufferEnd = this.video.currentTime;
            for (let i = 0; i < this.video.buffered.length; i++) {
                const start = this.video.buffered.start(i);
                const end = this.video.buffered.end(i);

                if (this.video.currentTime >= start && this.video.currentTime <= end) {
                    bufferEnd = end;
                    break;
                }
            }

            this.bufferedAhead = bufferEnd - this.video.currentTime;
            console.log("bufferAhead: " + this.bufferedAhead);
            if (this.bufferedAhead >= this.PREFECT_BUFFER) return;
            const nextIndex = this.segmentLoader.currentSegment;
            const nextSegment = this.currentTimeline[nextIndex];
            if (!nextSegment) return;

            try {
                const beforeAppend = getBufferedSnapshot();
                const loaded = await this.segmentLoader.loadNext();
                if (!loaded) {
                    this.emit("timeupdate", {
                        currentTime: this.video.currentTime,
                        buffered: this.video.buffered,
                    });
                    return;
                }

                this.loadedDuration += nextSegment.duration;
                this.errorHandler.clearError();
                const afterAppend = getBufferedSnapshot();
                const rangeGrew = afterAppend.totalSeconds > beforeAppend.totalSeconds + 0.05 ||
                    afterAppend.furthestEnd > beforeAppend.furthestEnd + 0.05;

                if (rangeGrew) {
                    consecutiveNoGrowthAppends = 0;
                } else {
                    consecutiveNoGrowthAppends += 1;
                    console.warn("[SFPlayer] Segment append completed without extending any buffered range.", {
                        segmentIndex: nextIndex,
                        nextSegmentIndex: this.segmentLoader.currentSegment,
                        consecutiveNoGrowthAppends,
                        before: beforeAppend,
                        after: afterAppend,
                        currentTime: this.video.currentTime,
                    });

                    // An accepted fMP4 append can overlap an existing decode
                    // range or leave a timestamp gap. It is not a load
                    // failure. Continue loading so a following fragment can
                    // bridge the gap; stopping here was what froze playback
                    // at the last three fragments of some renditions.
                    if (consecutiveNoGrowthAppends === 3) {
                        console.warn("[SFPlayer] Recovering from three non-growing appends by returning to the base rendition.", {
                            segmentIndex: nextIndex,
                            ranges: afterAppend.ranges,
                        });
                        const loader = this.segmentLoader;
                        const baseTier = loader.qualityDecider?.qualityArray?.[0];
                        if (!baseTier) return;

                        this.isSwitchingQuality = true;
                        try {
                            const recoveryStart = this.currentTimeline
                                .slice(0, nextIndex)
                                .reduce((sum, segment) => sum + (segment?.duration || 0), 0);
                            // Drop media that is ahead of the playhead. The
                            // last three fragments did not extend it, so they
                            // cannot be relied on for the next decode range.
                            await this.media.remove(Math.max(this.video.currentTime, recoveryStart), Infinity);
                            loader.qualityDecider.currentQualityIndex = 0;
                            loader.quality = baseTier.quality;
                            // Force SegmentLoader to fetch and append the
                            // base rendition's init before retrying media.
                            loader.appendedInitQuality = null;
                            loader.seekToSegment(nextIndex);
                            for (const index of loader.segmentQualityIndices.keys()) {
                                if (index >= nextIndex) loader.segmentQualityIndices.delete(index);
                            }
                            consecutiveNoGrowthAppends = 0;
                        } catch (recoveryError) {
                            this.errorHandler.handleFatalError(new SFPlayerError(
                                `Could not recover playback after segment ${nextIndex}: ${recoveryError.message}`,
                                "BUFFER_RECOVERY_FAILURE",
                                recoveryError
                            ));
                            return;
                        } finally {
                            this.isSwitchingQuality = false;
                        }
                    }
                }
            } catch (err) {
                // A switch deliberately aborts an old-rendition request. It
                // must not turn into a fatal error while the new one starts.
                if (this.isSwitchingQuality || err?.name === "AbortError") {
                    return;
                }
                this.errorHandler.handleFatalError(
                    new SFPlayerError(
                        `Playback stalled: failed to load segment ${nextIndex}`,
                        "SEGMENT_LOAD_FAILURE",
                        err
                    )
                );
                return;
            }
        }
    }
            
            init() {
                this.render();
                this._onTimeUpdate = () => {
                    this.#onTimeUpdate();
                    updateBuffer(this);
            updateProgress(this)
        };
        this._onWaitingForBuffer = () => this.#onTimeUpdate();
        this.video.addEventListener("timeupdate", this._onTimeUpdate);
        this.video.addEventListener("waiting", this._onWaitingForBuffer);
    }

    render() {
        this.root.innerHTML = `
            ${renderStyles()}
            ${renderHTML()}
            `;
            cacheElements.call(this);
            
            this.#initializeAttributes();
            bindEvents.call(this, this.errorHandler);
            this.metadataLoadError = null;
            this.metadataPromise = renderData(this).catch(error => {
                this.metadataLoadError = error;
            });
            
            
            
    }
    



    #initializeAttributes() {
        this.#initializeSource();
        updateVolumeUI(this);
    }

    #initializeSource() {
        const video = this.getAttribute("video");

        if (!video) {
            console.warn("⚠️ <sf-player> mounted without a 'video' attribute — load() will fail until one is set.");
        }
    }



}
customElements.define("sf-player", SFPlayer);
