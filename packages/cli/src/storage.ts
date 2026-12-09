import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAPTURE_ID_REGEX,
  CaptureMetadataSchema,
  CaptureTelemetrySchema,
  ReproTapeConfigSchema,
  StudioThemeSchema,
  compileBugMd,
  generateZoomSegments,
  redactTelemetry,
  redactText,
  type CaptureBundle,
  type CaptureMetadata,
  type CaptureMode,
  type CaptureTelemetry,
  type ReproTapeConfig,
  type StudioTheme
} from '@reprotape/core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface SaveCaptureInput {
  mode: CaptureMode;
  title?: string;
  notes?: string;
  browser?: string;
  telemetry: CaptureTelemetry;
  screenshotPng?: Buffer;
  recordingWebm?: Buffer;
  extraKeyframes?: Array<{ name: string; data: Buffer }>;
}

export interface CaptureSummary {
  id: string;
  mode: CaptureMode;
  title: string;
  url: string;
  capturedAt: string;
  consoleErrors: number;
  networkErrors: number;
  redactedSecrets: number;
  hasRecording: boolean;
  hasScreenshot: boolean;
}

function writeAtomic(filePath: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, data);
  fs.renameSync(tmpPath, filePath);
}

export function assertValidCaptureId(id: string): string {
  if (!CAPTURE_ID_REGEX.test(id)) {
    throw new Error(`Invalid capture ID "${id}" (must match REPRO-NNN)`);
  }
  return id;
}

export function assertSafeAssetName(filename: string): string {
  if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) {
    throw new Error(`Unsafe asset filename: ${filename}`);
  }
  return filename;
}

function numericCaptureSuffix(id: string): number {
  const m = /^REPRO-(\d+)$/.exec(id);
  return m ? Number.parseInt(m[1]!, 10) : 0;
}

export class CaptureStorage {
  readonly cwd: string;
  readonly config: ReproTapeConfig;
  readonly baseDir: string;

  constructor(cwd = process.cwd(), overrideCaptureDir?: string) {
    this.cwd = path.resolve(cwd);
    this.config = this.loadProjectConfig();
    this.baseDir = path.resolve(this.cwd, overrideCaptureDir ?? this.config.captureDir);
  }

  loadProjectConfig(): ReproTapeConfig {
    const configPath = path.join(this.cwd, '.reprotape.config.json');
    if (!fs.existsSync(configPath)) {
      return ReproTapeConfigSchema.parse({});
    }
    try {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as unknown;
      return ReproTapeConfigSchema.parse(raw);
    } catch {
      return ReproTapeConfigSchema.parse({});
    }
  }

