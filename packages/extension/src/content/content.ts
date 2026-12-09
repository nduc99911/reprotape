import {
  pruneDomHtml,
  redactTelemetry,
  redactUrl,
  type CaptureTelemetry,
  type ConsoleErrorEvent,
  type NetworkErrorEvent,
  type TargetElementSnapshot,
  type UserActionEvent
} from '@reprotape/core';
import {
  buildUniqueSelector,
  extractComputedSummary,
  extractSafeLabel,
  isSensitiveElement,
  sanitizeElementOuterHtml
} from './dom-utils.js';
import { PAGE_CHANNEL, type ExtensionRuntimeMessage, type PageHookMessage } from '../shared/messages.js';

const MAX_RING_ERRORS = 25;
const MAX_IDLE_ACTIONS = 20;
const MAX_REEL_ACTIONS = 500;
const MASK_STYLE_ID = '__reprotape_mask_style__';

(function initReproTapeContent() {
  const win = window as unknown as Record<string, unknown>;
  if (win.__reprotapeContentInstalled) return;
  win.__reprotapeContentInstalled = true;

  const startedAt = performance.now();
  let recordingStartMs: number | null = null;
  const consoleRing: ConsoleErrorEvent[] = [];
  const networkRing: NetworkErrorEvent[] = [];
  const actionRing: UserActionEvent[] = [];

  const relNow = () => {
    const base = recordingStartMs ?? startedAt;
    return Math.max(0, Math.round(performance.now() - base));
  };

  function pushBounded<T>(arr: T[], item: T, max: number) {
    arr.push(item);
    while (arr.length > max) arr.shift();
  }

  function pushAction(act: UserActionEvent) {
    const limit = recordingStartMs !== null ? MAX_REEL_ACTIONS : MAX_IDLE_ACTIONS;
    pushBounded(actionRing, act, limit);
  }

  function setVisualMasking(active: boolean) {
    if (active) {
      if (!document.getElementById(MASK_STYLE_ID)) {
        const style = document.createElement('style');
        style.id = MASK_STYLE_ID;
        style.textContent = `
          html[data-reprotape-recording="true"] [data-reprotape-mask],
          html[data-reprotape-recording="true"] input[type="password"] {
            filter: blur(10px) !important;
            transition: filter 120ms ease !important;
          }
        `;
        (document.head || document.documentElement).appendChild(style);
      }
      document.documentElement.setAttribute('data-reprotape-recording', 'true');
    } else {
      document.documentElement.removeAttribute('data-reprotape-recording');
    }
  }

  window.addEventListener('beforeunload', () => setVisualMasking(false));

  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const msg = ev.data as PageHookMessage | null;
    const expectedNonce = document.documentElement.getAttribute('data-reprotape-nonce');
    if (!msg || msg.channel !== PAGE_CHANNEL || !expectedNonce || msg.nonce !== expectedNonce) {
      return;
    }
    if (msg.kind === 'console_error') {
      pushBounded(consoleRing, { ...msg.payload, timestampMs: relNow() }, MAX_RING_ERRORS);
    } else if (msg.kind === 'network_error') {
      pushBounded(networkRing, { ...msg.payload, timestampMs: relNow() }, MAX_RING_ERRORS);
    }
  });

  function recordPointerAction(ev: MouseEvent, type: 'click' | 'dblclick') {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target || target.closest('#__reprotape_picker_host__')) return;
    pushAction({
      timestampMs: relNow(),
      type,
      x: Math.round(ev.clientX),
      y: Math.round(ev.clientY),
      selector: buildUniqueSelector(target),
      label: extractSafeLabel(target)
    });
  }

  document.addEventListener('click', (ev) => recordPointerAction(ev, 'click'), true);
  document.addEventListener('dblclick', (ev) => recordPointerAction(ev, 'dblclick'), true);

  // Input metadata only (NEVER logs field values!)
  let lastInputAt = 0;
  document.addEventListener(
    'input',
    (ev) => {
      const now = performance.now();
      if (now - lastInputAt < 800) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target || target.closest('#__reprotape_picker_host__')) return;
      lastInputAt = now;
      const masked = isSensitiveElement(target);
      pushAction({
        timestampMs: relNow(),
        type: 'input',
        selector: buildUniqueSelector(target),
        label: masked ? '[MASKED_INPUT]' : `${target.tagName.toLowerCase()} edited`
      });
    },
    true
  );

  // Throttled scroll tracking
  let lastScrollAt = 0;
  window.addEventListener(
    'scroll',
    () => {
      const now = performance.now();
      if (now - lastScrollAt < 1000) return;
      lastScrollAt = now;
      pushAction({
        timestampMs: relNow(),
        type: 'scroll',
        x: Math.round(window.scrollX),
        y: Math.round(window.scrollY)
      });
    },
    true
  );

  let lastUrl = location.href;
  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      pushAction({
        timestampMs: relNow(),
        type: 'route',
        url: redactUrl(location.href).url
      });
    }
  }, 500);

  async function queryComponentPath(el: Element): Promise<string[]> {
    const nonce = document.documentElement.getAttribute('data-reprotape-nonce');
    if (!nonce) return [];
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    el.setAttribute('data-reprotape-pick-target', '1');
    return new Promise<string[]>((resolve) => {
      const timer = window.setTimeout(() => {
        el.removeAttribute('data-reprotape-pick-target');
        window.removeEventListener('message', handler);
        resolve([]);
      }, 250);

      function handler(ev: MessageEvent) {
        if (ev.source !== window) return;
        const msg = ev.data as PageHookMessage | null;
        if (
          msg &&
          msg.channel === PAGE_CHANNEL &&
          msg.nonce === nonce &&
          msg.kind === 'component_path_response' &&
          msg.requestId === requestId
        ) {
          window.clearTimeout(timer);
          el.removeAttribute('data-reprotape-pick-target');
          window.removeEventListener('message', handler);
          resolve(msg.path ?? []);
        }
      }

      window.addEventListener('message', handler);
      window.postMessage(
        { channel: PAGE_CHANNEL, nonce, kind: 'component_path_request', requestId },
        '*'
      );
    });
  }

  function buildTelemetrySnapshot(targetElement?: TargetElementSnapshot): CaptureTelemetry {
    const ringActive = document.documentElement.getAttribute('data-reprotape-ring-active') === '1';
    const raw: CaptureTelemetry = {
      url: location.href,
      title: document.title,
      browser: navigator.userAgent,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio || 1
      },
      durationMs: recordingStartMs !== null ? Math.max(0, Math.round(performance.now() - recordingStartMs)) : 0,
      ringBufferActive: ringActive,
      consoleErrors: [...consoleRing],
      networkErrors: [...networkRing],
      actions: [...actionRing],
      ...(targetElement ? { targetElement } : {})
    };
    return redactTelemetry(raw).telemetry;
  }

  function launchElementPicker() {
    if (document.getElementById('__reprotape_picker_host__')) return;
    setVisualMasking(true);

    const host = document.createElement('div');
    host.id = '__reprotape_picker_host__';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;border:2px solid #f43f5e;background:rgba(244,63,94,0.14);border-radius:6px;pointer-events:none;transition:all 60ms ease;display:none;';
    const banner = document.createElement('div');
    banner.textContent = 'ReproTape Snap — Click broken element (Esc to cancel)';
    banner.style.cssText =
      'position:fixed;top:14px;left:50%;transform:translateX(-50%);background:#09090b;color:#f8fafc;border:1px solid #f43f5e;padding:8px 14px;border-radius:999px;font:600 12px/1 system-ui,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,0.45);';

    shadow.append(box, banner);
    document.documentElement.appendChild(host);

    let hovered: Element | null = null;
    let pickingDone = false;

    function detachListeners() {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onPick, true);
      document.removeEventListener('keydown', onKey, true);
    }

    function teardownAll() {
      detachListeners();
      host.remove();
      setVisualMasking(false);
    }

    function onMove(ev: MouseEvent) {
      if (pickingDone) return;
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      if (!el || el === host || el.closest('#__reprotape_picker_host__')) return;
      hovered = el;
      const r = el.getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = `${r.left}px`;
      box.style.top = `${r.top}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
    }

    function onKey(ev: KeyboardEvent) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        pickingDone = true;
        teardownAll();
      }
    }

    async function onPick(ev: MouseEvent) {
      ev.preventDefault();
      ev.stopPropagation();
      if (pickingDone) return;
      pickingDone = true;
      // Immediately freeze highlight box and release page listeners before async work!
      detachListeners();

      try {
        const target = hovered ?? (ev.target instanceof Element ? ev.target : null);
        if (!target) return;

        banner.style.display = 'none';
        const rect = target.getBoundingClientRect();
        const componentPath = await queryComponentPath(target);
        const safeOuterHtml = pruneDomHtml(sanitizeElementOuterHtml(target), 1200);

        const snapshot: TargetElementSnapshot = {
          selector: buildUniqueSelector(target),
          outerHTML: safeOuterHtml,
          computedStyles: extractComputedSummary(target),
          componentPath,
          boundingBox: {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height)
          }
        };

        const telemetry = buildTelemetrySnapshot(snapshot);
        await chrome.runtime.sendMessage({
          type: 'SNAP_CAPTURED',
          targetElement: snapshot,
          telemetry
        } satisfies ExtensionRuntimeMessage);
      } finally {
        teardownAll();
      }
    }

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onPick, true);
    document.addEventListener('keydown', onKey, true);
  }

  chrome.runtime.onMessage.addListener((msg: ExtensionRuntimeMessage, _sender, sendResponse) => {
    if (msg.type === 'START_PICKER') {
      launchElementPicker();
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'SET_MASKING') {
      setVisualMasking(msg.active);
      if (msg.active) {
        recordingStartMs = performance.now();
        actionRing.length = 0;
      }
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === 'GET_TELEMETRY') {
      const telemetry = buildTelemetrySnapshot();
      if (msg.reset) {
        recordingStartMs = null;
      }
      sendResponse({ telemetry });
      return false;
    }
    return false;
  });
})();
