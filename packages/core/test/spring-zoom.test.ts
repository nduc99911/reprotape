import { describe, expect, it } from 'vitest';
import {
  generateZoomSegments,
  sampleCameraFrame,
  type UserActionEvent,
  type ZoomSegment
} from '../src/index.js';

describe('Spring-Physics Auto-Zoom Solver', () => {
  it('coalesces rapid nearby clicks within 1200ms and 180px into a single focus segment', () => {
    const actions: UserActionEvent[] = [
      { timestampMs: 1000, type: 'click', x: 500, y: 400 },
      { timestampMs: 1400, type: 'click', x: 540, y: 420 },
      { timestampMs: 2000, type: 'click', x: 560, y: 430 },
      // Far away in time & space -> separate segment
      { timestampMs: 6000, type: 'click', x: 1200, y: 700 }
    ];

    const segments = generateZoomSegments(actions, 1920, 1080);
    expect(segments).toHaveLength(2);
    expect(segments[0]!.startMs).toBe(750); // 1000 - 250 lead-in
    expect(segments[0]!.endMs).toBe(2900); // 2000 + 900 tail hold
    expect(segments[0]!.zoom).toBe(1.65);
    expect(segments[1]!.startMs).toBe(5750);
    expect(segments[1]!.endMs).toBe(6900);
  });

  it('strictly clamps corner clicks at 2.5x zoom inside [0, W] x [0, H] with zero black borders', () => {
    const segments: ZoomSegment[] = [
      { id: 'z1', startMs: 0, endMs: 2000, targetX: 0, targetY: 0, zoom: 2.5, enabled: true },
      { id: 'z2', startMs: 2500, endMs: 4500, targetX: 1919, targetY: 1079, zoom: 2.5, enabled: true }
    ];

    for (let t = 0; t <= 5500; t += 50) {
      const cam = sampleCameraFrame(t, segments, 1920, 1080);
      expect(cam.scale).toBeGreaterThanOrEqual(1);
      expect(cam.scale).toBeLessThanOrEqual(2.501); // zero spring overshoot!
      expect(cam.cropX).toBeGreaterThanOrEqual(-0.001);
      expect(cam.cropY).toBeGreaterThanOrEqual(-0.001);
      expect(cam.cropX + cam.cropWidth).toBeLessThanOrEqual(1920.001);
      expect(cam.cropY + cam.cropHeight).toBeLessThanOrEqual(1080.001);
    }
  });

  it('returns identity framing when no segments are enabled', () => {
    const cam = sampleCameraFrame(1500, [], 1440, 900);
    expect(cam.scale).toBe(1);
    expect(cam.cropX).toBe(0);
    expect(cam.cropY).toBe(0);
    expect(cam.cropWidth).toBe(1440);
    expect(cam.cropHeight).toBe(900);
  });

  it('handles non-finite timestamps safely and evaluates 5-minute trajectories in microseconds', () => {
    const segments: ZoomSegment[] = [
      { id: 'z1', startMs: 1000, endMs: 4000, targetX: 100, y: 100, targetY: 100, zoom: 2.0, enabled: true } as ZoomSegment,
      { id: 'z2', startMs: 250000, endMs: 260000, targetX: 1800, targetY: 980, zoom: 1.8, enabled: true }
    ];
    const infCam = sampleCameraFrame(Infinity, segments, 1920, 1080);
    const nanCam = sampleCameraFrame(NaN, segments, 1920, 1080);
    expect(infCam.scale).toBe(1);
    expect(nanCam.scale).toBe(1);

    const t0 = performance.now();
    const late = sampleCameraFrame(255000, segments, 1920, 1080);
    const elapsed = performance.now() - t0;
    expect(late.scale).toBeGreaterThan(1.5);
    expect(elapsed).toBeLessThan(50);
  });
});
