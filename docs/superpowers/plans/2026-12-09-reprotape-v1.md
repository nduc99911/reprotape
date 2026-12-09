# ReproTape v1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify ReproTape v1.0 — an open-source Chrome/Edge MV3 Extension + Local Companion CLI (`npx reprotape`) + Browser Canvas Auto-Zoom Studio that turns one browser capture into both a privacy-redacted, token-budgeted `BUG.md` for AI coding agents and a Screen Studio-style Auto-Zoom MP4/GIF/WebM demo for GitHub PRs and READMEs.

**Architecture:** TypeScript strict `pnpm` monorepo (`packages/core` → `packages/extension` + `packages/studio` → `packages/cli`). `@reprotape/core` holds all pure isomorphic logic (Zod schemas, dual-pass secret redactor, priority-budgeted `BUG.md` compiler, critically damped Spring Auto-Zoom solver, and zero-dep `.reprotape.zip` codec). `@reprotape/cli` serves the loopback companion server (`127.0.0.1`, persistent token auth on all `/api/*` endpoints), writes atomic `.reprotape/REPRO-NNN/` bundles, optionally transcodes WebM to H.264 MP4 / 2-pass GIF via `execFile('ffmpeg', ...)`, and bundles both the built Studio UI and unpacked MV3 extension inside one `npx reprotape` distribution.

**Tech Stack:** TypeScript 5.x (strict), pnpm 12 workspaces, Node.js 20+, Vite 6, React 19, Zod, Vitest, Chrome Manifest V3 (`tabCapture`, `offscreen`, `scripting`, `activeTab`, `storage`), HTML5 Canvas2D + MediaRecorder, optional local FFmpeg.

**Spec:** `docs/superpowers/specs/2026-12-09-reprotape-design.md`

## Global Constraints

- Brand & package name: `reprotape` (`ReproTape`); schema identifier: `reprotape/bug-md@1`.
- Zero native C++/node-gyp dependencies; 100% cross-platform Windows 10/11, macOS, Linux (no POSIX-only shell utilities; use `node:path` and `execFile` argument arrays exclusively).
- Dual-pass secret redaction (browser capture time + `@reprotape/core` before disk write) plus visual CSS blur (`filter: blur(10px) !important`) on `[data-reprotape-mask]` and `input[type="password"]`.
- `BUG.md` default token budget: `maxChars = 4000` (~1,000 tokens); DOM snippet capped `<= 1200` chars (strip `<svg>` paths and `data:` URIs); network error bodies capped `<= 500` chars in `BUG.md` (`<= 2048` bytes at capture).
- Spring Auto-Zoom constants: click coalescing `1200ms` / `180px`, `zoom = 1.65` default (`1.0x–2.5x` range), lead-in `250ms`, tail hold `900ms`, `stiffness = 140`, `damping = 2 * Math.sqrt(140)`, fixed `1/60s` step, strict `[0, W] x [0, H]` viewport clamping.
- Loopback server binds strictly `127.0.0.1` (default port `4747`); single persistent 24-byte hex bearer token in `~/.reprotape/token`; ALL `/api/*` endpoints (including `GET`) require `X-ReproTape-Token` OR `HttpOnly; SameSite=Strict` cookie set via `/auth?token=...` → `302 /`; write routes enforce `Origin` (`chrome-extension://*` or `http://127.0.0.1:<port>`), capture ID regex `^REPRO-\d{3,6}$`, and `150 MB` max upload.
- Silent video only in v1.0 (`video/webm;codecs=vp9` fallback `vp8`, `2.5 Mbps` cap); zero cloud uploads, zero Web Speech API.
- Least-privilege MV3 manifest: `host_permissions` strictly `localhost` / `127.0.0.1` only; external domains via `optional_host_permissions` + `chrome.scripting.registerContentScripts`.

## Review Focus

