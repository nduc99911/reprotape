import { describe, expect, it } from 'vitest';
import type { StudioTheme, UserActionEvent } from '@reprotape/core';
import { computeFrameLayout, getActiveRipples } from '../src/canvas/compositor.js';

const mockTheme: StudioTheme = {
  id: 'midnight',
  name: 'Midnight',
  author: 'Test',
  background: { type: 'linear', angle: 135, stops: ['#000', '#111'] },
  padding: 48,
  borderRadius: 16,
  shadow: { blur: 40, offsetY: 20, color: 'rgba(0,0,0,0.5)' },
  windowChrome: 'macos',
  rippleColor: '#f43f5e'
};

describe('Studio Canvas Compositor Geometry & Ripples', () => {
  it('computes symmetric padded canvas layout including macOS window chrome', () => {
    const layout = computeFrameLayout(1280, 720, mockTheme);
    expect(layout.canvasWidth).toBe(1280 + 96);
    expect(layout.canvasHeight).toBe(720 + 32 + 96);
    expect(layout.chromeHeight).toBe(32);
    expect(layout.mediaY).toBe(48 + 32);
  });

  it('activates click ripples strictly within the active decay window', () => {
    const actions: UserActionEvent[] = [
      { timestampMs: 1000, type: 'click', x: 100, y: 200 },
      { timestampMs: 2000, type: 'scroll' }
    ];
    expect(getActiveRipples(950, actions)).toHaveLength(0);
    const active = getActiveRipples(1260, actions);
    expect(active).toHaveLength(1);
    expect(active[0]!.progress).toBeCloseTo(0.5, 2);
    expect(getActiveRipples(1600, actions)).toHaveLength(0);
  });
});
