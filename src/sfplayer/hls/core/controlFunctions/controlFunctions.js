// ==========================================================
// Playback Control
// ==========================================================
import BufferMonitor from "../../../ABR/BufferMoniter.js";
import { SFPlayerError } from "../Errorhandling/SFPlayerError.js";
import playRouter from "../playbackEngine/playRouter.js";
import { normalizeVideoName } from "../util/normalizeVideoName.mjs";
// import {Gprogess} from "../cacheElements/cacheElements.js"
export function togglePlay(player) {
    if (player.video.paused) {
        safePlay(player);
    } else {
        player.video.pause();
    }
}

export function safePlay(player) {
    let playPromise;

    try {
        player.video.playbackRate = player.playbackSpeed;
        playPromise = player.video.play();
    } catch (err) {
        player.errorHandler.handleFatalError(
            new SFPlayerError(`Playback failed to start: ${err.message}`, "PLAYBACK_FAILURE", err)
        );
        return;
    }

    if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(err => {
            if (err.name === "NotAllowedError") {
                player.autoplayBlocked = true;
                // The initial click may have happened several minutes before
                // transcoding and segment loading finished. Browsers expire
                // that user activation, so autoplay is denied even though the
                // video is ready. Keep the player usable and tell the viewer
                // to click Play again instead of showing a fatal error.
                player.playBtn.textContent = "▶";
                clearTimeout(player.generationHideTimer);
                player.generationHideTimer = null;
                if (player.Gprogess) {
                    player.Gprogess.textContent = "Ready — press Play to start";
                    player.Gprogess.classList.remove("hidden");
                }
                player.emit("autoplayblocked", { reason: "user-gesture-required" });
                return;
            }

            if (err.name !== "AbortError") {
                player.errorHandler.handleFatalError(
                    new SFPlayerError(`Playback failed: ${err.message}`, "PLAYBACK_FAILURE", err)
                );
            }
        });
        playPromise.then(() => {
            player.autoplayBlocked = false;
            player.errorHandler?.clearError();
            if (player.Gprogess?.textContent.startsWith("Ready —")) {
                player.Gprogess.classList.add("hidden");
            }
        }).catch(() => {});
    }
}

// ==========================================================
// Progress / Time / Buffer UI
// ==========================================================

export function updateProgress(player) {
    const current = player.video.currentTime;
    const duration = player.video.duration;

    const percent = (Number.isFinite(duration) && duration > 0)
        ? (current / duration) * 100
        : 0;

    player.progressPlayed.style.width = `${percent}%`;
    player.progressThumb.style.left = `${percent}%`;

    player.time.textContent = `${formatTime(current)} / ${formatTime(duration)}`;
}

export function updateBuffer(player) {
    const duration = player.video.duration;

    if (!Number.isFinite(duration) || duration <= 0) {
        player.progressBuffer.style.width = "0%";
        return;
    }

    let bufferEnd = 0;

    for (let i = 0; i < player.video.buffered.length; i++) {
        const start = player.video.buffered.start(i);
        const end = player.video.buffered.end(i);

        if (player.video.currentTime >= start && player.video.currentTime <= end) {
            bufferEnd = end;
            break;
        }
    }

    const percent = (bufferEnd / duration) * 100;
    player.progressBuffer.style.width = `${percent}%`;
}

export function showBuffer(player) {
    if (!player.bufferLoding.classList.contains("hidden")) return;
    player.bufferLoding.classList.remove("hidden");
}

export function hideBuffer(player) {
    if (!player.bufferLoding.classList.contains("hidden")) {
        player.bufferLoding.classList.add("hidden");
    }
}

