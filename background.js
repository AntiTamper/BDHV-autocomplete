let queue = Promise.resolve();
async function handle(message, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || new URL(sender.url).origin !== 'https://bacninhedu.cls.vn') return { error: 'Unsupported sender.' };
  const id = Number(message.courseId);
  if (!Number.isSafeInteger(id) || id <= 0) return { error: 'Invalid course.' };
  const lockKey = `dashboard.lock.${id}`;
  if (message.type === 'dashboard:lock') {
    const stored = (await chrome.storage.session.get(lockKey))[lockKey];
    if (stored && stored.tab !== sender.tab.id) {
      try { await chrome.tabs.get(stored.tab); return { error: 'This course is busy in another tab. Refresh that tab to release it.' }; } catch {}
    }
    await chrome.storage.session.set({ [lockKey]: { tab: sender.tab.id } });
    return { ok: true };
  }
  if (message.type === 'dashboard:unlock') {
    const stored = (await chrome.storage.session.get(lockKey))[lockKey];
    if (stored?.tab === sender.tab.id) await chrome.storage.session.remove(lockKey);
    return { ok: true };
  }
  if (message.type === 'dashboard:bank') {
    const { answerRepository = 'AntiTamper/BDHV-autocomplete' } = await chrome.storage.local.get('answerRepository');
    if (!/^[\w.-]+\/[\w.-]+$/u.test(answerRepository)) return { error: 'Invalid GitHub repository.' };
    const response = await fetch(`https://raw.githubusercontent.com/${answerRepository}/HEAD/answers/${id}.json`, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store' });
    if (response.status === 404) return { source: 'No GitHub answers for this course.' };
    if (!response.ok) throw new Error('lookup');
    const raw = await response.text();
    if (raw.length > 2000000) throw new Error('size');
    return { file: JSON.parse(raw), source: `GitHub: ${answerRepository}` };
  }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message?.type?.startsWith('dashboard:')) return;
  const task = queue.then(() => handle(message, sender));
  queue = task.catch(() => {});
  task.then(respond, () => respond({ error: 'GitHub lookup failed. Local answers remain available.' }));
  return true;
});
async function releaseTab(tab) {
  const all = await chrome.storage.session.get(null);
  await chrome.storage.session.remove(Object.keys(all).filter(key => key.startsWith('dashboard.lock.') && all[key]?.tab === tab));
}
chrome.tabs.onRemoved.addListener(tab => { void releaseTab(tab); });
chrome.webNavigation.onCommitted.addListener(details => { if (details.frameId === 0) void releaseTab(details.tabId); });
