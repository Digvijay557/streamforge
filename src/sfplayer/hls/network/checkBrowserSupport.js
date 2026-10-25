export function checkBrowserSupport() {
    
    if (typeof window === "undefined" || typeof MediaSource === "undefined") {
        return {
            supported: false,
            playback: {
                mediaSource: false
            },
            codecs: {
                h264: false,
                aac: false
            }
        };
    }

    const mediaSource = typeof MediaSource !== "undefined";

    // Codec support
    const h264 = mediaSource && (
        MediaSource.isTypeSupported('video/mp4; codecs="avc1.64002a"') ||
        MediaSource.isTypeSupported('video/mp4; codecs="avc1.4d401e"')
    );
    const aac = mediaSource && MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"');
    const supported = mediaSource && h264;

    return {
        supported,
        playback: {
            mediaSource
        },
        codecs: {
            h264,
            aac
        }
    };
}
