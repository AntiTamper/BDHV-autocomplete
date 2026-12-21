import { mountUI } from './src/ui.js';

let tabId;
let polling = false;
const disconnectedState = status => ({ courses: [], selected: null, busy: false, rows: [], percent: null, status });
const sendToTab = message => chrome.tabs.sendMessage(tabId, { type: 'dashboard:command', ...message }, { frameId: 0 });

const render = mountUI(document.querySelector('#app').attachShadow({ mode: 'closed' }), async message => {
  if (!Number.isInteger(tabId)) throw new Error('Open bacninhedu.cls.vn in the active tab.');
  return sendToTab(message);
});

async function poll() {
  if (polling || !Number.isInteger(tabId)) return;
  polling = true;
  try {
    const state = await sendToTab({ action: 'state' });
    if (state?.courses) render(state);
  } catch {
    render(disconnectedState('Open the portal and refresh its tab after reloading the extension.'));
  } finally {
    polling = false;
  }
}

try {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  await poll();
} catch {
  render(disconnectedState('Could not connect to the active portal tab.'));
}

const timer = setInterval(poll, 1000);
window.addEventListener('pagehide', () => clearInterval(timer));
