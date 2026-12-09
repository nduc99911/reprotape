import type {
  CaptureTelemetry,
  ConsoleErrorEvent,
  NetworkErrorEvent,
  RedactorRule,
  TargetElementSnapshot,
  UserActionEvent
} from './schema.js';

export const DEFAULT_SENSITIVE_HEADERS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-access-token',
  'x-secret-key'
]);

export const DEFAULT_SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'client_secret',
  'password',
  'passwd',
  'pwd',
  'auth',
  'code',
  'jwt',
  'session',
  'session_id',
  'sig',
  'signature'
]);

// Ordered intentionally: more specific prefixes (anthropic sk-ant-) BEFORE generic prefixes (openai sk-)
// Uses (?![A-Za-z0-9_-]) instead of \b so base64url / hyphenated tokens ending in '-' still match reliably!
export const DEFAULT_REDACTOR_RULES: RedactorRule[] = [
  {
    id: 'jwt',
    pattern: '(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])',
    flags: 'g',
    replacement: '[REDACTED:JWT]'
  },
  {
    id: 'bearer-header',
    pattern: '\\b(Bearer|Basic)\\s+[A-Za-z0-9._~+/=-]{12,}(?![A-Za-z0-9._~+/=-])',
    flags: 'gi',
    replacement: '$1 [REDACTED:TOKEN]'
  },
  {
    id: 'aws-access-key',
    pattern: '(?<![A-Z0-9])(AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])',
    flags: 'g',
    replacement: '[REDACTED:AWS_KEY]'
  },
  {
    id: 'github-token',
    pattern: '(?<![A-Za-z0-9_])(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,})(?![A-Za-z0-9_])',
    flags: 'g',
    replacement: '[REDACTED:GITHUB_TOKEN]'
  },
  {
    id: 'stripe-key',
    pattern: '(?<![A-Za-z0-9_])(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}(?![A-Za-z0-9_])',
    flags: 'g',
    replacement: '[REDACTED:STRIPE_KEY]'
  },
  {
    id: 'anthropic-key',
    pattern: '(?<![A-Za-z0-9_-])sk-ant-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])',
    flags: 'g',
    replacement: '[REDACTED:ANTHROPIC_KEY]'
  },
  {
    id: 'openai-key',
    pattern: '(?<![A-Za-z0-9_-])sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])',
    flags: 'g',
    replacement: '[REDACTED:OPENAI_KEY]'
  },
  {
    id: 'private-key-pem',
    pattern: '-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----',
    flags: 'g',
    replacement: '[REDACTED:PRIVATE_KEY]'
  }
];

const CARD_CANDIDATE_REGEX = /\b(?:\d[ -]*?){13,19}\b/g;

export function isValidLuhn(rawDigits: string): boolean {
  const digits = rawDigits.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function redactText(
  input: string,
  extraRules: RedactorRule[] = []
): { text: string; count: number } {
  if (!input) return { text: input, count: 0 };

  let text = input;
  let count = 0;
  const rules = [...DEFAULT_REDACTOR_RULES, ...extraRules];

  for (const rule of rules) {
    const rawFlags = rule.flags ?? 'g';
    const flags = rawFlags.includes('g') ? rawFlags : `${rawFlags}g`;
    const replacement = rule.replacement ?? '[REDACTED:CUSTOM]';
    let regex: RegExp;
    try {
      regex = new RegExp(rule.pattern, flags);
    } catch {
      continue;
    }
    text = text.replace(regex, (...args) => {
      count += 1;
      const match = args[0] as string;
      const g1 = typeof args[1] === 'string' ? args[1] : '';
      return replacement.includes('$1') ? replacement.replace('$1', g1) : replacement || match;
    });
  }

  // Credit card redaction verified by Luhn checksum (preserves benign IDs & epoch timestamps)
  text = text.replace(CARD_CANDIDATE_REGEX, (candidate) => {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length === 13 && (digits.startsWith('16') || digits.startsWith('17') || digits.startsWith('18'))) {
      return candidate;
    }
    if (isValidLuhn(digits)) {
      count += 1;
      return '[REDACTED:CARD]';
    }
    return candidate;
  });

  return { text, count };
}

/**
 * Pass-2 defensive HTML scrubber: strips values from <input type="password"> and
 * inner text/value of any element carrying data-reprotape-mask, even inside parent snapshots.
 */
