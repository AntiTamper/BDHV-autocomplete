import { AI_PROMPT, MAX_FILE_BYTES, isValidRepository, entriesOf } from "./exchange.js";

function rowTone(status) {
  if (/percentage sync blocked/u.test(status)) return "warn";
  if (/^(100%|Complete|Already complete|Passed|\d+\/\d+ answers)/u.test(status)) return "ok";
  if (/^(Portal error|Stopped|Questions changed|Submission|Completion|Portal rejected)/u.test(status)) return "err";
  if (/^(Blocked|Not open|Not started|Deadline|Enrollment|Locked|Portal requirement|Needs|Not passed|Failed|Unsupported)/u.test(status)) return "warn";
  return "info";
}

function formatPercent(value) {
  return Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
}

export function mountUI(root, command, { injected = false } = {}) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = chrome.runtime.getURL("popup.css");
  root.append(link);
  const shell = document.createElement("section");
  shell.className = injected ? "shell injected" : "shell";
  shell.innerHTML = `<button class="launcher" type="button" aria-expanded="false">Course Helper</button>
    <div class="panel" ${injected ? "hidden" : ""}>
      <header>
        <div><span class="eyebrow">BDHV</span><h1>Course Helper</h1></div>
        <div class="header-actions">
          <button class="theme" type="button" title="Switch light or dark mode" aria-label="Switch light or dark mode">◐</button>
          ${injected ? '<button class="close" type="button" aria-label="Close panel">×</button>' : ""}
        </div>
      </header>
      <p class="build-info hint"></p>
      <label class="field">Course<select class="courses"><option value="">Open a course page first</option></select></label>
      <div class="course-meta"><span class="hint">Courses found on this page</span><button class="refresh text-button" type="button">Refresh list</button></div>
      <div class="progress" hidden><span></span></div><p class="percent"></p>

      <label class="field">Completion mode<select class="run-mode"><option value="concurrent">Concurrent</option><option value="in-order">In order</option></select></label>
      <p class="hint">Concurrent runs up to 4 videos and 3 quizzes. Prerequisite courses switch to in order when required.</p>
      <button type="button" class="primary complete-all" data-action="complete-all">Complete all · videos and quizzes</button>

      <div class="section-title"><h2>Videos</h2><span>Videos only</span></div>
      <div class="actions">
        <button type="button" data-action="scan-video">Check videos</button>
        <button type="button" class="primary" data-action="complete-video">Complete videos</button>
      </div>

      <div class="section-title"><h2>Quizzes</h2><span>Quizzes only</span></div>
      <div class="actions">
        <button type="button" data-action="scan-quiz">Check quizzes</button>
        <button type="button" class="primary" data-action="complete-quiz">Complete quizzes</button>
      </div>
      <div class="actions">
        <button type="button" class="export">Save questions</button>
        <button type="button" class="import">Load answers</button>
      </div>

      <div class="export-banner" role="alert" hidden>
        <p class="export-banner-title">Already-completed questions found</p>
        <p class="export-banner-text"></p>
        <div class="export-banner-actions">
          <button type="button" class="primary export-incomplete">Unfinished only</button>
          <button type="button" class="export-all">Save all</button>
          <button type="button" class="export-cancel">Cancel</button>
        </div>
      </div>

      <p class="hint">Complete all alternates between videos and quizzes as prerequisites unlock. Unknown answers and unsupported activities stop with an explanation.</p>

      <details>
        <summary>Get quiz answers with AI</summary>
        <ol class="steps">
          <li>Click <strong>Check quizzes</strong>, then <strong>Save questions</strong>.</li>
          <li>Click <strong>Copy AI instructions</strong> and send them with the saved file to any AI.</li>
          <li>Save the AI reply as a JSON file, then click <strong>Load answers</strong> (use the on-page panel if the browser popup closes).</li>
        </ol>
        <textarea class="prompt" readonly aria-label="AI instructions"></textarea>
        <button type="button" class="copy">Copy AI instructions</button>
        <label class="field">Shared answer source (optional)<input class="repository" aria-label="Shared answer source" placeholder="owner/repository" maxlength="200"></label>
        <button type="button" class="save-repository">Save source</button>
        <p class="hint">Your loaded answers always take priority. Loading a file never submits a quiz automatically.</p>
      </details>

      <div class="status-area"><p class="status" role="status" aria-live="polite">Open the signed-in portal tab to begin.</p><button type="button" class="stop" hidden>Stop</button></div>
      <ol class="results" aria-label="Lesson progress"></ol>
      <input class="file" type="file" accept=".json,application/json" hidden>
    </div>`;
  root.append(shell);
  const $ = selector => shell.querySelector(selector);
  let pending = false;
  let lastRemoteStatus = null;
  let notice = null;

  const setNotice = text => {
    notice = text;
    $(".status").textContent = text;
  };
  const hideExportBanner = () => { $(".export-banner").hidden = true; };
  const showError = error => {
    setNotice(error?.message || "Could not connect to the portal tab. Refresh the page and try again.");
  };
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

  const preferredTheme = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  let theme = preferredTheme();
  const applyTheme = () => {
    shell.dataset.theme = theme;
    if (!injected) document.documentElement.dataset.theme = theme;
    $(".theme").title = `Switch to ${theme === "dark" ? "light" : "dark"} mode`;
  };
  chrome.storage.local.get("dashboardTheme").then(data => { theme = data.dashboardTheme ?? preferredTheme(); applyTheme(); });
  applyTheme();
  const applyRunMode = value => { $(".run-mode").value = value === "in-order" ? "in-order" : "concurrent"; };
  chrome.storage.local.get("dashboardRunMode").then(data => applyRunMode(data.dashboardRunMode));
  $(".run-mode").onchange = run(async () => {
    await chrome.storage.local.set({ dashboardRunMode: $(".run-mode").value });
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.dashboardTheme) {
      theme = changes.dashboardTheme.newValue ?? preferredTheme();
      applyTheme();
    }
    if (changes.answerRepository && root.activeElement !== $(".repository")) {
      $(".repository").value = changes.answerRepository.newValue ?? "AntiTamper/BDHV-autocomplete";
    }
    if (changes.dashboardRunMode && !$(".run-mode").disabled) applyRunMode(changes.dashboardRunMode.newValue);
  });

  $(".theme").onclick = run(async () => {
    theme = theme === "dark" ? "light" : "dark";
    applyTheme();
    await chrome.storage.local.set({ dashboardTheme: theme });
  });
  $(".launcher").onclick = () => {
    $(".panel").hidden = !$(".panel").hidden;
    $(".launcher").setAttribute("aria-expanded", String(!$(".panel").hidden));
  };
  if (injected) {
    $(".close").onclick = () => {
      $(".panel").hidden = true;
      $(".launcher").setAttribute("aria-expanded", "false");
    };
  }
  $(".refresh").onclick = run(async () => {
    notice = null;
    hideExportBanner();
    await call({ action: "state" });
  });
  $(".courses").onchange = run(async () => {
    if (!$(".courses").value) return;
    notice = null;
    hideExportBanner();
    await call({ action: "select", courseId: Number($(".courses").value) });
  });
  shell.querySelectorAll("[data-action]").forEach(button => {
    button.onclick = run(async () => {
      notice = null;
      hideExportBanner();
      const action = button.dataset.action;
      await call(action.startsWith("complete-") ? { action, inOrder: $(".run-mode").value === "in-order" } : { action });
    });
  });
  // Stop must never be blocked by another pending UI operation.
  $(".stop").onclick = async () => {
    notice = null;
    try { await call({ action: "stop" }); } catch (error) { showError(error); }
  };

  $(".prompt").value = AI_PROMPT;
  $(".copy").onclick = run(async () => {
    try { await navigator.clipboard.writeText(AI_PROMPT); setNotice("AI instructions copied."); }
    catch { $(".prompt").focus(); $(".prompt").select(); setNotice("Press Ctrl+C to copy the selected instructions."); }
  });

  chrome.storage.local.get("answerRepository").then(data => {
    $(".repository").value = data.answerRepository ?? "AntiTamper/BDHV-autocomplete";
  });
  $(".save-repository").onclick = run(async () => {
    const value = $(".repository").value.trim();
    if (!isValidRepository(value)) throw new Error("Enter source as owner/repository (without . or ..).");
    await chrome.storage.local.set({ answerRepository: value });
    setNotice("Answer source saved. Click Check quizzes to update.");
  });

  $(".import").onclick = () => { hideExportBanner(); $(".file").click(); };
  $(".file").onchange = run(async () => {
    const file = $(".file").files[0];
    $(".file").value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) throw new Error("Answer file must be 2 MB or smaller.");
    let data;
    try { data = JSON.parse(await file.text()); } catch { throw new Error("That file is not valid JSON."); }
    notice = null;
    await call({ action: "import", file: data });
  });

  function downloadExport(file) {
    if (!file) throw new Error("Could not save quiz questions.");
    const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `bdhv-course-${file.courseId}-quizzes.json`;
    root.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    const questions = entriesOf(file);
    const unanswered = questions.filter(q => !q.answers?.length).length;
    const populated = file.quizzes.filter(q => q.questions?.length > 0).length;
    setNotice(`Saved ${questions.length} question${questions.length === 1 ? "" : "s"} (${unanswered} without answers) from ${populated}/${file.quizzes.length} quizzes.`);
  }

  function showExportPrompt(summary) {
    const banner = $(".export-banner");
    const incompleteBtn = $(".export-incomplete");
    const allBtn = $(".export-all");
    if (summary.incompleteQuestions === 0) {
      $(".export-banner-text").textContent = `All ${summary.completedQuestions} found question${summary.completedQuestions === 1 ? "" : "s"} are from quizzes you already finished (${summary.completedQuizzes}/${summary.totalQuizzes} quizzes). Save them anyway?`;
      incompleteBtn.hidden = true;
      allBtn.classList.add("primary");
      allBtn.textContent = `Save completed (${summary.completedQuestions})`;
    } else {
      $(".export-banner-text").textContent = `Found ${summary.completedQuestions} questions from finished quizzes and ${summary.incompleteQuestions} from unfinished quizzes. Save finished ones too?`;
      incompleteBtn.hidden = false;
      incompleteBtn.textContent = `Unfinished only (${summary.incompleteQuestions})`;
      allBtn.classList.remove("primary");
      allBtn.textContent = `Save all (${summary.totalQuestions})`;
    }
    banner.hidden = false;
    setNotice("Choose above whether to include already-finished quiz questions.");
  }

  $(".export").onclick = run(async () => {
    const result = await call({ action: "export", mode: "check" });
    if (result?.confirmCompleted && result.summary) {
      showExportPrompt(result.summary);
      return;
    }
    hideExportBanner();
    downloadExport(result?.file);
  });
  $(".export-incomplete").onclick = run(async () => {
    hideExportBanner();
    const result = await call({ action: "export", mode: "incomplete" });
    downloadExport(result?.file);
  });
  $(".export-all").onclick = run(async () => {
    hideExportBanner();
    const result = await call({ action: "export", mode: "all" });
    downloadExport(result?.file);
  });
  $(".export-cancel").onclick = () => {
    hideExportBanner();
    setNotice("Cancelled saving questions.");
  };

  function render(state) {
    const select = $(".courses");
    const options = state.courses ?? [];
    const signature = JSON.stringify(options);
    if (select.dataset.signature !== signature) {
      select.replaceChildren(...(options.length ? options : [{ id: "", title: "Open a course page first" }]).map(course => {
        const option = document.createElement("option");
        option.value = course.id;
        option.textContent = course.id ? `#${course.id} · ${course.title}` : course.title;
        return option;
      }));
      select.dataset.signature = signature;
    }
    select.value = state.selected ?? "";
    const version = chrome.runtime.getManifest?.().version ?? "unknown";
    const differentPage = state.pageCourseId && state.selected && state.pageCourseId !== state.selected;
    $(".build-info").textContent = `v${version}${state.selected ? ` · selected course #${state.selected}` : ""}${differentPage ? ` · this tab shows course #${state.pageCourseId}` : ""}`;
    select.disabled = Boolean(state.busy);
    $(".run-mode").disabled = Boolean(state.busy);
    shell.querySelectorAll("[data-action], .import, .export").forEach(button => {
      button.disabled = Boolean(state.busy) || !state.selected;
    });
    if (state.busy) hideExportBanner();
    $(".stop").hidden = !state.busy;
    if (state.status !== lastRemoteStatus) {
      lastRemoteStatus = state.status;
      notice = null;
    }
    if (notice === null) $(".status").textContent = state.status;
    const hasPercent = Number.isFinite(state.percent);
    $(".progress").hidden = !hasPercent;
    const pct = hasPercent ? formatPercent(state.percent) : 0;
    $(".progress span").style.width = `${pct}%`;
    $(".percent").textContent = hasPercent ? `${pct}% completed · confirmed by portal` : "";
    $(".results").replaceChildren(...(state.rows ?? []).map(row => {
      const li = document.createElement("li");
      li.className = `row-${rowTone(row.status)}`;
      const title = document.createElement("span");
      const status = document.createElement("small");
      title.textContent = row.title;
      status.textContent = row.status;
      li.append(title, status);
      return li;
    }));
  }
  return render;
}
