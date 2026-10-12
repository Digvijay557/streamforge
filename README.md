<h1 align="center">StreamForge</h1>

<p align="center">
  An end-to-end video streaming middleware for Express.js with a modern custom web video player powered by HLS, Media Source Extensions, and Adaptive Bitrate streaming.
</p>

<p align="center">
  <img src="./assets/demo.gif" width="900" alt="StreamForge Demo">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-v0.4-success" alt="Version">
  <img src="https://img.shields.io/badge/node-Express.js-000000?logo=express" alt="Express">
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="License">
</p>

> 🚧 **StreamForge is under active development.** While v0.4 is complete, APIs may continue to evolve before the first stable release.

---

# Overview

StreamForge automates the complete video streaming pipeline—from ingest to playback—as a plug-and-play Express.js middleware. It generates HLS streams on demand and ships with **SFPlayer**, a lightweight custom web component built on the Media Source Extensions (MSE) API, now with a built-in **Adaptive Bitrate engine** that picks the right quality for every viewer, automatically.

---

# Features

- 🎬 Automatic HLS generation
- 📦 Fragmented MP4 (fMP4) streaming
- ⚙️ On-demand transcoding
- 🎥 Custom `<sf-player>` web component
- 🧠 Adaptive Bitrate (ABR) smart streaming
- ⏩ Accurate seeking
- 📊 Playback & buffer progress
- 🎚️ Auto & manual quality selection
- ⚡ Retry failed segment downloads
- ⏳ Request timeout handling
- 📡 Live transcoding progress via Server-Sent Events (SSE)
- 🖼️ Picture-in-Picture support
- ⏩ Playback speed controls
- 🧹 Automatic cache cleanup
- 🛡️ Structured error handling with custom error classes

---

# Roadmap

<details>
<summary><h2>✅ v0.1</h2></summary>

- HLS Generation
- Media Engine
- Segment Loader
- Basic Seeking
- Progress Bar
- Error Handling

</details>

---

<details>
<summary><h2>✅ v0.2</h2></summary>

- Retry Failed Segments
- Buffer Manager
- Manual Quality Selection
- Playback Speed
- Picture-in-Picture
- Request Timeout
- AbortController Support
- Generation Progress UI
- Buffer Progress Indicator
- Improved Network Layer
- Improved Error Handling
- Stability & Cleanup

</details>

---

<details open>
<summary><h2>✅ v0.3</h2></summary>

### 🎬 Streaming

- Rich StreamForge Manifest
- Better metadata handling

### 🌐 Browser Compatibility

- Browser capability detection
- Native HLS support
- Automatic playback backend selection
- Unified playback architecture

### 🛠 Developer Experience

- Public Player API
- Event API
- Real-time encoding progress
- Better middleware integration
- Improved developer experience

### ⚙️ Reliability

- Cache validation
- Automatic regeneration
- Better retry system
- Improved error reporting

</details>

---

<details open>
<summary><h2>🚀 v0.4 — StreamForge Now Supports Adaptive Bitrate Smart Streaming</h2></summary>

StreamForge now watches the network, reads the buffer, and switches quality on its own: no stalls, no guesswork.

### 🧠 ABR Engine

- **Dual bandwidth estimator** — fast and slow moving averages, the lower one wins, and bad samples are ignored
- **Buffer monitor** — continuously tracks how much video is buffered ahead
- **Quality decider** — buffer zones, a direct jump to the sustainable tier, a 1.3x safety margin, a 5s cooldown, and a tier check against the buffer
- **Smooth upgrades** — moves up one step at a time, only after 3 good segments
- **Safe start** — begins at the lowest tier for a fast first frame
- **Auto & Manual modes** — an Auto button plus per-quality buttons
- **Init segment re-fetch** on every tier change

### 📥 Download Handling

- **Slow-download cancel** — reads the download as a stream with a stall timer, feeds the partial sample to the estimator, and drops the quality
- **Retry forever with backoff** — from 1s up to 10s
- **Stale-request guards** for seek, destroy and switch
- **Offline recovery** — retries automatically when the browser reconnects
- **Native fallback only for permanent failures**, never for network blips

### 🧱 Buffer

- **Dynamic buffer target** — 20s base, more for higher tiers and jumpy networks, capped at 45s
- **Keeps filling while paused**
- **Fast manual switch** — keeps the playing segment, clears the buffer ahead, and reloads at the new quality
- **Seek handling**

### 🖥 Backend

- **Real per-tier bitrates** measured from the files and written into the manifest
- **Aligned six-second segments** via ffmpeg keyframe settings

### 🔍 Diagnostics

- `BUFFER DEBUG` guard
- Quality, bandwidth and segment logs

</details>

---

## 🔮 Future

- CDN Integration
- Cloud Storage Support
- Player Themes
- Headless Player API
- Subtitles & Captions
- Thumbnail Preview
- Multi-audio Support
- Analytics & QoE Metrics

---

# Contributing

Contributions, issues, and feature requests are welcome. StreamForge is still evolving, and feedback is greatly appreciated.

---

# License

MIT
