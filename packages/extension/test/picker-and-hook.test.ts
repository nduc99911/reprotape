import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildUniqueSelector,
  extractComponentPath,
  extractSafeLabel,
  isSensitiveElement,
  sanitizeElementOuterHtml
} from '../src/content/dom-utils.js';

describe('MV3 Extension DOM Utilities & Manifest Security', () => {
  it('builds concise unique selectors using id, data-testid, or class hierarchy', () => {
    document.body.innerHTML = `
      <main id="app">
        <section class="checkout">
          <button data-testid="submit-order" class="btn primary">Pay Now</button>
          <div class="row"><span>A</span><span>B</span></div>
        </section>
      </main>
    `;
    const btn = document.querySelector('button')!;
    expect(buildUniqueSelector(btn)).toBe('button[data-testid="submit-order"]');

    const secondSpan = document.querySelectorAll('span')[1]!;
    expect(buildUniqueSelector(secondSpan)).toContain('span:nth-of-type(2)');
  });

  it('extracts React fiber component hierarchy safely without throwing on plain elements', () => {
    const div = document.createElement('div');
    expect(extractComponentPath(div)).toEqual([]);

    function PayButton() {}
    function CheckoutModal() {}
    (div as unknown as Record<string, unknown>).__reactFiber$test = {
      type: PayButton,
      return: { type: CheckoutModal, return: null }
    };
    expect(extractComponentPath(div)).toEqual(['CheckoutModal', 'PayButton']);
  });

  it('identifies password inputs and data-reprotape-mask descendants as sensitive', () => {
    document.body.innerHTML = `
      <input id="pw" type="password" value="hunter2" />
      <div data-reprotape-mask="true"><span id="secret-text">4532-xxxx</span></div>
      <button id="ok">Safe</button>
    `;
    expect(isSensitiveElement(document.getElementById('pw'))).toBe(true);
    expect(isSensitiveElement(document.getElementById('secret-text'))).toBe(true);
    expect(isSensitiveElement(document.getElementById('ok'))).toBe(false);

    // Parent container snap MUST scrub descendant password values and data-reprotape-mask text!
    const form = document.createElement('form');
    form.innerHTML = '<input type="password" value="secretPass123"/><span data-reprotape-mask>4532-0151</span><button>Login</button>';
    const safeHtml = sanitizeElementOuterHtml(form);
    expect(safeHtml).not.toContain('secretPass123');
    expect(safeHtml).not.toContain('4532-0151');
    expect(safeHtml).toContain('[REDACTED:PASSWORD]');
    expect(safeHtml).toContain('[MASKED]');
    const safeLbl = extractSafeLabel(form);
    expect(safeLbl).not.toContain('4532-0151');
  });

  it('enforces least-privilege host_permissions (localhost/127.0.0.1 only, no <all_urls>)', () => {
    const manifestPath = path.resolve(import.meta.dirname, '..', 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      manifest_version: number;
      host_permissions: string[];
      optional_host_permissions: string[];
      permissions: string[];
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.host_permissions.join(',')).not.toContain('<all_urls>');
    expect(manifest.host_permissions.every((h) => h.includes('localhost') || h.includes('127.0.0.1'))).toBe(true);
    expect(manifest.optional_host_permissions).toContain('https://*/*');
    expect(manifest.permissions).not.toContain('debugger');
  });
});
