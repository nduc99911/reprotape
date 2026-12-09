import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAPTURE_ID_REGEX,
  CaptureModeSchema,
  CaptureTelemetrySchema,
  type CaptureTelemetry
} from '@reprotape/core';
import {
  SESSION_COOKIE_NAME,
  hasValidSessionCookie,
  isAllowedWriteOrigin,
  isAuthorizedRequest,
  isExtensionOrigin,
  isStudioOrigin,
  loadOrCreateToken,
  timingSafeTokenEqual
} from './auth.js';
import { CaptureStorage } from './storage.js';
import { detectFfmpeg, transcodeVideo } from './transcode.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const MAX_UPLOAD_BYTES = 150 * 1024 * 1024; // 150 MB
const SAFE_AUTH_NEXT_REGEX = /^\/(?:$|capture\/REPRO-\d{3,6}$)/;

export interface ServerOptions {
  port?: number;
  cwd?: string;
  captureDir?: string;
  homeDir?: string;
  rotateToken?: boolean;
  studioDir?: string;
}

export interface CompanionServerInstance {
  server: http.Server;
  url: string;
  port: number;
  token: string;
  storage: CaptureStorage;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.gif': 'image/gif',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2'
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function safeDecodeURIComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function isContainedInDir(candidate: string, rootDir: string): boolean {
  const normCandidate = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const normRoot = process.platform === 'win32' ? rootDir.toLowerCase() : rootDir;
  return normCandidate === normRoot || normCandidate.startsWith(normRoot + path.sep);
}

function streamFileWithRange(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  filePath: string,
  contentType: string
): void {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const rangeHeader = req.headers.range;

  if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
    const [startStr, endStr] = rangeHeader.slice('bytes='.length).split('-');
    const start = startStr ? Number.parseInt(startStr, 10) : 0;
    const end = endStr ? Number.parseInt(endStr, 10) : total - 1;

    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end >= total ||
      start > end
    ) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Cache-Control': 'no-store'
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Length': total,
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
}

async function readBodyBuffer(req: http.IncomingMessage, maxBytes = MAX_UPLOAD_BYTES): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function resolveStudioDir(override?: string): string | null {
  const candidates = [
    override,
    path.resolve(__dirname, 'studio'),
    path.resolve(__dirname, '..', 'dist', 'studio'),
    path.resolve(__dirname, '..', '..', 'studio', 'dist')
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return path.resolve(dir);
    }
  }
  return null;
}

