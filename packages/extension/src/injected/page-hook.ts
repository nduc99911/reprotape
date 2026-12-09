import { redactHeaders, redactText, redactUrl } from '@reprotape/core';
import { extractComponentPath } from '../content/dom-utils.js';
import { PAGE_CHANNEL } from '../shared/messages.js';

const MAX_BODY_BYTES = 2048;

(function installReproTapePageHook() {
  const win = window as unknown as Record<string, unknown>;
  if (win.__reprotapeHookInstalled) return;
  win.__reprotapeHookInstalled = true;

  // Shared random per-page nonce placed on documentElement attribute for isolated-world verification
  const nonce =
    document.documentElement.getAttribute('data-reprotape-nonce') ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  document.documentElement.setAttribute('data-reprotape-nonce', nonce);

  // Mark ring buffer active ONLY when injected at document_start (not lazy one-off snap on already-loaded page)
  if (document.readyState === 'loading') {
    document.documentElement.setAttribute('data-reprotape-ring-active', '1');
  }

  function isOwnLoopbackCall(rawUrl: string): boolean {
    try {
      const u = new URL(rawUrl, location.href);
      return (
        (u.hostname === '127.0.0.1' || u.hostname === 'localhost') &&
        u.pathname.startsWith('/api/') &&
        (u.pathname === '/api/captures' || u.pathname === '/api/health' || u.pathname === '/api/transcode')
      );
    } catch {
      return false;
    }
  }

  const startedAt = performance.now();
  const relNow = () => Math.max(0, Math.round(performance.now() - startedAt));

  function post(kind: string, payload: unknown, extra?: Record<string, unknown>) {
    try {
      window.postMessage({ channel: PAGE_CHANNEL, nonce, kind, payload, ...extra }, '*');
    } catch {
      // Never disturb host page execution
    }
  }

  function safeClip(raw: string): string {
    const trimmed = raw.length > MAX_BODY_BYTES ? `${raw.slice(0, MAX_BODY_BYTES)}...[truncated]` : raw;
    return redactText(trimmed).text;
  }

  // 1. Patch console.error
  const origConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const message = args
        .map((arg) => {
          if (arg instanceof Error) return arg.message;
          if (typeof arg === 'string') return arg;
          try {
            return JSON.stringify(arg);
          } catch {
            return String(arg);
          }
        })
        .join(' ');
      const errObj = args.find((a): a is Error => a instanceof Error);
      post('console_error', {
        timestampMs: relNow(),
        message: redactText(message.slice(0, 1000)).text,
        stack: errObj?.stack ? redactText(errObj.stack.slice(0, 1500)).text : undefined
      });
    } catch {
      // ignore
    }
    origConsoleError(...args);
  };

  // 2. Window uncaught errors & unhandled promise rejections
  window.addEventListener('error', (event) => {
    post('console_error', {
      timestampMs: relNow(),
      message: redactText(event.message || 'Uncaught window error').text,
      stack: event.error?.stack ? redactText(String(event.error.stack).slice(0, 1500)).text : undefined,
      source: event.filename ? redactUrl(event.filename).url : undefined
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : String(reason ?? 'Unhandled rejection');
    const stack = reason instanceof Error && reason.stack ? reason.stack : undefined;
    post('console_error', {
      timestampMs: relNow(),
      message: redactText(msg.slice(0, 1000)).text,
      stack: stack ? redactText(stack.slice(0, 1500)).text : undefined
    });
  });

  // 3. Patch window.fetch (capture ONLY status >= 400 or network throws)
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const t0 = performance.now();
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (isOwnLoopbackCall(rawUrl)) {
      return origFetch(input, init);
    }

    try {
      const response = await origFetch(input, init);
      if (response.status >= 400) {
        let bodyText: string | undefined;
        if (response.type !== 'opaque') {
          try {
            const contentType = response.headers.get('content-type') ?? '';
            if (contentType.includes('json') || contentType.includes('text') || contentType.includes('xml')) {
              const cloned = response.clone();
              bodyText = safeClip(await cloned.text());
            }
          } catch {
            // Skip unreadable body
          }
        }
        const reqHeadersObj: Record<string, string> = {};
        if (init?.headers) {
          new Headers(init.headers).forEach((v, k) => {
            reqHeadersObj[k] = v;
          });
        }
        post('network_error', {
          timestampMs: relNow(),
          method,
          url: redactUrl(rawUrl).url,
          status: response.status,
          statusText: response.statusText,
          durationMs: Math.round(performance.now() - t0),
          requestHeaders: Object.keys(reqHeadersObj).length > 0 ? redactHeaders(reqHeadersObj).headers : undefined,
          responseBody: bodyText
        });
      }
      return response;
    } catch (err) {
      post('network_error', {
        timestampMs: relNow(),
        method,
        url: redactUrl(rawUrl).url,
        status: 0,
        statusText: err instanceof Error ? err.message : 'NetworkError',
        durationMs: Math.round(performance.now() - t0)
      });
      throw err;
    }
  };

  // 4. Patch XMLHttpRequest (capture ONLY status >= 400 or error)
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null
  ) {
    (this as unknown as Record<string, unknown>).__rtMeta = {
      method: method.toUpperCase(),
      url: String(url)
    };
    return origOpen.call(this, method, url, async ?? true, username, password);
  };

  XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    const meta = (this as unknown as Record<string, unknown>).__rtMeta as
      | { method: string; url: string }
      | undefined;
    const t0 = performance.now();
    this.addEventListener('loadend', () => {
      if (!meta) return;
      if (isOwnLoopbackCall(meta.url)) return;
      if (this.status === 0 || this.status >= 400) {
        let respBody: string | undefined;
        try {
          if (this.responseType === '' || this.responseType === 'text') {
            respBody = safeClip(this.responseText ?? '');
          }
        } catch {
          // ignore
        }
        post('network_error', {
          timestampMs: relNow(),
          method: meta.method,
          url: redactUrl(meta.url).url,
          status: this.status,
          statusText: this.statusText || 'XHR Error',
          durationMs: Math.round(performance.now() - t0),
          responseBody: respBody
        });
      }
    });
    return origSend.call(this, body);
  };

  // 5. Respond to isolated-world component-path queries for a stamped element
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const d = ev.data as { channel?: string; nonce?: string; kind?: string; requestId?: string } | null;
    if (!d || d.channel !== PAGE_CHANNEL || d.nonce !== nonce || d.kind !== 'component_path_request') {
      return;
    }
    const target = document.querySelector('[data-reprotape-pick-target="1"]');
    const path = target ? extractComponentPath(target) : [];
    post('component_path_response', undefined, { requestId: d.requestId, path });
  });
})();
