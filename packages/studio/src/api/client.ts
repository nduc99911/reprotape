import {
  compileBugMd,
  generateZoomSegments,
  parseZip,
  type CaptureBundle,
  type CaptureMetadata,
  type CaptureTelemetry,
  type StudioTheme
} from '@reprotape/core';

export interface CaptureSummaryItem {
  id: string;
  mode: 'snap' | 'reel';
  title: string;
  url: string;
  capturedAt: string;
  consoleErrors: number;
  networkErrors: number;
  redactedSecrets: number;
  hasRecording: boolean;
  hasScreenshot: boolean;
}

export interface StudioCaptureState {
  source: 'api' | 'zip' | 'demo';
  bundle: CaptureBundle;
  videoUrl?: string;
  screenshotUrl?: string;
}

export const FALLBACK_THEMES: StudioTheme[] = [
  {
    id: 'midnight-mesh',
    name: 'Midnight Mesh',
    author: 'ReproTape',
    background: { type: 'linear', angle: 135, stops: ['#0f172a', '#1e1b4b', '#312e81', '#0f172a'] },
    padding: 52,
    borderRadius: 16,
    shadow: { blur: 56, offsetY: 24, color: 'rgba(0,0,0,0.55)' },
    windowChrome: 'macos',
    rippleColor: 'rgba(244, 63, 94, 0.85)'
  },
  {
    id: 'linear-dark',
    name: 'Linear Carbon',
    author: 'ReproTape',
    background: { type: 'linear', angle: 145, stops: ['#09090b', '#18181b', '#27272a'] },
    padding: 48,
    borderRadius: 14,
    shadow: { blur: 64, offsetY: 28, color: 'rgba(0,0,0,0.7)' },
    windowChrome: 'minimal',
    rippleColor: 'rgba(129, 140, 248, 0.9)'
  },
  {
    id: 'sunset-glow',
    name: 'Sunset Glow',
    author: 'ReproTape',
    background: { type: 'linear', angle: 130, stops: ['#f97316', '#ec4899', '#6366f1'] },
    padding: 56,
    borderRadius: 18,
    shadow: { blur: 52, offsetY: 24, color: 'rgba(15,23,42,0.45)' },
    windowChrome: 'macos',
    rippleColor: 'rgba(255, 255, 255, 0.9)'
  },
  {
    id: 'emerald-glass',
    name: 'Emerald Glass',
    author: 'ReproTape',
    background: { type: 'linear', angle: 135, stops: ['#022c22', '#065f46', '#0d9488'] },
    padding: 52,
    borderRadius: 16,
    shadow: { blur: 50, offsetY: 22, color: 'rgba(2,44,34,0.55)' },
    windowChrome: 'macos',
    rippleColor: 'rgba(52, 211, 153, 0.9)'
  }
];

export interface HealthInfo {
  ok: boolean;
  ffmpeg: { available: boolean; version?: string; installHint: string };
}

