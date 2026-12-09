import type { ExtensionRuntimeMessage } from '../shared/messages.js';

const dotEl = document.getElementById('status-dot')!;
const connLabelEl = document.getElementById('conn-label')!;
const btnSnap = document.getElementById('btn-snap') as HTMLButtonElement;
const btnReel = document.getElementById('btn-reel') as HTMLButtonElement;
const reelLabel = document.getElementById('reel-label')!;
const siteOriginEl = document.getElementById('site-origin')!;
const btnEnableSite = document.getElementById('btn-enable-site') as HTMLButtonElement;
const inputPort = document.getElementById('input-port') as HTMLInputElement;
const inputToken = document.getElementById('input-token') as HTMLInputElement;
const btnSavePair = document.getElementById('btn-save-pair') as HTMLButtonElement;
const btnOpenStudio = document.getElementById('btn-open-studio') as HTMLButtonElement;
const feedbackEl = document.getElementById('feedback')!;

let isRecording = false;
let activeOriginPattern: string | null = null;
let activeTabId: number | null = null;

function setFeedback(text: string) {
  feedbackEl.textContent = text;
}

async function checkCompanionHealth(port: number, token: string): Promise<boolean> {
  if (!token) {
    dotEl.className = 'dot offline';
    connLabelEl.textContent = 'Offline (ZIP mode)';
    return false;
  }
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { 'X-ReproTape-Token': token }
    });
    if (res.ok) {
      dotEl.className = 'dot online';
      connLabelEl.textContent = `Connected :${port}`;
      return true;
    }
  } catch {
    // offline
  }
  dotEl.className = 'dot offline';
  connLabelEl.textContent = 'CLI Offline';
  return false;
}

async function refreshPopup() {
  const stored = await chrome.storage.local.get(['reprotapePort', 'reprotapeToken']);
  const port = typeof stored.reprotapePort === 'number' ? stored.reprotapePort : 4747;
  const token = typeof stored.reprotapeToken === 'string' ? stored.reprotapeToken : '';
  inputPort.value = String(port);
  inputToken.value = token;

  await checkCompanionHealth(port, token);

  const status = (await chrome.runtime.sendMessage({ type: 'GET_STATUS' } satisfies ExtensionRuntimeMessage)) as {
    recording?: boolean;
  };
  isRecording = Boolean(status?.recording);
  btnReel.classList.toggle('recording', isRecording);
  reelLabel.textContent = isRecording ? '■ Stop & Open Studio' : '● Start Tab Reel (30fps)';

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTabId = tab?.id ?? null;
  if (tab?.url && /^https?:\/\//i.test(tab.url)) {
    const u = new URL(tab.url);
    const originPattern = `${u.origin}/*`;
    activeOriginPattern = originPattern;
    const isLocal = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (isLocal) {
      siteOriginEl.textContent = `${u.host} · Active by default`;
      btnEnableSite.classList.add('hidden');
    } else {
      const hasPerm = await chrome.permissions.contains({ origins: [originPattern] });
      if (hasPerm) {
        siteOriginEl.textContent = `${u.host} · Telemetry enabled`;
        btnEnableSite.classList.add('hidden');
      } else {
        siteOriginEl.textContent = `${u.host} · Opt-in required for logs`;
        btnEnableSite.classList.remove('hidden');
      }
    }
  } else {
    siteOriginEl.textContent = 'Open a web page to capture';
    btnEnableSite.classList.add('hidden');
  }
}

btnSnap.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'START_PICKER' } satisfies ExtensionRuntimeMessage);
  window.close();
});

btnReel.addEventListener('click', async () => {
  if (!isRecording) {
    if (!activeTabId) return;
    const res = (await chrome.runtime.sendMessage({
      type: 'START_REEL',
      tabId: activeTabId
    } satisfies ExtensionRuntimeMessage)) as { ok: boolean; error?: string };
    if (res.ok) {
      window.close();
    } else {
      setFeedback(`Error: ${res.error ?? 'Could not start recording'}`);
    }
  } else {
    setFeedback('Packaging recording & BUG.md...');
    const res = (await chrome.runtime.sendMessage({ type: 'STOP_REEL' } satisfies ExtensionRuntimeMessage)) as {
      ok: boolean;
      offline?: boolean;
      error?: string;
    };
    if (res.ok) {
      setFeedback(res.offline ? 'Downloaded .reprotape.zip (CLI offline).' : 'Saved & opened in Studio!');
      isRecording = false;
      btnReel.classList.remove('recording');
      reelLabel.textContent = '● Start Tab Reel (30fps)';
    } else {
      setFeedback(`Error: ${res.error ?? 'Stop failed'}`);
    }
  }
});

btnEnableSite.addEventListener('click', async () => {
  if (!activeOriginPattern) return;
  const granted = await chrome.permissions.request({ origins: [activeOriginPattern] });
  if (granted) {
    setFeedback('Enabled! Reload the tab once to start buffering console/network errors.');
    await refreshPopup();
  }
});

btnSavePair.addEventListener('click', async () => {
  const port = Number.parseInt(inputPort.value, 10) || 4747;
  const token = inputToken.value.trim();
  await chrome.storage.local.set({ reprotapePort: port, reprotapeToken: token });
  const ok = await checkCompanionHealth(port, token);
  setFeedback(ok ? 'Paired with local ReproTape CLI!' : 'Saved. Start CLI with `npx reprotape` to connect.');
});

btnOpenStudio.addEventListener('click', async () => {
  const port = Number.parseInt(inputPort.value, 10) || 4747;
  const token = inputToken.value.trim();
  const targetUrl = token
    ? `http://127.0.0.1:${port}/auth?token=${encodeURIComponent(token)}`
    : `http://127.0.0.1:${port}`;
  await chrome.tabs.create({ url: targetUrl });
});

void refreshPopup();
