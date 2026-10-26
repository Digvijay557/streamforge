export function normalizeVideoName(videoName) {
    if (!videoName) return videoName;

    const separatorIndex = Math.max(videoName.lastIndexOf("/"), videoName.lastIndexOf("\\"));
    const extensionIndex = videoName.lastIndexOf(".");
    const hasExtension = extensionIndex > separatorIndex + 1 && extensionIndex < videoName.length - 1;

    return hasExtension ? videoName : `${videoName.replace(/\.$/, "")}.mp4`;
}
