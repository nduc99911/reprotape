import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CaptureStorage } from '../src/storage.js';
import { buildGifPaletteArgs, buildGifRenderArgs, buildMp4Args, detectFfmpeg } from '../src/transcode.js';

describe('CaptureStorage & FFmpeg Transcode Arguments', () => {
  it('allocates sequential REPRO IDs and merges custom .reprotape.config.json rules', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reprotape-store-'));
    try {
      fs.writeFileSync(
        path.join(tmp, '.reprotape.config.json'),
        JSON.stringify({
          redactorRules: [{ id: 'acme', pattern: 'ACME_SECRET_\\d+', replacement: '[REDACTED:ACME]' }]
        })
      );

      const storage = new CaptureStorage(tmp);
      const first = storage.saveCapture({
        mode: 'snap',
        telemetry: {
          url: 'http://localhost:5173',
          viewport: { width: 1280, height: 720, dpr: 1 },
          durationMs: 0,
          consoleErrors: [{ timestampMs: 100, message: 'Boom ACME_SECRET_98765' }],
          networkErrors: [],
          actions: []
        }
      });
      expect(first.metadata.id).toBe('REPRO-001');
      expect(first.bugMd).toContain('[REDACTED:ACME]');
      expect(first.bugMd).not.toContain('ACME_SECRET_98765');

      const second = storage.saveCapture({
        mode: 'reel',
        telemetry: {
          url: 'http://localhost:5173/settings',
          viewport: { width: 1280, height: 720, dpr: 1 },
          durationMs: 3000,
          consoleErrors: [],
          networkErrors: [],
          actions: []
        }
      });
      expect(second.metadata.id).toBe('REPRO-002');
      expect(storage.listCaptures().map((c) => c.id)).toEqual(['REPRO-002', 'REPRO-001']);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('builds safe argument arrays for H.264 MP4 (yuv420p) and 2-pass GIF transcoding', () => {
    const mp4 = buildMp4Args('C:\\dir with space\\in.webm', 'C:\\dir with space\\out.mp4');
    expect(mp4).toContain('-pix_fmt');
    expect(mp4).toContain('yuv420p');
    expect(mp4).toContain('libx264');
    expect(mp4).toContain('-an');
    expect(mp4).toContain('C:\\dir with space\\in.webm');

    const p1 = buildGifPaletteArgs('in.webm', 'palette.png');
    expect(p1.join(' ')).toContain('palettegen');

    const p2 = buildGifRenderArgs('in.webm', 'palette.png', 'out.gif');
    expect(p2.join(' ')).toContain('paletteuse');
  });

  it('gracefully reports install hint when custom missing ffmpeg binary is queried', async () => {
    const probe = await detectFfmpeg('definitely-nonexistent-ffmpeg-binary-xyz');
    expect(probe.available).toBe(false);
    expect(probe.installHint.toLowerCase()).toContain('ffmpeg');
  });
});
