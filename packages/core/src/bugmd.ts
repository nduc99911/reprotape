import { redactTelemetry, redactText } from './redactor.js';
import {
  BUG_MD_SCHEMA_VERSION,
  type CaptureMetadata,
  type CaptureTelemetry,
  type ConsoleErrorEvent,
  type RedactorRule
} from './schema.js';

export interface BugMdCompileOptions {
  maxChars?: number;
  priorRedactedCount?: number;
  extraRedactorRules?: RedactorRule[];
  sensitiveHeaders?: string[];
  sensitiveQueryParams?: string[];
  includeConsole?: boolean;
  includeNetwork?: boolean;
  includeDom?: boolean;
  includeSteps?: boolean;
  excludedConsoleIndices?: number[];
  excludedNetworkIndices?: number[];
}

export interface BugMdCompileResult {
  markdown: string;
  charCount: number;
  estimatedTokens: number;
  redactedSecrets: number;
  truncatedSections: string[];
}

function formatTs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safe / 1000);
  const mins = Math.floor(totalSec / 60)
    .toString()
    .padStart(2, '0');
  const secs = (totalSec % 60).toString().padStart(2, '0');
  const centis = Math.floor((safe % 1000) / 10)
    .toString()
    .padStart(2, '0');
  return `${mins}:${secs}.${centis}`;
}

function yamlQuote(value: string): string {
  const safe = value.replace(/\r?\n/g, ' ').trim();
  if (/[:#[\]{}&*!|>'"%@`]|^\s|\s$/.test(safe) || safe.length === 0) {
    return JSON.stringify(safe);
  }
  return safe;
}

function sanitizeInline(value: string): string {
  return value.replace(/```/g, "'''").replace(/`/g, "'").replace(/\r?\n/g, ' ').trim();
}

export function pruneDomHtml(rawHtml: string, maxChars = 1200): string {
  let cleaned = rawHtml
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, '<svg><!-- stripped --></svg>')
    .replace(/data:[a-zA-Z0-9/+.-]+;base64,[A-Za-z0-9+/=]+/gi, 'data:[stripped]')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > maxChars) {
    cleaned = `${cleaned.slice(0, Math.max(0, maxChars - 18))}...<!-- pruned -->`;
  }
  return cleaned;
}

function dedupeConsoleErrors(errors: ConsoleErrorEvent[]): Array<ConsoleErrorEvent & { occurrences: number }> {
  const map = new Map<string, ConsoleErrorEvent & { occurrences: number }>();
  for (const err of errors) {
    const key = `${err.message.trim()}|${(err.stack ?? '').split('\n')[0] ?? ''}`;
    const existing = map.get(key);
    if (existing) {
      existing.occurrences += err.count ?? 1;
    } else {
      map.set(key, { ...err, occurrences: err.count ?? 1 });
    }
  }
  return Array.from(map.values());
}

function topStackLines(stack?: string, maxLines = 3): string[] {
  if (!stack) return [];
  return stack
    .split(/\r?\n/)
    .map((line) => sanitizeInline(line))
    .filter((line) => line.length > 0 && (line.startsWith('at ') || line.includes(':')))
    .slice(0, maxLines)
    .map((line) => (line.length > 140 ? `${line.slice(0, 137)}...` : line));
}

function deriveTitle(cleanMetaTitle: string | undefined, telemetry: CaptureTelemetry, id: string): string {
  if (cleanMetaTitle?.trim()) return sanitizeInline(cleanMetaTitle).slice(0, 110);
  if (telemetry.consoleErrors[0]?.message) {
    const first = sanitizeInline(telemetry.consoleErrors[0].message);
    return first.length > 90 ? `${first.slice(0, 87)}...` : first;
  }
  if (telemetry.networkErrors[0]) {
    const n = telemetry.networkErrors[0];
    return `${n.method} ${n.status} on ${sanitizeInline(n.url).slice(0, 60)}`;
  }
  if (telemetry.targetElement?.selector) {
    return `UI Issue on ${sanitizeInline(telemetry.targetElement.selector)}`;
  }
  return `Browser Capture ${id}`;
}

