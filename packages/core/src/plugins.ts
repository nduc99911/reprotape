import type { CaptureBundle, RedactorRule, StudioTheme } from './schema.js';

export interface ExportOptions {
  captureDir: string;
  exportedMediaPath?: string;
  repo?: string;
  dryRun?: boolean;
}

export interface ExportResult {
  format: string;
  content: string;
  commandHint?: string;
  createdUrl?: string;
}

export interface ExporterPlugin {
  name: string;
  description: string;
  export(bundle: CaptureBundle, options: ExportOptions): Promise<ExportResult>;
}

export interface PluginRegistry {
  themes: Map<string, StudioTheme>;
  exporters: Map<string, ExporterPlugin>;
  redactors: RedactorRule[];
}