export async function fetchHealth(): Promise<HealthInfo | null> {
  try {
    const res = await fetch('/api/health', { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as HealthInfo;
  } catch {
    return null;
  }
}

export async function fetchPairingToken(): Promise<{ token: string; port: number } | null> {
  try {
    const res = await fetch('/api/token', { credentials: 'include' });
    if (!res.ok) return null;
    return (await res.json()) as { token: string; port: number };
  } catch {
    return null;
  }
}

export async function fetchThemes(): Promise<StudioTheme[]> {
  try {
    const res = await fetch('/api/themes', { credentials: 'include' });
    if (!res.ok) return FALLBACK_THEMES;
    const data = (await res.json()) as { themes?: StudioTheme[] };
    return data.themes && data.themes.length > 0 ? data.themes : FALLBACK_THEMES;
  } catch {
    return FALLBACK_THEMES;
  }
}

export async function fetchCaptureList(): Promise<CaptureSummaryItem[]> {
  const res = await fetch('/api/captures', { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { captures: CaptureSummaryItem[] };
  return data.captures;
}

export async function fetchCapture(id: string): Promise<StudioCaptureState> {
  const res = await fetch(`/api/captures/${encodeURIComponent(id)}`, { credentials: 'include' });
  if (!res.ok) throw new Error(`Capture ${id} not found (HTTP ${res.status})`);
  const bundle = (await res.json()) as CaptureBundle;
  return {
    source: 'api',
    bundle,
    videoUrl: bundle.metadata.assets.recording
      ? `/api/captures/${encodeURIComponent(id)}/assets/recording.webm`
      : undefined,
    screenshotUrl: bundle.metadata.assets.annotatedScreenshot
      ? `/api/captures/${encodeURIComponent(id)}/assets/keyframes/snap-annotated.png`
      : undefined
  };
}

export async function saveCapturePatch(
  id: string,
  patch: { bugMd?: string; telemetry?: CaptureTelemetry }
): Promise<CaptureBundle> {
  const res = await fetch(`/api/captures/${encodeURIComponent(id)}/bugmd`, {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch)
  });
  if (!res.ok) throw new Error(`Failed to save capture (${res.status})`);
  return (await res.json()) as CaptureBundle;
}

export async function loadCaptureFromZip(file: File): Promise<StudioCaptureState> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = parseZip(bytes);
  const decoder = new TextDecoder();

  const metaRaw = entries.get('metadata.json');
  const telRaw = entries.get('telemetry.json');
  if (!telRaw) throw new Error('Invalid .reprotape.zip: missing telemetry.json');

  const telemetry = JSON.parse(decoder.decode(telRaw)) as CaptureTelemetry;
  const metadata: CaptureMetadata = metaRaw
    ? (JSON.parse(decoder.decode(metaRaw)) as CaptureMetadata)
    : {
        id: 'REPRO-001',
        mode: entries.has('recording.webm') ? 'reel' : 'snap',
        capturedAt: new Date().toISOString(),
        assets: { rawTelemetry: './telemetry.json', keyframes: [] }
      };

  if (!telemetry.zoomSegments) {
    telemetry.zoomSegments = generateZoomSegments(
      telemetry.actions,
      telemetry.viewport.width,
      telemetry.viewport.height
    );
  }

  const bugMdRaw = entries.get('BUG.md');
  const compiled = compileBugMd(metadata, telemetry);
  const bugMd = bugMdRaw ? decoder.decode(bugMdRaw) : compiled.markdown;

  const videoBytes = entries.get('recording.webm');
  const shotBytes = entries.get('keyframes/snap-annotated.png');

  return {
    source: 'zip',
    bundle: {
      metadata,
      telemetry,
      bugMd,
      redactedSecrets: compiled.redactedSecrets
    },
    videoUrl: videoBytes ? URL.createObjectURL(new Blob([videoBytes as unknown as BlobPart], { type: 'video/webm' })) : undefined,
    screenshotUrl: shotBytes ? URL.createObjectURL(new Blob([shotBytes as unknown as BlobPart], { type: 'image/png' })) : undefined
  };
}

export function createInteractiveDemoCapture(): StudioCaptureState {
  const telemetry: CaptureTelemetry = {
    url: 'http://localhost:3000/checkout',
    title: 'Acme Store — Checkout',
    browser: 'Chrome 132 (Windows)',
    viewport: { width: 1280, height: 720, dpr: 2 },
    durationMs: 6000,
    ringBufferActive: true,
    consoleErrors: [
      {
        timestampMs: 3650,
        message: "TypeError: Cannot read properties of undefined (reading 'totalCents')",
        stack: 'at InvoiceModal.tsx:84:21\nat handleCheckoutClick (CheckoutPage.tsx:41:9)'
      }
    ],
    networkErrors: [
      {
        timestampMs: 3580,
        method: 'POST',
        url: 'http://localhost:3000/api/invoices',
        status: 500,
        statusText: 'Internal Server Error',
        durationMs: 138,
        requestHeaders: { Authorization: '[REDACTED:HEADER]' },
        responseBody: '{"error":"INVALID_CURRENCY","code":"E_CURR_01"}'
      }
    ],
    actions: [
      { timestampMs: 800, type: 'click', x: 420, y: 310, selector: 'input[name="coupon"]', label: 'Coupon Code' },
      { timestampMs: 3450, type: 'click', x: 760, y: 460, selector: 'button#pay-now', label: 'Pay $49.00' }
    ],
    targetElement: {
      selector: 'button#pay-now',
      outerHTML: '<button id="pay-now" class="btn-primary">Pay $49.00</button>',
      computedStyles: { display: 'inline-flex', width: '148px', height: '42px', position: 'relative' },
      componentPath: ['CheckoutPage', 'InvoiceModal', 'PayButton']
    }
  };
  telemetry.zoomSegments = generateZoomSegments(telemetry.actions, 1280, 720);

  const metadata: CaptureMetadata = {
    id: 'REPRO-001',
    mode: 'reel',
    capturedAt: new Date().toISOString(),
    title: 'Checkout 500 + totalCents TypeError (Interactive Demo)',
    browser: 'Chrome 132 (Windows)',
    assets: { rawTelemetry: './telemetry.json', keyframes: [] }
  };

  const compiled = compileBugMd(metadata, telemetry);
  return {
    source: 'demo',
    bundle: {
      metadata,
      telemetry,
      bugMd: compiled.markdown,
      redactedSecrets: 1
    }
  };
}
