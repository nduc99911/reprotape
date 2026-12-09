<div align="center">

# ReproTape

### Record a browser bug or demo once — get an **AI-ready `BUG.md`** and a **Screen Studio-style Auto-Zoom PR video**.

**100% Local-First · Dual-Pass Secret Redaction · Zero Watermarks · Windows / macOS / Linux**

[![npm](https://img.shields.io/npm/v/reprotape?color=f43f5e&label=npm)](https://www.npmjs.com/package/reprotape)
[![Release](https://img.shields.io/github/v/release/nduc99911/reprotape?color=6366f1)](https://github.com/nduc99911/reprotape/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)
[![Format: BUG.md v1](https://img.shields.io/badge/Format-BUG.md%20v1-f43f5e.svg)](./spec/BUG-MD-SPEC.md)
[![Node](https://img.shields.io/badge/Node-%3E%3D20-6366f1.svg)](https://nodejs.org)

<br />
<br />

<img src="./assets/demo.gif" alt="ReproTape Studio — Live Auto-Zoom PR Demo and AI-ready BUG.md Inspector" width="900" />

*Live recording of **ReproTape Studio**: Spring-Physics Auto-Zoom on click events + interactive timeline with red error spikes + instant secret-redacted `BUG.md` for Claude Code, Cursor, Antigravity, and Codex.*

</div>

---

## Why ReproTape?

When you hit a UI or API bug on `localhost` while working with **Claude Code, Cursor, Antigravity, or Codex**, you waste 5 minutes taking screenshots, digging through DevTools Console & Network tabs, manually redacting JWTs/cookies, and pasting 50,000 tokens of noisy logs—only for the agent to guess wrong.

And when you fix it, you still want a crisp **Auto-Zoom MP4 / GIF** for your Pull Request or README without paying \$229/year or fighting flaky Windows desktop capture drivers.

**ReproTape lives inside the browser + your local repo.** One click produces both:

| Capability | OpenScreen / Screen Studio | Clipy | **ReproTape** |
| :--- | :---: | :---: | :---: |
| Smooth Spring-Physics Auto-Zoom PR MP4 / GIF | ✅ | ❌ | **✅ (Canvas2D + FFmpeg)** |
| X-Ray DOM, CSS & React/Vue/Svelte Component Path | ❌ | ❌ | **✅** |
| Filtered Console Errors & Failed 4xx/5xx Payloads | ❌ | ❌ | **✅ (No yellow debugger bar)** |
| Dual-Pass Secret Redaction + Visual Password Blur | ❌ | ❌ | **✅ (JWT, Bearer, Keys, Cards)** |
| Token-Budgeted `BUG.md` (~1,000 tokens) + `SKILL.md` | ❌ | Partial | **✅ (`reprotape/bug-md@1`)** |
| Zero Native C++/Rust OS Capture Drivers (Win/Mac/Linux) | ❌ | ❌ | **✅ (100% TypeScript)** |
| Standalone Offline `.reprotape.zip` Mode | ❌ | ❌ | **✅** |

---

## 30-Second Quick Start

```bash
# 1. Initialize .reprotape/ and install the lean SKILL.md for your AI coding agents
npx reprotape init --claude --cursor

# 2. Start the local loopback companion (127.0.0.1:4747) & open Auto-Zoom Studio
npx reprotape
```

3. Open `chrome://extensions` (Chrome, Edge, or Brave) → enable **Developer mode** → click **Load unpacked** → select the bundled extension path printed in your terminal.
4. Paste the **Pairing Token** from your terminal (or Studio topbar) once into the extension popup.
5. Hit **`Alt+Shift+B`** (Quick Element Snap) or **Start Tab Reel** → your `.reprotape/REPRO-001/BUG.md` drops straight into your repo and opens in **ReproTape Studio**!

Then tell your AI coding agent:

```text
Fix @.reprotape/REPRO-001/BUG.md
```

---

## What `BUG.md` Looks Like

Every capture compiles deterministically into **≤ 4,000 chars (~1,000 tokens)** with full raw details linked in `./telemetry.json`:

```markdown
---
schema: reprotape/bug-md@1
id: REPRO-001
mode: reel
captured_at: 2026-12-09T15:10:22Z
url: http://localhost:3000/checkout
viewport: 1280x720
redacted_secrets: 2
assets:
  annotated_screenshot: ./keyframes/snap-annotated.png
  recording: ./recording.webm
  raw_telemetry: ./telemetry.json
---

# Bug Report: TypeError: Cannot read properties of undefined (reading 'totalCents')

## Environment & Trigger
- **URL:** `http://localhost:3000/checkout`
- **Target Element:** `button#pay-now` (`CheckoutPage > InvoiceModal > PayButton`)
- **Viewport:** `1280x720` (DPR `2`)

## Console & Runtime Errors (1)
1. `[00:03.65]` `TypeError: Cannot read properties of undefined (reading 'totalCents')`
   - `at InvoiceModal.tsx:84:21`

## Failed Network Requests (1)
1. `[00:03.58]` `POST http://localhost:3000/api/invoices` -> **500 Internal Server Error** (138ms)
   - Response: `{"error":"INVALID_CURRENCY","code":"E_CURR_01"}`

## Reproduction Steps (2 actions)
1. `[00:00.80]` **click** `input[name="coupon"]` "Coupon Code" @(420,310)
2. `[00:03.45]` **click** `button#pay-now` "Pay $49.00" @(760,460)
```

---

## Architecture

```mermaid
flowchart LR
  A["Chrome/Edge MV3 Extension<br/>(MAIN hook + Shadow DOM Picker + Offscreen Recorder)"]
  B["Pass-1 Redaction +<br/>CSS Password/Mask Blur"]
  C["Local CLI (127.0.0.1:4747)<br/>Token Auth + Pass-2 Redaction"]
  D[".reprotape/REPRO-001/<br/>BUG.md + telemetry.json + keyframes"]
  E["ReproTape Auto-Zoom Studio<br/>(Spring Physics + Timeline + Error Spikes)"]
  F["AI Coding Agent<br/>(SKILL.md / optional MCP)"]
  G["PR & README Export<br/>(H.264 MP4 / 2-Pass GIF / WebM)"]

  A --> B
  B -->|"multipart POST (X-ReproTape-Token)"| C
  B -->|"Offline fallback (.reprotape.zip)"| E
  C --> D
  C --> E
  D --> F
  E --> G
```

---

## Privacy & Security by Design

- **Zero Cloud Uploads:** 100% local execution. No accounts, no analytics, no remote speech APIs.
- **Dual-Pass Secret Redaction:** Automatically scrubs `Authorization`, `Cookie`, `Set-Cookie`, `X-API-Key`, JWTs, AWS/GitHub/OpenAI/Stripe/Anthropic keys, sensitive query parameters, and Luhn-valid credit cards **inside the browser AND again before writing disk files**.
- **Visual Masking:** `input[type="password"]` and any element carrying `data-reprotape-mask` are automatically blurred (`filter: blur(10px)`) during screenshots and recordings.
- **Least-Privilege Permissions:** Telemetry runs by default **only** on `localhost` / `127.0.0.1`. External domains require explicit 1-click opt-in via Chrome's `optional_host_permissions`.
- **Hardened Loopback Server:** Binds strictly to `127.0.0.1`, authenticates **all** `/api/*` reads and writes (`X-ReproTape-Token` or `HttpOnly; SameSite=Strict` session cookie), validates `Origin` against CSRF, and guards capture IDs against path traversal.

---

## CLI Reference

```bash
reprotape [start] [--port 4747] [--dir .reprotape] [--no-open] [--rotate-token]
reprotape init [--claude] [--cursor] [--track]
reprotape list
reprotape open REPRO-001
reprotape export REPRO-001 --to <markdown|clipboard|github-issue|pr-comment> [--media demo.gif]
reprotape clean
reprotape mcp          # Optional 3-tool stdio MCP server
```

---

## Built for Forks & Community Contributions

ReproTape is engineered with clean, zero-ceremony extension points:

1. **Add a Studio Theme (`themes/*.json` or `<repo>/.reprotape/themes/*.json`):** Drop a single declarative JSON gradient/chrome preset — no code required!
2. **Add Custom Secret Redaction Rules (`.reprotape.config.json`):** Add enterprise regex patterns, headers, and query params at runtime.
3. **Add an Exporter (`packages/cli/src/exporters/`):** Ship adapters for Linear, Jira, Slack, Notion, or Sentry!
4. **Adopt the Open Format (`spec/BUG-MD-SPEC.md`):** Build tools that read or emit `reprotape/bug-md@1`.

See [CONTRIBUTING.md](./CONTRIBUTING.md) to ship your first PR in 5 minutes!

---

## Development

```bash
pnpm install
pnpm test        # Vitest unit & security tests across all packages
pnpm typecheck   # Strict TypeScript check across all workspaces
pnpm build       # Builds core -> extension + studio -> self-contained cli
pnpm e2e         # Full live loopback + redaction + FFmpeg MP4/GIF smoke test
```

## License

[MIT](./LICENSE) — Free for personal and commercial use.
