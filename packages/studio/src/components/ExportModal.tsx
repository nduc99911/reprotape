import React, { useEffect, useState } from 'react';
import {
  createCameraTrajectory,
  type CaptureTelemetry,
  type StudioTheme,
  type ZoomSegment
} from '@reprotape/core';
import { renderStudioFrame } from '../canvas/compositor.js';

interface ExportModalProps {
  open: boolean;
  onClose(): void;
  onBeforeExport(): void;
  captureId: string;
  videoEl: HTMLVideoElement | null;
  trimStartMs: number;
  trimEndMs: number;
  segments: ZoomSegment[];
  telemetry: CaptureTelemetry;
  theme: StudioTheme;
  ffmpegAvailable: boolean;
  ffmpegInstallHint: string;
  cliConnected: boolean;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function seekVideoSafely(videoEl: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve) => {
    const clamped = Math.max(0, Math.min(targetSec, Number.isFinite(videoEl.duration) ? videoEl.duration : targetSec));
    if (Math.abs(videoEl.currentTime - clamped) < 0.01) {
      resolve();
      return;
    }
    const timer = window.setTimeout(() => {
      videoEl.removeEventListener('seeked', onSeeked);
      resolve();
    }, 1000);
    function onSeeked() {
      window.clearTimeout(timer);
      videoEl.removeEventListener('seeked', onSeeked);
      resolve();
    }
    videoEl.addEventListener('seeked', onSeeked, { once: true });
    videoEl.currentTime = clamped;
  });
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  onBeforeExport,
  captureId,
  videoEl,
  trimStartMs,
  trimEndMs,
  segments,
  telemetry,
  theme,
  ffmpegAvailable,
  ffmpegInstallHint,
  cliConnected
}) => {
  const [format, setFormat] = useState<'mp4' | 'gif' | 'webm'>(
    cliConnected && ffmpegAvailable ? 'mp4' : 'webm'
  );
  const [userPickedFormat, setUserPickedFormat] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMsg, setStatusMsg] = useState('');

  // Auto-upgrade default format from WebM to MP4 once async /api/health confirms FFmpeg!
  useEffect(() => {
    if (!userPickedFormat) {
      setFormat(cliConnected && ffmpegAvailable ? 'mp4' : 'webm');
    }
  }, [cliConnected, ffmpegAvailable, userPickedFormat]);

  if (!open) return null;

  async function runExport() {
    if (!videoEl) {
      setStatusMsg('No video recording loaded in this capture (Snap mode exports annotated PNG + BUG.md).');
      return;
    }

    onBeforeExport();
    setExporting(true);
    setProgress(0);
    setStatusMsg('Rendering Auto-Zoom canvas in real time (keep this tab active)...');

    let stream: MediaStream | null = null;
    const prevTime = videoEl.currentTime;

    try {
      const offCanvas = document.createElement('canvas');
      const ctx = offCanvas.getContext('2d');
      if (!ctx) throw new Error('Canvas2D context unavailable');

      const srcW = videoEl.videoWidth || telemetry.viewport.width;
      const srcH = videoEl.videoHeight || telemetry.viewport.height;
      const totalMs = Math.max(300, trimEndMs - trimStartMs);

      const scaleX = srcW / Math.max(1, telemetry.viewport.width);
      const scaleY = srcH / Math.max(1, telemetry.viewport.height);
      const trajectory = createCameraTrajectory(
        segments.map((s) => ({ ...s, targetX: s.targetX * scaleX, targetY: s.targetY * scaleY })),
        srcW,
        srcH
      );

      await seekVideoSafely(videoEl, trimStartMs / 1000);

      renderStudioFrame(
        ctx,
        videoEl,
        srcW,
        srcH,
        trimStartMs,
        segments,
        telemetry.actions,
        theme,
        telemetry.viewport.width,
        telemetry.viewport.height,
        telemetry.url,
        trajectory
      );

      stream = offCanvas.captureStream(30);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
      });

      recorder.start(250);
      await videoEl.play();

      await new Promise<void>((resolve) => {
        function tick() {
          if (!videoEl) {
            resolve();
            return;
          }
          const curMs = videoEl.currentTime * 1000;
          renderStudioFrame(
            ctx!,
            videoEl,
            srcW,
            srcH,
            curMs,
            segments,
            telemetry.actions,
            theme,
            telemetry.viewport.width,
            telemetry.viewport.height,
            telemetry.url,
            trajectory
          );
          const p = Math.min(100, Math.round(((curMs - trimStartMs) / totalMs) * 100));
          setProgress(p);

          if (curMs >= trimEndMs || videoEl.ended) {
            videoEl.pause();
            resolve();
            return;
          }
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });

      recorder.stop();
      const webmBlob = await donePromise;

      if (format === 'webm' || !cliConnected || !ffmpegAvailable) {
        downloadBlob(webmBlob, `${captureId}-demo.webm`);
        setStatusMsg('Exported WebM successfully!');
        return;
      }

      setStatusMsg(`Transcoding to ${format.toUpperCase()} via local FFmpeg...`);
      try {
        const res = await fetch(
          `/api/transcode?format=${format}&captureId=${encodeURIComponent(captureId)}`,
          {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'video/webm' },
            body: webmBlob
          }
        );
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string; installHint?: string };
          throw new Error(err.installHint ? `${err.error} — ${err.installHint}` : `HTTP ${res.status}`);
        }
        const outBlob = await res.blob();
        downloadBlob(outBlob, `${captureId}-demo.${format}`);
        setStatusMsg(`Saved ${captureId}-demo.${format} (also cached in .reprotape/${captureId}/)!`);
      } catch (e) {
        downloadBlob(webmBlob, `${captureId}-demo.webm`);
        setStatusMsg(`FFmpeg fallback: downloaded WebM instead (${e instanceof Error ? e.message : String(e)})`);
      }
    } catch (err) {
      setStatusMsg(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
      }
      videoEl.pause();
      await seekVideoSafely(videoEl, prevTime);
      setExporting(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => { if (!exporting) onClose(); }}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h3>Export Auto-Zoom PR / README Demo</h3>
        <p className="muted small">100% local rendering · Zero watermarks · Zero cloud uploads</p>

        <div className="format-grid">
          <button
            className={`format-opt ${format === 'mp4' ? 'active' : ''}`}
            disabled={!cliConnected || !ffmpegAvailable || exporting}
            onClick={() => { setUserPickedFormat(true); setFormat('mp4'); }}
          >
            <strong>MP4 (H.264)</strong>
            <span>GitHub PRs, X, Slack</span>
          </button>
          <button
            className={`format-opt ${format === 'gif' ? 'active' : ''}`}
            disabled={!cliConnected || !ffmpegAvailable || exporting}
            onClick={() => { setUserPickedFormat(true); setFormat('gif'); }}
          >
            <strong>GIF (2-Pass)</strong>
            <span>GitHub README embeds</span>
          </button>
          <button
            className={`format-opt ${format === 'webm' ? 'active' : ''}`}
            disabled={exporting}
            onClick={() => { setUserPickedFormat(true); setFormat('webm'); }}
          >
            <strong>WebM (VP9)</strong>
            <span>Instant zero-dep</span>
          </button>
        </div>

        {(!cliConnected || !ffmpegAvailable) && (
          <p className="hint-box">
            {cliConnected
              ? `MP4 & GIF need local FFmpeg. ${ffmpegInstallHint}`
              : 'Running in standalone ZIP mode — WebM export works directly in browser. Run `npx reprotape` for MP4 & GIF.'}
          </p>
        )}

        {exporting && (
          <div className="progress-wrap">
            <div className="progress-fill" style={{ width: `${progress}%` }} />
          </div>
        )}
        {statusMsg && <p className="small status-text">{statusMsg}</p>}

        <div className="modal-actions">
          <button className="btn" disabled={exporting} onClick={onClose}>
            Close
          </button>
          <button className="btn btn-primary" disabled={exporting} onClick={() => void runExport()}>
            {exporting ? `Exporting ${progress}%...` : `Export ${format.toUpperCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
};
