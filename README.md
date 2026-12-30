# DropBeam

A zero-server peer-to-peer file and text transfer studio built for static hosting. Pair two browsers directly with a compact QR code handshake and stream files or notes over a WebRTC DataChannel with no cloud storage or signaling server in between.

![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-UI-38B2AC?style=flat-square&logo=tailwind-css&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![WebRTC](https://img.shields.io/badge/WebRTC-P2P_Direct-10B981?style=flat-square)

**Live Application:** [https://heyabir.bro.bd/dropbeam/](https://heyabir.bro.bd/dropbeam/)

---

## Overview

Most browser file-sharing apps still rely on a backend server to coordinate connections or temporarily hold uploaded files. **DropBeam** moves both signaling and transfer straight into the browser by compressing WebRTC session descriptions into scannable Alphanumeric QR codes (with short copy/paste text codes as a backup) and streaming payloads directly between peers.

## Key Features

* **Compact QR Handshake (No Signaling Server):** Strips boilerplate SDP lines (retaining up to 6 UDP candidates prioritizing STUN `srflx` and LAN mDNS `.local` routes), compresses with native `CompressionStream('deflate-raw')`, and encodes with RFC 9285 **Base45** (`DB1:` prefix, with an uncompressed `DB0:` fallback).
* **Crisp QR Rendering & WASM-Free Scanner:** Generates pixel-aligned QR codes via `qrcode-generator@1.4.4` and scans through the live camera or uploaded screenshots using `jsqr@1.4.0` with no extra `.wasm` files to host. Includes a fullscreen **Enlarge QR** modal and `[DB1:...]` / `[DB0:...]` code copy/paste fallbacks.
* **Chunked Streaming with Backpressure:** Transfers files over an ordered `RTCDataChannel` in **16 KB** chunks using `bufferedAmountLowThreshold` flow control (`256 KB` low / `1 MB` high) to keep browser memory steady during larger transfers.
* **Two-Way File Queue & Notes:** After the one-time pairing handshake, both devices can drag and drop multiple files into a FIFO queue, cancel queued or active sends, toggle automatic downloads for incoming files, and beam instant text snippets or URLs.
* **Security & Integrity Checks:** Displays a matching **4-digit DTLS fingerprint verification code** on both screens, reports whether the link is **Direct LAN** or **P2P WAN (STUN)**, and verifies **SHA-256 checksums** for files up to **30 MB** with delivery acknowledgments.

## Network & Browser Notes

* **Firewall & NAT Limits:** Direct peer connections typically work smoothly on the same Wi-Fi network or hotspot and across many home networks via public STUN (`stun:stun.l.google.com:19302` and `stun:stun1.l.google.com:19302`). Strict corporate firewalls, hotel AP isolation, or symmetric mobile carrier NATs may block direct connections without a TURN relay server.
* **Camera Permissions:** Live QR scanning requires HTTPS (provided by GitHub Pages) or `localhost`. If camera access is unavailable or a webcam cannot focus on dense QR modules, use **Enlarge QR**, **Scan from Screenshot / Image File**, or the short text codes.
* **In-Memory Assembly:** Incoming files are buffered in memory as chunks before creating a downloadable Blob, so very large multi-gigabyte files may strain mobile browser RAM.

## Repository Structure

```text
dropbeam/
├── index.html          # Pairing UI, connected workspace, scanner and zoom modals
├── css/
│   └── theme.css       # Studio palette, crisp QR canvas, drop-zone and reticle styles
├── js/
│   ├── codec.js        # SDP compaction, deflate-raw compression, and Base45 codec
│   ├── qr.js           # Integer-aligned QR rendering, camera and image file scanning
│   ├── rtc.js          # WebRTC session, chunked queue, backpressure, SAS and SHA-256
│   └── app.js          # Pairing flows, drag-and-drop UI, transfer log and text beam
└── README.md           # Project documentation