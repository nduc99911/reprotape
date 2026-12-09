# ReproTape — Technical Design Document (v1.0)

**Date:** 2026-12-09  
**Status:** Ready for User Approval (Passed Builder Check)  
**Project Name:** `reprotape` (`ReproTape`)  
**Repository / Workspace:** `d:\dự án antigravity\du_an_cong_dong`  
**Selected Approach:** Approach 3A — Chrome/Edge MV3 Extension + Local Companion CLI (`npx reprotape`) + Browser Canvas Auto-Zoom Studio + Open `BUG.md` Format + `SKILL.md`

> **Naming Note (Designer's Call):** Live availability recon confirmed `BugReel/bugreel` is already taken on GitHub by an existing AI bug-reporting repo, whereas **`reprotape`** is 100% available on both **npm (404)** and **GitHub (0 matches)**. User can still override the brand name before publishing.

---

## 1. Intent & The Why

Developers building web apps with AI coding agents (Claude Code, Cursor, Antigravity, Codex, Windsurf) hit UI, state, and API bugs on `localhost` and staging environments 20+ times a day. Handing a browser bug to an AI agent today requires a painful manual loop: take a screenshot, open DevTools, hunt through Console noise, find the failing Network 500 response, scrub JWTs/cookies by hand, locate the DOM element, and paste a noisy wall of text—wasting tens of thousands of tokens while the agent still guesses wrong.

Separately, when shipping a fix or feature, developers want clean **Screen Studio-style Auto-Zoom demo videos and GIFs** for Pull Requests and GitHub READMEs without paying $229/year or fighting flaky Windows desktop capture drivers.

### Competitive Positioning (Verified 2026-12-09)
- **`siddharthvaddem/openscreen` (40k⭐):** Dominant open-source desktop Screen Studio clone (Electron + Rust), but has **zero** AI bug telemetry, **zero** browser internals (DOM/Console/Network), and Windows Graphics Capture (WGC) driver edge cases.
- **`clipy-recorder/clipy` (2.2k⭐ / 4.4k🍴):** AI-native desktop screen recorder + voice transcription, but captures **blind pixels only**—no DOM, CSS, React/Vue component path, Console errors, or Network 4xx/5xx payloads, and no Auto-Zoom demo export.
- **ReproTape's Asymmetric Wedge:** Live inside the browser + local repo. **One capture produces two high-leverage outputs:**
  1. **An ultra-clean, privacy-redacted, token-budgeted `BUG.md` bundle** dropped directly into `.reprotape/` for 1-shot AI bug fixes.
  2. **A smooth, Spring-Physics Auto-Zoom MP4/GIF/WebM demo video** rendered locally in the browser Studio for GitHub PRs and READMEs—zero watermarks, zero cloud uploads, identical behavior on Windows, macOS, and Linux.

### Target Audience & Community Growth Flywheel
- **Primary Users:** Fullstack/Frontend engineers, Indie Hackers, and QA/Dev teams using AI coding agents on Windows, macOS, and Linux.
- **Star Engine (10-Second Aha!):** Click broken UI or record a 10s flow → `BUG.md` drops into `.reprotape/` → AI fixes it in 1 turn + 1-click Auto-Zoom PR GIF export.
- **Fork & PR Engine:** Modular extension points (`themes/`, `exporters/`, `redactors`, `spec/`) and clear `CONTRIBUTING.md` encourage teams to fork for internal workflows (Jira, Linear, Slack, custom PII scrubbers, brand Studio themes) and open PRs upstream.

---

## 2. Approaches Considered

| Approach | Description | Trade-offs | Decision |
| :--- | :--- | :--- | :--- |
| **3A: Browser Extension MV3 + Local CLI (`npx`) + Canvas Auto-Zoom Studio (100% TS)** | Captures crisp tab video + exact DOM/Console/Network/click coordinates inside browser; renders Auto-Zoom locally via Canvas + optional FFmpeg; drops `BUG.md` into repo via loopback CLI. | Limited to browser tabs / web apps / localhost in v1 (no non-browser desktop apps). Zero OS capture driver bugs; unbeatable AI bug accuracy; instant cross-platform Win/Mac/Linux. | **Selected by User** |
| **3B: Electron/Python Full-Desktop Recorder + Global Mouse Hook** | Captures entire OS screen via FFmpeg/WGC + microphone. | Collides head-on with `openscreen` (40k⭐) & `clipy` (4.4k🍴); heavy 150MB+ installer; Windows WGC/cursor bugs; completely blind to DOM/Console/Network internals. | Rejected |
| **3C: `BUG.md` Extension + CLI Only (No Auto-Zoom Studio)** | Fast 3–5 day MVP focused purely on bug context capture. | Loses the visual Screen Studio-style Auto-Zoom GIF/MP4 hook that drives viral GitHub Stars and daily PR demo usage. | Rejected |

---

## 3. Goals, Non-Goals, and Anti-Goals

### Goals (v1.0)
1. **Open `BUG.md` Specification (`spec/BUG-MD-SPEC.md`):** Deterministic YAML frontmatter + structured, token-budgeted Markdown (`≤ 4,000` chars default, ~1,000 tokens) + sidecar raw `telemetry.json` and annotated PNG keyframes.
2. **Chrome/Edge/Brave MV3 Extension (`packages/extension`):**
   - **Quick Element Snap (`Alt+Shift+B`):** Hover & click any element (Shadow DOM overlay so host CSS never collides) → captures annotated screenshot with red highlight box, pruned DOM snippet, key computed styles, best-effort React/Vue/Svelte component path, recent console errors, recent failed network requests (`status >= 400` or fetch rejection), and last 15 user actions.
   - **Session Reel Recording (silent video, up to 5 min, 30fps @ 2.5 Mbps cap):** Records active browser tab via `chrome.tabCapture` in an MV3 Offscreen Document synchronized with high-precision timestamped telemetry (`click`, `dblclick`, `input` metadata without secret values, `scroll`, `route`, `console_error`, `network_error`, `resize`).
   - **Dual Delivery (Post-on-Stop):** When paired with local CLI, uploads the complete bundle directly from the Offscreen Document via `multipart/form-data` to `POST http://127.0.0.1:<port>/api/captures`. When offline/unpaired, copies `BUG.md` directly to clipboard and/or downloads a self-contained `.reprotape.zip` bundle (`BUG.md`, `telemetry.json`, `recording.webm`, `keyframes/*.png`). No separate Studio UI is duplicated inside the extension.
3. **Privacy-First Dual-Pass Text + Visual Masking (`packages/core` + `packages/extension`):**
   - **Text Redaction (Dual-Pass):** Runs first inside the browser before persistence/upload, and again in `@reprotape/core` before writing disk files. Scrubs `Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, `X-Auth-Token`, JWTs (`eyJ...`), AWS/GitHub/OpenAI/Stripe key prefixes, sensitive URL query params (`token|key|secret|password|auth|code`), Luhn-valid credit cards, and NEVER logs values from `input[type="password"]` or `[data-reprotape-mask]`.
   - **Visual Masking:** During Snap and Reel capture, the content script toggles a root `data-reprotape-recording="true"` attribute activating an injected stylesheet rule (`[data-reprotape-mask], input[type="password"] { filter: blur(10px) !important; }`) so sensitive UI areas are obscured in screenshots and video frames too, with guaranteed cleanup on stop, tab unload, or disconnect.
4. **Local Companion CLI (`packages/cli` — `npx reprotape`):**
   - **Self-Contained Distribution:** Bundles both the built Studio static UI (`dist/studio/`) AND the ready-to-load unpacked MV3 extension (`dist/extension/`) inside the published `reprotape` npm package so users never need to clone the repo to try it!
   - `reprotape [start]` (`--port 4747`, `--dir .reprotape`, `--no-open`): Starts single-instance loopback server (`127.0.0.1`), prints the persistent pairing token + unpacked extension path, opens Studio automatically via one-time auth redirect, and writes incoming captures atomically to `.reprotape/REPRO-NNN/`.
   - `reprotape init`: Creates `.reprotape/` (adds to `.gitignore` unless `--track` is passed), installs the lean Agent Skill (`SKILL.md`) into `.agents/skills/reprotape/SKILL.md` (with optional `--claude` / `--cursor` / `--agents-md` pointers), and prints the bundled unpacked extension path for instant onboarding.
   - `reprotape list` / `reprotape open <id>` / `reprotape clean`: Inspect, open in Studio, or purge local captures.
   - `reprotape export <id> --to <markdown|clipboard|github-issue|pr-comment>`: Runs built-in exporters (`packages/cli/src/exporters/`).
   - `reprotape mcp` *(strictly optional)*: Lightweight stdio MCP server exposing 3 focused tools (`list_repros`, `read_bug_md`, `get_repro_assets`).
5. **Local & Static-Capable Auto-Zoom Studio Web App (`packages/studio`):**
   - Served by `reprotape start` at `http://127.0.0.1:<port>`, AND also works as a **standalone zero-backend web app** (e.g., GitHub Pages live demo) via a client-side **"Open `.reprotape.zip`"** dropzone (gracefully falling back to direct browser download of edited `BUG.md` and `WebM` when no CLI backend is present!).
   - **Canvas2D Auto-Zoom Compositor:** Wraps recorded tab video inside selectable **Studio Themes** (built-in + `<repo>/.reprotape/themes/*.json`), rounded window frame, drop shadow, optional minimal browser chrome, subtle click ripple animations, and **Critically Damped Spring Physics Auto-Zoom** driven from recorded click coordinates.
   - **Interactive Timeline:** Video scrubber, **trim handles (`start`/`end`)**, **red error markers** (click to jump straight to Console/Network error frames!), and **editable Auto-Zoom segments** (toggle on/off, tune zoom `1.0x–2.5x`, add/delete/resize blocks).
   - **Live `BUG.md` Inspector Panel:** Checkboxes to include/exclude specific console errors, network requests, DOM blocks, or keyframes; live token counter; 1-click **"Copy `BUG.md`"** & **"Save to `.reprotape/`"**.
   - **1-Click Export:** Renders composited Auto-Zoom canvas in real time (`canvas.captureStream(30)` + `MediaRecorder` WebM VP9/VP8 while keeping tab active with progress overlay). When connected to local CLI with `ffmpeg` detected on PATH, transcodes cleanly to **universal H.264 MP4 (`yuv420p`)** or **2-pass palette-optimized GIF** for GitHub PRs/READMEs. Falls back cleanly to direct `.webm` download if `ffmpeg` is absent.
6. **Agent Skill (`skills/reprotape/SKILL.md`):**
   - Ultra-lean (`≤ 6 KB`) Agent Skill teaching Claude Code, Cursor, Antigravity, and Codex how to consume `.reprotape/*/BUG.md`, inspect linked keyframes, fix the root cause in 1 pass, and verify the fix.

### Non-Goals (Explicitly Deferred Beyond v1.0)
- No full-desktop OS screen capture outside browser tabs (no Electron, no native C++/Rust OS hooks).
- No microphone voiceover, tab audio mixing, or speech-to-text transcription/captions in v1.0 (keeps v1 strictly 100% local-first with zero cloud audio uploads, avoids MV3 offscreen mic-permission hacks, and matches silent GitHub PR GIF / `BUG.md` workflows; audio/local-Whisper deferred to v1.1).
- No deterministic offline WebCodecs MP4 muxer in v1.0 (real-time Canvas2D `captureStream` + optional local FFmpeg covers 100% of 10–60s bug/PR demos reliably; WebCodecs offline export deferred to v2).
- No cloud storage, accounts, team sync backend, or paid tiers (100% local-first MIT open source).
- No multi-repo concurrent CLI daemon registry in v1.0 (single active CLI instance per port; user can run on a custom `--port` if needed).
- No webcam PiP face-bubble cutout or Chrome Web Store CI auto-publishing in v1.0.

### Anti-Goals (Failure Modes to Actively Prevent)
- **Secret Leakage:** Never persist, display unblurred, or copy raw auth tokens, cookies, API keys, or password field inputs.
- **Token Bloat:** Never dump full minified HTML pages, giant stack traces, or redundant console spam into `BUG.md`.
- **Dizzy Auto-Zoom:** Never snap/whiplash the camera on rapid clicks or expose black canvas borders at viewport edges.
- **Loopback Security Hole:** Never bind `0.0.0.0`, never leave `GET /api/*` or capture assets unauthenticated, and never accept requests from external web origins.
- **Windows Friction:** Zero native C++/node-gyp compilation dependencies, zero POSIX-only shell commands; full path compatibility on Windows 10/11, macOS, and Linux.

---

## 4. Technical Architecture

### 4.1 Monorepo Structure (`pnpm` Workspaces + TypeScript Strict)

```text
reprotape/
├── package.json                 # Root workspace scripts (build, test, lint, typecheck)
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── spec/
│   └── BUG-MD-SPEC.md           # Open BUG.md Format Specification v1.0
├── packages/
│   ├── core/                    # Pure isomorphic TS (zero Node-only or DOM-only deps)
│   │   └── src/
│   │       ├── schema.ts        # Strict TS + Zod schemas for CaptureBundle, TelemetryEvent, Config
│   │       ├── redactor.ts      # Dual-pass secret/PII redaction engine + declarative rule runner
│   │       ├── bugmd.ts         # Deterministic BUG.md compiler with priority-based token budget
│   │       ├── spring-zoom.ts   # Click-coalescing + critically damped spring camera solver
│   │       ├── zip.ts           # Lightweight browser/node .reprotape.zip pack/unpack helpers
│   │       └── plugins.ts       # Interfaces for Theme, Exporter, RedactorRule
│   ├── extension/               # Chrome/Edge/Brave Manifest V3 Extension (built via Vite)
│   │   ├── manifest.json
│   │   └── src/
│   │       ├── background/      # Service worker: tabCapture, dynamic permissions, offscreen lifecycle
│   │       ├── offscreen/       # Offscreen doc: MediaRecorder (2.5Mbps WebM) + direct multipart POST / zip download
│   │       ├── content/         # Isolated world: Shadow DOM picker, click/scroll/route tracker, CSS blur mask, Pass-1 redact
│   │       ├── injected/        # MAIN world hook: invisible fetch/XHR/console/onerror/framework-fiber capture
│   │       └── popup/           # Minimal popup UI: Quick Snap, Start/Stop Reel, Pairing Token, Enable-on-Site toggle
│   ├── studio/                  # Vite + React Auto-Zoom Video Studio & BUG.md Editor (CLI-hosted + Static ZIP mode)
│   │   └── src/
│   │       ├── canvas/          # Canvas2D compositor (theme bg, shadow frame, spring zoom, click ripples)
│   │       ├── timeline/        # Scrubber, trim handles, error spikes, editable zoom blocks
│   │       ├── inspector/       # Live BUG.md preview, item checkboxes, token meter, Copy/Save/Export
│   │       └── export/          # Real-time Canvas2D MediaRecorder WebM + CLI FFmpeg transcode + offline zip loader
│   └── cli/                     # Publishable npm package `reprotape` (bundles studio + unpacked extension!)
│       └── src/
│           ├── bin.ts           # CLI entry (start, init, list, open, export, clean, mcp)
│           ├── server.ts        # Loopback HTTP server (127.0.0.1), full auth middleware, Studio static host
│           ├── storage.ts       # Atomic writer/reader for `.reprotape/REPRO-NNN/` bundles
│           ├── transcode.ts     # Optional FFmpeg wrapper (WebM -> H.264 MP4 / 2-pass GIF)
│           ├── exporters/       # Built-in exporters (markdown, clipboard, github-issue, pr-comment)
│           └── mcp.ts           # Optional stdio MCP server (3 focused tools)
├── themes/                      # Built-in declarative Studio themes (*.json — Fork/PR target)
├── skills/
│   └── reprotape/
│       └── SKILL.md             # Lean <=6KB Agent Skill for Claude Code / Cursor / Antigravity / Codex
├── README.md                    # English-first flagship README + demo GIF + comparison table
├── CONTRIBUTING.md              # Fast-path guide for adding themes, exporters, redactors
└── LICENSE                      # MIT
```

**Build Dependency Graph:** `core` → (`extension`, `studio`) → `cli` (copies `studio/dist` into `cli/dist/studio` and `extension/dist` into `cli/dist/extension` for single-package `npx reprotape` distribution).

### 4.2 Data Flow & Capture Lifecycle

```text
[Browser Page (MAIN world hook)]
   │  fetch/XHR 4xx/5xx, console.error, unhandledrejection, React/Vue/Svelte component path
   │  (window.postMessage with per-page random nonce)
   ▼
[Extension Content Script (ISOLATED world)]
   │  Shadow DOM Element Picker + click(x,y) + scroll + route + CSS blur mask + Pass-1 Redaction
   ▼
[Extension Service Worker + Offscreen Document]
   │  chrome.tabCapture -> MediaRecorder (silent WebM VP9/VP8 @ 2.5Mbps) + PNG Keyframes
   │  Buffers complete bundle in Offscreen Document (bypasses 64MB runtime.sendMessage limit)
   ├──► (If Local CLI paired) Offscreen Document POSTs multipart/form-data directly to:
   │       POST http://127.0.0.1:<port>/api/captures  (Header: X-ReproTape-Token)
   │       ▼
   │    [Local CLI (`reprotape`)]
   │       ├─► Pass-2 Redaction (`@reprotape/core`) + custom `.reprotape.config.json` rules
   │       ├─► Compiles `.reprotape/REPRO-001/BUG.md` + writes assets atomically
   │       └─► Opens / notifies Local Studio (`http://127.0.0.1:<port>/capture/REPRO-001`)
   │              ├─► AI Agent reads `.reprotape/REPRO-001/BUG.md` via `SKILL.md`
   │              └─► User tweaks Auto-Zoom & exports MP4 / GIF / WebM for GitHub PR/README
   └──► (Offline / Unpaired) Copies `BUG.md` to clipboard &/or downloads `.reprotape.zip`
```

### 4.3 Critical Subsystems — Exact Contracts

#### A. MV3 Host Permissions, Recording & Invisible Telemetry
- **Least-Privilege Permissions (`manifest.json`):**
  - `permissions`: `["activeTab", "scripting", "tabCapture", "offscreen", "storage"]`
  - `host_permissions`: `["http://localhost/*", "http://127.0.0.1/*", "https://localhost/*", "https://127.0.0.1/*"]`
  - `optional_host_permissions`: `["https://*/*", "http://*/*"]`
  - **Localhost by default:** Static `MAIN` + `ISOLATED` content scripts run automatically at `document_start` on `localhost`/`127.0.0.1`, maintaining a bounded in-memory ring buffer (last 25 console/network errors, last 20 user actions) for instant retroactive Element Snap!
  - **External domains (1-Click Opt-In):** Clicking **"Enable on this site"** in the popup calls `chrome.permissions.request({ origins: [origin + '/*'] })`, dynamically registers content scripts via `chrome.scripting.registerContentScripts` (rehydrated on `onStartup`/`onInstalled`), and offers a 1-click tab reload to begin buffering.
  - **One-Off Snap on Unenabled External Site:** Pressing `Alt+Shift+B` on an unenabled external site works immediately via `activeTab` + `chrome.scripting.executeScript`—capturing the annotated screenshot, DOM, computed styles, and component path—while clearly noting in `BUG.md` that background console/network ring buffering was not yet enabled for that origin.
- **MV3 Video Capture:** Service worker obtains `streamId` via `chrome.tabCapture.getMediaStreamId({ targetTabId })`, ensures the Offscreen Document (`chrome.offscreen.createDocument`, reason `USER_MEDIA`) is running, and passes `streamId` to it. The Offscreen Document runs `MediaRecorder` (`video/webm;codecs=vp9` fallback `vp8`, `videoBitsPerSecond: 2_500_000`, silent video track only) and buffers chunks in memory until Stop. On Stop, the Offscreen Document directly sends the multipart bundle to the CLI (or triggers `.reprotape.zip` download), completely avoiding Chrome's 64 MB IPC limit.
- **Invisible `MAIN`-World Telemetry (No `chrome.debugger` Banner):** Patches `window.fetch`, `XMLHttpRequest.prototype.{open,send}`, `console.error`, `window.onerror`, and `unhandledrejection`. Captures request/response text ONLY on `status >= 400` or network failure (capped to 2,048 bytes, redacted before `postMessage`, safely skips opaque CORS/binary blobs). Extracts best-effort React (`__reactFiber$`), Vue 3 (`__vueParentComponent`), or Svelte (`__svelte_meta`) ancestor component chain (up to 5 names) on Element Snap.

#### B. Open `BUG.md` Format Contract (`v1.0`)
Deterministic YAML frontmatter + priority-budgeted Markdown (`default: 4,000 chars` ≈ 1,000 tokens):

```markdown
---
schema: reprotape/bug-md@1
id: REPRO-001
mode: snap | reel
captured_at: 2026-12-09T15:10:22Z
url: http://localhost:3000/checkout
viewport: 1440x900
browser: Chrome 132 (Windows)
redacted_secrets: 2
assets:
  annotated_screenshot: ./keyframes/snap-annotated.png
  recording: ./recording.webm
  raw_telemetry: ./telemetry.json
---

# Bug Report: [Auto-titled from primary error or user note]

## Environment & Trigger
- **URL:** `http://localhost:3000/checkout`
- **Target Element:** `button#pay-now` (`CheckoutPage > InvoiceModal > PayButton`)
- **Viewport:** `1440x900` (DPR `2`)

## Console & Runtime Errors (1)
1. `[00:04.12]` `TypeError: Cannot read properties of undefined (reading 'totalCents')`
   - `at InvoiceModal.tsx:84:21`

## Failed Network Requests (1)
1. `[00:04.08]` `POST /api/invoices` → **500 Internal Server Error** (142ms)
   - Response: `{"error":"INVALID_CURRENCY","code":"E_CURR_01"}`

## Target DOM & Computed Styles
```html
<button id="pay-now" class="btn-primary">Pay $49</button>
```
- Styles: `display: inline-flex; position: relative; width: 124px; height: 40px; pointer-events: auto`

## Reproduction Steps (Last Actions)
1. `[00:01.20]` Navigate → `/checkout`
2. `[00:02.95]` Click `input[name="coupon"]`
3. `[00:04.05]` Click `button#pay-now` → **Triggered 500 + TypeError**
```

**Priority Truncation Order:** Preserves (1) Frontmatter + Environment → (2) Top 5 deduplicated Console/Runtime Errors → (3) Top 5 Failed Network Requests (each response capped to 500 chars) → (4) Pruned Target DOM (≤ 1,200 chars, stripping `<svg>` paths & `data:` URIs) → (5) Last 12 Reproduction Steps. Excess items append `_(+N more entries in ./telemetry.json)_`.

#### C. Spring-Physics Auto-Zoom Solver (`packages/core/src/spring-zoom.ts`)
1. **Click Coalescing:** Consecutive clicks within `1,200ms` and `180px` Euclidean distance merge into one **Focus Segment** `{ startMs, endMs, targetX, targetY, zoom }` (default `zoom = 1.65`, lead-in `250ms`, tail hold `900ms`).
2. **Critically Damped Spring:** Evaluates camera `(x, y, scale)` at fixed timestep (`1/60s`) with `stiffness = 140`, `damping = 2 * sqrt(140)` → buttery motion with **zero overshoot/oscillation**.
3. **Strict Edge Clamping:** Camera viewport clamps inside `[0, videoWidth] × [0, videoHeight]` at every frame so corner/edge clicks never expose black canvas borders.
4. **Full Timeline Control:** Every auto-generated Focus Segment is editable, resizable, zoom-adjustable (`1.0x–2.5x`), or deletable in Studio.

#### D. Loopback Security & Pairing Protocol (`packages/cli/src/server.ts`)
- **Single Persistent Bearer Token:** On first run, CLI generates one 24-byte hex bearer token saved in `~/.reprotape/token` (0600 permissions on POSIX) so pairing **survives CLI restarts** (user pairs once!). Can be rotated anytime with `reprotape --rotate-token`.
- **Single-Instance Loopback Bind:** Binds strictly to `127.0.0.1` (default port `4747`; fails cleanly with actionable message if occupied, or accepts `--port <N>`).
- **Zero-Friction Studio Auth:** When `reprotape start` opens the browser, it opens `http://127.0.0.1:<port>/auth?token=<token>` which validates the token, sets an `HttpOnly; SameSite=Strict; Path=/` session cookie, and immediately `302` redirects to `/` (wiping the token from browser history/URL!).
- **Extension Pairing:** User copies the token once from the CLI terminal (or clicks "Copy Pairing Token" inside the authenticated Studio topbar) and pastes it into the Extension popup (`chrome.storage.local`). No fragile `externally_connectable` IP workarounds!
- **Full Endpoint Protection:** **ALL** `/api/*` routes (both `GET` capture reads/assets and `POST`/`PUT`/`DELETE` mutations) require EITHER a valid `X-ReproTape-Token` header (from the Extension) OR the valid `HttpOnly` Studio session cookie. Write endpoints additionally validate `Origin` is strictly `chrome-extension://*` or `http://127.0.0.1:<port>`, validate capture IDs against `^REPRO-\d{3,6}$` (zero path traversal!), and enforce a `150 MB` upload cap.

#### E. Studio Export & Optional FFmpeg Transcoding (`packages/cli/src/transcode.ts`)
- **Canvas2D Real-Time Export:** Studio renders Theme background → rounded shadow frame → spring-zoomed video → click ripples at 30fps via `canvas.captureStream(30)` + `MediaRecorder` (`video/webm;codecs=vp9` @ `8 Mbps`, fallback `vp8`), displaying an active-tab progress bar during export (typical 15–30s clip completes in 15–30s).
- **FFmpeg Transcode (`POST /api/transcode`):** Detects `ffmpeg` via `execFile('ffmpeg', ['-version'])` (argument arrays ONLY, never shell strings!).
  - **MP4 (GitHub PR / Slack / X ready):** `['-y', '-i', inPath, '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outPath]`
  - **GIF (2-pass palette for crisp GitHub READMEs):** Pass 1 generates palette (`fps=15,scale=1080:-1:flags=lanczos,palettegen`); Pass 2 encodes crisp compact GIF (`paletteuse=dither=bayer:bayer_scale=3`).
  - **Graceful Fallback:** If `ffmpeg` is missing (or Studio is running in standalone static ZIP mode), downloads the composited `.webm` directly and displays 1-line install instructions (`winget install Gyan.FFmpeg` / `brew install ffmpeg`).

---

## 5. Extension Points (Built for Community Forks & PRs)

1. **Declarative Themes (`themes/*.json` + runtime `<repo>/.reprotape/themes/*.json`):** Pure JSON (`id`, `name`, `author`, `background`, `padding`, `borderRadius`, `shadow`, `windowChrome`). Zero arbitrary code execution; PR-ing a new theme is a 15-line JSON file!
2. **Custom Redaction Rules (`<repo>/.reprotape.config.json`):** Declarative JSON regex & header names loaded at runtime by `@reprotape/cli` and merged into `@reprotape/core`'s redactor.
3. **Exporters (`packages/cli/src/exporters/`):** Compile-time typed `ExporterPlugin` registry (`markdown`, `clipboard`, `github-issue`, `pr-comment`). `github-issue` / `pr-comment` generate clean GitHub Markdown (and optionally invoke `gh issue create --body-file` when `gh` is present, noting the local path of exported GIF/MP4 for 1-drag GitHub upload).
4. **Agent Skill (`skills/reprotape/SKILL.md`):** Open Agent Skills standard (`≤ 6 KB`) installed automatically via `reprotape init`.

---

## 6. Verification & Quality Plan

- **Unit Tests (`vitest`):**
  - `@reprotape/core`: Exhaustive redaction tests (JWT, Bearer, Cookie, Stripe/AWS/GitHub keys, query params, Luhn CC, custom rules), deterministic `BUG.md` compiler & priority budget truncation, Spring Auto-Zoom coalescing & strict viewport-clamping invariants, `.reprotape.zip` round-trip tests.
  - `@reprotape/cli`: Full loopback auth middleware tests (rejects unauthenticated `GET` and `POST`, rejects foreign `Origin`, rejects `../` traversal IDs, accepts valid cookie & `X-ReproTape-Token`), atomic capture writer, FFmpeg argument builder & missing-FFmpeg fallback, exporter outputs.
- **Build & Packaging Verification:**
  - `pnpm -r typecheck` (0 errors, TS strict).
  - `pnpm -r test` (100% pass).
  - `pnpm -r build` produces self-contained `packages/cli/dist/` (including bundled `dist/studio/` + `dist/extension/`).
- **End-to-End Verification:**
  - Start local `reprotape` CLI, submit a realistic fixture capture containing intentional `TypeError` + `500` API response + dummy JWT/Bearer secret + click timeline, verify `.reprotape/REPRO-001/BUG.md` redacts secrets and meets token budget, verify Studio renders it in browser, and verify real local `ffmpeg` MP4 + 2-pass GIF transcoding executes cleanly on Windows!

---

## 7. Designer Calls (Explicitly Listed for User Check)

1. **Brand Name:** Proposed **`reprotape`** (`ReproTape`) because `BugReel/bugreel` is taken on GitHub while `reprotape` is 100% free on GitHub & npm.
2. **Silent Video in v1.0 (No Mic / No Web Speech API):** Keeps v1 100% local-first (no cloud speech upload), eliminates MV3 offscreen microphone permission quirks, and fits GitHub PR GIFs & `BUG.md` workflows cleanly. Audio/local-Whisper sits cleanly on the v1.1 roadmap.
3. **Real-Time Canvas2D Export + Optional Local FFmpeg:** Fast, zero-dependency, rock-solid on Windows/Mac/Linux for 10–60s demos; deterministic offline WebCodecs export deferred to v2.
4. **Bundled Unpacked Extension inside `npx reprotape`:** Users get both the Studio and load-unpacked Extension from one `npx reprotape` command without cloning the repo.
5. **Single Persistent Pairing Token + Authenticated `GET`/`POST`:** Pair once, survives CLI restarts, zero unauthenticated local data exposure.

---

## 8. Left to the Builder

- Exact Tailwind/CSS styling tokens, dark-theme palette, and SVG icons for Studio and Extension popup.
- Exact `tsup`/`vite` bundler config flags inside each workspace package.
- Exact CLI terminal formatting, colors, and help output copy.
