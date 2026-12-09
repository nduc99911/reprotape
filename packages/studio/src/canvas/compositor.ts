import {
  createCameraTrajectory,
  sampleCameraFrame,
  type CameraTrajectory,
  type StudioTheme,
  type UserActionEvent,
  type ZoomSegment
} from '@reprotape/core';

export interface FrameLayout {
  canvasWidth: number;
  canvasHeight: number;
  frameX: number;
  frameY: number;
  frameWidth: number;
  frameHeight: number;
  chromeHeight: number;
  mediaY: number;
  mediaHeight: number;
}

export function computeFrameLayout(
  mediaWidth: number,
  mediaHeight: number,
  theme: StudioTheme
): FrameLayout {
  const pad = theme.padding;
  const chromeHeight = theme.windowChrome === 'macos' ? 32 : theme.windowChrome === 'minimal' ? 18 : 0;
  const canvasWidth = Math.round(mediaWidth + pad * 2);
  const canvasHeight = Math.round(mediaHeight + chromeHeight + pad * 2);
  return {
    canvasWidth,
    canvasHeight,
    frameX: pad,
    frameY: pad,
    frameWidth: mediaWidth,
    frameHeight: mediaHeight + chromeHeight,
    chromeHeight,
    mediaY: pad + chromeHeight,
    mediaHeight
  };
}

export function getActiveRipples(
  timeMs: number,
  actions: UserActionEvent[],
  rippleDurationMs = 520
): Array<{ x: number; y: number; progress: number }> {
  const out: Array<{ x: number; y: number; progress: number }> = [];
  for (const act of actions) {
    if (act.type !== 'click' && act.type !== 'dblclick') continue;
    if (typeof act.x !== 'number' || typeof act.y !== 'number') continue;
    const age = timeMs - act.timestampMs;
    if (age >= 0 && age <= rippleDurationMs) {
      out.push({ x: act.x, y: act.y, progress: age / rippleDurationMs });
    }
  }
  return out;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function paintBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  theme: StudioTheme
): void {
  const stops = theme.background.stops;
  if (theme.background.type === 'solid' || stops.length === 1) {
    ctx.fillStyle = stops[0] ?? '#0f172a';
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (theme.background.type === 'radial') {
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.hypot(w, h) / 2;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    stops.forEach((color, idx) => {
      grad.addColorStop(idx / Math.max(1, stops.length - 1), color);
    });
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  const rad = ((theme.background.angle ?? 135) * Math.PI) / 180;
  const cx = w / 2;
  const cy = h / 2;
  const span = Math.hypot(w, h) / 2;
  const grad = ctx.createLinearGradient(
    cx - Math.cos(rad) * span,
    cy - Math.sin(rad) * span,
    cx + Math.cos(rad) * span,
    cy + Math.sin(rad) * span
  );
  stops.forEach((color, idx) => {
    grad.addColorStop(idx / Math.max(1, stops.length - 1), color);
  });
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

export function renderStudioFrame(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
  sourceWidth: number,
  sourceHeight: number,
  timeMs: number,
  segments: ZoomSegment[],
  actions: UserActionEvent[],
  theme: StudioTheme,
  viewportWidth: number,
  viewportHeight: number,
  urlLabel = '',
  precomputedTrajectory?: CameraTrajectory
): void {
  const layout = computeFrameLayout(sourceWidth, sourceHeight, theme);
  if (ctx.canvas.width !== layout.canvasWidth || ctx.canvas.height !== layout.canvasHeight) {
    ctx.canvas.width = layout.canvasWidth;
    ctx.canvas.height = layout.canvasHeight;
  }

  // 1. Background gradient/solid
  paintBackground(ctx, layout.canvasWidth, layout.canvasHeight, theme);

  // 2. Drop shadow container
  ctx.save();
  ctx.shadowColor = theme.shadow.color;
  ctx.shadowBlur = theme.shadow.blur;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = theme.shadow.offsetY;
  drawRoundedRectPath(ctx, layout.frameX, layout.frameY, layout.frameWidth, layout.frameHeight, theme.borderRadius);
  ctx.fillStyle = '#09090b';
  ctx.fill();
  ctx.restore();

  // 3. Clip inside rounded window frame
  ctx.save();
  drawRoundedRectPath(ctx, layout.frameX, layout.frameY, layout.frameWidth, layout.frameHeight, theme.borderRadius);
  ctx.clip();

  // Optional window chrome titlebar
  if (layout.chromeHeight > 0) {
    ctx.fillStyle = '#18181b';
    ctx.fillRect(layout.frameX, layout.frameY, layout.frameWidth, layout.chromeHeight);

    if (theme.windowChrome === 'macos') {
      const cy = layout.frameY + layout.chromeHeight / 2;
      const dots = ['#ef4444', '#f59e0b', '#22c55e'];
      dots.forEach((col, i) => {
        ctx.beginPath();
        ctx.arc(layout.frameX + 18 + i * 18, cy, 5, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
      });
      if (urlLabel) {
        ctx.fillStyle = '#a1a1aa';
        ctx.font = '500 12px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(urlLabel.slice(0, 64), layout.frameX + layout.frameWidth / 2, cy);
      }
    }
  }

  // 4. Spring-Physics Auto-Zoom crop mapped from viewport space to source video space
  const scaleX = sourceWidth / Math.max(1, viewportWidth);
  const scaleY = sourceHeight / Math.max(1, viewportHeight);
  const cam = precomputedTrajectory
    ? precomputedTrajectory.sample(timeMs)
    : sampleCameraFrame(
        timeMs,
        segments.map((s) => ({ ...s, targetX: s.targetX * scaleX, targetY: s.targetY * scaleY })),
        sourceWidth,
        sourceHeight
      );
  ctx.drawImage(
    source,
    cam.cropX,
    cam.cropY,
    cam.cropWidth,
    cam.cropHeight,
    layout.frameX,
    layout.mediaY,
    layout.frameWidth,
    layout.mediaHeight
  );

  // 5. Animated click ripples transformed into zoomed camera coordinates
  const ripples = getActiveRipples(timeMs, actions);
  for (const r of ripples) {
    const sx = r.x * scaleX;
    const sy = r.y * scaleY;
    const dx = layout.frameX + ((sx - cam.cropX) / cam.cropWidth) * layout.frameWidth;
    const dy = layout.mediaY + ((sy - cam.cropY) / cam.cropHeight) * layout.mediaHeight;
    const radius = 8 + r.progress * 30;
    const alpha = Math.max(0, 1 - r.progress);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = theme.rippleColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(dx, dy, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Subtle crisp glass rim
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1.5;
  drawRoundedRectPath(ctx, layout.frameX, layout.frameY, layout.frameWidth, layout.frameHeight, theme.borderRadius);
  ctx.stroke();
  ctx.restore();
}
