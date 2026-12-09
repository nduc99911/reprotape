import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'icons'), { recursive: true });

// Pure-Node PNG icon generator (crisp dark rounded reel badge with rose record dot)
function crc32Buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32Buf(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function generateIconPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const half = size / 2;
  const radius = size * 0.44;
  const dotRadius = size * 0.2;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = x + 0.5 - half;
      const dy = y + 0.5 - half;
      const dist = Math.hypot(dx, dy);

      if (dist <= dotRadius) {
        // Vibrant rose-red recording dot (#f43f5e)
        raw[idx] = 244;
        raw[idx + 1] = 63;
        raw[idx + 2] = 94;
        raw[idx + 3] = 255;
      } else if (dist <= radius) {
        // Dark obsidian ring (#18181b) with crisp subtle border
        const isBorder = dist > radius - Math.max(1.2, size * 0.06);
        raw[idx] = isBorder ? 63 : 18;
        raw[idx + 1] = isBorder ? 63 : 18;
        raw[idx + 2] = isBorder ? 70 : 23;
        raw[idx + 3] = 255;
      } else {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', zlib.deflateSync(raw)),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

for (const size of [16, 48, 128]) {
  fs.writeFileSync(path.join(dist, 'icons', `icon${size}.png`), generateIconPng(size));
}

// Copy static MV3 files
for (const file of ['manifest.json', 'popup.html', 'offscreen.html']) {
  fs.copyFileSync(path.join(root, file), path.join(dist, file));
}
fs.copyFileSync(path.join(root, 'src', 'popup', 'popup.css'), path.join(dist, 'popup.css'));

// Bundle 5 MV3 entry points cleanly
const entries = [
  { entry: 'src/injected/page-hook.ts', out: 'page-hook.js', format: 'iife' },
  { entry: 'src/content/content.ts', out: 'content.js', format: 'iife' },
  { entry: 'src/background/sw.ts', out: 'sw.js', format: 'esm' },
  { entry: 'src/offscreen/offscreen.ts', out: 'offscreen.js', format: 'esm' },
  { entry: 'src/popup/popup.ts', out: 'popup.js', format: 'esm' }
];

for (const item of entries) {
  await esbuild.build({
    entryPoints: [path.join(root, item.entry)],
    outfile: path.join(dist, item.out),
    bundle: true,
    format: item.format,
    platform: 'browser',
    target: 'chrome120',
    minify: false,
    sourcemap: false
  });
}

console.log('Built @reprotape/extension -> packages/extension/dist');
