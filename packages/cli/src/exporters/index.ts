import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CaptureBundle, ExportOptions, ExportResult, ExporterPlugin } from '@reprotape/core';

const execFileAsync = promisify(execFile);

function stripFrontmatter(md: string): string {
  return md.replace(/^---[\s\S]*?---\r?\n+/, '').trim();
}

function extractTitle(bundle: CaptureBundle): string {
  if (bundle.metadata.title?.trim()) return bundle.metadata.title.trim();
  const match = /^# Bug Report:\s*(.+)$/m.exec(bundle.bugMd);
  return match?.[1]?.trim() ?? `Bug Report ${bundle.metadata.id}`;
}

export const markdownExporter: ExporterPlugin = {
  name: 'markdown',
  description: 'Outputs clean BUG.md content ready to paste into AI coding agents.',
  async export(bundle) {
    return {
      format: 'markdown',
      content: bundle.bugMd
    };
  }
};

export const clipboardExporter: ExporterPlugin = {
  name: 'clipboard',
  description: 'Copies BUG.md directly to the OS clipboard (Windows/macOS/Linux).',
  async export(bundle, options) {
    if (!options.dryRun) {
      try {
        if (process.platform === 'win32') {
          await new Promise<void>((resolve, reject) => {
            const child = execFile('clip', [], (err) => (err ? reject(err) : resolve()));
            child.stdin?.end(bundle.bugMd, 'utf8');
          });
        } else if (process.platform === 'darwin') {
          await new Promise<void>((resolve, reject) => {
            const child = execFile('pbcopy', [], (err) => (err ? reject(err) : resolve()));
            child.stdin?.end(bundle.bugMd, 'utf8');
          });
        } else {
          await new Promise<void>((resolve, reject) => {
            const child = execFile('xclip', ['-selection', 'clipboard'], (err) =>
              err ? reject(err) : resolve()
            );
            child.stdin?.end(bundle.bugMd, 'utf8');
          });
        }
      } catch {
        // Return content even if headless clipboard utility is absent
      }
    }
    return {
      format: 'clipboard',
      content: bundle.bugMd
    };
  }
};

export const githubIssueExporter: ExporterPlugin = {
  name: 'github-issue',
  description: 'Formats a GitHub Issue body and optionally opens it via `gh issue create`.',
  async export(bundle, options) {
    const title = extractTitle(bundle);
    const bodyCore = stripFrontmatter(bundle.bugMd);
    const mediaNote = options.exportedMediaPath
      ? `\n\n> **Demo / Recording:** Drag-and-drop \`${options.exportedMediaPath}\` into this issue for inline playback.\n`
      : '';
    const content = `${bodyCore}${mediaNote}\n---\n_Generated with [ReproTape](https://github.com/nduc99911/reprotape) · \`${bundle.metadata.id}\` · ${bundle.redactedSecrets} secret(s) redacted._\n`;
    const commandHint = `gh issue create --title ${JSON.stringify(title)} --body-file ${JSON.stringify(path.join(options.captureDir, 'BUG.md'))}`;

    let createdUrl: string | undefined;
    if (!options.dryRun) {
      const tmpBody = path.join(os.tmpdir(), `reprotape-issue-${Date.now()}.md`);
      try {
        fs.writeFileSync(tmpBody, content, 'utf8');
        const args = ['issue', 'create', '--title', title, '--body-file', tmpBody];
        if (options.repo) args.push('--repo', options.repo);
        const { stdout } = await execFileAsync('gh', args, { timeout: 15_000 });
        createdUrl = stdout.trim();
      } catch {
        // gh CLI optional; fall back cleanly to printed Markdown + commandHint
      } finally {
        fs.rmSync(tmpBody, { force: true });
      }
    }

    return {
      format: 'github-issue',
      content,
      commandHint,
      ...(createdUrl ? { createdUrl } : {})
    };
  }
};

export const prCommentExporter: ExporterPlugin = {
  name: 'pr-comment',
  description: 'Formats a compact GitHub PR visual verification comment.',
  async export(bundle, options) {
    const title = extractTitle(bundle);
    const mediaLine = options.exportedMediaPath
      ? `- **Auto-Zoom Demo:** attach \`${options.exportedMediaPath}\` here`
      : '- **Bundle:** see `.reprotape/' + bundle.metadata.id + '/BUG.md`';

    const content = [
      `### ReproTape Verification — ${title}`,
      '',
      mediaLine,
      `- **URL:** \`${bundle.telemetry.url}\``,
      `- **Viewport:** \`${bundle.telemetry.viewport.width}x${bundle.telemetry.viewport.height}\``,
      `- **Errors Detected:** ${bundle.telemetry.consoleErrors.length} console · ${bundle.telemetry.networkErrors.length} network`,
      '',
      '<details>',
      '<summary>Full BUG.md Context</summary>',
      '',
      stripFrontmatter(bundle.bugMd),
      '</details>',
      ''
    ].join('\n');

    return {
      format: 'pr-comment',
      content
    };
  }
};

export const BUILTIN_EXPORTERS: Record<string, ExporterPlugin> = {
  markdown: markdownExporter,
  clipboard: clipboardExporter,
  'github-issue': githubIssueExporter,
  'pr-comment': prCommentExporter
};

export async function runExporter(
  name: string,
  bundle: CaptureBundle,
  options: ExportOptions
): Promise<ExportResult> {
  const exporter = BUILTIN_EXPORTERS[name];
  if (!exporter) {
    throw new Error(`Unknown exporter "${name}". Available: ${Object.keys(BUILTIN_EXPORTERS).join(', ')}`);
  }
  return exporter.export(bundle, options);
}
