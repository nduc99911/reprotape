import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const FFMPEG_MAX_BUFFER = 10 * 1024 * 1024; // 10 MB prevents long-clip stderr overflow

export interface FfmpegProbeResult {
  available: boolean;
  version?: string;
  installHint: string;
}

export function getFfmpegInstallHint(platform = process.platform): string {
  if (platform === 'win32') return 'Install FFmpeg: winget install Gyan.FFmpeg';
  if (platform === 'darwin') return 'Install FFmpeg: brew install ffmpeg';
  return 'Install FFmpeg: sudo apt install ffmpeg (or your distro package manager)';
}

export async function detectFfmpeg(binary = 'ffmpeg'): Promise<FfmpegProbeResult> {
  const installHint = getFfmpegInstallHint();
  try {
    const { stdout } = await execFileAsync(binary, ['-version'], {
      timeout: 5000,
      maxBuffer: FFMPEG_MAX_BUFFER
    });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim();
    return { available: true, version: firstLine, installHint };
  } catch {
    return { available: false, installHint };
  }
}

export function buildMp4Args(inPath: string, outPath: string): string[] {
  return [
    '-y',
    '-nostats',
    '-loglevel',
    'error',
    '-i',
    inPath,
    '-an',
    '-c:v',
    'libx264',
    '-preset',
    'fast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-vf',
    'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-movflags',
    '+faststart',
    outPath
  ];
}

export function buildGifPaletteArgs(inPath: string, palettePath: string, width = 1080, fps = 15): string[] {
  return [
    '-y',
    '-nostats',
    '-loglevel',
    'error',
    '-i',
    inPath,
    '-vf',
    `fps=${fps},scale=${width}:-1:flags=lanczos,palettegen=stats_mode=diff`,
    palettePath
  ];
}

export function buildGifRenderArgs(
  inPath: string,
  palettePath: string,
  outPath: string,
  width = 1080,
  fps = 15
): string[] {
  return [
    '-y',
    '-nostats',
    '-loglevel',
    'error',
    '-i',
    inPath,
    '-i',
    palettePath,
    '-lavfi',
    `fps=${fps},scale=${width}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3`,
    outPath
  ];
}

export async function transcodeVideo(
  inPath: string,
  outPath: string,
  format: 'mp4' | 'gif',
  binary = 'ffmpeg'
): Promise<{ outputPath: string; bytes: number }> {
  const probe = await detectFfmpeg(binary);
  if (!probe.available) {
    throw new Error(`FFmpeg not found on PATH. ${probe.installHint}`);
  }

  if (format === 'mp4') {
    await execFileAsync(binary, buildMp4Args(inPath, outPath), {
      timeout: 120_000,
      maxBuffer: FFMPEG_MAX_BUFFER
    });
  } else {
    const tmpPalette = path.join(os.tmpdir(), `reprotape-pal-${crypto.randomUUID()}.png`);
    try {
      await execFileAsync(binary, buildGifPaletteArgs(inPath, tmpPalette), {
        timeout: 120_000,
        maxBuffer: FFMPEG_MAX_BUFFER
      });
      await execFileAsync(binary, buildGifRenderArgs(inPath, tmpPalette, outPath), {
        timeout: 120_000,
        maxBuffer: FFMPEG_MAX_BUFFER
      });
    } finally {
      fs.rmSync(tmpPalette, { force: true });
    }
  }

  const stat = fs.statSync(outPath);
  return { outputPath: outPath, bytes: stat.size };
}
