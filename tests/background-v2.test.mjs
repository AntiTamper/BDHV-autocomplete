import assert from "node:assert/strict";
import test from "node:test";

function createMockChrome({ tabs = {}, fetchImpl = globalThis.fetch } = {}) {
  const session = {};
  const local = {};
  let messageListener = null;
  let removedListener = null;
  let committedListener = null;

  const chrome = {
    runtime: {
      id: "ext-test-id",
      onMessage: { addListener: fn => { messageListener = fn; } },
    },
    tabs: {
      get: async id => {
        if (!(id in tabs)) throw new Error("No tab");
        return tabs[id];
      },
      onRemoved: { addListener: fn => { removedListener = fn; } },
    },
    webNavigation: {
      onCommitted: { addListener: fn => { committedListener = fn; } },
    },
    storage: {
      session: {
        get: async keys => {
          if (keys === null) return structuredClone(session);
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter(k => k in session).map(k => [k, structuredClone(session[k])]));
        },
        set: async data => Object.assign(session, structuredClone(data)),
        remove: async keys => {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete session[k];
        },
      },
      local: {
        get: async keys => {
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter(k => k in local).map(k => [k, structuredClone(local[k])]));
        },
        set: async data => Object.assign(local, structuredClone(data)),
      },
    },
  };

  return {
    chrome,
    session,
    local,
    send(message, sender) {
      return new Promise((resolve, reject) => {
        const keepOpen = messageListener(message, sender, resolve);
        if (keepOpen === undefined) resolve("__IGNORED__");
        else if (keepOpen !== true && keepOpen !== false) reject(new Error("Unexpected return"));
      });
    },
    triggerRemoved: tabId => removedListener?.(tabId),
    triggerCommitted: details => committedListener?.(details),
    fetchImpl,
  };
}

const senderOf = (tabId, url = "https://bacninhedu.cls.vn/students/detail-course/341", frameId = 0) => ({
  id: "ext-test-id",
  frameId,
  tab: { id: tabId },
  url,
});

test("background serializes locks, ignores discarded tabs, rejects traversal, and does not block locks on slow GitHub lookups", async t => {
  const prevChrome = globalThis.chrome;
  const prevFetch = globalThis.fetch;
  let releaseFetch;
  const tabs = { 1: { id: 1, discarded: false }, 2: { id: 2, discarded: false } };
  const mock = createMockChrome({ tabs });
  globalThis.chrome = mock.chrome;
  globalThis.fetch = async url => {
    if (String(url).includes("slow-repo")) {
      await new Promise(resolve => { releaseFetch = resolve; });
      return new Response(JSON.stringify({ version: 1, entries: [] }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
  t.after(() => { globalThis.chrome = prevChrome; globalThis.fetch = prevFetch; });

  await import(`../background.js?v2=${Date.now()}`);

  // Unrelated dashboard:command is not hijacked.
  assert.equal(await mock.send({ type: "dashboard:command", action: "state" }, senderOf(1)), "__IGNORED__");

  // Missing/invalid sender URL returns Unsupported sender, not GitHub lookup error.
  assert.deepEqual(await mock.send({ type: "dashboard:lock", courseId: 341 }, { ...senderOf(1), url: undefined }), { error: "Unsupported sender." });
  assert.deepEqual(await mock.send({ type: "dashboard:lock", courseId: 341 }, senderOf(1, "https://example.com/")), { error: "Unsupported sender." });

  // Path-traversal repository is rejected.
  mock.local.answerRepository = "owner/..";
  assert.deepEqual(await mock.send({ type: "dashboard:bank", courseId: 341 }, senderOf(1)), { error: "Invalid GitHub repository." });

  // Slow GitHub fetch must NOT block dashboard:lock or dashboard:unlock.
  mock.local.answerRepository = "owner/slow-repo";
  const slowBank = mock.send({ type: "dashboard:bank", courseId: 341 }, senderOf(1));
  assert.deepEqual(await mock.send({ type: "dashboard:lock", courseId: 341 }, senderOf(1)), { ok: true });
  // Tab 2 cannot steal active lock.
  const contested = await mock.send({ type: "dashboard:lock", courseId: 341 }, senderOf(2));
  assert.match(contested.error, /busy in another tab/);
  // Discarded tab 1 releases lock to tab 2.
  tabs[1].discarded = true;
  assert.deepEqual(await mock.send({ type: "dashboard:lock", courseId: 341 }, senderOf(2)), { ok: true });
  // Unlock works immediately even while slowBank is still pending.
  assert.deepEqual(await mock.send({ type: "dashboard:unlock", courseId: 341 }, senderOf(2)), { ok: true });
  releaseFetch();
  const bankResult = await slowBank;
  assert.equal(bankResult.source, "GitHub: owner/slow-repo");

  // Tab removal releases lock cleanly.
  assert.deepEqual(await mock.send({ type: "dashboard:lock", courseId: 214 }, senderOf(2)), { ok: true });
  mock.triggerRemoved(2);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(mock.session["dashboard.lock.214"], undefined);
});