export function updateGeneration(player) {

    console.log("🔥 GENERATION UPDATE");

    const progress = player.generationprogress;

    if (!progress) {
        console.log("❌ No generation progress");
        return;
    }

    const percent = Number(progress.percent) || 0;

    if (percent < 100) {
        player.classList.add("sf-generating");
    }

    const refreshCompletedManifest = async () => {
        if (player._completedManifestRefreshInFlight || player.protocol !== "sf") return;
        player._completedManifestRefreshInFlight = true;
        try {
            const video = normalizeVideoName(player.getAttribute("video"));
            const { response } = await player.network.request(video, player.MASTER_PLAYLIST_TIMEOUT);
            const contentType = response.headers.get("Content-Type") || "";
            if (!contentType.startsWith("application/vnd.streamforge.manifest+json")) return;

            const manifest = await response.json();
            if (!Array.isArray(manifest.qualities) || manifest.qualities.length === 0) return;
            console.info("[SFPlayer] Completed manifest response", {
                qualities: manifest.qualities.map((entry) => entry.id),
            });
            player.manifest = manifest;
            player.currentTimeline = manifest.segments.map(duration => ({ duration }));
            player.qualities = manifest.qualities.map((entry, index) => ({
                index,
                quality: entry.id,
                bitrate: entry.bandwidth,
            }));
            player.qualityCatalog = player.qualities.map((entry) => ({ ...entry }));
            player.availableQualityIds = player.qualities.map((entry) => String(entry.quality));
            player.segmentLoader?.setPlaylist(manifest);
            player.segmentLoader?.qualityDecider?.setQualityArray(
                player.qualities.map(({ quality, bitrate }) => ({ quality, bitrate }))
            );
            insertQualities(player);
            console.info("[SFPlayer] Loaded completed quality manifest", {
                qualities: player.qualities.map((entry) => entry.quality),
            });
        } catch (error) {
            console.warn("[SFPlayer] Could not refresh the completed quality manifest", error?.message);
        } finally {
            player._completedManifestRefreshInFlight = false;
        }
    };

    const requestCompletedManifest = () => {
        const expected = player.qualityCatalog?.length || 0;
        const current = player.qualities?.length || 0;
        if (expected > 0 && current >= expected) return;
        void refreshCompletedManifest().then(() => {
            const updated = player.qualities?.length || 0;
            if (expected > 0 && updated < expected && !player._completedManifestRetryTimer) {
                player._completedManifestRetryTimer = setTimeout(() => {
                    player._completedManifestRetryTimer = null;
                    requestCompletedManifest();
                }, 3000);
            }
        });
    };

    if (
        Array.isArray(progress.availableQualities) &&
        progress.availableQualities.length > 0 &&
        player._startupRequested &&
        !player.loaded
    ) {
        if (player._startupInProgress) {
            player._pendingPlayableRecovery = true;
        } else if (typeof player._startPlayback === "function") {
            void player._startPlayback();
        }
    }

    if (
        player.protocol === "sf" &&
        Array.isArray(progress.availableQualities) &&
        Array.isArray(player.qualityCatalog)
    ) {
        const readyIds = [...new Set(progress.availableQualities.map(String))];
        const previousIds = player.availableQualityIds || [];
        if (readyIds.length && readyIds.join(",") !== previousIds.join(",")) {
            const readySet = new Set(readyIds);
            const available = player.qualityCatalog
                .filter((entry) => readySet.has(String(entry.quality)))
                .map((entry, index) => ({ ...entry, index }));
            if (available.length) {
                player.availableQualityIds = readyIds;
                player.qualities = available;
                player.segmentLoader?.qualityDecider?.setQualityArray(
                    available.map(({ quality, bitrate }) => ({ quality, bitrate }))
                );
                insertQualities(player);
            }
        }
    }

    if (Array.isArray(progress.availableQualities) && progress.availableQualities.length > 1) {
        requestCompletedManifest();
    }

    console.log("Stage:", progress.stage);
    console.log("Percent:", percent);
    console.log("Quality:", progress.quality);

    // ----------------------------------------------------------
    // Show UI
    // ----------------------------------------------------------

    if (player.Gprogess) {
        player.Gprogess.classList.remove("hidden");

        const stage = progress.stage || "Processing";
        if (stage === "uploading" && Number.isFinite(progress.totalSegments)) {
            player.Gprogess.textContent =
                `Uploading ${progress.completedSegments || 0}/${progress.totalSegments} segments`;
        } else {
            player.Gprogess.textContent = progress.quality == null
                ? `${stage} ${Math.floor(Math.min(99, Math.max(0, percent)))}%`
                : `${stage} ${progress.quality}p`;
        }
    }

    if (player.progressGeneration) {
        player.progressGeneration.classList.remove("hidden");

        player.progressGeneration.style.width =
            `${Math.min(100, Math.max(0, percent))}%`;
    }

    // ----------------------------------------------------------
    // Generation finished
    // ----------------------------------------------------------

    if (percent >= 100) {

        requestCompletedManifest();

        console.log("✅ Generation finished");
        if (player.Gprogess) {
            player.Gprogess.textContent = player.autoplayBlocked
                ? "Ready — press Play to start"
                : "Transcoding complete";
        }

        clearTimeout(player.generationHideTimer);
        player.generationHideTimer = setTimeout(() => {

            player.classList.remove("sf-generating");

            if (player.progressGeneration) {
                player.progressGeneration.classList.add("hidden");
            }

            if (player.Gprogess && !player.autoplayBlocked) {
                player.Gprogess.classList.add("hidden");
            }

            if (player.progressSource) {
                player.progressSource.close();
                player.progressSource = null;
            }
            player.generationHideTimer = null;
        }, 1000);
    }
}

// ==========================================================
// Seeking Logic
// ==========================================================

