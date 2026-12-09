#!/usr/bin/env node
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CAPTURE_ID_REGEX } from '@reprotape/core';
import { runExporter } from './exporters/index.js';
import { startMcpServer } from './mcp.js';
import { createCompanionServer } from './server.js';
import { CaptureStorage } from './storage.js';
import { detectFfmpeg } from './transcode.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Safely launches the default browser WITHOUT invoking cmd.exe on Windows
 * (prevents & query-string splitting and shell metacharacter injection!).
 */
function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], () => {});
    } else if (process.platform === 'darwin') {
      execFile('open', [url], () => {});
    } else {
      execFile('xdg-open', [url], () => {});
    }
  } catch {
    // Non-fatal in headless environments
  }
}

function resolveBundledExtensionDir(): string {
  const candidates = [
    path.resolve(__dirname, 'extension'),
    path.resolve(__dirname, '..', 'dist', 'extension'),
    path.resolve(__dirname, '..', '..', 'extension', 'dist')
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'manifest.json'))) return dir;
  }
  return candidates[0]!;
}

function resolveSkillTemplatePath(): string | null {
  const candidates = [
    path.resolve(__dirname, 'skills', 'SKILL.md'),
    path.resolve(__dirname, '..', 'dist', 'skills', 'SKILL.md'),
    path.resolve(__dirname, '..', '..', '..', 'skills', 'reprotape', 'SKILL.md')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function parsePortFlag(raw: string | undefined): number {
  if (raw === undefined) return 4747;
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid --port value "${raw}" (must be an integer between 1024 and 65535)`);
  }
  const n = Number.parseInt(raw, 10);
  if (n < 1024 || n > 65535) {
    throw new Error(`Port ${n} out of allowed user range (1024..65535)`);
  }
  return n;
}

function printHelp(): void {
  console.log(`
ReproTape v1.0 — Record a browser bug or demo once -> AI-ready BUG.md + Auto-Zoom PR video

Usage:
  reprotape [start] [options]       Start local loopback companion & open Studio
  reprotape init [options]          Init .reprotape/ and install SKILL.md for AI agents
  reprotape list                    List captured bundles in .reprotape/
  reprotape open <REPRO-ID>         Start companion and open capture in Studio
  reprotape export <ID> --to <fmt>  Export capture (markdown | clipboard | github-issue | pr-comment)
  reprotape clean                   Remove all captures in .reprotape/
  reprotape mcp                     Run optional stdio MCP server (3 tools)

Options:
  --port <4747>                     Loopback port (127.0.0.1 only, 1024..65535)
  --dir <.reprotape>                Custom capture directory
  --no-open                         Do not open browser automatically
  --rotate-token                    Rotate persistent pairing token
  --track                           (init) Do not add .reprotape/ to .gitignore
  --claude / --cursor / --agents-md (init) Also wire SKILL.md / AGENTS.md pointers
  --dry-run                         (export) Print output without invoking external commands
`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0] && !args[0].startsWith('-') ? args[0] : 'start';

  if (args.includes('-h') || args.includes('--help') || cmd === 'help') {
    printHelp();
    return;
  }

  const cwd = process.cwd();
  const dirOverride = getFlagValue(args, '--dir');
  const port = parsePortFlag(getFlagValue(args, '--port'));
  const noOpen = args.includes('--no-open');
  const rotateToken = args.includes('--rotate-token');

  if (cmd === 'mcp') {
    startMcpServer(cwd, dirOverride);
    return;
  }

  if (cmd === 'init') {
    const storage = new CaptureStorage(cwd, dirOverride);
    fs.mkdirSync(storage.baseDir, { recursive: true });

    if (!args.includes('--track')) {
      const gitignorePath = path.join(cwd, '.gitignore');
      const relDir = `${path.relative(cwd, storage.baseDir).replace(/\\/g, '/')}/`;
      const existing = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
      if (!existing.split(/\r?\n/).some((line) => line.trim() === relDir || line.trim() === '.reprotape/')) {
        const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
        fs.writeFileSync(gitignorePath, `${existing}${prefix}${relDir}\n`, 'utf8');
      }
    }

    const skillSrc = resolveSkillTemplatePath();
    const skillTargets = [path.join(cwd, '.agents', 'skills', 'reprotape', 'SKILL.md')];
    if (args.includes('--claude')) {
      skillTargets.push(path.join(cwd, '.claude', 'skills', 'reprotape', 'SKILL.md'));
    }
    if (args.includes('--cursor')) {
      skillTargets.push(path.join(cwd, '.cursor', 'rules', 'reprotape.mdc'));
    }

    if (skillSrc) {
      const skillContent = fs.readFileSync(skillSrc, 'utf8');
      for (const target of skillTargets) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, skillContent, 'utf8');
      }
    }

    if (args.includes('--agents-md')) {
      const agentsMdPath = path.join(cwd, 'AGENTS.md');
      const pointerBlock =
        '\n## ReproTape Bug Bundles\n- When asked to fix a `.reprotape/REPRO-NNN/BUG.md` bundle, follow `.agents/skills/reprotape/SKILL.md`: read `BUG.md` first (token-budgeted & redacted) and only inspect `./telemetry.json` if truncated.\n';
      const existing = fs.existsSync(agentsMdPath) ? fs.readFileSync(agentsMdPath, 'utf8') : '# AGENTS.md\n';
      if (!existing.includes('ReproTape Bug Bundles')) {
        fs.writeFileSync(agentsMdPath, `${existing.trimEnd()}\n${pointerBlock}`, 'utf8');
      }
    }

    console.log('\nReproTape initialized!');
    console.log(`  Capture directory : ${storage.baseDir}`);
    for (const t of skillTargets) {
      console.log(`  Agent Skill       : ${t}`);
    }
    console.log(`  Chrome Extension  : ${resolveBundledExtensionDir()}`);
    console.log('\nNext step: Run `npx reprotape` and load the Chrome Extension folder above (chrome://extensions -> Load unpacked).\n');
    return;
  }

  if (cmd === 'list') {
    const storage = new CaptureStorage(cwd, dirOverride);
    const items = storage.listCaptures();
    if (items.length === 0) {
      console.log('No captures found in .reprotape/. Run `npx reprotape` and snap or record a tab!');
      return;
    }
    for (const item of items) {
      console.log(
        `${item.id}  [${item.mode.toUpperCase()}]  ${item.consoleErrors} err / ${item.networkErrors} net  (${item.redactedSecrets} redacted)  ${item.title}`
      );
    }
    return;
  }

  if (cmd === 'clean') {
    const storage = new CaptureStorage(cwd, dirOverride);
    const items = storage.listCaptures();
    for (const item of items) {
      storage.deleteCapture(item.id);
    }
    console.log(`Cleaned ${items.length} capture(s) from ${storage.baseDir}.`);
    return;
  }

  if (cmd === 'export') {
    const id = args[1];
    const format = getFlagValue(args, '--to') ?? 'markdown';
    if (!id || !CAPTURE_ID_REGEX.test(id)) {
      console.error('Usage: reprotape export <REPRO-001> --to <markdown|clipboard|github-issue|pr-comment>');
      process.exitCode = 1;
      return;
    }
    const storage = new CaptureStorage(cwd, dirOverride);
    const bundle = storage.readCapture(id);
    if (!bundle) {
      console.error(`Capture not found: ${id}`);
      process.exitCode = 1;
      return;
    }
    const captureDir = storage.getCaptureDir(id);
    const result = await runExporter(format, bundle, {
      captureDir,
      exportedMediaPath: getFlagValue(args, '--media'),
      repo: getFlagValue(args, '--repo'),
      dryRun: args.includes('--dry-run')
    });
    console.log(result.content);
    if (result.createdUrl) console.error(`\nCreated: ${result.createdUrl}`);
    else if (result.commandHint) console.error(`\nCLI Hint: ${result.commandHint}`);
    return;
  }

  if (cmd === 'start' || cmd === 'open') {
    const targetId = cmd === 'open' ? args[1] : undefined;
    if (cmd === 'open' && (!targetId || !CAPTURE_ID_REGEX.test(targetId))) {
      console.error('Usage: reprotape open <REPRO-001>');
      process.exitCode = 1;
      return;
    }

    let inst;
    try {
      inst = await createCompanionServer({
        port,
        cwd,
        captureDir: dirOverride,
        rotateToken
      });
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'EADDRINUSE') {
        console.error(
          `Port ${port} is already in use on 127.0.0.1. Stop the existing ReproTape process or run with \`--port ${port + 1}\`.`
        );
        process.exitCode = 1;
        return;
      }
      throw err;
    }

    const ffmpeg = await detectFfmpeg();
    const extDir = resolveBundledExtensionDir();
    const authUrl = targetId
      ? `${inst.url}/auth?token=${inst.token}&next=${encodeURIComponent(`/capture/${targetId}`)}`
      : `${inst.url}/auth?token=${inst.token}`;

    console.log('\n╔══════════════════════════════════════════════════════════════╗');
    console.log('║               ReproTape Local Companion v1.0                 ║');
    console.log('╚══════════════════════════════════════════════════════════════╝');
    console.log(`  Studio UI        : ${inst.url}`);
    console.log(`  Pairing Token    : ${inst.token}`);
    console.log(`  Captures Folder  : ${inst.storage.baseDir}`);
    console.log(`  Chrome Extension : ${extDir}`);
    console.log(`  FFmpeg Export    : ${ffmpeg.available ? 'READY (MP4 + 2-pass GIF)' : `Not found (${ffmpeg.installHint})`}`);
    console.log('\nPress Ctrl+C to stop.\n');

    if (!noOpen) {
      openBrowser(authUrl);
    }

    const shutdown = async () => {
      await inst.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
