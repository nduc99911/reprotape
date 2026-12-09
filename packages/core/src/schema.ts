import { z } from 'zod';

export const CAPTURE_ID_REGEX = /^REPRO-\d{3,6}$/;
export const BUG_MD_SCHEMA_VERSION = 'reprotape/bug-md@1' as const;

export const CaptureModeSchema = z.enum(['snap', 'reel']);
export type CaptureMode = z.infer<typeof CaptureModeSchema>;

export const ViewportSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  dpr: z.number().positive().default(1)
});
export type Viewport = z.infer<typeof ViewportSchema>;

export const ConsoleErrorEventSchema = z.object({
  timestampMs: z.number().nonnegative(),
  message: z.string(),
  stack: z.string().optional(),
  source: z.string().optional(),
  count: z.number().int().positive().optional()
});
export type ConsoleErrorEvent = z.infer<typeof ConsoleErrorEventSchema>;

export const NetworkErrorEventSchema = z.object({
  timestampMs: z.number().nonnegative(),
  method: z.string().min(1),
  url: z.string().min(1),
  status: z.number().int().nonnegative(),
  statusText: z.string().default(''),
  durationMs: z.number().nonnegative().optional(),
  requestHeaders: z.record(z.string()).optional(),
  responseHeaders: z.record(z.string()).optional(),
  requestBody: z.string().optional(),
  responseBody: z.string().optional()
});
export type NetworkErrorEvent = z.infer<typeof NetworkErrorEventSchema>;

export const UserActionEventSchema = z.object({
  timestampMs: z.number().nonnegative(),
  type: z.enum(['click', 'dblclick', 'input', 'scroll', 'route', 'keydown']),
  x: z.number().optional(),
  y: z.number().optional(),
  selector: z.string().optional(),
  label: z.string().optional(),
  url: z.string().optional()
});
export type UserActionEvent = z.infer<typeof UserActionEventSchema>;

export const TargetElementSnapshotSchema = z.object({
  selector: z.string(),
  outerHTML: z.string(),
  computedStyles: z.record(z.string()).default({}),
  componentPath: z.array(z.string()).default([]),
  boundingBox: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number()
    })
    .optional()
});
export type TargetElementSnapshot = z.infer<typeof TargetElementSnapshotSchema>;

export const ZoomSegmentSchema = z.object({
  id: z.string(),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  targetX: z.number(),
  targetY: z.number(),
  zoom: z.number().min(1).max(2.5),
  enabled: z.boolean().default(true)
});
export type ZoomSegment = z.infer<typeof ZoomSegmentSchema>;

export const CaptureTelemetrySchema = z.object({
  url: z.string(),
  title: z.string().optional(),
  browser: z.string().optional(),
  viewport: ViewportSchema,
  durationMs: z.number().nonnegative().default(0),
  ringBufferActive: z.boolean().optional(),
  consoleErrors: z.array(ConsoleErrorEventSchema).default([]),
  networkErrors: z.array(NetworkErrorEventSchema).default([]),
  actions: z.array(UserActionEventSchema).default([]),
  targetElement: TargetElementSnapshotSchema.optional(),
  zoomSegments: z.array(ZoomSegmentSchema).optional()
});
export type CaptureTelemetry = z.infer<typeof CaptureTelemetrySchema>;

export const CaptureAssetsSchema = z.object({
  annotatedScreenshot: z.string().optional(),
  recording: z.string().optional(),
  rawTelemetry: z.string().default('./telemetry.json'),
  keyframes: z.array(z.string()).default([])
});
export type CaptureAssets = z.infer<typeof CaptureAssetsSchema>;

export const CaptureMetadataSchema = z.object({
  id: z.string().regex(CAPTURE_ID_REGEX, 'Capture ID must match REPRO-NNN'),
  mode: CaptureModeSchema,
  capturedAt: z.string(),
  title: z.string().optional(),
  notes: z.string().optional(),
  browser: z.string().optional(),
  assets: CaptureAssetsSchema.default({ rawTelemetry: './telemetry.json', keyframes: [] })
});
export type CaptureMetadata = z.infer<typeof CaptureMetadataSchema>;

export const RedactorRuleSchema = z.object({
  id: z.string().min(1),
  pattern: z.string().min(1),
  flags: z.string().optional(),
  replacement: z.string().optional()
});
export type RedactorRule = z.infer<typeof RedactorRuleSchema>;

export const StudioThemeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  author: z.string().default('ReproTape'),
  background: z.object({
    type: z.enum(['linear', 'radial', 'solid']),
    angle: z.number().default(135),
    stops: z.array(z.string()).min(1)
  }),
  padding: z.number().min(0).max(160).default(48),
  borderRadius: z.number().min(0).max(48).default(16),
  shadow: z.object({
    blur: z.number().min(0).max(120).default(48),
    offsetY: z.number().default(24),
    color: z.string().default('rgba(0, 0, 0, 0.45)')
  }),
  windowChrome: z.enum(['none', 'macos', 'minimal']).default('macos'),
  rippleColor: z.string().default('rgba(244, 63, 94, 0.85)')
});
export type StudioTheme = z.infer<typeof StudioThemeSchema>;

export const ReproTapeConfigSchema = z.object({
  captureDir: z.string().default('.reprotape'),
  maxBugMdChars: z.number().int().min(1000).max(32000).default(4000),
  redactorRules: z.array(RedactorRuleSchema).default([]),
  sensitiveHeaders: z.array(z.string()).default([]),
  sensitiveQueryParams: z.array(z.string()).default([])
});
export type ReproTapeConfig = z.infer<typeof ReproTapeConfigSchema>;

export interface CaptureBundle {
  metadata: CaptureMetadata;
  telemetry: CaptureTelemetry;
  bugMd: string;
  redactedSecrets: number;
}