export async function createCompanionServer(
  options: ServerOptions = {}
): Promise<CompanionServerInstance> {
  const storage = new CaptureStorage(options.cwd ?? process.cwd(), options.captureDir);
  const token = loadOrCreateToken(options.homeDir, options.rotateToken);
  const studioDir = resolveStudioDir(options.studioDir);
  let boundPort = options.port ?? 4747;

  const server = http.createServer(async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      const rawUrl = req.url ?? '/';
      const parsedUrl = new URL(rawUrl, `http://127.0.0.1:${boundPort}`);
      const pathname = parsedUrl.pathname;
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;

      // Strict CORS: NEVER emit Access-Control-Allow-Credentials: true for extension origins!
      // Extensions authenticate exclusively via X-ReproTape-Token; Studio is same-origin 127.0.0.1:<port>.
      if (origin) {
        if (isStudioOrigin(origin, boundPort)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-ReproTape-Token');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        } else if (isExtensionOrigin(origin)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-ReproTape-Token');
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
        }
      }

      if (method === 'OPTIONS') {
        if (origin && !isAllowedWriteOrigin(origin, boundPort)) {
          sendJson(res, 403, { error: 'Forbidden origin' });
          return;
        }
        res.writeHead(204);
        res.end();
        return;
      }

      // One-time Studio authentication redirect: strict safe `next` validation prevents open redirects (/\evil.com)
      if (method === 'GET' && pathname === '/auth') {
        const queryToken = parsedUrl.searchParams.get('token') ?? undefined;
        if (!timingSafeTokenEqual(queryToken, token)) {
          sendJson(res, 401, { error: 'Invalid pairing token' });
          return;
        }
        const redirectTarget = parsedUrl.searchParams.get('next');
        const safeNext =
          redirectTarget && SAFE_AUTH_NEXT_REGEX.test(redirectTarget) ? redirectTarget : '/';
        res.writeHead(302, {
          'Set-Cookie': `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/`,
          Location: safeNext
        });
        res.end();
        return;
      }

      // All /api/* endpoints strictly require authentication (both GET and mutations)
      if (pathname.startsWith('/api/')) {
        if (!isAuthorizedRequest(req.headers, token, boundPort)) {
          sendJson(res, 401, { error: 'Unauthorized: valid X-ReproTape-Token or Studio session required' });
          return;
        }

        if (method !== 'GET' && !isAllowedWriteOrigin(origin, boundPort)) {
          sendJson(res, 403, { error: 'Forbidden: cross-origin write rejected' });
          return;
        }

        // GET /api/health
        if (method === 'GET' && pathname === '/api/health') {
          const ffmpeg = await detectFfmpeg();
          sendJson(res, 200, {
            ok: true,
            version: '1.0.0',
            captureDir: storage.baseDir,
            ffmpeg
          });
          return;
        }

        // GET /api/token — STRICTLY same-origin Studio session only (never exposed cross-origin!)
        if (method === 'GET' && pathname === '/api/token') {
          if (origin && !isStudioOrigin(origin, boundPort)) {
            sendJson(res, 403, { error: 'Forbidden: /api/token is restricted to same-origin Studio' });
            return;
          }
          if (!hasValidSessionCookie(req.headers, token)) {
            sendJson(res, 403, { error: 'Forbidden: /api/token requires Studio session cookie' });
            return;
          }
          sendJson(res, 200, { token, port: boundPort });
          return;
        }

        // GET /api/themes
        if (method === 'GET' && pathname === '/api/themes') {
          sendJson(res, 200, { themes: storage.loadThemes() });
          return;
        }

        // GET /api/captures
        if (method === 'GET' && pathname === '/api/captures') {
          sendJson(res, 200, { captures: storage.listCaptures() });
          return;
        }

        // POST /api/captures (multipart/form-data OR application/json)
        if (method === 'POST' && pathname === '/api/captures') {
          const bodyBuf = await readBodyBuffer(req);
          const contentType = req.headers['content-type'] ?? '';

          let mode: 'snap' | 'reel' = 'snap';
          let title: string | undefined;
          let notes: string | undefined;
          let browser: string | undefined;
          let telemetry: CaptureTelemetry;
          let screenshotPng: Buffer | undefined;
          let recordingWebm: Buffer | undefined;

          if (contentType.includes('multipart/form-data')) {
            const responseShim = new Response(new Uint8Array(bodyBuf), {
              headers: { 'content-type': contentType }
            });
            const form = await responseShim.formData();
            const rawTel = form.get('telemetry');
            if (typeof rawTel !== 'string') {
              sendJson(res, 400, { error: 'Missing telemetry JSON field' });
              return;
            }
            telemetry = CaptureTelemetrySchema.parse(JSON.parse(rawTel));
            const rawMode = form.get('mode');
            if (typeof rawMode === 'string') mode = CaptureModeSchema.parse(rawMode);
            const rawTitle = form.get('title');
            if (typeof rawTitle === 'string' && rawTitle.trim()) title = rawTitle.trim();
            const rawNotes = form.get('notes');
            if (typeof rawNotes === 'string' && rawNotes.trim()) notes = rawNotes.trim();
            const rawBrowser = form.get('browser');
            if (typeof rawBrowser === 'string' && rawBrowser.trim()) browser = rawBrowser.trim();

            const shotField = form.get('screenshot');
            if (shotField instanceof Blob && shotField.size > 0) {
              screenshotPng = Buffer.from(await shotField.arrayBuffer());
            }
            const recField = form.get('recording');
            if (recField instanceof Blob && recField.size > 0) {
              recordingWebm = Buffer.from(await recField.arrayBuffer());
            }
          } else {
            const json = JSON.parse(bodyBuf.toString('utf8')) as {
              mode?: string;
              title?: string;
              notes?: string;
              browser?: string;
              telemetry: unknown;
              screenshotBase64?: string;
              recordingBase64?: string;
            };
            telemetry = CaptureTelemetrySchema.parse(json.telemetry);
            if (json.mode) mode = CaptureModeSchema.parse(json.mode);
            title = json.title;
            notes = json.notes;
            browser = json.browser;
            if (json.screenshotBase64) screenshotPng = Buffer.from(json.screenshotBase64, 'base64');
            if (json.recordingBase64) recordingWebm = Buffer.from(json.recordingBase64, 'base64');
          }

          const saved = storage.saveCapture({
            mode,
            title,
            notes,
            browser,
            telemetry,
            screenshotPng,
            recordingWebm
          });

          sendJson(res, 201, {
            id: saved.metadata.id,
            studioUrl: `http://127.0.0.1:${boundPort}/capture/${saved.metadata.id}`,
            metadata: saved.metadata,
            bugMd: saved.bugMd,
            redactedSecrets: saved.redactedSecrets
          });
          return;
        }

        // POST /api/transcode (WebM -> H.264 MP4 or 2-pass GIF via local FFmpeg)
        if (method === 'POST' && pathname === '/api/transcode') {
          const formatParam = parsedUrl.searchParams.get('format') ?? 'mp4';
          if (formatParam !== 'mp4' && formatParam !== 'gif') {
            sendJson(res, 400, { error: 'Unsupported transcode format (expected mp4 or gif)' });
            return;
          }
          const captureIdParam = parsedUrl.searchParams.get('captureId');
          if (captureIdParam && !CAPTURE_ID_REGEX.test(captureIdParam)) {
            sendJson(res, 400, { error: 'Invalid captureId format' });
            return;
          }

          const probe = await detectFfmpeg();
          if (!probe.available) {
            sendJson(res, 422, {
              error: 'FFmpeg is not installed on PATH',
              installHint: probe.installHint
            });
            return;
          }

          const webmBuf = await readBodyBuffer(req);
          if (webmBuf.length === 0) {
            sendJson(res, 400, { error: 'Empty video payload' });
            return;
          }

          const uid = crypto.randomUUID();
          const tmpIn = path.join(os.tmpdir(), `reprotape-in-${uid}.webm`);
          const tmpOut = path.join(os.tmpdir(), `reprotape-out-${uid}.${formatParam}`);
          try {
            fs.writeFileSync(tmpIn, webmBuf);
            await transcodeVideo(tmpIn, tmpOut, formatParam);
            const outBuf = fs.readFileSync(tmpOut);

            if (captureIdParam) {
              try {
                const captureDir = storage.getCaptureDir(captureIdParam);
                if (fs.existsSync(captureDir)) {
                  const dest = path.join(captureDir, `demo.${formatParam}`);
                  const destTmp = `${dest}.${crypto.randomUUID()}.tmp`;
                  fs.writeFileSync(destTmp, outBuf);
                  fs.renameSync(destTmp, dest);
                }
              } catch {
                // Non-fatal
              }
            }

            res.writeHead(200, {
              'Content-Type': formatParam === 'mp4' ? 'video/mp4' : 'image/gif',
              'Content-Length': outBuf.length,
              'Content-Disposition': `attachment; filename="reprotape-demo.${formatParam}"`
            });
            res.end(outBuf);
          } finally {
            fs.rmSync(tmpIn, { force: true });
            fs.rmSync(tmpOut, { force: true });
          }
          return;
        }

        // Capture item routes: /api/captures/:id, /api/captures/:id/bugmd, /api/captures/:id/assets/*
        if (pathname.startsWith('/api/captures/')) {
          const rest = pathname.slice('/api/captures/'.length);
          const slashIdx = rest.indexOf('/');
          const rawId = safeDecodeURIComponent(slashIdx === -1 ? rest : rest.slice(0, slashIdx));
          const subPath = slashIdx === -1 ? '' : rest.slice(slashIdx + 1);

          if (!rawId || !CAPTURE_ID_REGEX.test(rawId)) {
            sendJson(res, 400, { error: 'Invalid capture ID' });
            return;
          }

          if (method === 'GET' && subPath === '') {
            const bundle = storage.readCapture(rawId);
            if (!bundle) {
              sendJson(res, 404, { error: 'Capture not found' });
              return;
            }
            sendJson(res, 200, bundle);
            return;
          }

          if (method === 'PUT' && (subPath === '' || subPath === 'bugmd')) {
            const bodyBuf = await readBodyBuffer(req, 5 * 1024 * 1024);
            const patch = JSON.parse(bodyBuf.toString('utf8')) as {
              bugMd?: string;
              telemetry?: CaptureTelemetry;
              title?: string;
              notes?: string;
            };
            const updated = storage.updateCapture(rawId, patch);
            if (!updated) {
              sendJson(res, 404, { error: 'Capture not found' });
              return;
            }
            sendJson(res, 200, updated);
            return;
          }

          if (method === 'DELETE' && subPath === '') {
            const deleted = storage.deleteCapture(rawId);
            if (!deleted) {
              sendJson(res, 404, { error: 'Capture not found' });
              return;
            }
            sendJson(res, 200, { deleted: true, id: rawId });
            return;
          }

          if (method === 'GET' && subPath.startsWith('assets/')) {
            const assetSub = safeDecodeURIComponent(subPath.slice('assets/'.length));
            if (!assetSub) {
              sendJson(res, 400, { error: 'Malformed asset path encoding' });
              return;
            }
            try {
              const assetPath = storage.resolveAssetPath(rawId, assetSub);
              if (!fs.existsSync(assetPath)) {
                sendJson(res, 404, { error: 'Asset not found' });
                return;
              }
              const ext = path.extname(assetPath).toLowerCase();
              streamFileWithRange(req, res, assetPath, MIME_TYPES[ext] ?? 'application/octet-stream');
            } catch {
              sendJson(res, 400, { error: 'Invalid asset path' });
            }
            return;
          }
        }

        sendJson(res, 404, { error: 'API route not found' });
        return;
      }

      // Serve Studio SPA static assets with strict directory containment check
      if (studioDir) {
        const cleanPath = pathname === '/' ? '/index.html' : pathname;
        const candidate = path.resolve(studioDir, `.${cleanPath}`);
        const fileToServe =
          isContainedInDir(candidate, studioDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
            ? candidate
            : path.join(studioDir, 'index.html');
        const ext = path.extname(fileToServe).toLowerCase();
        const data = fs.readFileSync(fileToServe);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'Content-Length': data.length
        });
        res.end(data);
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><h1>ReproTape Companion Running</h1></body></html>');
    } catch (err: unknown) {
      const status =
        typeof err === 'object' && err !== null && 'statusCode' in err && typeof err.statusCode === 'number'
          ? err.statusCode
          : 500;
      const msg = err instanceof Error ? err.message : 'Internal server error';
      if (!res.headersSent) {
        sendJson(res, status, { error: msg });
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(boundPort, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        boundPort = addr.port;
      }
      resolve();
    });
  });

  return {
    server,
    url: `http://127.0.0.1:${boundPort}`,
    port: boundPort,
    token,
    storage,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}
