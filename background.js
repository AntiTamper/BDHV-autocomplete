import { isValidRepository, MAX_FILE_BYTES } from "./src/exchange.js";

const PORTAL_ORIGIN = "https://bacninhedu.cls.vn";
const DEFAULT_REPOSITORY = "AntiTamper/BDHV-autocomplete";
const HANDLED_TYPES = new Set(["dashboard:lock", "dashboard:unlock", "dashboard:bank"]);

let lockQueue = Promise.resolve();

function serializeLock(operation) {
  const task = lockQueue.then(operation, operation);
  lockQueue = task.then(() => undefined, () => undefined);
  return task;
}

function validateSender(message, sender) {
  if (sender?.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) {
    return { error: "Unsupported sender." };
  }
  let origin;
  try {
    origin = new URL(sender.url).origin;
  } catch {
    return { error: "Unsupported sender." };
  }
  if (origin !== PORTAL_ORIGIN) return { error: "Unsupported sender." };
  const id = Number(message.courseId);
  if (!Number.isSafeInteger(id) || id <= 0) return { error: "Invalid course." };
  return { id, tabId: sender.tab.id };
}

async function handleLock(type, id, tabId) {
  const lockKey = `dashboard.lock.${id}`;
  if (type === "dashboard:lock") {
    const stored = (await chrome.storage.session.get(lockKey))[lockKey];
    if (stored && stored.tab !== tabId) {
      try {
        const tab = await chrome.tabs.get(stored.tab);
        if (!tab?.discarded) return { error: "This course is busy in another tab. Refresh that tab to release it." };
      } catch {}
    }
    await chrome.storage.session.set({ [lockKey]: { tab: tabId } });
    return { ok: true };
  }
  const stored = (await chrome.storage.session.get(lockKey))[lockKey];
  if (stored?.tab === tabId) await chrome.storage.session.remove(lockKey);
  return { ok: true };
}

async function handleBank(id) {
  const stored = await chrome.storage.local.get("answerRepository");
  const answerRepository = typeof stored.answerRepository === "string" && stored.answerRepository.trim()
    ? stored.answerRepository.trim()
    : DEFAULT_REPOSITORY;
  if (!isValidRepository(answerRepository)) return { error: "Invalid GitHub repository." };
  const response = await fetch(`https://raw.githubusercontent.com/${answerRepository}/HEAD/answers/${id}.json`, {
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (response.status === 404) return { source: "No GitHub answers for this course." };
  if (!response.ok) throw new Error("lookup");
  const contentLength = Number(response.headers?.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_FILE_BYTES) throw new Error("size");
  const raw = await response.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_FILE_BYTES) throw new Error("size");
  return { file: JSON.parse(raw), source: `GitHub: ${answerRepository}` };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!HANDLED_TYPES.has(message?.type)) return;
  const validated = validateSender(message, sender);
  if (validated.error) {
    respond({ error: validated.error });
    return false;
  }
  if (message.type === "dashboard:bank") {
    handleBank(validated.id).then(
      respond,
      () => respond({ error: "GitHub lookup failed. Local answers remain available." }),
    );
    return true;
  }
  serializeLock(() => handleLock(message.type, validated.id, validated.tabId)).then(
    respond,
    () => respond({ error: "Could not update course lock. Reload the extension if this persists." }),
  );
  return true;
});

function releaseTab(tab) {
  return serializeLock(async () => {
    const all = await chrome.storage.session.get(null);
    const keys = Object.keys(all).filter(key => key.startsWith("dashboard.lock.") && all[key]?.tab === tab);
    if (keys.length) await chrome.storage.session.remove(keys);
  }).catch(() => {});
}

chrome.tabs.onRemoved.addListener(tab => { void releaseTab(tab); });
chrome.webNavigation?.onCommitted?.addListener(details => { if (details.frameId === 0) void releaseTab(details.tabId); });