  getCaptureDir(id: string): string {
    const safeId = assertValidCaptureId(id);
    const resolved = path.resolve(this.baseDir, safeId);
    const normBase = process.platform === 'win32' ? this.baseDir.toLowerCase() : this.baseDir;
    const normRes = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!normRes.startsWith(normBase + path.sep) && normRes !== normBase) {
      throw new Error('Resolved capture directory escaped base storage directory');
    }
    return resolved;
  }

  /**
   * Race-free atomic capture directory reservation: uses non-recursive mkdirSync and retries on EEXIST.
   */
  private reserveNextCaptureDir(): { id: string; dir: string } {
    fs.mkdirSync(this.baseDir, { recursive: true });
    let maxNum = 0;
    for (const entry of fs.readdirSync(this.baseDir)) {
      const n = numericCaptureSuffix(entry);
      if (n > maxNum) maxNum = n;
    }

    for (let attempt = 1; attempt <= 64; attempt++) {
      const id = `REPRO-${String(maxNum + attempt).padStart(3, '0')}`;
      const dir = this.getCaptureDir(id);
      try {
        fs.mkdirSync(dir);
        return { id, dir };
      } catch (err: unknown) {
        if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'EEXIST') {
          continue;
        }
        throw err;
      }
    }
    throw new Error('Failed to reserve unique capture directory after 64 attempts');
  }

  saveCapture(input: SaveCaptureInput): CaptureBundle {
    const { id, dir } = this.reserveNextCaptureDir();
    const keyframesDir = path.join(dir, 'keyframes');
    fs.mkdirSync(keyframesDir, { recursive: true });

    const parsedTelemetry = CaptureTelemetrySchema.parse(input.telemetry);
    const { telemetry: redacted, redactedCount } = redactTelemetry(
      parsedTelemetry,
      this.config.redactorRules,
      {
        sensitiveHeaders: this.config.sensitiveHeaders,
        sensitiveQueryParams: this.config.sensitiveQueryParams
      }
    );

    const telemetryWithZoom: CaptureTelemetry = {
      ...redacted,
      zoomSegments:
        redacted.zoomSegments ??
        generateZoomSegments(redacted.actions, redacted.viewport.width, redacted.viewport.height)
    };

    const keyframes: string[] = [];
    let annotatedScreenshot: string | undefined;
    if (input.screenshotPng && input.screenshotPng.length > 0) {
      writeAtomic(path.join(keyframesDir, 'snap-annotated.png'), input.screenshotPng);
      annotatedScreenshot = './keyframes/snap-annotated.png';
      keyframes.push(annotatedScreenshot);
    }
    for (const kf of input.extraKeyframes ?? []) {
      const safeName = assertSafeAssetName(kf.name);
      writeAtomic(path.join(keyframesDir, safeName), kf.data);
      keyframes.push(`./keyframes/${safeName}`);
    }

    let recording: string | undefined;
    if (input.recordingWebm && input.recordingWebm.length > 0) {
      writeAtomic(path.join(dir, 'recording.webm'), input.recordingWebm);
      recording = './recording.webm';
    }

    const metadata: CaptureMetadata = CaptureMetadataSchema.parse({
      id,
      mode: input.mode,
      capturedAt: new Date().toISOString(),
      title: input.title ? redactText(input.title, this.config.redactorRules).text : undefined,
      notes: input.notes ? redactText(input.notes, this.config.redactorRules).text : undefined,
      browser: input.browser ?? telemetryWithZoom.browser,
      assets: {
        annotatedScreenshot,
        recording,
        rawTelemetry: './telemetry.json',
        keyframes
      }
    });

    // Pass priorRedactedCount so BUG.md frontmatter accurately reflects Pass-2 count without double counting!
    const compiled = compileBugMd(metadata, telemetryWithZoom, {
      maxChars: this.config.maxBugMdChars,
      priorRedactedCount: redactedCount,
      extraRedactorRules: this.config.redactorRules,
      sensitiveHeaders: this.config.sensitiveHeaders,
      sensitiveQueryParams: this.config.sensitiveQueryParams
    });

    writeAtomic(
      path.join(dir, 'metadata.json'),
      JSON.stringify({ ...metadata, redactedSecrets: compiled.redactedSecrets }, null, 2)
    );
    writeAtomic(path.join(dir, 'telemetry.json'), JSON.stringify(telemetryWithZoom, null, 2));
    writeAtomic(path.join(dir, 'BUG.md'), compiled.markdown);

    return {
      metadata,
      telemetry: telemetryWithZoom,
      bugMd: compiled.markdown,
      redactedSecrets: compiled.redactedSecrets
    };
  }

  readCapture(id: string): CaptureBundle | null {
    const dir = this.getCaptureDir(id);
    const metaPath = path.join(dir, 'metadata.json');
    const telemetryPath = path.join(dir, 'telemetry.json');
    const bugMdPath = path.join(dir, 'BUG.md');
    if (!fs.existsSync(metaPath) || !fs.existsSync(telemetryPath)) {
      return null;
    }

    const rawMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CaptureMetadata & {
      redactedSecrets?: number;
    };
    const metadata = CaptureMetadataSchema.parse(rawMeta);
    const telemetry = CaptureTelemetrySchema.parse(JSON.parse(fs.readFileSync(telemetryPath, 'utf8')));
    const bugMd = fs.existsSync(bugMdPath)
      ? fs.readFileSync(bugMdPath, 'utf8')
      : compileBugMd(metadata, telemetry, { priorRedactedCount: rawMeta.redactedSecrets ?? 0 }).markdown;

    return {
      metadata,
      telemetry,
      bugMd,
      redactedSecrets: rawMeta.redactedSecrets ?? 0
    };
  }

  updateCapture(
    id: string,
    patch: { bugMd?: string; telemetry?: CaptureTelemetry; title?: string; notes?: string }
  ): CaptureBundle | null {
    const existing = this.readCapture(id);
    if (!existing) return null;
    const dir = this.getCaptureDir(id);

    let extraRedacted = 0;
    const updatedMeta: CaptureMetadata = {
      ...existing.metadata,
      ...(patch.title !== undefined
        ? (() => {
            const r = redactText(patch.title, this.config.redactorRules);
            extraRedacted += r.count;
            return { title: r.text };
          })()
        : {}),
      ...(patch.notes !== undefined
        ? (() => {
            const r = redactText(patch.notes, this.config.redactorRules);
            extraRedacted += r.count;
            return { notes: r.text };
          })()
        : {})
    };

    let updatedTelemetry = existing.telemetry;
    if (patch.telemetry) {
      const parsed = CaptureTelemetrySchema.parse(patch.telemetry);
      const red = redactTelemetry(parsed, this.config.redactorRules, {
        sensitiveHeaders: this.config.sensitiveHeaders,
        sensitiveQueryParams: this.config.sensitiveQueryParams
      });
      updatedTelemetry = red.telemetry;
      extraRedacted += red.redactedCount;
    }

    let updatedBugMd: string;
    let totalRedacted = existing.redactedSecrets + extraRedacted;
    if (patch.bugMd !== undefined) {
      const redMd = redactText(patch.bugMd, this.config.redactorRules);
      updatedBugMd = redMd.text;
      totalRedacted += redMd.count;
    } else {
      const compiled = compileBugMd(updatedMeta, updatedTelemetry, {
        maxChars: this.config.maxBugMdChars,
        priorRedactedCount: totalRedacted,
        extraRedactorRules: this.config.redactorRules,
        sensitiveHeaders: this.config.sensitiveHeaders,
        sensitiveQueryParams: this.config.sensitiveQueryParams
      });
      updatedBugMd = compiled.markdown;
      totalRedacted = compiled.redactedSecrets;
    }

    writeAtomic(
      path.join(dir, 'metadata.json'),
      JSON.stringify({ ...updatedMeta, redactedSecrets: totalRedacted }, null, 2)
    );
    writeAtomic(path.join(dir, 'telemetry.json'), JSON.stringify(updatedTelemetry, null, 2));
    writeAtomic(path.join(dir, 'BUG.md'), updatedBugMd);

    return {
      metadata: updatedMeta,
      telemetry: updatedTelemetry,
      bugMd: updatedBugMd,
      redactedSecrets: totalRedacted
    };
  }

  deleteCapture(id: string): boolean {
    const dir = this.getCaptureDir(id);
    if (!fs.existsSync(dir)) return false;
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }

  listCaptures(): CaptureSummary[] {
    if (!fs.existsSync(this.baseDir)) return [];
    const summaries: CaptureSummary[] = [];

    for (const entry of fs.readdirSync(this.baseDir)) {
      if (!CAPTURE_ID_REGEX.test(entry)) continue;
      const bundle = this.readCapture(entry);
      if (!bundle) continue;
      const headingMatch = /^# Bug Report:\s*(.+)$/m.exec(bundle.bugMd);
      summaries.push({
        id: bundle.metadata.id,
        mode: bundle.metadata.mode,
        title: bundle.metadata.title ?? headingMatch?.[1]?.trim() ?? bundle.metadata.id,
        url: bundle.telemetry.url,
        capturedAt: bundle.metadata.capturedAt,
        consoleErrors: bundle.telemetry.consoleErrors.length,
        networkErrors: bundle.telemetry.networkErrors.length,
        redactedSecrets: bundle.redactedSecrets,
        hasRecording: Boolean(bundle.metadata.assets.recording),
        hasScreenshot: Boolean(bundle.metadata.assets.annotatedScreenshot)
      });
    }

    // Sort numerically descending so REPRO-1000 ranks newer than REPRO-999
    return summaries.sort((a, b) => numericCaptureSuffix(b.id) - numericCaptureSuffix(a.id));
  }

  resolveAssetPath(id: string, assetSubpath: string): string {
    const dir = this.getCaptureDir(id);
    const normalized = assetSubpath.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = normalized.split('/');
    if (parts.length === 1) {
      assertSafeAssetName(parts[0]!);
    } else if (parts.length === 2 && parts[0] === 'keyframes') {
      assertSafeAssetName(parts[1]!);
    } else {
      throw new Error(`Disallowed asset path: ${assetSubpath}`);
    }
    const resolved = path.resolve(dir, ...parts);
    const normDir = process.platform === 'win32' ? dir.toLowerCase() : dir;
    const normRes = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!normRes.startsWith(normDir + path.sep)) {
      throw new Error('Asset path escaped capture directory');
    }
    return resolved;
  }

  loadThemes(): StudioTheme[] {
    const map = new Map<string, StudioTheme>();
    const candidateDirs = [
      path.resolve(__dirname, 'themes'),
      path.resolve(__dirname, '..', 'dist', 'themes'),
      path.resolve(__dirname, '..', '..', '..', 'themes'),
      path.join(this.baseDir, 'themes')
    ];

    for (const dir of candidateDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        if (!file.endsWith('.json')) continue;
        try {
          const parsed = StudioThemeSchema.parse(JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
          map.set(parsed.id, parsed);
        } catch {
          // Skip invalid theme file without crashing companion startup
        }
      }
    }

    return Array.from(map.values());
  }
}