export function redactDomHtml(
  html: string,
  extraRules: RedactorRule[] = []
): { html: string; count: number } {
  if (!html) return { html, count: 0 };
  let out = html;
  let count = 0;

  // Scrub value="..." on password inputs
  out = out.replace(
    /(<input\b[^>]*\btype\s*=\s*(?:"password"|'password'|password)[^>]*)\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
    (match, prefix: string, v1: string, v2: string, v3: string) => {
      const val = v1 ?? v2 ?? v3 ?? '';
      if (val === '[REDACTED:PASSWORD]') return match;
      count += 1;
      return `${prefix}value="[REDACTED:PASSWORD]"`;
    }
  );
  // Also handle value appearing before type="password"
  out = out.replace(
    /(<input\b[^>]*)\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*\btype\s*=\s*(?:"password"|'password'|password)[^>]*>)/gi,
    (match, pre: string, v1: string, v2: string, v3: string, post: string) => {
      const val = v1 ?? v2 ?? v3 ?? '';
      if (val === '[REDACTED:PASSWORD]') return match;
      count += 1;
      return `${pre}value="[REDACTED:PASSWORD]"${post}`;
    }
  );

  // Scrub elements bearing data-reprotape-mask (single-level element body)
  out = out.replace(
    /(<([a-z0-9-]+)\b[^>]*\bdata-reprotape-mask(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?[^>]*>)([\s\S]*?)(<\/\2>)/gi,
    (match, openTag: string, _tag: string, inner: string, closeTag: string) => {
      if (inner.trim() === '[MASKED]') return match;
      count += 1;
      return `${openTag}[MASKED]${closeTag}`;
    }
  );

  const textRes = redactText(out, extraRules);
  return { html: textRes.text, count: count + textRes.count };
}

function isSensitiveParamKey(key: string, paramSet: Set<string>): boolean {
  const lower = key.toLowerCase();
  return paramSet.has(lower) || lower.includes('secret') || lower.includes('token') || lower.includes('password');
}

export function redactUrl(
  rawUrl: string,
  extraRules: RedactorRule[] = [],
  extraSensitiveParams: string[] = []
): { url: string; count: number } {
  if (!rawUrl) return { url: rawUrl, count: 0 };
  let count = 0;
  const paramSet = new Set([
    ...DEFAULT_SENSITIVE_QUERY_PARAMS,
    ...extraSensitiveParams.map((p) => p.toLowerCase())
  ]);

  try {
    const parsed = new URL(rawUrl, 'http://reprotape.invalid');
    const isRelative = !/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(rawUrl);

    // Redact URL credentials (both username & password — e.g. https://ghp_xxx@host)
    if (parsed.username && parsed.username !== 'REDACTED') {
      const uRes = redactText(decodeURIComponent(parsed.username), extraRules);
      if (uRes.count > 0 || parsed.password) {
        parsed.username = 'REDACTED';
        count += Math.max(1, uRes.count);
      }
    }
    if (parsed.password && parsed.password !== 'REDACTED') {
      parsed.password = 'REDACTED';
      count += 1;
    }

    // Redact pathname segments if they contain tokens/keys
    const pathRes = redactText(parsed.pathname, extraRules);
    if (pathRes.count > 0) {
      parsed.pathname = pathRes.text;
      count += pathRes.count;
    }

    // Redact ALL occurrences of every query param (including duplicate keys!)
    const keys = Array.from(new Set(parsed.searchParams.keys()));
    for (const key of keys) {
      const values = parsed.searchParams.getAll(key);
      if (isSensitiveParamKey(key, paramSet)) {
        const newlyRedacted = values.filter((v) => v !== '[REDACTED]').length;
        if (newlyRedacted > 0) {
          parsed.searchParams.delete(key);
          for (let i = 0; i < values.length; i++) {
            parsed.searchParams.append(key, '[REDACTED]');
          }
          count += newlyRedacted;
        }
      } else {
        let changed = false;
        const cleaned = values.map((v) => {
          const r = redactText(v, extraRules);
          if (r.count > 0) {
            changed = true;
            count += r.count;
            return r.text;
          }
          return v;
        });
        if (changed) {
          parsed.searchParams.delete(key);
          for (const v of cleaned) parsed.searchParams.append(key, v);
        }
      }
    }

    // Redact URL fragment (#access_token=...&id_token=... or embedded tokens)
    if (parsed.hash && parsed.hash.length > 1) {
      const rawFrag = parsed.hash.slice(1);
      if (rawFrag.includes('=')) {
        const fragParams = new URLSearchParams(rawFrag);
        let fragChanged = false;
        for (const key of Array.from(new Set(fragParams.keys()))) {
          const vals = fragParams.getAll(key);
          if (isSensitiveParamKey(key, paramSet)) {
            const newlyRedacted = vals.filter((v) => v !== '[REDACTED]').length;
            if (newlyRedacted > 0) {
              fragParams.delete(key);
              for (let i = 0; i < vals.length; i++) fragParams.append(key, '[REDACTED]');
              count += newlyRedacted;
              fragChanged = true;
            }
          } else {
            const cleaned = vals.map((v) => {
              const r = redactText(v, extraRules);
              if (r.count > 0) {
                count += r.count;
                fragChanged = true;
                return r.text;
              }
              return v;
            });
            if (fragChanged) {
              fragParams.delete(key);
              for (const v of cleaned) fragParams.append(key, v);
            }
          }
        }
        if (fragChanged) {
          parsed.hash = `#${fragParams.toString()}`;
        }
      } else {
        const fragText = redactText(rawFrag, extraRules);
        if (fragText.count > 0) {
          parsed.hash = `#${fragText.text}`;
          count += fragText.count;
        }
      }
    }

    const serialized = isRelative
      ? `${parsed.pathname}${parsed.search}${parsed.hash}`
      : parsed.toString();
    return { url: serialized, count };
  } catch {
    const fallback = redactText(rawUrl, extraRules);
    return { url: fallback.text, count: fallback.count };
  }
}

