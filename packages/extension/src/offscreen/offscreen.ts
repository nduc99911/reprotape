import { compileBugMd, createZip, type CaptureMetadata, type CaptureTelemetry } from '@reprotape/core';
import type { ExtensionRuntimeMessage, PairingConfig } from '../shared/messages.js';

let activeRecorder: MediaRecorder | null = null;
let activeStream: MediaStream | null = null;
let recordedChunks: Blob[] = [];
let maxDurationTimer: number | null = null;
const MAX_REEL_DURATION_MS = 5 * 60 * 1000; // Spec hard cap: 5 minutes

function pickSupportedMimeType(): string {
  const candidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return 'video/webm';
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  const mime = /data:([^;]+)/.exec(header ?? '')?.[1] ?? 'image/png';
  const binary = atob(b64 ?? '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function startRecording(streamId: string): Promise<void> {
  recordedChunks = [];
  const mediaConstraints = {
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
        maxFrameRate: 30
      }
    }
  } as unknown as MediaStreamConstraints;

  activeStream = await navigator.mediaDevices.getUserMedia(mediaConstraints);
  const mimeType = pickSupportedMimeType();
  activeRecorder = new MediaRecorder(activeStream, {
    mimeType,
    videoBitsPerSecond: 2_500_000
  });
  activeRecorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      recordedChunks.push(ev.data);
    }
  };
  activeRecorder.start(500);
  if (maxDurationTimer !== null) window.clearTimeout(maxDurationTimer);
  maxDurationTimer = window.setTimeout(() => {
    void chrome.runtime.sendMessage({ type: 'STOP_REEL' } satisfies ExtensionRuntimeMessage);
  }, MAX_REEL_DURATION_MS);
}

async function stopRecorderBlob(): Promise<Blob | undefined> {
  if (maxDurationTimer !== null) {
    window.clearTimeout(maxDurationTimer);
    maxDurationTimer = null;
  }
  if (!activeRecorder) return undefined;
  const recorder = activeRecorder;
  activeRecorder = null;

  await new Promise<void>((resolve) => {
    if (recorder.state === 'inactive') {
      resolve();
      return;
    }
    recorder.onstop = () => resolve();
    recorder.stop();
  });

  if (activeStream) {
    for (const track of activeStream.getTracks()) track.stop();
    activeStream = null;
  }

  if (recordedChunks.length === 0) return undefined;
  const blob = new Blob(recordedChunks, { type: recorder.mimeType || 'video/webm' });
  recordedChunks = [];
  return blob;
}

async function uploadToCompanion(
  pairing: PairingConfig,
  mode: 'snap' | 'reel',
  telemetry: CaptureTelemetry,
  screenshotBlob?: Blob,
  recordingBlob?: Blob
): Promise<{ ok: boolean; studioUrl?: string; error?: string }> {
  const form = new FormData();
  form.set('mode', mode);
  form.set('telemetry', JSON.stringify(telemetry));
  if (screenshotBlob) form.set('screenshot', screenshotBlob, 'snap-annotated.png');
  if (recordingBlob) form.set('recording', recordingBlob, 'recording.webm');

  const res = await fetch(`http://127.0.0.1:${pairing.port}/api/captures`, {
    method: 'POST',
    headers: { 'X-ReproTape-Token': pairing.token },
    body: form
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    return { ok: false, error: `Companion HTTP ${res.status}: ${errText}` };
  }

  const data = (await res.json()) as { id: string; studioUrl: string };
  return {
    ok: true,
    studioUrl: `http://127.0.0.1:${pairing.port}/auth?token=${encodeURIComponent(pairing.token)}&next=${encodeURIComponent(`/capture/${data.id}`)}`
  };
}

async function downloadOfflineZip(
  mode: 'snap' | 'reel',
  telemetry: CaptureTelemetry,
  screenshotBlob?: Blob,
  recordingBlob?: Blob
): Promise<void> {
  const encoder = new TextEncoder();
  const metadata: CaptureMetadata = {
    id: 'REPRO-001',
    mode,
    capturedAt: new Date().toISOString(),
    browser: telemetry.browser,
    assets: {
      annotatedScreenshot: screenshotBlob ? './keyframes/snap-annotated.png' : undefined,
      recording: recordingBlob ? './recording.webm' : undefined,
      rawTelemetry: './telemetry.json',
      keyframes: screenshotBlob ? ['./keyframes/snap-annotated.png'] : []
    }
  };

  const compiled = compileBugMd(metadata, telemetry);
  const entries: Array<{ name: string; data: Uint8Array }> = [
    { name: 'BUG.md', data: encoder.encode(compiled.markdown) },
    { name: 'metadata.json', data: encoder.encode(JSON.stringify(metadata, null, 2)) },
    { name: 'telemetry.json', data: encoder.encode(JSON.stringify(telemetry, null, 2)) }
  ];

  if (screenshotBlob) {
    entries.push({
      name: 'keyframes/snap-annotated.png',
      data: new Uint8Array(await screenshotBlob.arrayBuffer())
    });
  }
  if (recordingBlob) {
    entries.push({
      name: 'recording.webm',
      data: new Uint8Array(await recordingBlob.arrayBuffer())
    });
  }

  // Copy BUG.md to clipboard best-effort
  try {
    await navigator.clipboard.writeText(compiled.markdown);
  } catch {
    // Offscreen clipboard may require focus; ZIP download always succeeds
  }

  const zipBytes = createZip(entries);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  triggerDownload(new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' }), `reprotape-${stamp}.reprotape.zip`);
}

chrome.runtime.onMessage.addListener((msg: ExtensionRuntimeMessage, _sender, sendResponse) => {
  if (msg.type === 'OFFSCREEN_START_RECORDING') {
    startRecording(msg.streamId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'OFFSCREEN_STOP_AND_DISPATCH') {
    (async () => {
      const recordingBlob = msg.mode === 'reel' ? await stopRecorderBlob() : undefined;
      const screenshotBlob = msg.screenshotDataUrl ? dataUrlToBlob(msg.screenshotDataUrl) : undefined;

      if (msg.pairing) {
        try {
          const uploaded = await uploadToCompanion(
            msg.pairing,
            msg.mode,
            msg.telemetry,
            screenshotBlob,
            recordingBlob
          );
          if (uploaded.ok) {
            sendResponse(uploaded);
            return;
          }
        } catch {
          // Fall back gracefully to offline .reprotape.zip bundle
        }
      }

      await downloadOfflineZip(msg.mode, msg.telemetry, screenshotBlob, recordingBlob);
      sendResponse({ ok: true, offline: true });
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  return false;
});
