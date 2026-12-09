import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runExporter } from '../src/exporters/index.js';
import { CaptureStorage } from '../src/storage.js';

describe('Built-in Exporters', () => {
  it('exports markdown, github-issue, and pr-comment formats cleanly', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reprotape-exp-'));
    try {
      const storage = new CaptureStorage(tmp);
      const saved = storage.saveCapture({
        mode: 'snap',
        title: 'Broken Checkout Button',
        telemetry: {
          url: 'http://localhost:3000/checkout',
          viewport: { width: 1440, height: 900, dpr: 2 },
          durationMs: 0,
          consoleErrors: [{ timestampMs: 100, message: 'TypeError: totalCents undefined' }],
          networkErrors: [],
          actions: []
        }
      });

      const captureDir = storage.getCaptureDir(saved.metadata.id);

      const md = await runExporter('markdown', saved, { captureDir, dryRun: true });
      expect(md.content).toContain('Broken Checkout Button');

      const issue = await runExporter('github-issue', saved, {
        captureDir,
        exportedMediaPath: 'demo.gif',
        dryRun: true
      });
      expect(issue.content).toContain('Generated with [ReproTape]');
      expect(issue.commandHint).toContain('gh issue create');

      const pr = await runExporter('pr-comment', saved, {
        captureDir,
        exportedMediaPath: 'demo.mp4',
        dryRun: true
      });
      expect(pr.content).toContain('ReproTape Verification');
      expect(pr.content).toContain('demo.mp4');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
