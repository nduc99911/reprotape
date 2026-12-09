import { describe, expect, it } from 'vitest';
import { createZip, parseZip } from '../src/index.js';

describe('Pure-TS .reprotape.zip Codec', () => {
  it('packs and unpacks UTF-8 text and binary assets identically', () => {
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 255]);
    const bugMd = '# Bug Report: Unicode Tiếng Việt 🚀\n';

    const archive = createZip([
      { name: 'BUG.md', data: encoder.encode(bugMd) },
      { name: 'keyframes/snap-annotated.png', data: pngBytes }
    ]);

    const files = parseZip(archive);
    expect(files.size).toBe(2);
    expect(decoder.decode(files.get('BUG.md'))).toBe(bugMd);
    expect(Array.from(files.get('keyframes/snap-annotated.png') ?? [])).toEqual(Array.from(pngBytes));
  });

  it('rejects archives with corrupted CRC32 checksums', () => {
    const archive = createZip([{ name: 'a.txt', data: new TextEncoder().encode('hello world') }]);
    // Flip a byte inside the stored file payload
    const corrupted = new Uint8Array(archive);
    corrupted[35] = (corrupted[35] ?? 0) ^ 0xff;
    expect(() => parseZip(corrupted)).toThrow(/CRC32/i);
  });
});
