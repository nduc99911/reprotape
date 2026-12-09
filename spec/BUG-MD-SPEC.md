# BUG.md Open Format Specification (`reprotape/bug-md@1`)

Version: `1.0`  
Status: Stable  
License: MIT

## 1. Purpose

`BUG.md` is a compact, machine-readable and human-readable bug report format designed specifically for **AI coding agents** (Claude Code, Cursor, Antigravity, Codex, Windsurf) and engineering teams.

Instead of pasting unredacted screenshots, raw DevTools dumps, and 50,000 tokens of noisy HTML, a `BUG.md` bundle packages **only high-signal, privacy-redacted debugging evidence** inside a strict default **4,000-character (~1,000-token) budget**, while linking full raw artifacts (`telemetry.json`, `keyframes/*.png`, `recording.webm`) in the same capture folder.

## 2. Bundle Layout

A standard ReproTape capture directory (or `.reprotape.zip` archive) uses the following layout:

```text
REPRO-001/
├── BUG.md                     # Primary AI-ready summary (<= 4,000 chars default)
├── telemetry.json             # Full redacted structured telemetry
├── recording.webm             # Optional silent tab video (reel mode)
└── keyframes/
    ├── snap-annotated.png     # Screenshot with red highlight box / click markers
    └── error-01.png           # Optional additional keyframe PNGs
```

Capture IDs MUST match `^REPRO-\d{3,6}$`.

## 3. YAML Frontmatter Contract

Every `BUG.md` file begins with a YAML frontmatter block enclosed by `---`:

| Field | Required | Type | Description |
| :--- | :---: | :--- | :--- |
| `schema` | Yes | `string` | Must equal `reprotape/bug-md@1` |
| `id` | Yes | `string` | Capture identifier matching `^REPRO-\d{3,6}$` |
| `mode` | Yes | `snap \| reel` | `snap` (single element snap) or `reel` (recorded flow) |
| `captured_at` | Yes | `ISO-8601` | UTC timestamp of capture |
| `url` | Yes | `string` | Redacted page URL (sensitive query params stripped) |
| `viewport` | Yes | `string` | `<width>x<height>` CSS pixel dimensions |
| `browser` | No | `string` | Browser name/version and OS |
| `redacted_secrets` | Yes | `number` | Count of secret/PII replacements applied |
| `assets` | No | `object` | Relative paths to `annotated_screenshot`, `recording`, `raw_telemetry` |

## 4. Markdown Sections & Priority Budget

Sections appear in strict priority order so truncation never discards critical evidence:

1. `# Bug Report: <Title>` (user title, or auto-derived from primary error / element)
2. `## Environment & Trigger` (URL, target selector, React/Vue/Svelte component chain, viewport & DPR)
3. `## Console & Runtime Errors` (deduplicated top 5 errors with relative timestamps & top stack frames)
4. `## Failed Network Requests` (top 5 `status >= 400` or network errors; response body capped at 500 chars)
5. `## Target DOM & Computed Styles` (pruned `outerHTML` <= 1,200 chars; `<svg>` path bodies and `data:` URIs stripped)
6. `## Reproduction Steps` (last 12 chronological user actions, correlating error triggers)

When truncation occurs to stay within `maxChars` (default `4000`), implementations MUST:
- Never slice inside an open Markdown code fence (` ``` `).
- Append an explicit overflow pointer referencing `./telemetry.json`.

## 5. Mandatory Privacy Redaction Rules

Compliant generators MUST run redaction **before persistence** for:
- Headers: `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`
- Tokens: JWTs (`eyJ...`), `Bearer ...`, `Basic ...`, AWS (`AKIA...`), GitHub (`ghp_...`, `github_pat_...`), OpenAI (`sk-...`), Stripe (`sk_live_...`, `pk_live_...`, `rk_live_...`)
- Sensitive query params: `token`, `access_token`, `api_key`, `apikey`, `key`, `secret`, `password`, `passwd`, `auth`, `code`, `jwt`, `session`
- Credit card numbers passing the Luhn checksum (13–19 digits; non-Luhn IDs preserved)
- Values of `input[type="password"]` and elements carrying `data-reprotape-mask`
