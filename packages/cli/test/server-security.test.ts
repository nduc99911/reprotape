import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createCompanionServer } from '../src/server.js';

describe('Loopback Companion Server Security & Multipart Ingestion', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  async function bootTempServer() {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'reprotape-sec-'));
    const repoDir = path.join(tmpRoot, 'repo');
    const homeDir = path.join(tmpRoot, 'home');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(homeDir, { recursive: true });

    const inst = await createCompanionServer({
      port: 0,
      cwd: repoDir,
      homeDir
    });
    cleanups.push(async () => {
      await inst.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });
    return { ...inst, repoDir, homeDir };
  }

  it('rejects unauthenticated GET and POST requests on /api/* with 401', async () => {
    const srv = await bootTempServer();
    const resGet = await fetch(`${srv.url}/api/captures`);
    expect(resGet.status).toBe(401);

    const resPost = await fetch(`${srv.url}/api/captures`, { method: 'POST' });
    expect(resPost.status).toBe(401);
  });

  it('authenticates Studio via /auth?token=... setting HttpOnly SameSite=Strict cookie and 302 redirecting to /', async () => {
    const srv = await bootTempServer();
    const authRes = await fetch(`${srv.url}/auth?token=${srv.token}`, { redirect: 'manual' });
    expect(authRes.status).toBe(302);
    expect(authRes.headers.get('location')).toBe('/');
    const setCookie = authRes.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');

    const cookiePair = setCookie.split(';')[0]!;
    const listRes = await fetch(`${srv.url}/api/captures`, {
      headers: { Cookie: cookiePair }
    });
    expect(listRes.status).toBe(200);
    const body = (await listRes.json()) as { captures: unknown[] };
    expect(Array.isArray(body.captures)).toBe(true);
  });

  it('rejects foreign Origin POSTs (CSRF) with 403 and path traversal capture IDs with 400', async () => {
    const srv = await bootTempServer();
    const evilPost = await fetch(`${srv.url}/api/captures`, {
      method: 'POST',
      headers: {
        'X-ReproTape-Token': srv.token,
        Origin: 'https://evil.example.com'
      }
    });
    expect(evilPost.status).toBe(403);

    const travRes = await fetch(`${srv.url}/api/captures/..%2F..%2Fetc`, {
      headers: { 'X-ReproTape-Token': srv.token }
    });
    expect(travRes.status).toBe(400);
  });

  it('ingests multipart capture from chrome-extension origin, runs Pass-2 redaction, and writes BUG.md atomically', async () => {
    const srv = await bootTempServer();
    const form = new FormData();
    const fakeStripe = ['sk', 'live', '51Nabcdefghijklmno1234567890'].join('_');
    form.set(
      'telemetry',
      JSON.stringify({
        url: 'http://localhost:3000/pay?token=leaked999',
        viewport: { width: 1280, height: 720, dpr: 1 },
        durationMs: 2000,
        consoleErrors: [{ timestampMs: 500, message: `Crash with ${fakeStripe}` }],
        networkErrors: [],
        actions: [{ timestampMs: 400, type: 'click', x: 300, y: 200, selector: 'button#buy' }]
      })
    );
    form.set('mode', 'snap');
    form.set('title', 'Checkout button crash');
    form.set('screenshot', new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])], { type: 'image/png' }), 'snap-annotated.png');

    const res = await fetch(`${srv.url}/api/captures`, {
      method: 'POST',
      headers: {
        'X-ReproTape-Token': srv.token,
        Origin: 'chrome-extension://abcdefghijklmnop'
      },
      body: form
    });
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: string; bugMd: string; redactedSecrets: number };
    expect(created.id).toBe('REPRO-001');
    expect(created.bugMd).not.toContain('leaked999');
    expect(created.bugMd).not.toContain(fakeStripe.slice(0, 11));
    expect(created.redactedSecrets).toBeGreaterThanOrEqual(2);

    const bugMdPath = path.join(srv.repoDir, '.reprotape', 'REPRO-001', 'BUG.md');
    expect(fs.existsSync(bugMdPath)).toBe(true);
    const onDisk = fs.readFileSync(bugMdPath, 'utf8');
    expect(onDisk).toContain('id: REPRO-001');
    expect(onDisk).not.toContain(fakeStripe.slice(0, 11));
    expect(onDisk).toMatch(/redacted_secrets:\s*[2-9]/);
  });

  it('blocks cross-origin cookie auth, /auth open redirects, extension credentials CORS, and supports HTTP Range 206', async () => {
    const srv = await bootTempServer();

    // Open redirect attempt via backslash /\evil.com must fall back to /
    const redir = await fetch(`${srv.url}/auth?token=${srv.token}&next=/\\evil.com`, { redirect: 'manual' });
    expect(redir.status).toBe(302);
    expect(redir.headers.get('location')).toBe('/');
    const cookiePair = (redir.headers.get('set-cookie') ?? '').split(';')[0]!;

    // Cross-origin cookie auth from extension origin must be rejected (401) & never receive Allow-Credentials: true
    const extCookieAttempt = await fetch(`${srv.url}/api/token`, {
      headers: {
        Cookie: cookiePair,
        Origin: 'chrome-extension://otherextensionid'
      }
    });
    expect(extCookieAttempt.status).toBe(401);
    expect(extCookieAttempt.headers.get('access-control-allow-credentials')).toBeNull();

    // Create a capture with video bytes and verify HTTP Range 206 Partial Content seeking
    const form = new FormData();
    form.set(
      'telemetry',
      JSON.stringify({
        url: 'http://localhost:3000',
        viewport: { width: 1280, height: 720, dpr: 1 },
        durationMs: 1000,
        consoleErrors: [],
        networkErrors: [],
        actions: []
      })
    );
    form.set('mode', 'reel');
    form.set('recording', new Blob([new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])], { type: 'video/webm' }), 'recording.webm');
    const up = await fetch(`${srv.url}/api/captures`, {
      method: 'POST',
      headers: { 'X-ReproTape-Token': srv.token, Origin: 'chrome-extension://reprotapeid' },
      body: form
    });
    expect(up.status).toBe(201);

    const rangeRes = await fetch(`${srv.url}/api/captures/REPRO-001/assets/recording.webm`, {
      headers: { Cookie: cookiePair, Range: 'bytes=2-5' }
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('content-range')).toBe('bytes 2-5/10');
    const slice = new Uint8Array(await rangeRes.arrayBuffer());
    expect(Array.from(slice)).toEqual([2, 3, 4, 5]);

    // PUT update must also run Pass-2 redaction on bugMd!
    const fakePutKey = ['sk', 'live', '51Nabcdefghijklmno1234567890'].join('_');
    const putRes = await fetch(`${srv.url}/api/captures/REPRO-001/bugmd`, {
      method: 'PUT',
      headers: { Cookie: cookiePair, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bugMd: `Edited note with ${fakePutKey}` })
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as { bugMd: string };
    expect(updated.bugMd).not.toContain(fakePutKey.slice(0, 11));
    expect(updated.bugMd).toContain('[REDACTED:STRIPE_KEY]');
  });
});
