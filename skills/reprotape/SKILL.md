---
name: reprotape
description: Fix browser bugs in one shot from ReproTape .reprotape/REPRO-NNN/BUG.md bundles (redacted DOM, CSS, React/Vue component path, console errors, failed 4xx/5xx requests, and annotated screenshots).
---

# ReproTape Agent Skill

Use this skill whenever the user points you to a `.reprotape/REPRO-NNN/BUG.md` file or asks you to fix a captured browser bug.

## Workflow (1-Shot Root-Cause Fix)

1. **Read `BUG.md` first (never dump `telemetry.json` unless needed).**
   - `BUG.md` is already redacted and token-budgeted (~1,000 tokens).
   - Extract:
     - **Target Element & Component Path** (e.g., `CheckoutPage > InvoiceModal > PayButton`)
     - **Primary Console / Runtime Error** and top stack frame (`file:line:col`)
     - **Failed Network Request** (`METHOD URL -> STATUS` and error payload)
     - **Reproduction Steps** leading directly to the failure
2. **Inspect the annotated screenshot only if visual layout/CSS is part of the bug.**
   - Frontmatter `assets.annotated_screenshot` points to `./keyframes/snap-annotated.png`.
3. **Locate the owning source file immediately.**
   - Jump straight to the stack-frame file or component name from `BUG.md` rather than scanning the whole repository.
   - Check both frontend caller and backend handler when a `4xx`/`5xx` network failure appears alongside a frontend exception.
4. **Consult `./telemetry.json` only if `BUG.md` reports truncated overflow** (`+N more entries in ./telemetry.json`) and the primary summary is insufficient.
5. **Fix the root cause and add a regression test.**
   - Write a targeted test reproducing the failing condition from `BUG.md` (same invalid state, payload, or DOM boundary).
   - Verify the test passes and run the project's typecheck/build.
6. **Never commit raw `.reprotape/` captures unless the user explicitly asks to track them.**
