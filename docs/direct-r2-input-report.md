# Direct R2 source input report

## Goal

Allow metadata probing and transcoding to read a private source video from R2 without first copying the full object into the server's local source cache.

## Implemented flow

1. `resolveSourceFile()` calls R2 `HeadObject` to check that the source exists and collect its ETag and size.
2. The storage provider creates a six-hour presigned `GetObject` URL for that one object.
3. The metadata handler passes that URL to `ffprobe` when its metadata cache is absent or stale.
4. The video handler passes the URL and stable object fingerprint to the transcoder.
5. FFmpeg receives the URL as its `-i` input. It can request and seek through HTTP byte ranges; the app no longer stages the source with `storage.download()` first.
6. Generated HLS/StreamForge output is stored under `.streamforge/<videoName>/<quality>/...` in cloud storage and follows the existing local output cache flow. `localStorage` still controls whether generated local files are retained; it no longer controls source staging.

R2 presigned URLs are intended for S3-compatible object requests, and FFmpeg's HTTP protocol supports seekable resources. Actual range behavior must still be confirmed against this bucket and video file:

- [Cloudflare R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
- [FFmpeg HTTP protocol options](https://ffmpeg.org/ffmpeg-protocols.html)

## Files changed

- `src/storage/providers/s3.js`: creates a presigned `GetObject` URL.
- `src/storage/StorageHandler.js`: exposes the URL method through the storage abstraction.
- `src/storage/source.js`: returns a cloud source descriptor and URL instead of downloading the cloud object to a local source file. Local source behavior remains path based.
- `src/handlers/metadata.handler.js`: stops logging the source descriptor, which contains the signed URL.
- `src/handlers/video.handler.js`: passes source identity and fingerprint into the transcoder.
- `src/transcoder/ffprobe.js`: accepts URL inputs and avoids logging FFprobe stderr, which could expose signed URL query parameters.
- `src/transcoder/ffmpeg.js`: supports remote HTTP input, uses the remote object fingerprint for metadata/completion caching, and redacts URLs in FFmpeg errors.

## Verification performed

`node --check` passed for all six changed JavaScript modules. No automated tests or live R2 transcode were run.

## Required runtime checks

1. Restart the backend and request metadata for one R2 video.
2. Confirm the metadata completes and that no source file appears under the source cache.
3. Start a transcode and inspect R2 request metrics/logs or a network trace for `Range` requests and `206 Partial Content` responses.
4. Confirm the generated playlist and segments play, and that a repeat request reuses cached metadata/transcode output.
5. Test a video with its MP4 `moov` atom at the end. FFmpeg may need range reads near the end before it can probe or begin encoding.

If R2 or the current FFmpeg build does not provide usable range seeking, direct input may fail or read much more of the object than expected. In that case, the fallback is a range-backed local virtual file or the existing full-download path.

## Security action

The existing `server.js` contains credentials that appear to be live R2 access keys. Treat them as exposed: revoke/rotate that token, then keep replacement credentials out of source control. A presigned URL grants temporary read access to its object, so it must not be logged or returned to the browser. The code removes source-descriptor logging and redacts remote URLs from FFprobe/FFmpeg failures.
