const assert = require("node:assert/strict");
const { test } = require("node:test");

test("normalizes video names while preserving existing extensions", async () => {
    const { normalizeVideoName } = await import("../src/sfplayer/hls/core/util/normalizeVideoName.mjs");

    assert.equal(normalizeVideoName("test"), "test.mp4");
    assert.equal(normalizeVideoName("clip.mov"), "clip.mov");
});
