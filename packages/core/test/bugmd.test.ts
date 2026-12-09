import { describe, expect, it } from 'vitest';
import {
  BUG_MD_SCHEMA_VERSION,
  compileBugMd,
  pruneDomHtml,
  type CaptureMetadata,
  type CaptureTelemetry
} from '../src/index.js';

const baseMeta: CaptureMetadata = {
  id: 'REPRO-001',
  mode: 'snap',
  capturedAt: '2026-12-09T15:10:22Z',
  browser: 'Chrome 132 (Windows)',
  assets: {
    annotatedScreenshot: './keyframes/snap-annotated.png',
    recording: './recording.webm',
    rawTelemetry: './telemetry.json',
    keyframes: ['./keyframes/snap-annotated.png']
  }
};

describe('BUG.md Compiler', () => {
  it('compiles structured YAML frontmatter and markdown sections with dual-pass redaction', () => {
    const telemetry: CaptureTelemetry = {
      url: 'http://localhost:3000/checkout?token=topsecret',
      viewport: { width: 1440, height: 900, dpr: 2 },
      durationMs: 4200,
      consoleErrors: [
        {
          timestampMs: 4120,
          message: "TypeError: Cannot read properties of undefined (reading 'totalCents')",
          stack: 'TypeError: ...\n    at InvoiceModal.tsx:84:21\n    at onClick (App.tsx:12:4)'
        }
      ],
      networkErrors: [
        {
          timestampMs: 4080,
          method: 'POST',
          url: 'http://localhost:3000/api/invoices?api_key=leak123',
          status: 500,
          statusText: 'Internal Server Error',
          durationMs: 142,
          responseBody: '{"error":"INVALID_CURRENCY","code":"E_CURR_01"}'
        }
      ],
      actions: [
        { timestampMs: 1200, type: 'route', url: '/checkout' },
        { timestampMs: 4050, type: 'click', x: 640, y: 420, selector: 'button#pay-now', label: 'Pay $49' }
      ],
      targetElement: {
        selector: 'button#pay-now',
        outerHTML: '<button id="pay-now" class="btn-primary">Pay $49</button>',
        computedStyles: { display: 'inline-flex', position: 'relative', width: '124px', height: '40px' },
        componentPath: ['CheckoutPage', 'InvoiceModal', 'PayButton']
      }
    };

    const result = compileBugMd(baseMeta, telemetry);
    expect(result.markdown).toContain(`schema: ${BUG_MD_SCHEMA_VERSION}`);
    expect(result.markdown).toContain('id: REPRO-001');
    expect(result.markdown).toContain('CheckoutPage > InvoiceModal > PayButton');
    expect(result.markdown).toContain('POST http://localhost:3000/api/invoices');
    expect(result.markdown).not.toContain('topsecret');
    expect(result.markdown).not.toContain('leak123');
    expect(result.redactedSecrets).toBeGreaterThanOrEqual(2);
    expect(result.charCount).toBeLessThanOrEqual(4000);
  });

  it('strips inline SVG path noise and base64 data URIs from DOM snapshots', () => {
    const noisy = `<div class="card"><svg viewBox="0 0 24 24"><path d="${'M0 0 L10 10 '.repeat(400)}"/></svg><img src="data:image/png;base64,${'A'.repeat(2000)}" alt="avatar"/><span>Submit</span></div>`;
    const pruned = pruneDomHtml(noisy, 1200);
    expect(pruned.length).toBeLessThanOrEqual(1200);
    expect(pruned).toContain('<svg><!-- stripped --></svg>');
    expect(pruned).toContain('data:[stripped]');
    expect(pruned).toContain('<span>Submit</span>');
  });

  it('enforces the 4000-char budget on adversarial 500-error + 100KB DOM payloads with balanced code fences', () => {
    const telemetry: CaptureTelemetry = {
      url: 'http://localhost:3000/stress',
      viewport: { width: 1920, height: 1080, dpr: 1 },
      durationMs: 30000,
      consoleErrors: Array.from({ length: 500 }, (_, i) => ({
        timestampMs: i * 50,
        message: i < 480 ? 'Repeated ResizeObserver loop error' : `Unique crash #${i}: ${'x'.repeat(200)}`,
        stack: 'at deepFrame.ts:10:1\n'.repeat(20)
      })),
      networkErrors: Array.from({ length: 50 }, (_, i) => ({
        timestampMs: i * 100,
        method: 'POST',
        url: `http://localhost:3000/api/batch/${i}`,
        status: 502,
        statusText: 'Bad Gateway',
        durationMs: 800,
        responseBody: JSON.stringify({ error: 'upstream', detail: 'Z'.repeat(2000) })
      })),
      actions: Array.from({ length: 40 }, (_, i) => ({
        timestampMs: i * 200,
        type: 'click' as const,
        x: 100 + i,
        y: 200,
        selector: `button.item-${i}`,
        label: `Click item ${i}`
      })),
      targetElement: {
        selector: 'div#mega-table',
        outerHTML: `<div id="mega-table">${'<span class="cell">RowData</span>'.repeat(3000)}</div>`,
        computedStyles: { display: 'grid', position: 'relative' },
        componentPath: ['App', 'Dashboard', 'MegaTable']
      }
    };

    const result = compileBugMd(baseMeta, telemetry, { maxChars: 4000 });
    expect(result.charCount).toBeLessThanOrEqual(4000);
    expect(result.markdown).toContain('./telemetry.json');
    expect(result.markdown).toContain('x480');
    // Ensure code fences are always balanced (even count of ```)
    const fenceCount = (result.markdown.match(/```/g) ?? []).length;
    expect(fenceCount % 2).toBe(0);
    expect(result.truncatedSections.length).toBeGreaterThan(0);
  });

  it('notes when ring buffer was inactive on an unenabled external domain', () => {
    const telemetry: CaptureTelemetry = {
      url: 'https://example.com/pricing',
      viewport: { width: 1280, height: 720, dpr: 1 },
      durationMs: 0,
      ringBufferActive: false,
      consoleErrors: [],
      networkErrors: [],
      actions: []
    };

    const result = compileBugMd(baseMeta, telemetry);
    expect(result.markdown).toContain('ring buffer was inactive');
  });
});
