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

    static getBufferedSegmentsAhead(video, timeline) {
        const currentTime = video.currentTime;
        if (!Number.isFinite(currentTime) || !Array.isArray(timeline) || timeline.length === 0) {
            return [];
        }

        const segmentStarts = [];
        let segmentStart = 0;
        for (const segment of timeline) {
            const duration = Number(segment?.duration);
            if (!Number.isFinite(duration) || duration <= 0) return [];

            segmentStarts.push(segmentStart);
            segmentStart += duration;
        }

        const playingIndex = segmentStarts.findIndex((start, index) =>
            currentTime < start + Number(timeline[index].duration)
        );
        const firstFutureIndex = playingIndex < 0 ? timeline.length : playingIndex + 1;
        const bufferedSegments = [];

        for (let index = firstFutureIndex; index < timeline.length; index++) {
            segmentStart = segmentStarts[index];
            const duration = Number(timeline[index]?.duration);
            const segmentEnd = segmentStart + duration;
            let isBuffered = false;

            for (let rangeIndex = 0; rangeIndex < video.buffered.length; rangeIndex++) {
                if (
                    segmentStart < video.buffered.end(rangeIndex) &&
                    segmentEnd > video.buffered.start(rangeIndex)
                ) {
                    isBuffered = true;
                    break;
                }
            }

            if (isBuffered) {
                bufferedSegments.push({ index, start: segmentStart, end: segmentEnd });
            }
            segmentStart = segmentEnd;
        }

        return bufferedSegments;
    }
}
