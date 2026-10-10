import request from "./request.js";

  export default async function detectinitialNetwork(player,timeout = 5000) {
      const startTime = performance.now();
      const response = await request(player,`/streamforge/test/144/segment_000.m4s`, "test file", timeout);
      const bytes = await response.arrayBuffer();
      const durationMs = performance.now() - startTime;
        const bandwidthEstimate = durationMs > 0
            ? (bytes.byteLength * 8 * 1000) / durationMs
            : Infinity;
        const qualityWithBitrate = player.qualities
            .filter(quality => Number.isFinite(quality.bitrate) && quality.bitrate > 0)
            .sort((a, b) => b.bitrate - a.bitrate);
        const selectedQuality = qualityWithBitrate.find(
            quality => bandwidthEstimate >= quality.bitrate * 1.3
        ) ?? qualityWithBitrate[qualityWithBitrate.length - 1];

        if (!selectedQuality) {
            throw new Error("Cannot choose an initial quality because no quality bitrates are available.");
        }

        player.initialQuality = selectedQuality.quality;
        player.initialQualityIndex = selectedQuality.index;
        player.initialBandwidthSample = {
            bytes: bytes.byteLength,
            durationMs,
        };
        console.info("[SFPlayer][ABR] initial quality selected", {
            bandwidthEstimateBps: bandwidthEstimate,
            quality: selectedQuality.quality,
            bitrateBps: selectedQuality.bitrate,
        });
        console.log(player.qualities);
        
        return selectedQuality;
  }
      
