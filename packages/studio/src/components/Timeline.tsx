import React from 'react';
import type { CaptureTelemetry, ZoomSegment } from '@reprotape/core';

interface TimelineProps {
  durationMs: number;
  currentTimeMs: number;
  trimStartMs: number;
  trimEndMs: number;
  telemetry: CaptureTelemetry;
  segments: ZoomSegment[];
  selectedSegmentId: string | null;
  onSeek(ms: number): void;
  onTrimChange(startMs: number, endMs: number): void;
  onSelectSegment(id: string | null): void;
  onUpdateSegment(id: string, patch: Partial<ZoomSegment>): void;
  onDeleteSegment(id: string): void;
  onAddSegmentAtCurrent(): void;
}

function fmt(ms: number): string {
  const s = Math.max(0, ms / 1000);
  return `${s.toFixed(2)}s`;
}

export const Timeline: React.FC<TimelineProps> = ({
  durationMs,
  currentTimeMs,
  trimStartMs,
  trimEndMs,
  telemetry,
  segments,
  selectedSegmentId,
  onSeek,
  onTrimChange,
  onSelectSegment,
  onUpdateSegment,
  onDeleteSegment,
  onAddSegmentAtCurrent
}) => {
  const safeDuration = Math.max(durationMs, 1000);
  const pct = (ms: number) => `${Math.max(0, Math.min(100, (ms / safeDuration) * 100))}%`;

  const selectedSeg = segments.find((s) => s.id === selectedSegmentId) ?? null;

  const errorMarkers = [
    ...telemetry.consoleErrors.map((e, i) => ({
      id: `c-${i}`,
      ts: e.timestampMs,
      label: `Console: ${e.message.slice(0, 60)}`
    })),
    ...telemetry.networkErrors.map((n, i) => ({
      id: `n-${i}`,
      ts: n.timestampMs,
      label: `${n.method} ${n.status}: ${n.url.slice(0, 50)}`
    }))
  ];

  return (
    <div className="timeline-panel">
      <div className="timeline-header">
        <div className="timeline-meta">
          <span className="mono">{fmt(currentTimeMs)}</span>
          <span className="muted"> / {fmt(safeDuration)}</span>
          <span className="pill">Trim: {fmt(trimStartMs)} – {fmt(trimEndMs)}</span>
          {errorMarkers.length > 0 && (
            <span className="pill pill-error">{errorMarkers.length} Error Spike(s)</span>
          )}
        </div>
        <button className="btn btn-sm" onClick={onAddSegmentAtCurrent}>
          + Add Zoom at Playhead
        </button>
      </div>

      {/* Scrubber track + error spikes */}
      <div
        className="track-scrubber"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          onSeek(Math.round(ratio * safeDuration));
        }}
      >
        <div
          className="trim-window"
          style={{ left: pct(trimStartMs), width: `${Math.max(0, ((trimEndMs - trimStartMs) / safeDuration) * 100)}%` }}
        />

        {errorMarkers.map((err) => (
          <button
            key={err.id}
            title={err.label}
            className="error-spike"
            style={{ left: pct(err.ts) }}
            onClick={(e) => {
              e.stopPropagation();
              onSeek(err.ts);
            }}
          />
        ))}

        <div className="playhead" style={{ left: pct(currentTimeMs) }} />
      </div>

      {/* Auto-Zoom Segments Track */}
      <div className="track-zoom">
        {segments.length === 0 ? (
          <span className="muted small">No zoom segments — click "+ Add Zoom at Playhead" to highlight key moments.</span>
        ) : (
          segments.map((seg) => (
            <button
              key={seg.id}
              className={`zoom-chip ${seg.enabled ? '' : 'disabled'} ${seg.id === selectedSegmentId ? 'selected' : ''}`}
              style={{
                left: pct(seg.startMs),
                width: `${Math.max(4, ((seg.endMs - seg.startMs) / safeDuration) * 100)}%`
              }}
              onClick={() => {
                onSelectSegment(seg.id);
                onSeek(seg.startMs + (seg.endMs - seg.startMs) / 2);
              }}
              title={`${seg.zoom.toFixed(2)}x zoom (${fmt(seg.startMs)}–${fmt(seg.endMs)})`}
            >
              {seg.zoom.toFixed(1)}x
            </button>
          ))
        )}
      </div>

      {/* Trim Sliders + Selected Segment Inspector */}
      <div className="timeline-controls">
        <label className="ctrl-group">
          <span>Trim In</span>
          <input
            type="range"
            min={0}
            max={Math.max(0, trimEndMs - 200)}
            step={50}
            value={trimStartMs}
            onChange={(e) => onTrimChange(Number(e.target.value), trimEndMs)}
          />
        </label>
        <label className="ctrl-group">
          <span>Trim Out</span>
          <input
            type="range"
            min={Math.min(safeDuration, trimStartMs + 200)}
            max={safeDuration}
            step={50}
            value={trimEndMs}
            onChange={(e) => onTrimChange(trimStartMs, Number(e.target.value))}
          />
        </label>

        {selectedSeg && (
          <div className="segment-editor">
            <label className="ctrl-group">
              <span>Start {fmt(selectedSeg.startMs)}</span>
              <input
                type="range"
                min={0}
                max={Math.max(0, selectedSeg.endMs - 200)}
                step={50}
                value={selectedSeg.startMs}
                onChange={(e) => onUpdateSegment(selectedSeg.id, { startMs: Number(e.target.value) })}
              />
            </label>
            <label className="ctrl-group">
              <span>End {fmt(selectedSeg.endMs)}</span>
              <input
                type="range"
                min={Math.min(safeDuration, selectedSeg.startMs + 200)}
                max={safeDuration}
                step={50}
                value={selectedSeg.endMs}
                onChange={(e) => onUpdateSegment(selectedSeg.id, { endMs: Number(e.target.value) })}
              />
            </label>
            <label className="ctrl-group">
              <span>Zoom {selectedSeg.zoom.toFixed(2)}x</span>
              <input
                type="range"
                min={1}
                max={2.5}
                step={0.05}
                value={selectedSeg.zoom}
                onChange={(e) => onUpdateSegment(selectedSeg.id, { zoom: Number(e.target.value) })}
              />
            </label>
            <button
              className="btn btn-xs"
              onClick={() => onUpdateSegment(selectedSeg.id, { enabled: !selectedSeg.enabled })}
            >
              {selectedSeg.enabled ? 'Mute Zoom' : 'Enable Zoom'}
            </button>
            <button className="btn btn-xs btn-danger" onClick={() => onDeleteSegment(selectedSeg.id)}>
              Delete
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
