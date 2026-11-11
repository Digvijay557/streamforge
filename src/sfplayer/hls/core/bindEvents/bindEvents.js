import { SFPlayerError } from "../Errorhandling/SFPlayerError.js";
import {
    togglePlay,
    seek,
    setVolume,
    toggleFullscreen,
    picinpic,
    handleKeyboard,
    resetControlsTimer,
    showControls,
    hideControls,
    updateProgress,
    updateBuffer,
    hideBuffer,
    showBuffer,
    toggleMute
} from '../controlFunctions/controlFunctions.js';
import playStreamer from "../playbackEngine/playStreamer.js";
import renderData from "../HTML/renderData.js";
import { MediaEngine } from "../../media/mediaengine.js";

// ==========================================================
// NOTE ON CALLING CONVENTION
// ==========================================================
// controlFunctions.js exports plain functions that take the
// player instance as an explicit first argument, e.g.
// togglePlay(player). This file is invoked as
// bindEvents.call(playerInstance, errorHandler) from
// sfplayer.js's render(), so `this` here IS the player — every
// control function below must be called as fn(this, ...args),
// NOT fn.call(this, ...args) (which — since these functions
// read their state off an explicit `player` param, not off
// their own `this` — silently passed `player` as `undefined`
// and threw on the first property access).
export default function bindEvents(errorHandler) {
    const startPlayback = async (refreshMetadata = false) => {
        if (this.loaded || this._startupInProgress) return;

        this._startupInProgress = true;
        this._startupRequested = true;
        this.playBtn.disabled = true;
        errorHandler.clearError();

        try {
            if (refreshMetadata || this.metadataLoadError) {
                this.segmentLoader?.destroy();
                this.segmentLoader = null;
                this.media = null;
                this.network.abortAll("Retrying startup");
                this.metadataLoadError = null;
                this.metadataPromise = renderData(this).catch(error => {
                    this.metadataLoadError = error;
                });
            }

            await playStreamer(this);
            this.loaded = true;
        } catch (error) {
            if (!(error instanceof SFPlayerError)) {
                errorHandler.handleFatalError(error);
            }
        } finally {
            this._startupInProgress = false;
            this.playBtn.disabled = false;
            if (this.loaded) {
                this._pendingPlayableRecovery = false;
            } else if (this._pendingPlayableRecovery) {
                this._pendingPlayableRecovery = false;
                queueMicrotask(() => {
                    if (this.isConnected && !this.loaded) void startPlayback();
                });
            }
        }
    };
    this._startPlayback = startPlayback;

    this._onOnline = () => {
        // A network restoration should retry a failed startup, but must not
        // queue a second startup while the current request is still running.
        if (this._startupRequested && !this.loaded && !this._startupInProgress) {
            void startPlayback(true);
        }
    };
    window.addEventListener("online", this._onOnline);

    // -------------------------------------------------------------
    // Play/Pause Control
    // -------------------------------------------------------------
    this.playBtn?.addEventListener("click", async () => {
        if (!this.loaded) {
            // Preserve the click's browser user-activation for playback. The
            // manifest request can wait minutes while the backend transcodes;
            // calling play() only after that wait is rejected by autoplay
            // policy. An empty MediaSource can wait for its first appended data.
            if (!this.media && typeof MediaSource !== "undefined") {
                this.media = new MediaEngine(this.video);
            }
            if (this.media) {
                const playPromise = this.video.play();
                playPromise?.catch((error) => {
                    if (error?.name !== "NotAllowedError" && error?.name !== "AbortError") {
                        console.warn("[SFPlayer] Early playback request is waiting for media data:", error);
                    }
                });
            }
            await startPlayback();
            return;
        }

        togglePlay(this);
    });

    // -------------------------------------------------------------
    // Control Bar & Menu Toggles
    // -------------------------------------------------------------
    this.controlsButtons?.forEach(controlBtn => {
        controlBtn.addEventListener("click", () => {
            const menu = this.root.querySelector(`.${controlBtn.dataset.rmenu}`);
            if (!menu) return;

            const isOpen = menu.classList.contains("show");

            this.subControlMenus?.forEach(m => m.classList.remove("show"));

            if (!isOpen) {
                menu.classList.add("show");
            }
        });
    });

    this.settingsBtn?.addEventListener("click", () => {
        this.subControlMenus?.forEach(menu => menu.classList.remove("show"));
        this.settingsmenu?.classList.toggle("show");
    });

    // -------------------------------------------------------------
    // Video State Events
    // -------------------------------------------------------------
    this.video.addEventListener("play", () => {
        this.playBtn.textContent = "⏸";
        resetControlsTimer(this);
        hideBuffer(this);
        this.emit("play");
    });

    this.video.addEventListener("playing", () => {
        this.isBuffering = false;
        hideBuffer(this);
        this.Gprogess?.classList.add("hidden");
        this.emit("buffered");
    });

    this.video.addEventListener("waiting", () => {
        this.isBuffering = true;
        showBuffer(this);
        this.emit("buffering");
    });

    this.video.addEventListener("pause", () => {
        this.playBtn.textContent = "▶";
        showControls(this);
        hideBuffer(this);
        this.emit("pause");
        this._onTimeUpdate();
    });

    this.video.addEventListener("ended", () => {
        this.emit("ended");
    });

    this.video.addEventListener("error", () => {
        const mediaError = this.video.error;
        if (!mediaError) return;

        errorHandler.handleFatalError(
            new SFPlayerError(
                `Video element error${mediaError.message ? `: ${mediaError.message}` : ""} (code ${mediaError.code})`,
                "MEDIA_ELEMENT_ERROR",
                mediaError
            )
        );
    });

    // Combined Metadata & Dimension Listener
    this.video.addEventListener("loadedmetadata", () => {
        updateProgress(this);

        if (this.video.videoWidth && this.video.videoHeight) {
            const ratio = `${this.video.videoWidth} / ${this.video.videoHeight}`;
            this.player.style.setProperty("aspect-ratio", ratio, "important");
        }
    });

    // Real-Time Playback Progress Updates
    this.video.addEventListener("timeupdate", () => {
        updateProgress(this);
    });

    // Dynamic Network Buffer Updates
    this.video.addEventListener("progress", () => {
        updateBuffer(this);
    });

    // -------------------------------------------------------------
    // Seeking, Volume, Speed & Interaction Controls
    // -------------------------------------------------------------
    this.progress?.addEventListener("click", (event) => {
        seek(this, event);
        updateBuffer(this);
    });

    this.volumeBtn?.addEventListener("click", () => {
        toggleMute(this);
    });

    this.volumeSlider?.addEventListener("click", (e) => {
        setVolume(this, e);
    });

    this.video.addEventListener("volumechange", () => {
        this.emit("volumechange", {
            volume: this.video.volume,
            muted: this.video.muted
        });
    });

    this.speeds?.forEach(speed => {
        speed.addEventListener("click", () => {
            this.playbackSpeed = Number(speed.dataset.speed);
            this.video.playbackRate = this.playbackSpeed;
            this.emit("speedchange", {
                speed: this.playbackSpeed
            });
        });
    });

    this.fullscreenBtn?.addEventListener("click", () => {
        toggleFullscreen(this);
    });

    this.pip?.addEventListener("click", () => picinpic(this));

    // Bug fix: was `retry.call(this)` — there is no `retry` export in
    // controlFunctions.js (ReferenceError), and the actual retry logic
    // already lives, fully implemented, on SFPlayerErrorHandler — it
    // just needed to be called.
    this.retryy?.addEventListener("click", async () => {
        await errorHandler.retry();
        this.emit("retry");
    });

    this.player?.addEventListener("mousemove", () => {
        resetControlsTimer(this);
    });

    this.root?.addEventListener("fullscreenchange", () => {
        // Bug fix: was `this.isFullscreen()`, a method that doesn't
        // exist anywhere on the class — threw every time the user
        // entered/exited fullscreen.
        this.emit("fullscreenchange", {
            fullscreen: Boolean(document.fullscreenElement)
        });
    });
    // -------------------------------------------------------------
    // Global Document Event Listeners
    // -------------------------------------------------------------
    this._onKeydown = (event) => handleKeyboard(this, event);
    document.addEventListener("keydown", this._onKeydown);
}