1. **Nested JSON / Header / URL Secret Leakage:** Redaction must recursively scrub secrets inside stringified JSON response bodies, URL query strings (`?access_token=...`), mixed-case HTTP headers (`authorization`, `X-Api-Key`), and Luhn-valid credit cards while NOT corrupting benign timestamps or numeric IDs (non-Luhn 16-digit numbers stay intact). → Tested in Task 1.
2. **Oversized Adversarial Capture Payloads:** A capture containing 500 duplicate console errors, 100KB SVG inline DOM, and 50 failed network requests must still compile deterministically to `<= 4000` chars with valid Markdown code fences (never slicing mid-fence) and explicit `telemetry.json` overflow pointers. → Tested in Task 2.
3. **Corner Clicks & Rapid Double/Triple Clicks in Auto-Zoom:** Clicks at `(0, 0)` or `(1919, 1079)` at `2.5x` zoom and rapid bursts of 10 clicks in 800ms must never push the camera rectangle outside `[0, W] x [0, H]` or cause spring overshoot (`scale` never exceeds target + epsilon). → Tested in Task 2.
4. **Loopback CSRF, Auth Bypass & Path Traversal:** Unauthenticated `GET /api/captures`, foreign-origin `POST /api/captures` from `https://evil.com` even with cookie, and `GET /api/captures/..%2F..%2Fetc` must all fail with `401`/`403`/`400` and never read or write outside `.reprotape/`. → Tested in Task 3.
5. **Windows Path & Missing-FFmpeg Resilience:** Paths with backslashes, spaces (like `d:\dự án antigravity\du_an_cong_dong`), and environments where `ffmpeg` is unavailable must return structured graceful fallback metadata (`available: false`, install hint) without crashing or spawning a shell. → Tested in Task 3.

---

### Task 1: Workspace Bootstrap, Spec & Core Schemas + Redactor (`packages/core`)

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, `LICENSE`
- Create: `spec/BUG-MD-SPEC.md`
- Create: `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/vitest.config.ts`
- Create: `packages/core/src/schema.ts`, `packages/core/src/redactor.ts`, `packages/core/src/plugins.ts`, `packages/core/src/index.ts`
- Test: `packages/core/test/redactor.test.ts`

**Interfaces:**
- Produces (`@reprotape/core`):
  - Schemas & types: `CaptureMode`, `ConsoleErrorEvent`, `NetworkErrorEvent`, `UserActionEvent`, `TargetElementSnapshot`, `ZoomSegment`, `CaptureTelemetry`, `CaptureMetadata`, `CaptureBundle`, `RedactorRule`, `StudioTheme`, `ReproTapeConfig`, `CAPTURE_ID_REGEX` (`/^REPRO-\d{3,6}$/`).
  - Functions: `DEFAULT_REDACTOR_RULES`, `redactText(input: string, extraRules?: RedactorRule[]): { text: string; count: number }`, `redactUrl(url: string, extraRules?: RedactorRule[]): { url: string; count: number }`, `redactHeaders(headers: Record<string, string>, extraRules?: RedactorRule[]): { headers: Record<string, string>; count: number }`, `redactTelemetry(telemetry: CaptureTelemetry, extraRules?: RedactorRule[]): { telemetry: CaptureTelemetry; redactedCount: number }`, `isValidLuhn(digits: string): boolean`.

