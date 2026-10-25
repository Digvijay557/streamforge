export function getCodecFromInitSegment(data) {
    const bytes = new Uint8Array(data);
    const marker = [0x61, 0x76, 0x63, 0x43]; // avcC
    for (let i = 0; i <= bytes.length - 8; i++) {
        if (marker.every((value, offset) => bytes[i + offset] === value)) {
            const hex = (value) => value.toString(16).padStart(2, "0");
            const avc = `avc1.${hex(bytes[i + 5])}${hex(bytes[i + 6])}${hex(bytes[i + 7])}`;
            const hasAac = bytes.some((value, index) =>
                value === 0x6d && bytes[index + 1] === 0x70 &&
                bytes[index + 2] === 0x34 && bytes[index + 3] === 0x61
            );
            const codecs = hasAac ? `${avc},mp4a.40.2` : avc;
            return `video/mp4; codecs="${codecs}"`;
        }
    }
    throw new Error("The initialization segment has no AVC codec configuration (avcC).");
}

export class MediaEngine {
    constructor(video) {
        this.video = video;

        this.mediaSource = new MediaSource();
        this.video.src = URL.createObjectURL(this.mediaSource);
        this.codec = null;
        this.sourceBuffer = null;
        this.appendQueue = Promise.resolve();
        this.appendSequence = 0;

        this.readyPromise = new Promise((resolve, reject) => {
            this.mediaSource.addEventListener("sourceopen", () => {
                //console.log("🎉 MediaSource opened");
                //console.log(
                //    MediaSource.isTypeSupported(
                //        'video/mp4; codecs="avc1.4d401e,mp4a.40.2"'
                //    )
                //);

                resolve();
            });

            this.mediaSource.addEventListener(
                "error",
                (err) => {
                    reject(err);
                },
                { once: true }
            );
        });
    }

    // Waits until the SourceBuffer isn't mid-operation — remove()/duration
    // changes both throw InvalidStateError if called while `updating` is true.
    #waitForUpdateEnd() {
        if (!this.sourceBuffer || !this.sourceBuffer.updating) {
            return Promise.resolve();
        }
        console.info("[SFPlayer][MSE] waiting for previous SourceBuffer updateend");
        return new Promise((resolve) => {
            this.sourceBuffer.addEventListener("updateend", () => {
                console.info("[SFPlayer][MSE] previous SourceBuffer update ended");
                resolve();
            }, { once: true });
        });
    }

    async setDuration(duration) {
        if (this.mediaSource.readyState !== "open") return;

        const oldDuration = this.mediaSource.duration;

        // Per spec: shrinking duration below the highest buffered timestamp
        // throws InvalidStateError unless the excess range is removed from
        // every SourceBuffer first, and that removal is itself async.
        if (Number.isFinite(oldDuration) && duration < oldDuration && this.sourceBuffer) {
            await this.#waitForUpdateEnd();

            await new Promise((resolve, reject) => {
                this.sourceBuffer.addEventListener("updateend", resolve, { once: true });
                this.sourceBuffer.addEventListener(
                    "error",
                    () => reject(new Error("SourceBuffer remove failed.")),
                    { once: true }
                );
                try {
                    this.sourceBuffer.remove(duration, oldDuration);
                } catch (err) {
                    reject(err);
                }
            });
        }

        if (this.mediaSource.readyState === "open") {
            this.mediaSource.duration = duration;
        }
    }

    async ready(codec) {
        await this.readyPromise;
        const requestedCodec = codec || this.codec;
        if (!this.sourceBuffer) {
            if (!requestedCodec) throw new Error("A codec must be read from an initialization segment before playback.");
            if (!MediaSource.isTypeSupported(requestedCodec)) {
                throw new Error(`This browser does not support the stream codec: ${requestedCodec}`);
            }
            this.sourceBuffer = this.mediaSource.addSourceBuffer(requestedCodec);
            this.codec = requestedCodec;
        }
        return this.sourceBuffer;
    }

    async appendInit(data) {
        const codec = getCodecFromInitSegment(data);
        await this.ready(codec);
        if (codec !== this.codec) {
            await this.appendQueue;
            await this.#waitForUpdateEnd();
            if (typeof this.sourceBuffer.changeType !== "function") {
                throw new Error(`The browser cannot switch the SourceBuffer codec to ${codec}.`);
            }
            this.sourceBuffer.changeType(codec);
            this.codec = codec;
            console.info("[SFPlayer][MSE] SourceBuffer codec changed", { codec });
        }
        return this.append(data);
    }

    append(data) {
        const appendId = ++this.appendSequence;
        console.info("[SFPlayer][MSE] append queued", {
            appendId,
            bytes: data?.byteLength,
            sourceBufferUpdating: Boolean(this.sourceBuffer?.updating)
        });

        // A quality switch can arrive while the previous segment is still
        // being appended. SourceBuffer rejects concurrent appendBuffer calls,
        // which previously made switching intermittently stop all buffering.
        const append = async () => {
            await this.ready();
            await this.#waitForUpdateEnd();
            return new Promise((resolve, reject) => {
            const appendStartedAt = performance.now();
            this.sourceBuffer.addEventListener("updateend", () => {
                console.info("[SFPlayer][MSE] append updateend", {
                    appendId,
                    elapsedMs: Math.round(performance.now() - appendStartedAt),
                    sourceBufferUpdating: this.sourceBuffer.updating
                });
                resolve();
            }, { once: true });

            this.sourceBuffer.addEventListener(
                "error",
                (event) => {
                    console.error("[SFPlayer][MSE] SourceBuffer error during append", {
                        appendId,
                        bytes: data?.byteLength,
                        event
                    });
                    reject(new Error("SourceBuffer append failed."));
                },
                { once: true }
            );

            try {
                console.info("[SFPlayer][MSE] appendBuffer called", {
                    appendId,
                    bytes: data?.byteLength
                });
                this.sourceBuffer.appendBuffer(data);
            } catch (err) {
                console.error("[SFPlayer][MSE] appendBuffer threw", {
                    appendId,
                    name: err?.name,
                    message: err?.message
                });
                reject(err);
            }
            });
        };

        const result = this.appendQueue.then(append, append);
        // Keep the queue usable if a bad segment fails to append; callers
        // still receive the original rejection through `result`.
        this.appendQueue = result.catch(() => {});
        return result;
    }

    setupEventListeners() {
        this.sourceBuffer.addEventListener("updateend", () => {
            //console.log("✅ updateend");
        });

        this.sourceBuffer.addEventListener("error", (e) => {
            //console.error("[StreamForge] SourceBuffer error:", e);
        });

        this.video.addEventListener("error", () => {
            //console.error("[StreamForge] Video error:", this.video.error);
        });
    }

    // in MediaEngine
remove(start, end) {
    const job = async () => {
        await this.#waitForUpdateEnd();
        return new Promise((resolve, reject) => {
            this.sourceBuffer.addEventListener("updateend", resolve, { once: true });
            this.sourceBuffer.addEventListener(
                "error",
                () => reject(new Error("SourceBuffer remove failed.")),
                { once: true }
            );
            try {
                this.sourceBuffer.remove(start, end);
            } catch (err) {
                reject(err);
            }
        });
    };

    const result = this.appendQueue.then(job, job);
    this.appendQueue = result.catch(() => {});
    return result;
}
}