export function redactHeaders(
  headers: Record<string, string>,
  extraRules: RedactorRule[] = [],
  extraSensitiveHeaders: string[] = []
): { headers: Record<string, string>; count: number } {
  const sensitiveSet = new Set([
    ...DEFAULT_SENSITIVE_HEADERS,
    ...extraSensitiveHeaders.map((h) => h.toLowerCase())
  ]);
  const out: Record<string, string> = {};
  let count = 0;

  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (sensitiveSet.has(lower) || lower.includes('secret') || lower.includes('token') || lower.includes('cookie')) {
      out[key] = '[REDACTED:HEADER]';
      // Idempotent: do NOT re-increment count when value is already redacted!
      if (value !== '[REDACTED:HEADER]') {
        count += 1;
      }
    } else {
      const res = redactText(value, extraRules);
      out[key] = res.text;
      count += res.count;
    }
  }

  return { headers: out, count };
}

export function redactTelemetry(
  telemetry: CaptureTelemetry,
  extraRules: RedactorRule[] = [],
  options: { sensitiveHeaders?: string[]; sensitiveQueryParams?: string[] } = {}
): { telemetry: CaptureTelemetry; redactedCount: number } {
  let redactedCount = 0;

  const urlRes = redactUrl(telemetry.url, extraRules, options.sensitiveQueryParams);
  redactedCount += urlRes.count;

  const titleRes = telemetry.title ? redactText(telemetry.title, extraRules) : undefined;
  if (titleRes) redactedCount += titleRes.count;

  const consoleErrors: ConsoleErrorEvent[] = telemetry.consoleErrors.map((err) => {
    const msg = redactText(err.message, extraRules);
    const stack = err.stack ? redactText(err.stack, extraRules) : undefined;
    const src = err.source ? redactUrl(err.source, extraRules, options.sensitiveQueryParams) : undefined;
    redactedCount += msg.count + (stack?.count ?? 0) + (src?.count ?? 0);
    return {
      ...err,
      message: msg.text,
      ...(stack ? { stack: stack.text } : {}),
      ...(src ? { source: src.url } : {})
    };
  });

  const networkErrors: NetworkErrorEvent[] = telemetry.networkErrors.map((req) => {
    const u = redactUrl(req.url, extraRules, options.sensitiveQueryParams);
    const reqH = req.requestHeaders
      ? redactHeaders(req.requestHeaders, extraRules, options.sensitiveHeaders)
      : undefined;
    const resH = req.responseHeaders
      ? redactHeaders(req.responseHeaders, extraRules, options.sensitiveHeaders)
      : undefined;
    const reqB = req.requestBody ? redactText(req.requestBody, extraRules) : undefined;
    const resB = req.responseBody ? redactText(req.responseBody, extraRules) : undefined;
    redactedCount +=
      u.count +
      (reqH?.count ?? 0) +
      (resH?.count ?? 0) +
      (reqB?.count ?? 0) +
      (resB?.count ?? 0);
    return {
      ...req,
      url: u.url,
      ...(reqH ? { requestHeaders: reqH.headers } : {}),
      ...(resH ? { responseHeaders: resH.headers } : {}),
      ...(reqB ? { requestBody: reqB.text } : {}),
      ...(resB ? { responseBody: resB.text } : {})
    };
  });

  const actions: UserActionEvent[] = telemetry.actions.map((act) => {
    const lbl = act.label ? redactText(act.label, extraRules) : undefined;
    const actUrl = act.url ? redactUrl(act.url, extraRules, options.sensitiveQueryParams) : undefined;
    redactedCount += (lbl?.count ?? 0) + (actUrl?.count ?? 0);
    return {
      ...act,
      ...(lbl ? { label: lbl.text } : {}),
      ...(actUrl ? { url: actUrl.url } : {})
    };
  });

  let targetElement: TargetElementSnapshot | undefined = telemetry.targetElement;
  if (targetElement) {
    const htmlRes = redactDomHtml(targetElement.outerHTML, extraRules);
    redactedCount += htmlRes.count;
    targetElement = {
      ...targetElement,
      outerHTML: htmlRes.html
    };
  }

  return {
    telemetry: {
      ...telemetry,
      url: urlRes.url,
      ...(titleRes ? { title: titleRes.text } : {}),
      consoleErrors,
      networkErrors,
      actions,
      ...(targetElement ? { targetElement } : {})
    },
    redactedCount
  };
}
