import type { CaptureTelemetry } from '@reprotape/core';
import type { ExtensionRuntimeMessage, PairingConfig } from '../shared/messages.js';

const OFFSCREEN_URL = 'offscreen.html';
const DYNAMIC_HOOK_ID = 'reprotape-optin-hook';
const DYNAMIC_CONTENT_ID = 'reprotape-optin-content';
const SESSION_RECORDING_KEY = 'reprotapeRecordingState';

interface RecordingState {
  active: boolean;
  tabId: number | null;
  windowId: number | null;
}

async function getRecordingState(): Promise<RecordingState> {
  const res = await chrome.storage.session.get(SESSION_RECORDING_KEY);
  const val = res[SESSION_RECORDING_KEY] as RecordingState | undefined;
  return val ?? { active: false, tabId: null, windowId: null };
}

async function setRecordingState(state: RecordingState): Promise<void> {
  await chrome.storage.session.set({ [SESSION_RECORDING_KEY]: state });
}

async function getPairingConfig(): Promise<PairingConfig | undefined> {
  const stored = await chrome.storage.local.get(['reprotapePort', 'reprotapeToken']);
  const token = typeof stored.reprotapeToken === 'string' ? stored.reprotapeToken.trim() : '';
  const port = typeof stored.reprotapePort === 'number' ? stored.reprotapePort : 4747;
  return token ? { port, token } : undefined;
}

async function ensureOffscreenDocument(reason: chrome.offscreen.Reason): Promise<void> {
  const existing = await chrome.offscreen.hasDocument();
  if (existing) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: [reason],
    justification: 'Record active tab video stream and package/upload ReproTape capture bundles.'
  });
}

async function closeOffscreenSafely(): Promise<void> {
  try {
    if (await chrome.offscreen.hasDocument()) {
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // Ignore if already closed
  }
}

function isLocalhostOriginPattern(pattern: string): boolean {
  try {
    const parsed = new URL(pattern.replace(/\/\*$/, '/'));
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

async function syncOptInContentScripts(): Promise<void> {
  const perms = await chrome.permissions.getAll();
  const extraOrigins = (perms.origins ?? []).filter((o) => !isLocalhostOriginPattern(o));
  try {
    await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_HOOK_ID, DYNAMIC_CONTENT_ID] });
  } catch {
    // Not registered yet
  }
  if (extraOrigins.length === 0) return;

  await chrome.scripting.registerContentScripts([
    {
      id: DYNAMIC_HOOK_ID,
      matches: extraOrigins,
      js: ['page-hook.js'],
      world: 'MAIN',
      runAt: 'document_start'
    },
    {
      id: DYNAMIC_CONTENT_ID,
      matches: extraOrigins,
      js: ['content.js'],
      world: 'ISOLATED',
      runAt: 'document_start'
    }
  ]);
}

chrome.runtime.onInstalled.addListener(() => void syncOptInContentScripts());
chrome.runtime.onStartup.addListener(() => void syncOptInContentScripts());
chrome.permissions.onAdded.addListener(() => void syncOptInContentScripts());
chrome.permissions.onRemoved.addListener(() => void syncOptInContentScripts());

// Clean up orphaned recordings if the user closes the recorded tab mid-recording
chrome.tabs.onRemoved.addListener((closedTabId) => {
  void (async () => {
    const state = await getRecordingState();
    if (state.active && state.tabId === closedTabId) {
      await stopTabReel();
    }
  })();
});

async function triggerQuickSnap(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'START_PICKER' } satisfies ExtensionRuntimeMessage);
  } catch {
    // One-off Snap on an unenabled external domain via activeTab:
    // Inject BOTH MAIN-world component extractor (marking ring-buffer inactive) and ISOLATED content script!
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      files: ['page-hook.js']
    });
    await chrome.scripting.executeScript({
      target: { tabId },
      world: 'ISOLATED',
      files: ['content.js']
    });
    await chrome.tabs.sendMessage(tabId, { type: 'START_PICKER' } satisfies ExtensionRuntimeMessage);
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'quick-element-snap') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    await triggerQuickSnap(tab.id);
  }
});

async function startTabReel(tabId: number): Promise<void> {
  const current = await getRecordingState();
  if (current.active) return;

  const tab = await chrome.tabs.get(tabId);

  try {
    await chrome.tabs.sendMessage(tabId, { type: 'SET_MASKING', active: true } satisfies ExtensionRuntimeMessage);
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', files: ['page-hook.js'] });
    await chrome.scripting.executeScript({ target: { tabId }, world: 'ISOLATED', files: ['content.js'] });
    await chrome.tabs.sendMessage(tabId, { type: 'SET_MASKING', active: true } satisfies ExtensionRuntimeMessage);
  }

  try {
    const streamId = await new Promise<string>((resolve, reject) => {
      chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
        if (chrome.runtime.lastError || !id) {
          reject(new Error(chrome.runtime.lastError?.message ?? 'Failed to obtain tabCapture streamId'));
        } else {
          resolve(id);
        }
      });
    });

    await ensureOffscreenDocument(chrome.offscreen.Reason.USER_MEDIA);
    const startResp = (await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_START_RECORDING',
      streamId,
      tabId
    } satisfies ExtensionRuntimeMessage)) as { ok?: boolean; error?: string } | undefined;

    if (!startResp?.ok) {
      throw new Error(startResp?.error ?? 'Offscreen MediaRecorder failed to start');
    }

    await setRecordingState({ active: true, tabId, windowId: tab.windowId });
    await chrome.action.setBadgeText({ text: 'REC' });
    await chrome.action.setBadgeBackgroundColor({ color: '#f43f5e' });
  } catch (err) {
    // Rollback visual mask & close offscreen doc cleanly on any start error
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'SET_MASKING', active: false } satisfies ExtensionRuntimeMessage);
    } catch {
      // ignore
    }
    await closeOffscreenSafely();
    throw err;
  }
}

