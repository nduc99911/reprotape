import { describe, expect, it } from 'vitest';
import {
  isValidLuhn,
  redactHeaders,
  redactTelemetry,
  redactText,
  redactUrl,
  type CaptureTelemetry,
  type RedactorRule
} from '../src/index.js';

describe('Secret & PII Redaction Engine', () => {
  it('redacts JWTs, Bearer tokens, and major cloud/API key prefixes', () => {
    const jwt = ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'].join('.');
    const fakeAws = ['AKIA', 'IOSFODNN7EXAMPLE'].join('');
    const fakeGh = ['ghp', '1234567890abcdefghijklmnopqrstuvwxyzABCD'].join('_');
    const fakeStripe = ['sk', 'live', '51Nabcdefghijklmno1234567890'].join('_');
    const fakeOpenAi = ['sk', 'proj', 'abc1234567890XYZdefghijklmnop'].join('-');
    const raw = [
      `Authorization: Bearer ${jwt}`,
      `aws=${fakeAws}`,
      `gh=${fakeGh}`,
      `stripe=${fakeStripe}`,
      `openai=${fakeOpenAi}`
    ].join('\n');

    const res = redactText(raw);
    expect(res.text).not.toContain('eyJhbGci');
    expect(res.text).not.toContain(fakeAws);
    expect(res.text).not.toContain(fakeGh.slice(0, 10));
    expect(res.text).not.toContain(fakeStripe.slice(0, 11));
    expect(res.text).not.toContain(fakeOpenAi.slice(0, 11));
    expect(res.text).toContain('[REDACTED:JWT]');
    expect(res.text).toContain('[REDACTED:AWS_KEY]');
    expect(res.text).toContain('[REDACTED:GITHUB_TOKEN]');
    expect(res.text).toContain('[REDACTED:STRIPE_KEY]');
    expect(res.text).toContain('[REDACTED:OPENAI_KEY]');
    expect(res.count).toBeGreaterThanOrEqual(5);
  });

  it('redacts Luhn-valid credit cards while preserving non-Luhn numeric IDs and timestamps', () => {
    // 4532-0151-1283-0366 is Luhn-valid test Visa; 1234567890123456 is not Luhn-valid
    expect(isValidLuhn('4532015112830366')).toBe(true);
    expect(isValidLuhn('1234567890123456')).toBe(false);

    const input = 'card=4532-0151-1283-0366 orderId=1234567890123456 ts=1733758200123';
    const res = redactText(input);
    expect(res.text).toContain('[REDACTED:CARD]');
    expect(res.text).not.toContain('4532-0151-1283-0366');
    expect(res.text).toContain('orderId=1234567890123456');
    expect(res.text).toContain('ts=1733758200123');
  });

  it('redacts sensitive URL query parameters while keeping safe params intact', () => {
    const raw = 'https://app.local/callback?code=secret123&access_token=tok_abc&page=2&sort=asc&api_key=k999';
    const res = redactUrl(raw);
    expect(res.url).toContain('page=2');
    expect(res.url).toContain('sort=asc');
    expect(res.url).not.toContain('secret123');
    expect(res.url).not.toContain('tok_abc');
    expect(res.url).not.toContain('k999');
    expect(res.count).toBe(3);
  });

  it('redacts mixed-case sensitive HTTP headers', () => {
    const res = redactHeaders({
      'Content-Type': 'application/json',
      authorization: 'Bearer super-secret-token',
      'X-Api-Key': 'secret-api-key',
      Cookie: 'session_id=abc123',
      'X-Request-Id': 'req-42'
    });
    expect(res.headers['Content-Type']).toBe('application/json');
    expect(res.headers['X-Request-Id']).toBe('req-42');
    expect(res.headers['authorization']).toBe('[REDACTED:HEADER]');
    expect(res.headers['X-Api-Key']).toBe('[REDACTED:HEADER]');
    expect(res.headers['Cookie']).toBe('[REDACTED:HEADER]');
    expect(res.count).toBe(3);
  });

  it('recursively redacts telemetry payloads and supports custom project redactor rules', () => {
    const customRule: RedactorRule = {
      id: 'internal-corp-token',
      pattern: 'CORP_[A-Z0-9]{12}',
      replacement: '[REDACTED:CORP_TOKEN]'
    };

    const fakeStripe = ['sk', 'live', '51Nabcdefghijklmno1234567890'].join('_');
    const telemetry: CaptureTelemetry = {
      url: 'http://localhost:3000/pay?token=abc123',
      viewport: { width: 1440, height: 900, dpr: 2 },
      durationMs: 5000,
      consoleErrors: [
        {
          timestampMs: 1200,
          message: 'Auth failed for CORP_ABCDEF123456',
          stack: 'at login.ts:10'
        }
      ],
      networkErrors: [
        {
          timestampMs: 1100,
          method: 'POST',
          url: 'http://localhost:3000/api/auth?api_key=xyz',
          status: 401,
          statusText: 'Unauthorized',
          durationMs: 44,
          requestHeaders: { Authorization: 'Bearer top-secret-xyz' },
          responseBody: JSON.stringify({ error: 'invalid', leaked: fakeStripe })
        }
      ],
      actions: [
        {
          timestampMs: 900,
          type: 'click',
          x: 200,
          y: 300,
          selector: 'button#submit',
          label: 'Pay with CORP_ABCDEF123456'
        }
      ],
      targetElement: {
        selector: 'input#secret',
        outerHTML: `<input id="secret" data-token="${fakeStripe}">`,
        computedStyles: { display: 'block' },
        componentPath: ['CheckoutForm']
      }
    };

    const { telemetry: clean, redactedCount } = redactTelemetry(telemetry, [customRule]);
    expect(clean.url).not.toContain('abc123');
    expect(clean.consoleErrors[0]?.message).toContain('[REDACTED:CORP_TOKEN]');
    expect(clean.networkErrors[0]?.url).not.toContain('xyz');
    expect(clean.networkErrors[0]?.requestHeaders?.['Authorization']).toBe('[REDACTED:HEADER]');
    expect(clean.networkErrors[0]?.responseBody).not.toContain(fakeStripe.slice(0, 11));
    expect(clean.actions[0]?.label).toContain('[REDACTED:CORP_TOKEN]');
    expect(clean.targetElement?.outerHTML).not.toContain(fakeStripe.slice(0, 11));
    expect(redactedCount).toBeGreaterThanOrEqual(7);
  });

  it('catches hyphen-terminated JWTs, Anthropic keys, URL fragments/usernames/duplicates, and masked DOM descendants', () => {
    const hyphenJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTYifQ', 'abc12345678-'].join('.');
    const antKey = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwx-'].join('-');
    const fakeGh = ['ghp', '1234567890abcdefghijklmnop'].join('_');
    const fakeStripe = ['sk', 'live', '51Nabcdefghijklmno1234567890'].join('_');
    const textRes = redactText(`jwt="${hyphenJwt}" ant="${antKey}"`);
    expect(textRes.text).toContain('[REDACTED:JWT]');
    expect(textRes.text).toContain('[REDACTED:ANTHROPIC_KEY]');
    expect(textRes.text).not.toContain('eyJhbGci');
    expect(textRes.text).not.toContain(antKey.slice(0, 7));

    const urlRes = redactUrl(
      `https://${fakeGh}@app.local/cb?x=ok&x=${fakeStripe}#access_token=oauth_tok_123&state=safe`
    );
    expect(urlRes.url).not.toContain(fakeGh.slice(0, 8));
    expect(urlRes.url).not.toContain(fakeStripe.slice(0, 11));
    expect(urlRes.url).not.toContain('oauth_tok_123');
    expect(urlRes.url).toContain('state=safe');

    // Idempotent second pass must NOT double-count already-redacted headers/URLs
    const secondUrl = redactUrl(urlRes.url);
    expect(secondUrl.count).toBe(0);
    const h1 = redactHeaders({ Authorization: 'Bearer secret1234567890' });
    expect(h1.count).toBe(1);
    const h2 = redactHeaders(h1.headers);
    expect(h2.count).toBe(0);

    // Parent container DOM with nested password input & data-reprotape-mask child
    const domRes = redactTelemetry({
      url: 'http://localhost:3000/login',
      viewport: { width: 1280, height: 720, dpr: 1 },
      durationMs: 0,
      consoleErrors: [],
      networkErrors: [],
      actions: [],
      targetElement: {
        selector: 'form#login',
        outerHTML:
          '<form id="login"><input type="password" value="mySuperSecretPass"/><span data-reprotape-mask="true">SSN-999-88-7777</span></form>',
        computedStyles: {},
        componentPath: []
      }
    });
    expect(domRes.telemetry.targetElement?.outerHTML).not.toContain('mySuperSecretPass');
    expect(domRes.telemetry.targetElement?.outerHTML).not.toContain('SSN-999-88-7777');
    expect(domRes.telemetry.targetElement?.outerHTML).toContain('[REDACTED:PASSWORD]');
    expect(domRes.telemetry.targetElement?.outerHTML).toContain('[MASKED]');
  });
});
