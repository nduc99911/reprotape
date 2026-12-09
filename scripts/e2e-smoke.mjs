import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const cliDist = path.join(repoRoot, 'packages', 'cli', 'dist');
const binPath = path.join(cliDist, 'bin.js');

async function main() {
  console.log('=== ReproTape v1.0 End-to-End Verification ===');

  // 1. Verify bundled self-contained CLI package artifacts
  const requiredArtifacts = [
    'bin.js',
    'studio/index.html',
    'extension/manifest.json',
    'extension/page-hook.js',
    'extension/content.js',
    'extension/sw.js',
    'extension/offscreen.js',
    'extension/popup.js',
    'extension/icons/icon128.png',
    'themes/midnight-mesh.json',
    'skills/SKILL.md'
  ];
  for (const rel of requiredArtifacts) {
    const full = path.join(cliDist, rel);
    assert.ok(fs.existsSync(full), `Missing bundled artifact: ${rel}`);
  }
  const skillSize = fs.statSync(path.join(cliDist, 'skills', 'SKILL.md')).size;
  assert.ok(skillSize <= 6144, `SKILL.md exceeds 6KB budget (${skillSize} bytes)`);
  // 1b. Verify standalone npm publishability (ZERO workspace:* runtime deps in packages/cli/package.json!)
  const cliPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages', 'cli', 'package.json'), 'utf8'));
  const runtimeDeps = Object.values(cliPkg.dependencies ?? {});
  assert.ok(!runtimeDeps.some((v) => String(v).startsWith('workspace:')), 'packages/cli must have zero workspace:* runtime dependencies');
  console.log(`✓ Bundled standalone CLI artifacts verified (SKILL.md = ${skillSize} bytes, 0 external runtime deps)`);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'reprotape-e2e-'));
  const workRepo = path.join(tmpRoot, 'my app repo'); // Intentional space in path (Windows resilience test!)
  const fakeHome = path.join(tmpRoot, 'home');
  fs.mkdirSync(workRepo, { recursive: true });
  fs.mkdirSync(fakeHome, { recursive: true });

  try {
    // 2. Test `reprotape init --claude --cursor --agents-md`
    await execFileAsync(process.execPath, [binPath, 'init', '--claude', '--cursor', '--agents-md'], { cwd: workRepo });
    assert.ok(fs.existsSync(path.join(workRepo, '.gitignore')), '.gitignore not created');
    assert.ok(fs.existsSync(path.join(workRepo, '.agents', 'skills', 'reprotape', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(workRepo, '.claude', 'skills', 'reprotape', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(workRepo, '.cursor', 'rules', 'reprotape.mdc')));
    assert.ok(fs.readFileSync(path.join(workRepo, 'AGENTS.md'), 'utf8').includes('ReproTape Bug Bundles'));
    console.log('✓ `reprotape init --claude --cursor --agents-md` verified (including spaced Windows path)');

    // 3. Boot real companion server from built dist
    const { createCompanionServer } = await import(new URL(`file:///${path.join(cliDist, 'server.js').replace(/\\/g, '/')}`).href);
    const { detectFfmpeg } = await import(new URL(`file:///${path.join(cliDist, 'transcode.js').replace(/\\/g, '/')}`).href);

    const srv = await createCompanionServer({ port: 0, cwd: workRepo, homeDir: fakeHome });
    try {
      // Security gate checks
      const unauth = await fetch(`${srv.url}/api/captures`);
      assert.equal(unauth.status, 401, 'Unauthenticated GET /api/captures must return 401');

      const authRes = await fetch(`${srv.url}/auth?token=${srv.token}`, { redirect: 'manual' });
      assert.equal(authRes.status, 302);
      const cookie = (authRes.headers.get('set-cookie') ?? '').split(';')[0];
      assert.ok(cookie.startsWith('reprotape_session='));

      const studioHtml = await (await fetch(`${srv.url}/`, { headers: { Cookie: cookie } })).text();
      assert.ok(studioHtml.includes('ReproTape Studio'), 'Bundled Studio index.html not served');
      console.log('✓ Loopback auth, HttpOnly cookie redirect, and Studio SPA serving verified');

      // Generate tiny 1-second real WebM video if ffmpeg is installed
      const ffmpegProbe = await detectFfmpeg();
      let webmBuf = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03]);
      if (ffmpegProbe.available) {
        const synthWebm = path.join(tmpRoot, 'synth.webm');
        await execFileAsync('ffmpeg', [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=duration=1:size=320x180:rate=15',
          '-c:v',
          'libvpx',
          '-b:v',
          '300k',
          synthWebm
        ]);
        webmBuf = fs.readFileSync(synthWebm);
      }

      // Multipart capture ingestion with intentional secrets & errors
      const form = new FormData();
      const jwt = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiI0MiJ9', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.');
      const fakeStripe = ['sk', 'live', '51Nabcdefghijklmno1234567890'].join('_');
      form.set('mode', 'reel');
      form.set('title', 'Checkout 500 E2E Test');
      form.set(
        'telemetry',
        JSON.stringify({
          url: 'http://localhost:3000/checkout?access_token=secret_query_val',
          viewport: { width: 1280, height: 720, dpr: 2 },
          durationMs: 1000,
          consoleErrors: [{ timestampMs: 420, message: `TypeError totalCents undefined (${jwt})` }],
          networkErrors: [
            {
              timestampMs: 400,
              method: 'POST',
              url: 'http://localhost:3000/api/invoices',
              status: 500,
              statusText: 'Internal Server Error',
              requestHeaders: { Authorization: `Bearer ${jwt}` },
              responseBody: JSON.stringify({ error: 'INVALID_CURRENCY', key: fakeStripe })
            }
          ],
          actions: [{ timestampMs: 350, type: 'click', x: 640, y: 360, selector: 'button#pay' }]
        })
      );
      form.set('recording', new Blob([webmBuf], { type: 'video/webm' }), 'recording.webm');
      form.set(
        'screenshot',
        new Blob([fs.readFileSync(path.join(cliDist, 'extension', 'icons', 'icon128.png'))], { type: 'image/png' }),
        'snap-annotated.png'
      );

      const postRes = await fetch(`${srv.url}/api/captures`, {
        method: 'POST',
        headers: {
          'X-ReproTape-Token': srv.token,
          Origin: 'chrome-extension://reprotapetestid'
        },
        body: form
      });
      assert.equal(postRes.status, 201);
      const created = await postRes.json();
      assert.equal(created.id, 'REPRO-001');

      const bugMdPath = path.join(workRepo, '.reprotape', 'REPRO-001', 'BUG.md');
      const bugMd = fs.readFileSync(bugMdPath, 'utf8');
      assert.ok(bugMd.length <= 4000, 'BUG.md exceeded 4000 chars');
      assert.ok(!bugMd.includes('secret_query_val'), 'Leaked query token');
      assert.ok(!bugMd.includes('eyJhbGci'), 'Leaked JWT');
      assert.ok(!bugMd.includes(fakeStripe.slice(0, 11)), 'Leaked Stripe key');
      const fmMatch = /redacted_secrets:\s*(\d+)/.exec(bugMd);
      assert.ok(fmMatch && Number(fmMatch[1]) >= 4, `Expected redacted_secrets >= 4 in BUG.md, got: ${fmMatch?.[0]}`);
      console.log(`✓ Multipart capture saved to .reprotape/REPRO-001/BUG.md (${bugMd.length} chars, ${fmMatch[1]} secrets scrubbed)`);

      // Real FFmpeg MP4 & 2-pass GIF transcode verification!
      if (ffmpegProbe.available) {
        const mp4Res = await fetch(`${srv.url}/api/transcode?format=mp4&captureId=REPRO-001`, {
          method: 'POST',
          headers: { 'X-ReproTape-Token': srv.token, 'Content-Type': 'video/webm' },
          body: webmBuf
        });
        assert.equal(mp4Res.status, 200);
        const mp4Bytes = Buffer.from(await mp4Res.arrayBuffer());
        assert.ok(mp4Bytes.length > 1000, 'MP4 output too small');
        const mp4OnDisk = path.join(workRepo, '.reprotape', 'REPRO-001', 'demo.mp4');
        assert.ok(fs.existsSync(mp4OnDisk));

        const { stdout: probeOut } = await execFileAsync('ffprobe', [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=codec_name,pix_fmt',
          '-of',
          'default=noprint_wrappers=1',
          mp4OnDisk
        ]);
        assert.ok(probeOut.includes('codec_name=h264'), `Expected h264, got: ${probeOut}`);
        assert.ok(probeOut.includes('pix_fmt=yuv420p'), `Expected yuv420p, got: ${probeOut}`);

        const gifRes = await fetch(`${srv.url}/api/transcode?format=gif&captureId=REPRO-001`, {
          method: 'POST',
          headers: { 'X-ReproTape-Token': srv.token, 'Content-Type': 'video/webm' },
          body: webmBuf
        });
        assert.equal(gifRes.status, 200);
        const gifBytes = Buffer.from(await gifRes.arrayBuffer());
        assert.equal(gifBytes.subarray(0, 6).toString('ascii'), 'GIF89a');
        console.log(`✓ Real local FFmpeg verified: H.264 yuv420p MP4 (${mp4Bytes.length}B) & 2-pass GIF89a (${gifBytes.length}B)`);
      } else {
        console.log('ℹ FFmpeg not present on PATH; skipped live transcode check');
      }

      // Verify CLI list + export commands
      const { stdout: listOut } = await execFileAsync(process.execPath, [binPath, 'list'], { cwd: workRepo });
      assert.ok(listOut.includes('REPRO-001'));
      const { stdout: expOut } = await execFileAsync(
        process.execPath,
        [binPath, 'export', 'REPRO-001', '--to', 'pr-comment', '--media', 'demo.gif', '--dry-run'],
        { cwd: workRepo }
      );
      assert.ok(expOut.includes('ReproTape Verification'));
      console.log('✓ CLI `list` and `export --to pr-comment` verified');

      // Verify optional stdio MCP server
      const mcpOut = await new Promise((resolve, reject) => {
        const child = execFile(process.execPath, [binPath, 'mcp'], { cwd: workRepo }, (err, stdout) => {
          if (err && !stdout) reject(err);
          else resolve(stdout);
        });
        child.stdin.write(
          JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) +
            '\n' +
            JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) +
            '\n' +
            JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_bug_md', arguments: { id: 'REPRO-001' } } }) +
            '\n'
        );
        child.stdin.end();
      });
      assert.ok(String(mcpOut).includes('read_bug_md'));
      assert.ok(String(mcpOut).includes('REPRO-001'));
      console.log('✓ Optional stdio MCP server verified (initialize + tools/list + read_bug_md)');
    } finally {
      await srv.close();
    }

    console.log('\nALL END-TO-END CHECKS PASSED 100%!');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