export function compileBugMd(
  meta: CaptureMetadata,
  rawTelemetry: CaptureTelemetry,
  options: BugMdCompileOptions = {}
): BugMdCompileResult {
  const maxChars = Math.max(400, options.maxChars ?? 4000);
  const extraRules = options.extraRedactorRules ?? [];
  const { telemetry, redactedCount: telRedacted } = redactTelemetry(rawTelemetry, extraRules, {
    sensitiveHeaders: options.sensitiveHeaders,
    sensitiveQueryParams: options.sensitiveQueryParams
  });

  // Also redact user-provided title and notes!
  const cleanTitleRes = meta.title ? redactText(meta.title, extraRules) : undefined;
  const cleanNotesRes = meta.notes ? redactText(meta.notes, extraRules) : undefined;
  const totalRedacted =
    (options.priorRedactedCount ?? 0) +
    telRedacted +
    (cleanTitleRes?.count ?? 0) +
    (cleanNotesRes?.count ?? 0);

  const truncatedSections: string[] = [];
  const rawTelemetryPath = meta.assets?.rawTelemetry || './telemetry.json';
  const title = deriveTitle(cleanTitleRes?.text, telemetry, meta.id);

  const frontmatterLines = [
    '---',
    `schema: ${BUG_MD_SCHEMA_VERSION}`,
    `id: ${meta.id}`,
    `mode: ${meta.mode}`,
    `captured_at: ${yamlQuote(meta.capturedAt)}`,
    `url: ${yamlQuote(telemetry.url)}`,
    `viewport: ${telemetry.viewport.width}x${telemetry.viewport.height}`,
    ...(meta.browser || telemetry.browser ? [`browser: ${yamlQuote(meta.browser ?? telemetry.browser ?? '')}`] : []),
    `redacted_secrets: ${totalRedacted}`,
    'assets:',
    ...(meta.assets?.annotatedScreenshot
      ? [`  annotated_screenshot: ${yamlQuote(meta.assets.annotatedScreenshot)}`]
      : []),
    ...(meta.assets?.recording ? [`  recording: ${yamlQuote(meta.assets.recording)}`] : []),
    `  raw_telemetry: ${yamlQuote(rawTelemetryPath)}`,
    '---'
  ];

  const notesLine = cleanNotesRes?.text
    ? `> **Notes:** ${sanitizeInline(cleanNotesRes.text).slice(0, 280)}`
    : null;

  const envLines = [
    `# Bug Report: ${title}`,
    '',
    ...(notesLine ? [notesLine, ''] : []),
    '## Environment & Trigger',
    `- **URL:** \`${sanitizeInline(telemetry.url)}\``,
    ...(telemetry.targetElement
      ? [
          `- **Target Element:** \`${sanitizeInline(telemetry.targetElement.selector)}\`${
            telemetry.targetElement.componentPath.length > 0
              ? ` (\`${telemetry.targetElement.componentPath.map(sanitizeInline).join(' > ')}\`)`
              : ''
          }`
        ]
      : []),
    `- **Viewport:** \`${telemetry.viewport.width}x${telemetry.viewport.height}\` (DPR \`${telemetry.viewport.dpr}\`)`,
    ...(telemetry.ringBufferActive === false
      ? [
          '- **Telemetry Notice:** Background console/network ring buffer was inactive on this external origin. Enable this site in the ReproTape popup for full retroactive logs.'
        ]
      : [])
  ];

  const headerSection = `${frontmatterLines.join('\n')}\n\n${envLines.join('\n')}`;
  const sections: Array<{ name: string; content: string }> = [];

  // 1. Console & Runtime Errors
  if (options.includeConsole !== false) {
    const excluded = new Set(options.excludedConsoleIndices ?? []);
    const filtered = telemetry.consoleErrors.filter((_, idx) => !excluded.has(idx));
    const deduped = dedupeConsoleErrors(filtered);
    if (deduped.length > 0) {
      const top = deduped.slice(0, 5);
      const lines = [`## Console & Runtime Errors (${filtered.length})`];
      top.forEach((err, i) => {
        const msg = sanitizeInline(err.message);
        const clippedMsg = msg.length > 180 ? `${msg.slice(0, 177)}...` : msg;
        const suffix = err.occurrences > 1 ? ` **(x${err.occurrences})**` : '';
        lines.push(`${i + 1}. \`[${formatTs(err.timestampMs)}]\` \`${clippedMsg}\`${suffix}`);
        for (const frame of topStackLines(err.stack, 2)) {
          lines.push(`   - \`${frame}\``);
        }
      });
      if (deduped.length > 5) {
        truncatedSections.push('consoleErrors');
        lines.push(`_(+${deduped.length - 5} more unique errors in ${rawTelemetryPath})_`);
      }
      sections.push({ name: 'consoleErrors', content: lines.join('\n') });
    }
  }

  // 2. Failed Network Requests
  if (options.includeNetwork !== false) {
    const excluded = new Set(options.excludedNetworkIndices ?? []);
    const filtered = telemetry.networkErrors.filter((_, idx) => !excluded.has(idx));
    if (filtered.length > 0) {
      const top = filtered.slice(0, 5);
      const lines = [`## Failed Network Requests (${filtered.length})`];
      top.forEach((req, i) => {
        const dur = req.durationMs !== undefined ? ` (${Math.round(req.durationMs)}ms)` : '';
        lines.push(
          `${i + 1}. \`[${formatTs(req.timestampMs)}]\` \`${sanitizeInline(req.method)} ${sanitizeInline(req.url)}\` -> **${req.status} ${sanitizeInline(req.statusText)}**${dur}`
        );
        if (req.responseBody) {
          const body = sanitizeInline(req.responseBody);
          const clipped = body.length > 260 ? `${body.slice(0, 257)}...` : body;
          lines.push(`   - Response: \`${clipped}\``);
        }
      });
      if (filtered.length > 5) {
        truncatedSections.push('networkErrors');
        lines.push(`_(+${filtered.length - 5} more failed requests in ${rawTelemetryPath})_`);
      }
      sections.push({ name: 'networkErrors', content: lines.join('\n') });
    }
  }

  // 3. Target DOM & Computed Styles
  if (options.includeDom !== false && telemetry.targetElement) {
    const prunedHtml = pruneDomHtml(telemetry.targetElement.outerHTML, 900).replace(/```/g, "'''");
    const styleEntries = Object.entries(telemetry.targetElement.computedStyles ?? {})
      .slice(0, 10)
      .map(([k, v]) => `${sanitizeInline(k)}: ${sanitizeInline(v)}`)
      .join('; ');
    const lines = [
      '## Target DOM & Computed Styles',
      '```html',
      prunedHtml,
      '```',
      ...(styleEntries ? [`- **Styles:** \`${styleEntries}\``] : [])
    ];
    if (telemetry.targetElement.outerHTML.length > prunedHtml.length) {
      truncatedSections.push('targetElement');
    }
    sections.push({ name: 'targetElement', content: lines.join('\n') });
  }

  // 4. Reproduction Steps
  if (options.includeSteps !== false && telemetry.actions.length > 0) {
    const slice = telemetry.actions.slice(-12);
    const omitted = telemetry.actions.length - slice.length;
    const lines = [`## Reproduction Steps (${telemetry.actions.length} actions)`];
    if (omitted > 0) {
      truncatedSections.push('actions');
      lines.push(`_(${omitted} earlier actions omitted — see ${rawTelemetryPath})_`);
    }
    slice.forEach((act, i) => {
      const target = sanitizeInline(act.url ?? act.selector ?? '');
      const label = act.label ? ` "${sanitizeInline(act.label).slice(0, 50)}"` : '';
      const coords =
        act.x !== undefined && act.y !== undefined ? ` @(${Math.round(act.x)},${Math.round(act.y)})` : '';
      lines.push(`${i + 1}. \`[${formatTs(act.timestampMs)}]\` **${act.type}** \`${target}\`${label}${coords}`);
    });
    sections.push({ name: 'actions', content: lines.join('\n') });
  }

  // Reserve 1 char for trailing '\n' so final markdown.length is STRICTLY <= maxChars
  const contentLimit = maxChars - 1;
  const overflowNote = `\n\n_(Output trimmed to fit ${maxChars}-char token budget; full details in ${rawTelemetryPath})_`;
  let assembled = headerSection;
  let wasBudgetTrimmed = false;

  for (const sec of sections) {
    const candidate = `${assembled}\n\n${sec.content}`;
    if (candidate.length <= contentLimit) {
      assembled = candidate;
    } else {
      wasBudgetTrimmed = true;
      truncatedSections.push(sec.name);
      const remaining = contentLimit - assembled.length - overflowNote.length - 2;
      if (remaining > 180 && !sec.content.includes('```')) {
        const lines = sec.content.split('\n');
        let partial = '';
        for (const line of lines) {
          const next = partial ? `${partial}\n${line}` : line;
          if (next.length > remaining) break;
          partial = next;
        }
        if (partial.includes('\n')) {
          assembled = `${assembled}\n\n${partial}`;
        }
      }
      break;
    }
  }

  // Guarantee overflowNote is ALWAYS appended when budget-trimmed by dropping trailing body lines if needed
  if (wasBudgetTrimmed) {
    const frontmatterEnd = assembled.indexOf('\n---\n');
    const safeFloor = frontmatterEnd >= 0 ? frontmatterEnd + 5 : 0;
    while (assembled.length + overflowNote.length > contentLimit) {
      const lastNewline = assembled.lastIndexOf('\n');
      if (lastNewline <= safeFloor) break;
      const candidate = assembled.slice(0, lastNewline);
      // Never leave an unclosed code fence when trimming trailing lines
      const fenceCount = (candidate.match(/```/g) ?? []).length;
      if (fenceCount % 2 !== 0) {
        const openFenceIdx = candidate.lastIndexOf('\n```');
        if (openFenceIdx > safeFloor) {
          assembled = candidate.slice(0, openFenceIdx);
          continue;
        }
      }
      assembled = candidate;
    }
    if (assembled.length + overflowNote.length <= contentLimit) {
      assembled += overflowNote;
    }
  }

  const markdown = `${assembled.trimEnd()}\n`;
  return {
    markdown,
    charCount: markdown.length,
    estimatedTokens: Math.ceil(markdown.length / 4),
    redactedSecrets: totalRedacted,
    truncatedSections: Array.from(new Set(truncatedSections))
  };
}
