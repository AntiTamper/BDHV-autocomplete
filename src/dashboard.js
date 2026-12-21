import { createBackend, BackendError } from "./backend.js";
import { validateFile, matchAnswers, entriesOf, parallel } from "./exchange.js";
import { mountUI } from "./ui.js";
import { describeBlock } from "./conditions.js";

export function startDashboard() {
  const courses = new Map();
  const scans = new Map();
  let selected = null;
  let controller = null;
  let state = { courses: [], selected: null, busy: false, status: "Choose a detected course.", rows: [], percent: null };
  let notify = () => {};
  const send = (type, data = {}) => chrome.runtime.sendMessage({ type: `dashboard:${type}`, courseId: selected, ...data });
  const publish = () => { notify(state); };
  const update = patch => { state = { ...state, ...patch }; publish(); };
  const apiFor = id => createBackend({ courseId: id, beforeWrite: async () => {
    if (controller?.signal.aborted) throw new DOMException("Cancelled", "AbortError");
  } });

  function discover() {
    const previous = JSON.stringify([...courses]);
    for (const node of [null, ...document.querySelectorAll('a[href*="/detail-course/"]')]) {
      const url = new URL(node?.href ?? location.href);
      if (url.origin !== location.origin) continue;
      const match = url.pathname.match(/^\/students\/detail-course\/([1-9]\d*)\/?$/u);
      if (!match) continue;
      const id = Number(match[1]);
      if (!Number.isSafeInteger(id)) continue;
      const title = node?.textContent?.replace(/\s+/gu, " ").trim();
      if (!courses.has(id) || title && courses.get(id).title.startsWith("Course ")) courses.set(id, { id, title: title?.slice(0, 240) || `Course ${id}` });
      if (selected === null) selected = id;
    }
    if (previous !== JSON.stringify([...courses])) update({ courses: [...courses.values()], selected });
  }

  async function bank(id) {
    const local = (await chrome.storage.local.get(`quiz.answers.${id}`))[`quiz.answers.${id}`];
    let bundled = [];
    try {
      const response = await fetch(chrome.runtime.getURL(`answers/${id}.json`));
      if (response.ok) bundled = entriesOf(await response.json());
    } catch {}
    const remote = await send("bank", { courseId: id });
    let remoteEntries = [];
    if (remote?.file) {
      if (remote.file.version === 1 && Array.isArray(remote.file.entries)) {
        // Legacy answer bank is validated against fresh question options before use.
        remoteEntries = remote.file.entries.filter(e => typeof e.question === "string" && Array.isArray(e.options) && e.options.every(x => typeof x === "string") && Array.isArray(e.answers) && e.answers.every(x => typeof x === "string" && e.options.includes(x)));
      } else remoteEntries = entriesOf(validateFile(remote.file, id));
    }
    const imported = local ? entriesOf(validateFile(local, id)) : [];
    const signature = e => JSON.stringify([e.question.normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase(), e.options.map(x => x.normalize("NFC").replace(/\s+/gu, " ").trim().toLowerCase()).sort()]);
    const overrides = new Set(imported.filter(e => e.answers.length).map(signature));
    return { entries: [...bundled, ...remoteEntries].filter(e => !overrides.has(signature(e))).concat(imported), source: remote?.error ?? remote?.source ?? "Local answers" };
  }

  async function execute(action) {
    if (state.busy) throw new Error("Wait for the current operation or stop it.");
    const id = selected;
    if (!id || !courses.has(id)) throw new Error("Choose a detected course first.");
    update({ busy: true, status: "Starting…" });
    const lock = await send("lock");
    if (!lock?.ok) { update({ busy: false }); throw new Error(lock?.error || "Could not start operation."); }
    controller = new AbortController();
    const signal = controller.signal;
    const started = performance.now();
    update({ busy: true, status: "Reading course…", rows: [] });
    try {
      const course = await apiFor(id).readCourse(signal);
      if (course.suspended) throw new Error("The portal has suspended this course.");
      courses.set(id, { id, title: course.title });
      update({ courses: [...courses.values()], percent: course.percent });
      const completing = action.startsWith("complete-");
      const activities = course.activities.filter(x => completing || x.type === (action.includes("quiz") ? "quiz" : "video"));
      const quizActivities = activities.filter(x => x.type === "quiz");
      const quizAction = quizActivities.length > 0;
      const answers = quizAction ? await bank(id) : null;
      const previousScan = scans.get(id) ?? (await chrome.storage.local.get(`quiz.scan.${id}`))[`quiz.scan.${id}`];
      const records = quizAction ? quizActivities.map(activity => ({ lessonId: activity.id, title: activity.title,
        questions: previousScan?.quizzes?.find(q => q.lessonId === activity.id)?.questions ?? [] })) : [];
      const rows = activities.map(x => ({ id: x.id, title: x.title, status: "Waiting" }));
      let done = 0;
      let failed = 0;
      const checked = new Set();
      const confirmed = new Set();
      const waiting = new Map();
      let pending = activities;
      let pass = 0;
      let outcomes = [];
      update({ rows, status: `${activities.length} activities found.${completing ? " Completing videos and quizzes as prerequisites unlock." : ""}` });
      do {
      const before = confirmed.size;
      const handleActivity = async activity => {
        waiting.delete(activity.id);
        const index = activities.findIndex(item => item.id === activity.id);
        const api = apiFor(id);
        const mark = status => { rows[index].status = status; update({ rows: [...rows], status: `${done}/${activities.length} checked · ${((performance.now() - started) / 1000).toFixed(1)}s` }); };
        mark("Reading");
        try {
          if (activity.type === "other") { mark(activity.complete ? "Already complete" : "Needs portal action · unsupported activity type"); return; }
          if (activity.type === "video") {
            const lesson = await api.readLesson(activity.id, signal);
            if (lesson.blocked) throw new BackendError("locked", lesson.conditions.map(c => ({ message: c.code, location: c.lessonId })));
            if (completing) {
              mark("Sending progress");
              const progress = await api.setVideoProgress(activity.id, signal);
              if (!progress.progress) throw new Error("100% progress was not confirmed.");
              const result = await api.completeLesson(activity.id, signal);
              if (!result.complete) throw new Error("Completion was not confirmed.");
              confirmed.add(activity.id);
              mark("100% · Complete");
            } else mark(lesson.complete ? "Complete" : lesson.blocked ? "Locked" : "Pending");
          } else {
            if (activity.complete && completing) { mark("Already complete"); return; }
            let quiz;
            try { quiz = await api.readQuiz(activity.id, signal); }
            catch (error) {
              if (activity.complete) { mark("Complete · questions unavailable"); return; }
              if (!completing || !(error instanceof BackendError) || error.kind !== "server") throw error;
              const failedAttempt = await api.readFailedAttempt(activity.id, signal);
              quiz = await api.retryQuiz(activity.id, failedAttempt, signal);
            }
            if (quiz.complete && completing) {
              const result = await api.readResult(activity.id, signal);
              if (result.passed) { mark("Passed · portal syncing"); return; }
              const failedAttempt = await api.readFailedAttempt(activity.id, signal);
              quiz = await api.retryQuiz(activity.id, failedAttempt, signal);
            }
            if (quiz.blocked || !quiz.supported) throw new Error(quiz.blocked ? "Locked by portal" : "Unsupported question format");
            let matches = matchAnswers(quiz.questions, answers.entries);
            const record = { lessonId: activity.id, title: activity.title, questions: quiz.questions.map((q, i) => ({ question: q.text, type: q.type, options: q.options, answers: matches[i] ?? [] })) };
            records[records.findIndex(item => item.lessonId === activity.id)] = record;
            if (action === "scan-quiz") { mark(`${matches.filter(Boolean).length}/${matches.length} answers found`); return; }
            if (!matches.every(x => x?.length)) { mark("Needs answers · export JSON"); return; }
            if (!quiz.inProgress) quiz = await api.startQuiz(activity.id, signal);
            // Re-resolve against refreshed question and option IDs after starting or retrying.
            matches = matchAnswers(quiz.questions, answers.entries);
            if (!matches.every(x => x?.length)) throw new Error("Questions changed; scan and export again.");
            mark("Submitting");
            const result = await api.submitQuiz(activity.id, quiz.questions.map((q, i) => ({ key: q.key, answers: matches[i] })), signal, { id: quiz.id, startedAt: quiz.startedAt });
            if (!result.complete) throw new Error("Submission result not confirmed. Check the portal before retrying.");
            if (result.passed) confirmed.add(activity.id);
            mark(result.passed ? "Passed" : "Not passed · review answers");
          }
        } catch (error) {
          const blocked = describeBlock(error, activity, course);
          if (blocked && !signal.aborted) {
            mark(blocked.text);
            if (blocked.retryable && action.startsWith("complete-")) waiting.set(activity.id, { activity, dependencies: blocked.dependencyIds });
            return;
          }
          failed++;
          mark(signal.aborted ? "Stopped · verify portal" : error instanceof BackendError ? `Portal error: ${error.kind}` : error.message);
        } finally { checked.add(activity.id); done = checked.size; }
      };
      outcomes = (await Promise.all([
        parallel(pending.filter(item => item.type === "video"), 4, handleActivity, signal),
        parallel(pending.filter(item => item.type === "quiz"), 3, handleActivity, signal),
        parallel(pending.filter(item => item.type === "other"), 1, handleActivity, signal),
      ])).flat();
      pending = [];
      if (confirmed.size > before && waiting.size && !signal.aborted) {
        const latest = await apiFor(id).readCourse(signal);
        course.activities = latest.activities;
        pending = [...waiting.values()].filter(item => item.dependencies.every(dependency => latest.activities.some(a => a.id === dependency && a.complete))).map(item => item.activity);
        update({ percent: latest.percent, status: "Prerequisites changed · rechecking dependent lessons" });
      }
      } while (pending.length && !signal.aborted && ++pass < activities.length);
      if (quizAction) {
        records.sort((a, b) => a.lessonId - b.lessonId);
        scans.set(id, { version: 2, courseId: id, title: course.title, quizzes: records });
        await chrome.storage.local.set({ [`quiz.scan.${id}`]: scans.get(id) });
      }
      const latest = signal.aborted ? null : await apiFor(id).readCourse(signal);
      if (latest) update({ percent: latest.percent });
      const complete = latest?.percent === 100 && latest.remaining === 0 && latest.completed > 0;
      const blockedCount = rows.filter(row => /^(Blocked|Not open|Deadline|Enrollment|Locked|Portal requirement|Needs|Not passed|Unsupported)/u.test(row.status)).length;
      const result = signal.aborted ? "Stopped" : completing ? complete ? "Course complete" : "Stopped · course has blockers or pending portal confirmation" : "Finished";
      update({ status: `${result}: ${done}/${activities.length} checked, ${blockedCount} blocked, ${failed} errors · ${((performance.now() - started) / 1000).toFixed(1)}s.${answers ? ` ${answers.source}` : ""}` });
      return outcomes.length;
    } finally {
      controller = null;
      update({ busy: false });
      await send("unlock", { courseId: id });
    }
  }

  async function command(message) {
    if (message.action === "state") { discover(); return state; }
    if (message.action === "stop") { controller?.abort(); return state; }
    if (state.busy) throw new Error("Wait for the current operation or stop it.");
    if (message.action === "select") {
      if (!courses.has(Number(message.courseId))) throw new Error("Course not detected on this page.");
      selected = Number(message.courseId);
      update({ selected, rows: [], percent: null, status: "Ready. Scan videos or quizzes to begin." });
      return state;
    }
    if (message.action === "export") {
      const file = scans.get(selected) ?? (await chrome.storage.local.get(`quiz.scan.${selected}`))[`quiz.scan.${selected}`];
      if (!file) throw new Error("Scan quizzes first.");
      return { file };
    }
    if (message.action === "import") {
      const file = validateFile(message.file, selected);
      await chrome.storage.local.set({ [`quiz.answers.${selected}`]: file });
      update({ status: `${entriesOf(file).filter(q => q.answers.length).length} answers imported. Scan quizzes to check coverage.` });
      return state;
    }
    if (["scan-video", "complete-video", "scan-quiz", "complete-quiz"].includes(message.action)) {
      void execute(message.action).catch(error => update({ busy: false, status: error.message }));
      return state;
    }
    throw new Error("Unknown action.");
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || message?.type !== "dashboard:command") return;
    command(message).then(respond, error => respond({ error: error.message }));
    return true;
  });
  const host = document.createElement("div");
  host.id = "bdhv-course-dashboard";
  document.documentElement.append(host);
  const root = host.attachShadow({ mode: "closed" });
  notify = mountUI(root, command, { injected: true });
  discover();
  const observer = new MutationObserver(() => { clearTimeout(discover.timer); discover.timer = setTimeout(discover, 300); });
  observer.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("pagehide", () => { controller?.abort(); observer.disconnect(); });
  publish();
}
