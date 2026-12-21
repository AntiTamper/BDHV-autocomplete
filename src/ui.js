import { AI_PROMPT, MAX_FILE_BYTES } from "./exchange.js";

export function mountUI(root, command, { injected = false } = {}) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = chrome.runtime.getURL("popup.css");
  root.append(link);
  const shell = document.createElement("section");
  shell.className = injected ? "shell injected" : "shell";
  shell.innerHTML = `<button class="launcher" type="button" aria-expanded="false">Course tools</button>
    <div class="panel" ${injected ? "hidden" : ""}>
      <header><div><span class="eyebrow">BDHV</span><h1>Course tools</h1></div><div class="header-actions"><button class="theme" title="Switch color theme" aria-label="Switch color theme">◐</button>${injected ? '<button class="close" aria-label="Close panel">×</button>' : ""}</div></header>
      <label class="field">Detected courses<select class="courses"><option value="">Open a course page</option></select></label>
      <div class="course-meta"><span class="hint">Courses linked on this page</span><button class="refresh text-button">Refresh</button></div>
      <div class="progress" hidden><span></span></div><p class="percent"></p>
      <div class="section-title"><h2>Videos</h2><span>4 at a time</span></div>
      <div class="actions"><button data-action="scan-video">Scan video</button><button class="primary" data-action="complete-video">Complete video</button></div>
      <div class="section-title"><h2>Quizzes</h2><span>3 at a time</span></div>
      <div class="actions"><button data-action="scan-quiz">Scan quizz</button><button class="primary" data-action="complete-quiz">Complete quizz</button></div>
      <div class="actions"><button class="import">Import quizz</button><button class="export">Export quizz</button></div>
      <p class="hint">Either Complete button continues through videos and quizzes as prerequisites unlock. Stops when complete or blocked.</p>
      <details><summary>AI prompt & answer source</summary><p class="hint">Export JSON, give it to an AI with this prompt, then import the returned JSON. Answers match by question and choices.</p><textarea class="prompt" readonly aria-label="AI prompt"></textarea><button class="copy">Copy prompt</button><label class="field">GitHub answer repository<input class="repository" aria-label="GitHub answer repository" placeholder="owner/repository" maxlength="200"></label><button class="save-repository">Save repository</button><p class="hint">Existing answers may need review. Imported answers override matching shared answers. Importing never submits a quiz.</p></details>
      <div class="status-area"><p class="status" role="status" aria-live="polite">Open the signed-in portal tab.</p><button class="stop" hidden>Stop</button></div>
      <ol class="results" aria-label="Activity results"></ol>
      <input class="file" type="file" accept=".json,application/json" hidden>
    </div>`;
  root.append(shell);
  const $ = selector => shell.querySelector(selector);
  let pending = false;
  const showError = error => { $(".status").textContent = error.message || "Could not reach the portal. Refresh its tab."; };
  const call = async data => {
    const result = await command(data);
    if (result?.error) throw new Error(result.error);
    if (result?.courses) render(result);
    return result;
  };
  const run = operation => async () => {
    if (pending) return;
    pending = true;
    try { await operation(); } catch (error) { showError(error); }
    finally { pending = false; }
  };
  let theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  const applyTheme = () => { shell.dataset.theme = theme; $(".theme").title = `Switch to ${theme === "dark" ? "light" : "dark"} mode`; };
  chrome.storage.local.get("dashboardTheme").then(data => { theme = data.dashboardTheme ?? theme; applyTheme(); });
  applyTheme();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.dashboardTheme) { theme = changes.dashboardTheme.newValue; applyTheme(); }
  });
  $(".theme").onclick = run(async () => { theme = theme === "dark" ? "light" : "dark"; applyTheme(); await chrome.storage.local.set({ dashboardTheme: theme }); });
  $(".launcher").onclick = () => { $(".panel").hidden = !$(".panel").hidden; $(".launcher").setAttribute("aria-expanded", String(!$(".panel").hidden)); };
  if (injected) $(".close").onclick = () => { $(".panel").hidden = true; $(".launcher").setAttribute("aria-expanded", "false"); };
  $(".refresh").onclick = run(() => call({ action: "state" }));
  $(".courses").onchange = run(() => call({ action: "select", courseId: Number($(".courses").value) }));
  shell.querySelectorAll("[data-action]").forEach(button => { button.onclick = run(() => call({ action: button.dataset.action })); });
  $(".stop").onclick = run(() => call({ action: "stop" }));
  $(".prompt").value = AI_PROMPT;
  $(".copy").onclick = run(async () => {
    try { await navigator.clipboard.writeText(AI_PROMPT); $(".status").textContent = "Prompt copied."; }
    catch { $(".prompt").focus(); $(".prompt").select(); $(".status").textContent = "Press Ctrl+C to copy the selected prompt."; }
  });
  chrome.storage.local.get("answerRepository").then(data => { $(".repository").value = data.answerRepository ?? "AntiTamper/BDHV-autocomplete"; });
  $(".save-repository").onclick = run(async () => {
    const value = $(".repository").value.trim();
    if (!/^[\w.-]+\/[\w.-]+$/u.test(value)) throw new Error("Use owner/repository.");
    await chrome.storage.local.set({ answerRepository: value });
    $(".status").textContent = "Repository saved. Scan quizzes to check shared answers.";
  });
  $(".import").onclick = () => $(".file").click();
  $(".file").onchange = run(async () => {
    const file = $(".file").files[0];
    $(".file").value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) throw new Error("JSON file must be 2 MB or smaller.");
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error("File is not valid JSON."); }
    await call({ action: "import", file: data });
  });
  $(".export").onclick = run(async () => {
    const result = await call({ action: "export" });
    const blob = new Blob([JSON.stringify(result.file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `bdhv-course-${result.file.courseId}-quizzes.json`;
    root.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    $(".status").textContent = "JSON exported. AI prompt is available below the buttons.";
  });
  function render(state) {
    const select = $(".courses");
    const options = state.courses ?? [];
    const signature = JSON.stringify(options);
    if (select.dataset.signature !== signature) {
      select.replaceChildren(...(options.length ? options : [{ id: "", title: "Open a course page" }]).map(course => {
        const option = document.createElement("option"); option.value = course.id; option.textContent = course.title; return option;
      }));
      select.dataset.signature = signature;
    }
    select.value = state.selected ?? "";
    select.disabled = state.busy;
    shell.querySelectorAll("[data-action], .import, .export").forEach(button => { button.disabled = state.busy || !state.selected; });
    $(".stop").hidden = !state.busy;
    $(".status").textContent = state.status;
    $(".progress").hidden = !Number.isFinite(state.percent);
    $(".progress span").style.width = `${state.percent ?? 0}%`;
    $(".percent").textContent = Number.isFinite(state.percent) ? `${state.percent}% course progress · confirmed by portal` : "";
    $(".results").replaceChildren(...(state.rows ?? []).map(row => {
      const li = document.createElement("li"); const title = document.createElement("span"); const status = document.createElement("small");
      title.textContent = row.title; status.textContent = row.status; li.append(title, status); return li;
    }));
  }
  return render;
}
