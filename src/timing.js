export function waitForRetry(milliseconds, signal, onTick = () => {}) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return Promise.reject(new TypeError("Invalid retry delay"));
  return new Promise((resolve, reject) => {
    let timer;
    const deadline = performance.now() + milliseconds;
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); };
    const abort = () => { cleanup(); reject(new DOMException("Cancelled", "AbortError")); };
    const tick = () => {
      const remaining = Math.max(0, deadline - performance.now());
      try { onTick(remaining); } catch (error) { cleanup(); reject(error); return; }
      if (signal?.aborted) { abort(); return; }
      if (remaining === 0) { cleanup(); resolve(); }
      else timer = setTimeout(tick, Math.min(1000, remaining));
    };
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener("abort", abort, { once: true });
    tick();
  });
}
