# Contributing to ReproTape

Thanks for helping make browser debugging with AI agents effortless!

## Fastest Ways to Contribute (5-Minute PRs)

### 1. Add a Studio Theme (`themes/<your-theme>.json`)
Create a single JSON file in `themes/`:

```json
{
  "id": "tokyo-night",
  "name": "Tokyo Night",
  "author": "your-github-handle",
  "background": {
    "type": "linear",
    "angle": 135,
    "stops": ["#1a1b26", "#24283b", "#414868"]
  },
  "padding": 52,
  "borderRadius": 16,
  "shadow": {
    "blur": 52,
    "offsetY": 24,
    "color": "rgba(0, 0, 0, 0.55)"
  },
  "windowChrome": "macos",
  "rippleColor": "rgba(122, 162, 247, 0.9)"
}
```

Themes are validated automatically against `StudioThemeSchema` in `@reprotape/core`.

### 2. Add a Redaction Pattern (`packages/core/src/redactor.ts`)
Add a new `RedactorRule` + unit test in `packages/core/test/redactor.test.ts` verifying both secret scrubbing and zero false positives on normal IDs/timestamps.

### 3. Add an Exporter (`packages/cli/src/exporters/index.ts`)
Implement `ExporterPlugin` (`name`, `description`, `export(bundle, options)`) for Linear, Jira, Slack, Discord, etc., and add a unit test in `packages/cli/test/exporters.test.ts`.

## Local Setup

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
pnpm e2e
```

## Pull Request Checklist
- Zero native C++/node-gyp dependencies.
- Works identically on Windows, macOS, and Linux (`node:path` + `execFile` arrays only).
- `pnpm test`, `pnpm typecheck`, and `pnpm build` all pass cleanly.