- [ ] **Step 1: Initialize git repository and root pnpm workspace configuration**
  - Run `git init`, create `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `.gitignore`, MIT `LICENSE`, and `spec/BUG-MD-SPEC.md`.
- [ ] **Step 2: Scaffold `packages/core` and write failing redactor tests (`packages/core/test/redactor.test.ts`)**
  - Assertions covering: JWTs, Bearer/Basic Authorization headers, mixed-case `x-api-key`/`cookie`/`set-cookie`, AWS/GitHub/OpenAI/Stripe key patterns, URL query params (`token`, `key`, `secret`, `password`, `auth`, `code`), Luhn-valid credit cards redacted while non-Luhn 16-digit IDs remain untouched, recursive `redactTelemetry` across console errors, network bodies, headers, DOM attributes, and custom `RedactorRule` entries.
- [ ] **Step 3: Run `pnpm --filter @reprotape/core test` and verify FAIL**
- [ ] **Step 4: Implement `schema.ts`, `plugins.ts`, `redactor.ts`, `index.ts`**
- [ ] **Step 5: Run `pnpm --filter @reprotape/core test` and `typecheck` — verify PASS, then commit**

---

### Task 2: `BUG.md` Compiler, Spring Auto-Zoom Solver & `.reprotape.zip` Codec (`packages/core`)

**Files:**
- Create: `packages/core/src/bugmd.ts`
- Create: `packages/core/src/spring-zoom.ts`
- Create: `packages/core/src/zip.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/test/bugmd.test.ts`, `packages/core/test/spring-zoom.test.ts`, `packages/core/test/zip.test.ts`

**Interfaces:**
- Consumes: `CaptureTelemetry`, `CaptureMetadata`, `ZoomSegment`, `redactTelemetry` from Task 1.
- Produces (`@reprotape/core`):
  - `compileBugMd(meta: CaptureMetadata, telemetry: CaptureTelemetry, options?: BugMdCompileOptions): { markdown: string; charCount: number; estimatedTokens: number; redactedSecrets: number; truncatedSections: string[] }`
  - `pruneDomHtml(html: string, maxChars?: number): string`
  - `generateZoomSegments(actions: UserActionEvent[], videoWidth: number, videoHeight: number, options?: ZoomCoalesceOptions): ZoomSegment[]`
  - `sampleCameraFrame(timeMs: number, segments: ZoomSegment[], videoWidth: number, videoHeight: number, options?: SpringOptions): CameraState` (returns `{ scale, centerX, centerY, cropX, cropY, cropWidth, cropHeight }`, strictly clamped)
  - `createZip(entries: ZipEntry[]): Uint8Array` and `parseZip(bytes: Uint8Array): Map<string, Uint8Array>` (pure TypeScript standard ZIP store + CRC32, zero native deps, compatible with macOS Finder / Windows Explorer / Python `zipfile` / `unzip`).

- [ ] **Step 1: Write failing tests for `bugmd.test.ts`, `spring-zoom.test.ts`, and `zip.test.ts`**
  - `bugmd.test.ts`: valid `reprotape/bug-md@1` YAML frontmatter, deduplication of repeated console errors, SVG path & base64 data URI stripping, adversarial 500-error + 100KB DOM payload strictly `<= 4000` chars with balanced code fences and `telemetry.json` overflow notes, dual-pass redaction guarantee.
  - `spring-zoom.test.ts`: coalesces clicks within `1200ms` & `180px`, separates distant clicks, corner clicks `(0,0)` & `(1919,1079)` at `2.5x` strictly within `[0, W] x [0, H]`, critically damped spring never overshoots target scale (`scale <= target + 0.001`), returns smooth identity `(1, W/2, H/2)` when no segments active.
  - `zip.test.ts`: packs UTF-8 text + binary PNG/WebM Uint8Array entries, unpacks byte-for-byte identically, rejects corrupted CRC32/headers.
- [ ] **Step 2: Run tests to verify FAIL**
- [ ] **Step 3: Implement `bugmd.ts`, `spring-zoom.ts`, `zip.ts` and export from `index.ts`**
- [ ] **Step 4: Run `pnpm --filter @reprotape/core test` and `typecheck` — verify PASS, then commit**

---

### Task 3: Local Companion CLI, Loopback Auth Server, Storage, FFmpeg & Exporters (`packages/cli`)

**Files:**
- Create: `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/vitest.config.ts`
- Create: `packages/cli/src/storage.ts`, `packages/cli/src/auth.ts`, `packages/cli/src/server.ts`, `packages/cli/src/transcode.ts`, `packages/cli/src/exporters/index.ts`, `packages/cli/src/mcp.ts`, `packages/cli/src/bin.ts`
- Create: `themes/*.json` (8 curated Studio themes loaded by CLI and Studio)
- Test: `packages/cli/test/server-security.test.ts`, `packages/cli/test/storage-transcode.test.ts`, `packages/cli/test/exporters.test.ts`

**Interfaces:**
- Consumes: `@reprotape/core` (`compileBugMd`, `redactTelemetry`, `CAPTURE_ID_REGEX`, `StudioTheme`, `ReproTapeConfig`, `createZip`).
- Produces (`reprotape` CLI package):
  - `loadOrCreateToken(homeDir?: string, rotate?: boolean): string`
  - `CaptureStorage` class (`saveCapture`, `listCaptures`, `readCapture`, `updateBugMd`, `deleteCapture`, `loadProjectConfig`, `loadThemes`)
  - `createCompanionServer(options: ServerOptions): Promise<{ server, url, port, token, close }>`
  - Endpoints: `GET /auth?token=...` (sets `HttpOnly; SameSite=Strict` cookie + `302 /`), `GET /api/health`, `GET /api/themes`, `GET /api/captures`, `POST /api/captures` (multipart/form-data), `GET /api/captures/:id`, `GET /api/captures/:id/assets/:file`, `PUT /api/captures/:id/bugmd`, `DELETE /api/captures/:id`, `POST /api/transcode` (`mp4` | `gif`).
  - `detectFfmpeg(): Promise<{ available: boolean; version?: string; installHint: string }>`
  - `buildMp4Args(inPath: string, outPath: string): string[]`, `buildGifPaletteArgs(...)`, `buildGifRenderArgs(...)`, `transcodeVideo(inPath, outPath, format)`
  - `runExporter(name: 'markdown' | 'clipboard' | 'github-issue' | 'pr-comment', captureDir: string, options?)`
  - CLI commands: `reprotape [start]`, `init`, `list`, `open <id>`, `export <id> --to <fmt>`, `clean`, `mcp`.

- [ ] **Step 1: Scaffold `packages/cli` and built-in `themes/*.json` (8 declarative Studio themes)**
- [ ] **Step 2: Write failing tests (`server-security.test.ts`, `storage-transcode.test.ts`, `exporters.test.ts`)**
  - Security tests: `GET /api/captures` returns `401` without token/cookie; `/auth?token=<valid>` sets `HttpOnly; SameSite=Strict` cookie and redirects `302 /`; `POST /api/captures` rejects foreign `Origin: https://evil.com` with `403`; `GET /api/captures/..%2Fsecret` returns `400`; valid `X-ReproTape-Token` + `Origin: chrome-extension://test` uploads multipart bundle, runs Pass-2 redaction, and writes `.reprotape/REPRO-001/BUG.md`.
  - Storage & transcode tests: sequential `REPRO-001` / `REPRO-002` allocation, custom `.reprotape.config.json` redaction rule merging, FFmpeg argument array validation (`-pix_fmt yuv420p`, `palettegen`/`paletteuse`), graceful missing-FFmpeg fallback result.
  - Exporters tests: `markdown`, `github-issue`, `pr-comment` formatted outputs.
- [ ] **Step 3: Run `pnpm --filter reprotape test` to verify FAIL**
- [ ] **Step 4: Implement `auth.ts`, `storage.ts`, `transcode.ts`, `server.ts`, `exporters/index.ts`, `mcp.ts`, `bin.ts`**
- [ ] **Step 5: Run `pnpm --filter reprotape test` & `typecheck` — verify PASS, then commit**

---

### Task 4: Chrome / Edge MV3 Extension (`packages/extension`)

**Files:**
- Create: `packages/extension/package.json`, `packages/extension/tsconfig.json`, `packages/extension/vite.config.ts`
- Create: `packages/extension/manifest.json`, `packages/extension/popup.html`, `packages/extension/offscreen.html`, `packages/extension/icons/*` (generated crisp SVG/PNG icons)
- Create: `packages/extension/src/shared/messages.ts`, `packages/extension/src/injected/page-hook.ts`, `packages/extension/src/content/content.ts`, `packages/extension/src/content/picker.ts`, `packages/extension/src/background/sw.ts`, `packages/extension/src/offscreen/offscreen.ts`, `packages/extension/src/popup/popup.ts`, `packages/extension/src/popup/popup.css`
- Test: `packages/extension/test/picker-and-hook.test.ts`

**Interfaces:**
- Consumes: `@reprotape/core` (`redactText`, `redactUrl`, `redactHeaders`, `compileBugMd`, `createZip`, `CaptureTelemetry`).
- Produces:
  - Ready-to-load Chrome/Edge MV3 unpacked extension in `packages/extension/dist/`.
  - `extractComponentPath(el: Element): string[]` (React fiber / Vue 3 / Svelte meta, safe no-op otherwise).
  - `buildUniqueSelector(el: Element): string` and `extractComputedSummary(el: Element): Record<string, string>`.

- [ ] **Step 1: Write unit tests for `buildUniqueSelector`, `extractComponentPath`, `pruneDomHtml` integration, and manifest least-privilege validation (`manifest.json` must NOT contain `<all_urls>` in `host_permissions`)**
- [ ] **Step 2: Implement MV3 `manifest.json`, `page-hook.ts` (`MAIN` world invisible fetch/XHR/console/onerror/fiber hook with per-page nonce), `picker.ts` (Shadow DOM hover box + red annotation renderer), `content.ts` (bounded ring buffer, CSS visual blur toggle on `[data-reprotape-mask]` & `input[type="password"]`, Pass-1 redaction)**
- [ ] **Step 3: Implement `sw.ts` (tabCapture + dynamic `optional_host_permissions` opt-in + one-off `activeTab` Snap), `offscreen.ts` (`MediaRecorder` silent WebM @ 2.5Mbps + direct multipart POST to CLI + offline `.reprotape.zip` download), and sleek dark `popup/` UI**
- [ ] **Step 4: Build `packages/extension` and run tests + manifest check — verify PASS, then commit**

---

### Task 5: Local & Static-Capable Auto-Zoom Studio (`packages/studio`)

**Files:**
- Create: `packages/studio/package.json`, `packages/studio/tsconfig.json`, `packages/studio/vite.config.ts`, `packages/studio/index.html`
- Create: `packages/studio/src/main.tsx`, `packages/studio/src/App.tsx`, `packages/studio/src/styles.css`
- Create: `packages/studio/src/api/client.ts` (dual-mode: CLI HTTP API + offline `.reprotape.zip` client-side store)
- Create: `packages/studio/src/canvas/compositor.ts` (Canvas2D Theme renderer + rounded chrome + drop shadow + Spring Auto-Zoom + click ripples)
- Create: `packages/studio/src/components/Timeline.tsx` (scrubber, trim `in`/`out`, red error markers, editable zoom blocks)
- Create: `packages/studio/src/components/BugMdInspector.tsx` (toggleable error/network/DOM items, live token meter, Copy/Save `BUG.md`)
- Create: `packages/studio/src/components/ExportModal.tsx` (real-time Canvas2D WebM recorder + CLI FFmpeg MP4/GIF trigger + fallback WebM download)
- Test: `packages/studio/test/compositor.test.ts`

**Interfaces:**
- Consumes: `@reprotape/core` (`compileBugMd`, `generateZoomSegments`, `sampleCameraFrame`, `parseZip`, `StudioTheme`, `CaptureTelemetry`, `ZoomSegment`).
- Produces: Built static web app in `packages/studio/dist/` (served both by `reprotape start` AND standalone via `.reprotape.zip` dropzone!).

- [ ] **Step 1: Scaffold `packages/studio` and write unit tests for `compositor.ts` layout geometry & trim/ripple helpers**
- [ ] **Step 2: Implement `client.ts` (dual API + standalone ZIP mode with built-in demo fixture loader!), `compositor.ts`, `Timeline.tsx`, `BugMdInspector.tsx`, `ExportModal.tsx`, `App.tsx`, and clean high-contrast dark UI styles**
- [ ] **Step 3: Run `pnpm --filter @reprotape/studio test`, `typecheck`, and `build` — verify PASS, then commit**

---

### Task 6: Single-Package Bundling, `SKILL.md`, Flagship README & Community Scaffolding

**Files:**
- Create: `packages/cli/scripts/bundle-assets.mjs` (copies `packages/studio/dist` → `packages/cli/dist/studio`, `packages/extension/dist` → `packages/cli/dist/extension`, `themes/` → `packages/cli/dist/themes`, `skills/reprotape/SKILL.md` → `packages/cli/dist/skills/SKILL.md`)
- Create: `skills/reprotape/SKILL.md` (`<= 6 KB` lean Agent Skill)
- Create: `README.md`, `CONTRIBUTING.md`, `.github/workflows/ci.yml`, `.github/ISSUE_TEMPLATE/bug_report.md`, `.github/PULL_REQUEST_TEMPLATE.md`

- [ ] **Step 1: Add `bundle-assets.mjs` and wire `pnpm build` root pipeline (`core` → `extension` + `studio` → `cli`)**
- [ ] **Step 2: Write `skills/reprotape/SKILL.md` (verify file size `<= 6144` bytes!)**
- [ ] **Step 3: Write English-first flagship `README.md` (hook, comparison matrix vs `openscreen` & `clipy`, 30s Quick Start, `BUG.md` showcase, architecture diagram, Fork/PR extension points), `CONTRIBUTING.md`, and GitHub Actions CI (`ubuntu-latest` + `windows-latest` matrix!)**
- [ ] **Step 4: Run full `pnpm build` & verify `packages/cli/dist/` contains `studio/`, `extension/`, `themes/`, and `skills/SKILL.md`, then commit**

---

### Task 7: End-to-End Verification, Live FFmpeg Smoke Test & Whole-Branch Code Review

**Files:**
- Create: `scripts/e2e-smoke.mjs` (automated E2E verification script: generates real tiny WebM video via FFmpeg, starts `reprotape` server, pairs with token, uploads multipart capture with intentional `TypeError` + `500` API + dummy JWT/Bearer/Stripe keys + click telemetry, verifies `.reprotape/REPRO-001/BUG.md` redaction & token budget, verifies `GET /api/captures` auth & Studio HTML serving, verifies real `POST /api/transcode` produces valid non-empty H.264 MP4 and 2-pass GIF!)

- [ ] **Step 1: Run `pnpm -r typecheck` and `pnpm -r test` (verify 100% pass)**
- [ ] **Step 2: Run `node scripts/e2e-smoke.mjs` against the real built `packages/cli/dist/bin.js` and verify real MP4 (`ffprobe` confirms `h264`/`yuv420p`) + GIF output on Windows**
- [ ] **Step 3: Dispatch independent `code-reviewer` subagent across the full repository to audit security, correctness, performance, and Windows compatibility; fix any findings and re-run full test + build + E2E verification**
- [ ] **Step 4: Clean up any temporary test artifacts, verify `git status` clean, commit final verified state, and report clearly to user**

---

## Self-Review Check (Completed)
- **Spec coverage:** Every requirement in `docs/superpowers/specs/2026-12-09-reprotape-design.md` (Sections 1–7, including all 9 Builder Check resolutions) maps directly to Tasks 1–7.
- **Type consistency:** Shared interfaces (`CaptureTelemetry`, `CaptureMetadata`, `ZoomSegment`, `StudioTheme`, `RedactorRule`, `CAPTURE_ID_REGEX`) are defined once in `@reprotape/core` and consumed verbatim by `cli`, `extension`, and `studio`.
- **Review Focus:** All 5 highest-risk failure modes (nested secret leakage, oversized adversarial DOM/logs, corner/rapid-click zoom overshoot, loopback CSRF/path traversal, Windows path & missing-FFmpeg fallback) are pinned to dedicated tests in Tasks 1–3.
