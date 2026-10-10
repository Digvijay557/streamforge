export default class BufferMonitor {
    static getBufferAheadSeconds(video) {
        const bufferedRangeCount = video.buffered.length;
        const currentTime = video.currentTime;

        for (let i = 0; i < bufferedRangeCount; i++) {
            const bufferedStart = video.buffered.start(i);
            const bufferedEnd = video.buffered.end(i);

            if (currentTime <= bufferedEnd && currentTime >= bufferedStart) {
                return bufferedEnd - currentTime;
            }
        }
        return 0;
    }

    static getNextBufferedSegment(video, timeline) {
        const currentTime = video.currentTime;
        if (!Number.isFinite(currentTime) || !Array.isArray(timeline) || timeline.length === 0) {
            return null;
        }

        let segmentEnd = 0;
        for (const [index, segment] of timeline.entries()) {
            const duration = Number(segment?.duration);
            if (!Number.isFinite(duration) || duration <= 0) return null;

            segmentEnd += duration;
            if (currentTime < segmentEnd) {
                const nextSegmentStart = segmentEnd;
                const nextSegmentIndex = index + 1;
                if (nextSegmentIndex >= timeline.length) return null;

                for (let rangeIndex = 0; rangeIndex < video.buffered.length; rangeIndex++) {
                    if (
                        nextSegmentStart >= video.buffered.start(rangeIndex) &&
                        nextSegmentStart < video.buffered.end(rangeIndex)
                    ) {
                        return {
                            index: nextSegmentIndex,
                            start: nextSegmentStart,
                        };
                    }
                }

                return null;
            }
        }

        return null;
    }
}