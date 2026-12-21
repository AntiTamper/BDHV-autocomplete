(() => {
  if (globalThis.bdhvDashboardLoaded) return;
  globalThis.bdhvDashboardLoaded = true;
  import(chrome.runtime.getURL('src/dashboard.js')).then(({ startDashboard }) => startDashboard()).catch(() => {
    globalThis.bdhvDashboardLoaded = false;
    console.error('BDHV dashboard could not start. Reload the extension and page.');
  });
})();
