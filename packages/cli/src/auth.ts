import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SESSION_COOKIE_NAME = 'reprotape_session';

export function getTokenFilePath(homeDir = os.homedir()): string {
  return path.join(homeDir, '.reprotape', 'token');
}

export function loadOrCreateToken(homeDir = os.homedir(), rotate = false): string {
  const tokenPath = getTokenFilePath(homeDir);
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true });

  if (!rotate && fs.existsSync(tokenPath)) {
    const existing = fs.readFileSync(tokenPath, 'utf8').trim();
    if (/^[a-f0-9]{48}$/i.test(existing)) {
      return existing;
    }
  }

  const fresh = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(tokenPath, `${fresh}\n`, { encoding: 'utf8', mode: 0o600 });
  return fresh;
}

export function timingSafeTokenEqual(candidate: string | undefined, expected: string): boolean {
  if (!candidate) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function isStudioOrigin(origin: string | undefined, port: number): boolean {
  return origin === `http://127.0.0.1:${port}`;
}

export function isExtensionOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  return /^(chrome-extension|moz-extension|extension):\/\/[a-z0-9-]+$/i.test(origin);
}

export function isAllowedWriteOrigin(origin: string | undefined, port: number): boolean {
  // Non-browser CLI callers without Origin are allowed when carrying valid token;
  // browser requests carrying Origin must strictly match 127.0.0.1 Studio or a browser extension.
  if (!origin) return true;
  return isStudioOrigin(origin, port) || isExtensionOrigin(origin);
}

export function hasValidHeaderToken(
  headers: Record<string, string | string[] | undefined>,
  expectedToken: string
): boolean {
  const rawHeader = headers['x-reprotape-token'];
  const headerToken = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  return timingSafeTokenEqual(headerToken, expectedToken);
}

export function hasValidSessionCookie(
  headers: Record<string, string | string[] | undefined>,
  expectedToken: string
): boolean {
  const rawCookie = headers['cookie'];
  const cookieStr = Array.isArray(rawCookie) ? rawCookie.join('; ') : rawCookie;
  const cookies = parseCookies(cookieStr);
  return timingSafeTokenEqual(cookies[SESSION_COOKIE_NAME], expectedToken);
}

/**
 * Header token (`X-ReproTape-Token`) is accepted from CLI/extensions;
 * Cookie auth is ONLY accepted when there is NO cross-origin `Origin` header
 * (i.e. same-origin Studio request on http://127.0.0.1:<port> or absent Origin).
 */
export function isAuthorizedRequest(
  headers: Record<string, string | string[] | undefined>,
  expectedToken: string,
  port?: number
): boolean {
  if (hasValidHeaderToken(headers, expectedToken)) {
    return true;
  }
  const rawOrigin = headers['origin'];
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;
  if (origin && (port === undefined || !isStudioOrigin(origin, port))) {
    return false;
  }
  return hasValidSessionCookie(headers, expectedToken);
}
