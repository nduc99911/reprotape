import type { UserActionEvent, ZoomSegment } from './schema.js';

export interface ZoomCoalesceOptions {
  coalesceWindowMs?: number;
  coalesceDistancePx?: number;
  defaultZoom?: number;
  leadInMs?: number;
  tailHoldMs?: number;
}

export interface SpringOptions {
  stiffness?: number;
  damping?: number;
  stepMs?: number;
}

export interface CameraState {
  scale: number;
  centerX: number;
  centerY: number;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
}

export interface CameraTrajectory {
  sample(timeMs: number): CameraState;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function generateZoomSegments(
  actions: UserActionEvent[],
  videoWidth: number,
  videoHeight: number,
  options: ZoomCoalesceOptions = {}
): ZoomSegment[] {
  const windowMs = options.coalesceWindowMs ?? 1200;
  const distancePx = options.coalesceDistancePx ?? 180;
  const defaultZoom = clamp(options.defaultZoom ?? 1.65, 1, 2.5);
  const leadInMs = options.leadInMs ?? 250;
  const tailHoldMs = options.tailHoldMs ?? 900;

  const clicks = actions
    .filter(
      (a): a is UserActionEvent & { x: number; y: number } =>
        (a.type === 'click' || a.type === 'dblclick') &&
        typeof a.x === 'number' &&
        typeof a.y === 'number' &&
        Number.isFinite(a.x) &&
        Number.isFinite(a.y)
    )
    .sort((a, b) => a.timestampMs - b.timestampMs);

  if (clicks.length === 0) return [];

  const clusters: Array<{
    firstMs: number;
    lastMs: number;
    sumX: number;
    sumY: number;
    lastX: number;
    lastY: number;
    count: number;
  }> = [];

  for (const click of clicks) {
    const cx = clamp(click.x, 0, videoWidth);
    const cy = clamp(click.y, 0, videoHeight);
    const prev = clusters[clusters.length - 1];

    if (prev) {
      const dt = click.timestampMs - prev.lastMs;
      const dist = Math.hypot(cx - prev.lastX, cy - prev.lastY);
      if (dt <= windowMs && dist <= distancePx) {
        prev.lastMs = click.timestampMs;
        prev.sumX += cx;
        prev.sumY += cy;
        prev.lastX = cx;
        prev.lastY = cy;
        prev.count += 1;
        continue;
      }
    }

    clusters.push({
      firstMs: click.timestampMs,
      lastMs: click.timestampMs,
      sumX: cx,
      sumY: cy,
      lastX: cx,
      lastY: cy,
      count: 1
    });
  }

  return clusters.map((cluster, idx) => ({
    id: `zoom-${idx + 1}`,
    startMs: Math.max(0, cluster.firstMs - leadInMs),
    endMs: cluster.lastMs + tailHoldMs,
    targetX: clamp(cluster.sumX / cluster.count, 0, videoWidth),
    targetY: clamp(cluster.sumY / cluster.count, 0, videoHeight),
    zoom: defaultZoom,
    enabled: true
  }));
}

function getTargetAtTime(
  timeMs: number,
  segments: ZoomSegment[],
  videoWidth: number,
  videoHeight: number
): { scale: number; x: number; y: number } {
  let active: ZoomSegment | undefined;
  for (const seg of segments) {
    if (!seg.enabled) continue;
    if (timeMs >= seg.startMs && timeMs <= seg.endMs) {
      active = seg;
    }
  }
  if (!active) {
    return { scale: 1, x: videoWidth / 2, y: videoHeight / 2 };
  }
  const scale = clamp(active.zoom, 1, 2.5);
  const halfW = videoWidth / (2 * scale);
  const halfH = videoHeight / (2 * scale);
  // Pre-clamp spring target inside valid viewport bounds so corners never create a spring dead-zone!
  return {
    scale,
    x: clamp(active.targetX, halfW, videoWidth - halfW),
    y: clamp(active.targetY, halfH, videoHeight - halfH)
  };
}

function clampCamera(
  scaleRaw: number,
  centerXRaw: number,
  centerYRaw: number,
  videoWidth: number,
  videoHeight: number
): CameraState {
  const safeW = Math.max(1, Number.isFinite(videoWidth) ? videoWidth : 1);
  const safeH = Math.max(1, Number.isFinite(videoHeight) ? videoHeight : 1);
  const scale = clamp(scaleRaw, 1, 2.5);
  const cropWidth = safeW / scale;
  const cropHeight = safeH / scale;
  const halfW = cropWidth / 2;
  const halfH = cropHeight / 2;

  const centerX = clamp(centerXRaw, halfW, safeW - halfW);
  const centerY = clamp(centerYRaw, halfH, safeH - halfH);
  const cropX = clamp(centerX - halfW, 0, safeW - cropWidth);
  const cropY = clamp(centerY - halfH, 0, safeH - cropHeight);

  return {
    scale,
    centerX,
    centerY,
    cropX,
    cropY,
    cropWidth,
    cropHeight
  };
}

/**
 * Exact closed-form step of a critically damped 1D harmonic spring toward constant target:
 * x'' + 2*w*x' + w^2*(x - target) = 0  (w = sqrt(stiffness))
 * Zero oscillation, zero overshoot, numerically unconditionally stable for ANY dt > 0!
 */
function stepCriticallyDamped(
  pos: number,
  vel: number,
  target: number,
  omega: number,
  dtSec: number
): [number, number] {
  if (dtSec <= 0) return [pos, vel];
  const delta = pos - target;
  const exp = Math.exp(-omega * dtSec);
  const c2 = vel + omega * delta;
  const nextPos = target + (delta + c2 * dtSec) * exp;
  const nextVel = (vel - omega * c2 * dtSec) * exp;
  return [nextPos, nextVel];
}

/**
 * Pre-builds an O(segments) analytical critically-damped trajectory!
 * Evaluates ANY timestamp in O(segments) time (microseconds even at 5 minutes!), with ZERO sub-step jitter.
 */
export function createCameraTrajectory(
  segments: ZoomSegment[],
  videoWidth: number,
  videoHeight: number,
  options: SpringOptions = {}
): CameraTrajectory {
  const safeW = Math.max(1, Number.isFinite(videoWidth) ? videoWidth : 1);
  const safeH = Math.max(1, Number.isFinite(videoHeight) ? videoHeight : 1);
  const enabledSegments = segments.filter(
    (s) => s.enabled && Number.isFinite(s.startMs) && Number.isFinite(s.endMs) && s.endMs >= s.startMs
  );

  if (enabledSegments.length === 0) {
    const identity = clampCamera(1, safeW / 2, safeH / 2, safeW, safeH);
    return { sample: () => identity };
  }

  const stiffness = clamp(options.stiffness ?? 140, 1, 10_000);
  const omega = Math.sqrt(stiffness);
  const maxSegmentZoom = Math.max(1, ...enabledSegments.map((s) => clamp(s.zoom, 1, 2.5)));

  // Collect exact piecewise-constant target transition breakpoints
  const breakpointSet = new Set<number>([0]);
  for (const seg of enabledSegments) {
    breakpointSet.add(Math.max(0, seg.startMs));
    breakpointSet.add(Math.max(0, seg.endMs));
  }
  const breakpoints = Array.from(breakpointSet).sort((a, b) => a - b);

  interface KnotState {
    timeMs: number;
    scale: number;
    vScale: number;
    cx: number;
    vx: number;
    cy: number;
    vy: number;
    targetScale: number;
    targetX: number;
    targetY: number;
  }

  const knots: KnotState[] = [];
  let scale = 1;
  let vScale = 0;
  let cx = safeW / 2;
  let vx = 0;
  let cy = safeH / 2;
  let vy = 0;

  for (let i = 0; i < breakpoints.length; i++) {
    const t0 = breakpoints[i]!;
    const tNext = breakpoints[i + 1];
    // Sample midpoint inside interval (t0, tNext) to determine constant target over this interval
    const probeTime = tNext !== undefined ? (t0 + tNext) / 2 : t0 + 1;
    const target = getTargetAtTime(probeTime, enabledSegments, safeW, safeH);

    knots.push({
      timeMs: t0,
      scale,
      vScale,
      cx,
      vx,
      cy,
      vy,
      targetScale: target.scale,
      targetX: target.x,
      targetY: target.y
    });

    if (tNext !== undefined) {
      const dtSec = (tNext - t0) / 1000;
      [scale, vScale] = stepCriticallyDamped(scale, vScale, target.scale, omega, dtSec);
      [cx, vx] = stepCriticallyDamped(cx, vx, target.x, omega, dtSec);
      [cy, vy] = stepCriticallyDamped(cy, vy, target.y, omega, dtSec);
    }
  }

  return {
    sample(rawTimeMs: number): CameraState {
      const timeMs = Number.isFinite(rawTimeMs) ? Math.max(0, rawTimeMs) : 0;
      // Binary search for latest knot <= timeMs
      let lo = 0;
      let hi = knots.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (knots[mid]!.timeMs <= timeMs) lo = mid;
        else hi = mid - 1;
      }
      const knot = knots[lo]!;
      const dtSec = (timeMs - knot.timeMs) / 1000;
      const [s] = stepCriticallyDamped(knot.scale, knot.vScale, knot.targetScale, omega, dtSec);
      const [x] = stepCriticallyDamped(knot.cx, knot.vx, knot.targetX, omega, dtSec);
      const [y] = stepCriticallyDamped(knot.cy, knot.vy, knot.targetY, omega, dtSec);
      return clampCamera(clamp(s, 1, maxSegmentZoom), x, y, safeW, safeH);
    }
  };
}

export function sampleCameraFrame(
  timeMs: number,
  segments: ZoomSegment[],
  videoWidth: number,
  videoHeight: number,
  options: SpringOptions = {}
): CameraState {
  return createCameraTrajectory(segments, videoWidth, videoHeight, options).sample(timeMs);
}