async function stopTabReel(): Promise<{ ok: boolean; studioUrl?: string; offline?: boolean; error?: string }> {
  const state = await getRecordingState();
  if (!state.active || state.tabId === null) {
    return { ok: false, error: 'No active recording' };
  }
  const { tabId, windowId } = state;
  await setRecordingState({ active: false, tabId: null, windowId: null });
  await chrome.action.setBadgeText({ text: '' });

  let telemetry: CaptureTelemetry = {
    url: 'about:blank',
    viewport: { width: 1280, height: 720, dpr: 1 },
    durationMs: 0,
    consoleErrors: [],
    networkErrors: [],
    actions: []
  };

  // CRITICAL: Capture screenshot WHILE visual privacy blur mask is STILL ACTIVE!
  let screenshotDataUrl: string | undefined;
  try {
    screenshotDataUrl =
      typeof windowId === 'number'
        ? await chrome.tabs.captureVisibleTab(windowId, { format: 'png' })
        : await chrome.tabs.captureVisibleTab({ format: 'png' });
  } catch {
    // Optional screenshot if tab/window was closed or inactive
  }

  try {
    const resp = (await chrome.tabs.sendMessage(tabId, {
      type: 'GET_TELEMETRY',
      reset: true
    } satisfies ExtensionRuntimeMessage)) as { telemetry?: CaptureTelemetry };
    if (resp?.telemetry) telemetry = resp.telemetry;
    await chrome.tabs.sendMessage(tabId, { type: 'SET_MASKING', active: false } satisfies ExtensionRuntimeMessage);
  } catch {
    // Tab may have closed; proceed with collected stream
  }

  const pairing = await getPairingConfig();
  let result: { ok: boolean; studioUrl?: string; offline?: boolean; error?: string } = { ok: true };
  try {
    result = (await chrome.runtime.sendMessage({
      type: 'OFFSCREEN_STOP_AND_DISPATCH',
      mode: 'reel',
      telemetry,
      screenshotDataUrl,
      pairing
    } satisfies ExtensionRuntimeMessage)) as { ok: boolean; studioUrl?: string; offline?: boolean; error?: string };
  } finally {
    await closeOffscreenSafely();
  }

  if (result?.studioUrl) {
    await chrome.tabs.create({ url: result.studioUrl });
  }
  return result ?? { ok: true };
}

chrome.runtime.onMessage.addListener((msg: ExtensionRuntimeMessage, sender, sendResponse) => {
  if (msg.type === 'GET_STATUS') {
    getRecordingState()
      .then((s) => sendResponse({ recording: s.active, tabId: s.tabId }))
      .catch(() => sendResponse({ recording: false, tabId: null }));
    return true;
  }

  if (msg.type === 'START_PICKER') {
    chrome.tabs
      .query({ active: true, currentWindow: true })
      .then(([tab]) => (tab?.id ? triggerQuickSnap(tab.id) : undefined))
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'START_REEL') {
    startTabReel(msg.tabId)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'STOP_REEL') {
    stopTabReel()
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'SNAP_CAPTURED') {
    (async () => {
      let screenshotDataUrl: string | undefined;
      try {
        screenshotDataUrl =
          typeof sender.tab?.windowId === 'number'
            ? await chrome.tabs.captureVisibleTab(sender.tab.windowId, { format: 'png' })
            : await chrome.tabs.captureVisibleTab({ format: 'png' });
      } catch {
        // Optional screenshot
      }
      await ensureOffscreenDocument(chrome.offscreen.Reason.BLOBS);
      const pairing = await getPairingConfig();
      let res: { ok: boolean; studioUrl?: string } = { ok: true };
      try {
        res = (await chrome.runtime.sendMessage({
          type: 'OFFSCREEN_STOP_AND_DISPATCH',
          mode: 'snap',
          telemetry: msg.telemetry,
          screenshotDataUrl,
          pairing
        } satisfies ExtensionRuntimeMessage)) as { ok: boolean; studioUrl?: string };
      } finally {
        const rec = await getRecordingState();
        if (!rec.active) await closeOffscreenSafely();
      }
      if (res?.studioUrl) {
        await chrome.tabs.create({ url: res.studioUrl });
      }
      sendResponse(res ?? { ok: true });
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  return false;
});
