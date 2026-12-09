import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  createCameraTrajectory,
  generateZoomSegments,
  type StudioTheme,
  type ZoomSegment
} from '@reprotape/core';
import {
  FALLBACK_THEMES,
  createInteractiveDemoCapture,
  fetchCapture,
  fetchCaptureList,
  fetchHealth,
  fetchPairingToken,
  fetchThemes,
  loadCaptureFromZip,
  saveCapturePatch,
  type CaptureSummaryItem,
  type HealthInfo,
  type StudioCaptureState
} from './api/client.js';
import { renderStudioFrame } from './canvas/compositor.js';
import { BugMdInspector } from './components/BugMdInspector.js';
import { ExportModal } from './components/ExportModal.js';
import { Timeline } from './components/Timeline.js';

function drawDemoSurface(canvas: HTMLCanvasElement, timeMs: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = 1280;
  canvas.height = 720;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 1280, 720);

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(280, 130, 720, 460);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.strokeRect(280, 130, 720, 460);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 28px system-ui, sans-serif';
  ctx.fillText('Acme Store — Checkout', 330, 200);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '400 16px system-ui, sans-serif';
  ctx.fillText('Pro Annual Subscription · $49.00', 330, 238);

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(330, 280, 380, 52);
  ctx.strokeStyle = timeMs > 800 && timeMs < 2800 ? '#38bdf8' : '#475569';
  ctx.strokeRect(330, 280, 380, 52);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '500 16px ui-monospace, monospace';
  ctx.fillText(timeMs > 1200 ? 'SAVE20' : 'Enter coupon code...', 348, 312);

  const clickedPay = timeMs >= 3450;
  ctx.fillStyle = clickedPay ? '#be123c' : '#6366f1';
  ctx.fillRect(680, 430, 180, 54);
  ctx.fillStyle = '#ffffff';
  ctx.font = '600 17px system-ui, sans-serif';
  ctx.fillText('Pay $49.00', 724, 463);

  if (timeMs >= 3580) {
    ctx.fillStyle = 'rgba(225, 29, 72, 0.94)';
    ctx.fillRect(330, 515, 620, 48);
    ctx.fillStyle = '#fff';
    ctx.font = '600 14px ui-monospace, monospace';
    ctx.fillText('POST /api/invoices -> 500 · TypeError: totalCents undefined', 350, 544);
  }
}

function revokeCaptureBlobs(state: StudioCaptureState | null) {
  if (!state || state.source !== 'zip') return;
  if (state.videoUrl?.startsWith('blob:')) URL.revokeObjectURL(state.videoUrl);
  if (state.screenshotUrl?.startsWith('blob:')) URL.revokeObjectURL(state.screenshotUrl);
}