export function findSegmentIndexForTime(player, time) {
    if (!player.currentTimeline || !player.currentTimeline.length) {
        return 0;
    }

    let elapsed = 0;
    const segments = player.currentTimeline;

    for (let i = 0; i < segments.length; i++) {
        elapsed += segments[i].duration;
        if (time < elapsed) return i;
    }
    return segments.length - 1;
}

export function isBuffered(player, time) {
    const buffered = player.video.buffered;
    for (let i = 0; i < buffered.length; i++) {
        if (time >= buffered.start(i) && time <= buffered.end(i)) {
            return true;
        }
    }
    return false;
}

export async function performSeek(player, targetTime) {
    const duration = player.video.duration;

    if (!isFinite(duration) || duration <= 0 || !isFinite(targetTime)) {
        return;
    }

    targetTime = Math.max(0, Math.min(targetTime, duration));

    if (isBuffered(player, targetTime)) {
        player.internalSeek = true;
        player.video.currentTime = targetTime;
        return;
    }

    if (!player.segmentLoader || player.segmentLoader.loading) {
        return;
    }

    setSeekingUI(player, true);

    try {
        const targetIndex = findSegmentIndexForTime(player, targetTime);
        player.segmentLoader.seekTo(targetIndex);

        const loaded = await player.segmentLoader.loadNext();

        if (loaded) {
            let total = 0;
            for (let i = 0; i < player.segmentLoader.currentSegment; i++) {
                total += player.currentTimeline[i]?.duration || 0;
            }
            player.loadedDuration = total;
            player.internalSeek = true;
            player.video.currentTime = targetTime;
            emit(player, "seeked", { previousTime: player.video.currentTime, time: targetTime });
        } else {
            player.errorHandler.handleFatalError(
                new SFPlayerError("Seek failed — could not load target segment", "SEEK_FAILURE")
            );
        }
    } catch (err) {
        player.errorHandler.handleFatalError(
            new SFPlayerError(`Seek failed: ${err.message}`, "SEEK_FAILURE", err)
        );
    } finally {
        setSeekingUI(player, false);
    }
}

export async function seek(player, event) {
    const rect = player.progress.getBoundingClientRect();
    const x = event.clientX - rect.left;

    if (rect.width === 0 || !isFinite(player.video.duration) || player.video.duration <= 0) {
        return;
    }

    const percent = Math.max(0, Math.min(x / rect.width, 1));
    const targetTime = percent * player.video.duration;
    const targetIndex = findSegmentIndexForTime(player, targetTime);

    if (targetIndex !== player.requestedSegmentIndex) {
        player.network.abort(player.currentController);
    }

    try {
        await performSeek(player, targetTime);
    } catch (err) {
        // Handled internally
    }
}

export function setSeekingUI(player, isSeeking) {
    player.classList.toggle("sf-seeking", isSeeking);
}

export function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "00:00";

    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);

    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

// ==========================================================
// Volume & Fullscreen & PiP
// ==========================================================

export function toggleMute(player) {
    player.video.muted = !player.video.muted;
    updateVolumeUI(player);
}

export function setVolume(player, e) {
    const rect = player.volumeSlider.getBoundingClientRect();
    if (rect.width === 0) return;

    let percent = (e.clientX - rect.left) / rect.width;
    percent = Math.max(0, Math.min(1, percent));

    player.video.volume = percent;
    player.video.muted = false;
    updateVolumeUI(player);
}

export function updateVolumeUI(player) {
    const volume = player.video.muted ? 0 : player.video.volume;
    player.volumeLevel.style.width = `${volume * 100}%`;
}

export function toggleFullscreen(player) {
    try {
        if (!document.fullscreenElement) {
            const req = player.requestFullscreen();
            if (req && typeof req.catch === "function") req.catch(() => {});
        } else {
            const exit = document.exitFullscreen();
            if (exit && typeof exit.catch === "function") exit.catch(() => {});
        }
    } catch (err) {
        // Fallback
    }
}

export async function picinpic(player) {
    if (!document.pictureInPictureEnabled) {
        // Bug fix: was `player.pipButton`, which is never cached anywhere
        // (cacheElements.js caches it as `player.pip`) — so this never
        // actually disabled the button when PiP wasn't supported.
        if (player.pip) player.pip.disabled = true;
        return;
    }

    try {
        if (document.pictureInPictureElement) {
            await document.exitPictureInPicture();
        } else {
            await player.video.requestPictureInPicture();
        }
    } catch (err) {
        // Handled
    }
}

// ==========================================================
// Controls Visibility & Events
// ==========================================================

export function showControls(player) {
    player.controls.classList.remove("hidden");
}

export function hideControls(player) {
    if (!player.video.paused) {
        player.controls.classList.add("hidden");
    }
}

