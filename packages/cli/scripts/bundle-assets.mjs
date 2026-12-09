import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(cliRoot, '..', '..');
const distRoot = path.join(cliRoot, 'dist');

fs.mkdirSync(distRoot, { recursive: true });

// Bundle standalone ESM entries with @reprotape/core + zod inlined so `npx reprotape` has ZERO external deps!
const entryPoints = [
  { in: 'src/bin.ts', out: 'bin.js' },
  { in: 'src/index.ts', out: 'index.js' },
  { in: 'src/server.ts', out: 'server.js' },
  { in: 'src/transcode.ts', out: 'transcode.js' }
];

for (const ep of entryPoints) {
  const outFile = path.join(distRoot, ep.out);
  await esbuild.build({
    entryPoints: [path.join(cliRoot, ep.in)],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    sourcemap: false
  });
  if (ep.out === 'bin.js') {
    const lf = fs.readFileSync(outFile, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(outFile, lf, { encoding: 'utf8', mode: 0o755 });
  }
}

function copyDirRequired(src, dest, label) {
  if (!fs.existsSync(src)) {
    throw new Error(`[bundle-assets] Required artifact missing for ${label}: ${src}`);
  }
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, { recursive: true });
  console.log(`[bundle-assets] Bundled ${label} -> ${path.relative(cliRoot, dest)}`);
}

copyDirRequired(path.join(repoRoot, 'packages', 'studio', 'dist'), path.join(distRoot, 'studio'), 'Studio UI');
copyDirRequired(
  path.join(repoRoot, 'packages', 'extension', 'dist'),
  path.join(distRoot, 'extension'),
  'Chrome MV3 Extension'
);
copyDirRequired(path.join(repoRoot, 'themes'), path.join(distRoot, 'themes'), 'Studio Themes');

const skillSrc = path.join(repoRoot, 'skills', 'reprotape', 'SKILL.md');
const skillDest = path.join(distRoot, 'skills', 'SKILL.md');
if (!fs.existsSync(skillSrc)) {
  throw new Error(`[bundle-assets] Required SKILL.md missing at ${skillSrc}`);
}
fs.mkdirSync(path.dirname(skillDest), { recursive: true });
fs.copyFileSync(skillSrc, skillDest);
console.log('[bundle-assets] Bundled SKILL.md -> dist/skills/SKILL.md');

for (const file of ['README.md', 'LICENSE']) {
  const src = path.join(repoRoot, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(cliRoot, file));
  }
}