export const App: React.FC = () => {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [pairingToken, setPairingToken] = useState<string | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [themes, setThemes] = useState<StudioTheme[]>(FALLBACK_THEMES);
  const [activeThemeId, setActiveThemeId] = useState<string>(FALLBACK_THEMES[0]!.id);
  const [captureList, setCaptureList] = useState<CaptureSummaryItem[]>([]);
  const [capture, setCapture] = useState<StudioCaptureState>(() => createInteractiveDemoCapture());

  const [segments, setSegments] = useState<ZoomSegment[]>(() => capture.bundle.telemetry.zoomSegments ?? []);
  const [selectedSegId, setSelectedSegId] = useState<string | null>(null);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [durationMs, setDurationMs] = useState(6000);
  const [trimStartMs, setTrimStartMs] = useState(0);
  const [trimEndMs, setTrimEndMs] = useState(6000);
  const [playing, setPlaying] = useState(false);
  const [mediaReadyTick, setMediaReadyTick] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const demoSurfaceRef = useRef<HTMLCanvasElement | null>(null);
  const timeRef = useRef<number>(0);
  const captureRef = useRef<StudioCaptureState>(capture);

  const activeTheme = themes.find((t) => t.id === activeThemeId) ?? themes[0]!;

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2600);
  }

  const applyCaptureState = useCallback((next: StudioCaptureState) => {
    revokeCaptureBlobs(captureRef.current);
    captureRef.current = next;
    setCapture(next);
    const tel = next.bundle.telemetry;
    const segs =
      tel.zoomSegments ?? generateZoomSegments(tel.actions, tel.viewport.width, tel.viewport.height);
    setSegments(segs);
    setSelectedSegId(segs[0]?.id ?? null);
    const dur = Math.max(tel.durationMs || 6000, 1000);
    setDurationMs(dur);
    setTrimStartMs(0);
    setTrimEndMs(dur);
    timeRef.current = 0;
    setCurrentTimeMs(0);
    setPlaying(false);
    setMediaReadyTick((n) => n + 1);
  }, []);

  // Revoke any ZIP blob URLs on unmount
  useEffect(() => {
    return () => revokeCaptureBlobs(captureRef.current);
  }, []);

  useEffect(() => {
    void (async () => {
      const h = await fetchHealth();
      setHealth(h);
      if (h?.ok) {
        const [tList, tok, list] = await Promise.all([
          fetchThemes(),
          fetchPairingToken(),
          fetchCaptureList().catch(() => [])
        ]);
        setThemes(tList);
        if (tList[0]) setActiveThemeId(tList[0].id);
        if (tok) setPairingToken(tok.token);
        setCaptureList(list);

        const routeMatch = /^\/capture\/(REPRO-\d{3,6})$/.exec(window.location.pathname);
        const initialId = routeMatch?.[1] ?? list[0]?.id;
        if (initialId) {
          try {
            const loaded = await fetchCapture(initialId);
            applyCaptureState(loaded);
          } catch {
            // Keep interactive demo fallback
          }
        }
      }
    })();
  }, [applyCaptureState]);

  const drawFrameAt = useCallback(
    (timeMs: number) => {
      if (!demoSurfaceRef.current) {
        demoSurfaceRef.current = document.createElement('canvas');
      }
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return;

      const tel = capture.bundle.telemetry;
      const vid = videoRef.current;

      if (vid && capture.videoUrl && vid.readyState >= 2) {
        const srcW = vid.videoWidth || tel.viewport.width;
        const srcH = vid.videoHeight || tel.viewport.height;
        const sx = srcW / Math.max(1, tel.viewport.width);
        const sy = srcH / Math.max(1, tel.viewport.height);
        const traj = createCameraTrajectory(
          segments.map((s) => ({ ...s, targetX: s.targetX * sx, targetY: s.targetY * sy })),
          srcW,
          srcH
        );
        renderStudioFrame(
          ctx,
          vid,
          srcW,
          srcH,
          timeMs,
          segments,
          tel.actions,
          activeTheme,
          tel.viewport.width,
          tel.viewport.height,
          tel.url,
          traj
        );
      } else if (
        imgRef.current &&
        capture.screenshotUrl &&
        imgRef.current.complete &&
        imgRef.current.naturalWidth > 0
      ) {
        const srcW = imgRef.current.naturalWidth;
        const srcH = imgRef.current.naturalHeight;
        const sx = srcW / Math.max(1, tel.viewport.width);
        const sy = srcH / Math.max(1, tel.viewport.height);
        const traj = createCameraTrajectory(
          segments.map((s) => ({ ...s, targetX: s.targetX * sx, targetY: s.targetY * sy })),
          srcW,
          srcH
        );
        renderStudioFrame(
          ctx,
          imgRef.current,
          srcW,
          srcH,
          timeMs,
          segments,
          tel.actions,
          activeTheme,
          tel.viewport.width,
          tel.viewport.height,
          tel.url,
          traj
        );
      } else if (demoSurfaceRef.current) {
        drawDemoSurface(demoSurfaceRef.current, timeMs);
        const traj = createCameraTrajectory(segments, 1280, 720);
        renderStudioFrame(
          ctx,
          demoSurfaceRef.current,
          1280,
          720,
          timeMs,
          segments,
          tel.actions,
          activeTheme,
          tel.viewport.width,
          tel.viewport.height,
          tel.url,
          traj
        );
      }
    },
    [capture, segments, activeTheme]
  );

  // Single-frame redraw when paused, scrubbing, changing theme/segments, or when media finishes loading
  useEffect(() => {
    if (!playing) {
      drawFrameAt(timeRef.current);
    }
  }, [playing, currentTimeMs, mediaReadyTick, drawFrameAt]);

  // Smooth 60fps rAF loop decoupled from React state thrash!
  useEffect(() => {
    if (!playing) return;
    let rafId = 0;
    let lastTick = performance.now();
    let lastUiSync = lastTick;

    function loop(now: number) {
      const dt = Math.min(100, now - lastTick);
      lastTick = now;

      const vid = videoRef.current;
      let nextTime = timeRef.current;
      if (vid && capture.videoUrl) {
        nextTime = vid.currentTime * 1000;
        if (nextTime >= trimEndMs || vid.ended) {
          vid.currentTime = trimStartMs / 1000;
          nextTime = trimStartMs;
        }
      } else {
        nextTime = timeRef.current + dt;
        if (nextTime >= trimEndMs) nextTime = trimStartMs;
      }

      timeRef.current = nextTime;
      drawFrameAt(nextTime);

      // Sync timeline playhead UI at ~15Hz to keep React ultra-responsive while Canvas runs at 60fps
      if (now - lastUiSync >= 66) {
        lastUiSync = now;
        setCurrentTimeMs(Math.round(nextTime));
      }

      rafId = requestAnimationFrame(loop);
    }

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [playing, capture.videoUrl, trimStartMs, trimEndMs, drawFrameAt]);

  function handleSeek(ms: number) {
    timeRef.current = ms;
    setCurrentTimeMs(ms);
    if (videoRef.current && capture.videoUrl) {
      videoRef.current.currentTime = ms / 1000;
    }
    drawFrameAt(ms);
  }

  function togglePlay() {
    const vid = videoRef.current;
    if (vid && capture.videoUrl) {
      if (playing) {
        vid.pause();
        setPlaying(false);
      } else {
        if (vid.currentTime * 1000 < trimStartMs || vid.currentTime * 1000 >= trimEndMs) {
          vid.currentTime = trimStartMs / 1000;
          timeRef.current = trimStartMs;
        }
        void vid.play();
        setPlaying(true);
      }
    } else {
      setPlaying((p) => !p);
    }
  }

  async function handleZipUpload(file: File) {
    try {
      const loaded = await loadCaptureFromZip(file);
      applyCaptureState(loaded);
      showToast(`Loaded ${file.name} in standalone ZIP mode!`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Failed to parse .reprotape.zip');
    }
  }

  return (
    <div className="studio-layout">
      <header className="topbar">
        <div className="topbar-left">
          <span className="rec-dot" />
          <strong>ReproTape Studio</strong>
          <span className="badge">{capture.source === 'api' ? 'Local CLI' : capture.source === 'zip' ? 'ZIP Mode' : 'Interactive Demo'}</span>
          {captureList.length > 0 && (
            <select
              className="select"
              value={capture.bundle.metadata.id}
              onChange={(e) => {
                const id = e.target.value;
                void fetchCapture(id).then(applyCaptureState);
              }}
            >
              {captureList.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id} — {c.title.slice(0, 40)}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="topbar-right">
          {pairingToken && (
            <button
              className="btn btn-sm"
              onClick={async () => {
                await navigator.clipboard.writeText(pairingToken);
                setTokenCopied(true);
                window.setTimeout(() => setTokenCopied(false), 1800);
              }}
            >
              {tokenCopied ? '✓ Token Copied' : 'Copy Pairing Token'}
            </button>
          )}
          <label className="btn btn-sm file-btn">
            Open .reprotape.zip
            <input
              type="file"
              accept=".zip"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleZipUpload(f);
              }}
            />
          </label>
          <button className="btn btn-primary btn-sm" onClick={() => setExportOpen(true)}>
            Export MP4 / GIF
          </button>
        </div>
      </header>

      <div className="workspace">
        <main className="stage-col">
          <div className="theme-strip">
            <span className="muted small">Theme:</span>
            {themes.map((t) => (
              <button
                key={t.id}
                className={`theme-pill ${t.id === activeThemeId ? 'active' : ''}`}
                onClick={() => setActiveThemeId(t.id)}
              >
                <span
                  className="theme-swatch"
                  style={{
                    background:
                      t.background.stops.length > 1
                        ? `linear-gradient(${t.background.angle}deg, ${t.background.stops.join(', ')})`
                        : t.background.stops[0]
                  }}
                />
                {t.name}
              </button>
            ))}
          </div>

          {capture.videoUrl && (
            <video
              ref={videoRef}
              src={capture.videoUrl}
              muted
              playsInline
              crossOrigin="anonymous"
              style={{ display: 'none' }}
              onLoadedData={() => setMediaReadyTick((n) => n + 1)}
              onLoadedMetadata={(e) => {
                const d = Math.round(e.currentTarget.duration * 1000);
                if (Number.isFinite(d) && d > 0) {
                  setDurationMs(d);
                  setTrimEndMs(d);
                }
                setMediaReadyTick((n) => n + 1);
              }}
            />
          )}
          {capture.screenshotUrl && (
            <img
              ref={imgRef}
              src={capture.screenshotUrl}
              alt=""
              crossOrigin="anonymous"
              style={{ display: 'none' }}
              onLoad={() => setMediaReadyTick((n) => n + 1)}
            />
          )}

          <div className="canvas-stage">
            <canvas ref={canvasRef} className="preview-canvas" />
            <div className="stage-bar">
              <button className="btn btn-sm" onClick={togglePlay}>
                {playing ? '❚❚ Pause' : '▶ Play Auto-Zoom'}
              </button>
              <span className="muted small">
                {capture.bundle.telemetry.url} · {capture.bundle.telemetry.viewport.width}x{capture.bundle.telemetry.viewport.height}
              </span>
            </div>
          </div>

          <Timeline
            durationMs={durationMs}
            currentTimeMs={currentTimeMs}
            trimStartMs={trimStartMs}
            trimEndMs={trimEndMs}
            telemetry={capture.bundle.telemetry}
            segments={segments}
            selectedSegmentId={selectedSegId}
            onSeek={handleSeek}
            onTrimChange={(s, e) => {
              setTrimStartMs(s);
              setTrimEndMs(e);
            }}
            onSelectSegment={setSelectedSegId}
            onUpdateSegment={(id, patch) =>
              setSegments((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
            }
            onDeleteSegment={(id) => {
              setSegments((prev) => prev.filter((s) => s.id !== id));
              if (selectedSegId === id) setSelectedSegId(null);
            }}
            onAddSegmentAtCurrent={() => {
              const id = `zoom-${Date.now()}`;
              const newSeg: ZoomSegment = {
                id,
                startMs: Math.max(0, timeRef.current - 200),
                endMs: Math.min(durationMs, timeRef.current + 1400),
                targetX: capture.bundle.telemetry.viewport.width / 2,
                targetY: capture.bundle.telemetry.viewport.height / 2,
                zoom: 1.65,
                enabled: true
              };
              setSegments((prev) => [...prev, newSeg]);
              setSelectedSegId(id);
            }}
          />
        </main>

        <BugMdInspector
          bundle={capture.bundle}
          canSaveToCli={capture.source === 'api'}
          onSave={async (markdown) => {
            const updated = await saveCapturePatch(capture.bundle.metadata.id, {
              bugMd: markdown,
              telemetry: { ...capture.bundle.telemetry, zoomSegments: segments }
            });
            setCapture((prev) => ({ ...prev, bundle: updated }));
            showToast(`Saved .reprotape/${capture.bundle.metadata.id}/BUG.md`);
          }}
        />
      </div>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        onBeforeExport={() => {
          videoRef.current?.pause();
          setPlaying(false);
        }}
        captureId={capture.bundle.metadata.id}
        videoEl={videoRef.current}
        trimStartMs={trimStartMs}
        trimEndMs={trimEndMs}
        segments={segments}
        telemetry={capture.bundle.telemetry}
        theme={activeTheme}
        ffmpegAvailable={Boolean(health?.ffmpeg?.available)}
        ffmpegInstallHint={health?.ffmpeg?.installHint ?? 'Install FFmpeg'}
        cliConnected={Boolean(health?.ok)}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};