export function insertQualities(player) {
    const autoQuality = player.protocol === "sf"
        ? '<div class="quality AutoQuality active" data-quality-mode="auto">Auto</div>'
        : "";

    player.qualitiescont.innerHTML = autoQuality + player.qualities
        .map(chunk => `<div class="quality" data-index="${chunk.index}">${chunk.quality}p</div>`)
        .join("");

    const autoButton = player.qualitiescont.querySelector('[data-quality-mode="auto"]');
    autoButton?.addEventListener("click", () => {
        const decider = player.segmentLoader?.qualityDecider;
        if (!decider) return;

        decider.setAutoMode();
        autoButton.classList.add("active");
        player.qualitiescont.querySelectorAll("[data-index]").forEach(item => {
            item.classList.remove("active");
        });
    });

    const qualities = player.qualitiescont.querySelectorAll("[data-index]");
    qualities.forEach(q => {
        q.addEventListener("click", async () => {
            const menuIndex = Number(q.dataset.index);
            const selected = player.qualities[menuIndex];
            if (!selected) return;

            if (player.protocol === "sf") {
                const decider = player.segmentLoader?.qualityDecider;
                if (!decider) return;

                // The menu follows manifest order (usually highest to lowest),
                // while the ABR ladder is sorted by bitrate (lowest to highest).
                // Resolve by rendition ID instead of reusing the unrelated menu index.
                const deciderIndex = decider.qualityArray.findIndex(
                    tier => String(tier.quality) === String(selected.quality)
                );
                if (deciderIndex < 0) return;

                if (decider.currentQualityIndex === deciderIndex && !decider.Auto) return;
                player.isSwitchingQuality = true;
                try {
                    if (!player.segmentLoader.setManualQuality(deciderIndex)) return;
                    await player.segmentLoader.waitForLoad();

                    const bufferedSegments = BufferMonitor.getBufferedSegmentsAhead(
                        player.video,
                        player.currentTimeline
                    );
                    const firstFutureSegment = bufferedSegments[0];

                    if (firstFutureSegment) {
                        await player.media.remove(firstFutureSegment.start, Infinity);
                        for (const index of player.segmentLoader.segmentQualityIndices.keys()) {
                            if (index >= firstFutureSegment.index) {
                                player.segmentLoader.segmentQualityIndices.delete(index);
                            }
                        }
                        player.segmentLoader.seekToSegment(firstFutureSegment.index);
                    }
                } catch (err) {
                    player.errorHandler?.handleFatalError(err);
                    return;
                } finally {
                    player.isSwitchingQuality = false;
                }

                autoButton?.classList.remove("active");
                player.qualitiescont.querySelectorAll("[data-index]").forEach(item => {
                    item.classList.remove("active");
                });
                q.classList.add("active");
                player.currentQualityIndex = menuIndex;
                player._onTimeUpdate?.();
                return;
            }

            // HLS has no QualityDecider; it switches by manifest variant index.
            try {
                await playRouter({
                    player,
                    index: menuIndex,
                    status: true,
                    protocol: player.protocol,
                    quality: selected.quality,
                    video: normalizeVideoName(player.getAttribute("video")),
                    manifest: player.manifest
                });
            } catch (err) {
                player.errorHandler?.handleFatalError(err);
            }
        });
    });
}

export function resetControlsTimer(player) {
    clearTimeout(player.controlsTimeout);
    showControls(player);

    player.controlsTimeout = setTimeout(() => {
        hideControls(player);
    }, 2000);
}

export function handleKeyboard(player, event) {
    const tag = document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    switch (event.key) {
        case " ":
            event.preventDefault();
            togglePlay(player);
            break;
        case "ArrowLeft":
            performSeek(player, player.video.currentTime - 5).catch(() => {});
            break;
        case "ArrowRight":
            performSeek(player, player.video.currentTime + 5).catch(() => {});
            break;
        case "ArrowUp":
            event.preventDefault();
            player.video.volume = Math.min(player.video.volume + 0.1, 1);
            updateVolumeUI(player);
            break;
        case "ArrowDown":
            event.preventDefault();
            player.video.volume = Math.max(player.video.volume - 0.1, 0);
            updateVolumeUI(player);
            break;
        case "m":
        case "M":
            toggleMute(player);
            break;
        case "f":
        case "F":
            toggleFullscreen(player);
            break;
    }
}

export function emit(player, event, detail = {}) {
    // Dispatch on the player element itself so consumers can just do
    // playerEl.addEventListener(event, ...) like any other DOM element —
    // matches SFPlayer.emit() in sfplayer.js. (Previously targeted
    // `player.events`, an internal EventTarget nothing outside this
    // module ever listened on, so these dispatches were unobservable.)
    if (typeof player?.dispatchEvent !== "function") return;
    player.dispatchEvent(new CustomEvent(event, { detail, bubbles: true, composed: true }));
}
