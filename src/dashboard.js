import { createBackend, BackendError } from "./backend.js";
import {
  validateFile,
  validateBankEntries,
  entrySignature,
  matchAnswers,
  entriesOf,
  summarizeScan,
  buildExportFile,
  parallel,
} from "./exchange.js";
import { mountUI } from "./ui.js";
import { describeBlock } from "./conditions.js";

const COURSE_LINK_SELECTOR = 'a[href*="/detail-course/"], a[href*="/course/detail/"]';
const COURSE_URL_PATTERN = /^\/(?:(?:edu\/)?students\/detail-course|(?:edu\/)?course\/detail)\/([1-9]\d*)\/?$/u;
const BLOCKER_STATUS = /^(Blocked|Not open|Not started|Deadline|Enrollment|Locked|Portal requirement|Needs|Not passed|Failed|Unsupported)/u;

const WATCH_POLL_MS = 10_000;

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Cancelled", "AbortError")); return; }
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(new DOMException("Cancelled", "AbortError")); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins > 0 ? (secs > 0 ? `${mins}m ${secs}s` : `${mins}m`) : `${secs}s`;
}

function withAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new DOMException("Cancelled", "AbortError"));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(new DOMException("Cancelled", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => { signal.removeEventListener("abort", onAbort); resolve(value); },
      error => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

function parseCourseId(href, origin) {
  try {
    const url = new URL(href, origin);
    if (url.origin !== origin) return null;
    const match = url.pathname.match(COURSE_URL_PATTERN);
    if (!match) return null;
    const id = Number(match[1]);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function startDashboard() {
  const courses = new Map();
  const scans = new Map();
  let selected = null;
  let lastUrl = location.href;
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
    const previousCourses = JSON.stringify([...courses]);
    const previousSelected = selected;
    const currentUrlId = parseCourseId(location.href, location.origin);
    const urlChanged = location.href !== lastUrl;
    if (urlChanged) lastUrl = location.href;

    for (const node of [null, ...document.querySelectorAll(COURSE_LINK_SELECTOR)]) {
      const id = node ? parseCourseId(node.href, location.origin) : currentUrlId;
      if (!id) continue;
      const rawTitle = node?.textContent?.replace(/\s+/gu, " ").trim()
        || node?.getAttribute("title")?.replace(/\s+/gu, " ").trim()
        || node?.getAttribute("aria-label")?.replace(/\s+/gu, " ").trim()
        || "";
      if (!courses.has(id) || (rawTitle && courses.get(id).title.startsWith("Course "))) {
        courses.set(id, { id, title: rawTitle.slice(0, 240) || `Course ${id}` });
      }
      if (selected === null) selected = currentUrlId && courses.has(currentUrlId) ? currentUrlId : id;
    }

    if (urlChanged && !state.busy && currentUrlId && courses.has(currentUrlId) && selected !== currentUrlId) {
      selected = currentUrlId;
      update({ courses: [...courses.values()], selected, rows: [], percent: null, status: "Ready. Scan videos or quizzes to begin." });
      return;
    }

    if (previousCourses !== JSON.stringify([...courses]) || previousSelected !== selected || state.selected !== selected) {
      update({ courses: [...courses.values()], selected });
    }
  }

  async function bank(id, signal) {
    const localStored = await withAbort(chrome.storage.local.get(`quiz.answers.${id}`), signal);
    const local = localStored[`quiz.answers.${id}`];

    let bundled = [];
    try {
      const response = await fetch(chrome.runtime.getURL(`answers/${id}.json`), { signal });
      if (response.ok) bundled = validateBankEntries(await response.json(), id);
    } catch (error) {
      if (signal?.aborted || error?.name === "AbortError") throw new DOMException("Cancelled", "AbortError");
    }

    let remote = null;
    try {
      remote = await withAbort(send("bank", { courseId: id }), signal);
    } catch (error) {
      if (signal?.aborted || error?.name === "AbortError") throw new DOMException("Cancelled", "AbortError");
      remote = { error: "GitHub lookup failed. Local answers remain available." };
    }

    let remoteEntries = [];
    let source = remote?.error ?? remote?.source ?? "Local answers";
    if (remote?.file) {
      try {
        remoteEntries = validateBankEntries(remote.file, id);
      } catch {
        remoteEntries = [];
        source = "Invalid GitHub answer file. Local answers remain available.";
      }
    }

    let imported = [];
    if (local) {
      try {
        imported = validateBankEntries(local, id);
      } catch {
        imported = [];
      }
    }

    const importedKeys = new Set(imported.filter(e => e.answers.length).map(entrySignature));
    const remoteFiltered = remoteEntries.filter(e => !importedKeys.has(entrySignature(e)));
    const remoteKeys = new Set(remoteFiltered.filter(e => e.answers.length).map(entrySignature));
    const bundledFiltered = bundled.filter(e => !importedKeys.has(entrySignature(e)) && !remoteKeys.has(entrySignature(e)));
    return { entries: [...bundledFiltered, ...remoteFiltered, ...imported], source };
  }

  function upsertRecord(records, activity, questions, matches, completed) {
    const record = {
      lessonId: activity.id,
      title: activity.title,
      completed: Boolean(completed),
      questions: questions.map((q, i) => ({
        question: q.text,
        type: q.type,
        options: q.options,
        answers: (Array.isArray(q.verifiedAnswers) && q.verifiedAnswers.length ? q.verifiedAnswers : null) ?? matches[i] ?? [],
      })),
    };
    const recordIndex = records.findIndex(item => item.lessonId === activity.id);
    if (recordIndex >= 0) records[recordIndex] = record;
    else records.push(record);
    return record;
  }

  async function execute(action, { inOrder = false } = {}) {
    if (state.busy) throw new Error("Wait for the current operation or stop it.");
    const id = selected;
    if (!id || !courses.has(id)) throw new Error("Choose a detected course first.");
    controller = new AbortController();
    const signal = controller.signal;
    update({ busy: true, status: "Starting…" });
    let locked = false;
    try {
      const lock = await send("lock", { courseId: id });
      if (!lock?.ok) throw new Error(lock?.error || "Could not start operation.");
      locked = true;
      if (signal.aborted) { update({ status: "Stopped." }); return 0; }
      const started = performance.now();
      update({ busy: true, status: "Reading course…", rows: [] });
      const course = await apiFor(id).readCourse(signal);
      if (course.suspended) throw new Error("The portal has suspended this course.");
      courses.set(id, { id, title: course.title });
      update({ courses: [...courses.values()], percent: course.percent });
      const completing = action.startsWith("complete-");
      const activities = course.activities.filter(x => completing || x.type === (action.includes("quiz") ? "quiz" : "video"));
      const quizActivities = activities.filter(x => x.type === "quiz");
      const quizAction = quizActivities.length > 0;
      const answers = quizAction ? await bank(id, signal) : null;
      const previousScan = scans.get(id) ?? (await chrome.storage.local.get(`quiz.scan.${id}`))[`quiz.scan.${id}`];
      const records = quizAction ? quizActivities.map(activity => {
        const prev = previousScan?.quizzes?.find(q => q.lessonId === activity.id);
        return {
          lessonId: activity.id,
          title: activity.title,
          completed: activity.complete === true,
          questions: Array.isArray(prev?.questions) ? prev.questions : [],
        };
      }) : [];
      const rows = activities.map(x => ({ id: x.id, title: x.title, status: "Waiting" }));
      let done = 0;
      let failed = 0;
      let watchRemaining = 0;
      let sequentialMode = Boolean(completing && inOrder);
      const checked = new Set();
      const settled = new Set();
      const confirmed = new Set();
      const waiting = new Map();
      let pending = activities;
      let pass = 0;
      let outcomes = [];
      update({
        rows,
        status: `${activities.length} activities found.${completing ? sequentialMode ? " Completing lessons in order (1 at a time)." : " Completing videos and quizzes as prerequisites unlock." : ""}`,
      });

      const handleActivity = async activity => {
        waiting.delete(activity.id);
        const index = activities.findIndex(item => item.id === activity.id);
        const api = apiFor(id);
        const elapsed = () => ((performance.now() - started) / 1000).toFixed(1);
        const modeTag = () => (completing && sequentialMode ? " · in-order" : "");
        const mark = status => {
          if (index >= 0) rows[index].status = status;
          update({ rows: [...rows], status: `${done}/${activities.length} checked${modeTag()} · ${elapsed()}s` });
        };
        const finish = (status, { isSettled = true } = {}) => {
          checked.add(activity.id);
          if (isSettled) settled.add(activity.id);
          done = checked.size;
          mark(status);
        };
        mark("Reading");
        try {
          if (activity.type === "other") {
            finish(activity.complete ? "Already complete" : "Needs portal action · unsupported activity type");
            return;
          }
          if (activity.type === "video") {
            if (completing && activity.complete) { finish("Already complete"); return; }
            const lesson = await api.readLesson(activity.id, signal);
            if (lesson.blocked) throw new BackendError("locked", lesson.conditions.map(c => ({ message: c.code, location: c.lessonId })));
            if (completing) {
              if (lesson.complete) { finish("Already complete"); return; }
              const remainingWatch = Number.isFinite(lesson.requiredSeconds) && lesson.requiredSeconds > 0 && Number.isFinite(lesson.learnedSeconds) && lesson.learnedSeconds < lesson.requiredSeconds
                ? Math.ceil(lesson.requiredSeconds - lesson.learnedSeconds)
                : 0;
              mark("Sending 100% progress");
              let progress;
              try {
                progress = await api.setVideoProgress(activity.id, signal);
              } catch (error) {
                if (!(error instanceof BackendError && error.kind === "participation")) throw error;
                if (!sequentialMode || !(lesson.requiredSeconds > 0)) {
                  finish(remainingWatch > 0
                    ? `Needs ${formatDuration(remainingWatch)} watch time · play video on portal first`
                    : "Needs portal watch time · play video on portal first");
                  return;
                }
                // Watch-and-advance: wait for the portal's own recorded watch time; send nothing the server has not recorded.
                const required = lesson.requiredSeconds;
                const deadline = performance.now() + (required * 2 + 300) * 1000;
                let learned = Number.isFinite(lesson.learnedSeconds) ? lesson.learnedSeconds : 0;
                let lastGain = performance.now();
                let reached = false;
                while (performance.now() < deadline) {
                  mark(`Watching ${formatDuration(learned)} / ${formatDuration(required)} · keep this video playing on the portal`);
                  await sleep(WATCH_POLL_MS, signal);
                  const current = await api.readLesson(activity.id, signal);
                  if (current.complete) { confirmed.add(activity.id); finish("100% · Complete"); return; }
                  const now = Number.isFinite(current.learnedSeconds) ? current.learnedSeconds : learned;
                  if (now > learned) lastGain = performance.now();
                  learned = now;
                  if (learned >= required) { reached = true; break; }
                  if (performance.now() - lastGain > 180_000) break;
                }
                if (!reached) {
                  finish(`Needs ${formatDuration(Math.max(0, required - learned))} watch time · open and play this video on the portal, then run again`);
                  return;
                }
                mark("Watch time reached · sending 100% progress");
                try {
                  progress = await api.setVideoProgress(activity.id, signal);
                } catch (retryError) {
                  if (retryError instanceof BackendError && retryError.kind === "participation") {
                    finish("Needs portal watch time · play video on portal first");
                    return;
                  }
                  throw retryError;
                }
              }
              if (!progress.progress) throw new Error(progress.rejected ? "Portal rejected video progress." : "100% progress was not confirmed.");
              mark("Confirming completion");
              let result = null;
              let primaryError = null;
              try {
                result = await api.completeLesson(activity.id, signal);
              } catch (error) {
                if (signal.aborted || error?.name === "AbortError" || (error instanceof BackendError && ["authentication", "condition", "locked"].includes(error.kind))) throw error;
                primaryError = error;
              }
              if (!result?.complete) {
                // Fallback to portal's official button-completion endpoint (learner/set-complete-course-content-basic).
                try {
                  const basic = await api.completeBasicLesson(activity.id, signal);
                  if (basic.complete) result = basic;
                } catch (basicError) {
                  if (signal.aborted || basicError?.name === "AbortError" || (basicError instanceof BackendError && ["authentication", "condition", "locked"].includes(basicError.kind))) throw basicError;
                  if (!primaryError) primaryError = basicError;
                }
              }
              if (!result?.complete) {
                if (remainingWatch > 0 || (primaryError instanceof BackendError && primaryError.kind === "participation")) {
                  finish(remainingWatch > 0
                    ? `Needs ${formatDuration(remainingWatch)} watch time · play video on portal first`
                    : "Needs portal watch time · play video on portal first");
                  return;
                }
                if (primaryError) throw primaryError;
                throw new Error(result?.rejected ? "Portal rejected completion (requirements not met)." : "Completion was not confirmed.");
              }
              confirmed.add(activity.id);
              finish("100% · Complete");
            } else {
              const remainingWatch = !lesson.complete && Number.isFinite(lesson.requiredSeconds) && lesson.requiredSeconds > 0 && Number.isFinite(lesson.learnedSeconds) && lesson.learnedSeconds < lesson.requiredSeconds
                ? Math.ceil(lesson.requiredSeconds - lesson.learnedSeconds)
                : 0;
              finish(lesson.complete ? "Complete" : remainingWatch > 0 ? `Pending · needs ${formatDuration(remainingWatch)} watch time` : "Pending");
              watchRemaining += remainingWatch;
            }
            return;
          }

          // Quiz activity
          if (!completing) {
            if (activity.complete) {
              let review;
              try { review = await api.readQuizReview(activity.id, signal); }
              catch (error) {
                if (signal.aborted || error?.name === "AbortError" || (error instanceof BackendError && ["authentication", "condition", "locked"].includes(error.kind))) throw error;
                finish("Complete · questions unavailable");
                return;
              }
              if (review.status === "ok" && review.questions.length > 0) {
                const matches = matchAnswers(review.questions, answers.entries);
                const saved = upsertRecord(records, activity, review.questions, matches, true);
                const verified = review.questions.filter(q => q.verifiedAnswers?.length).length;
                const answered = saved.questions.filter(q => q.answers.length).length;
                const total = saved.questions.length;
                if (!review.supported) {
                  finish(`Complete · ${total} questions (partial/unsupported format)`);
                } else if (verified === total) {
                  finish(`Complete · ${total} questions (${verified}/${total} verified)`);
                } else if (verified > 0) {
                  finish(`Complete · ${total} questions (${answered}/${total} answers, ${verified} verified)`);
                } else {
                  finish(`Complete · ${total} questions (${answered}/${total} answers)`);
                }
                return;
              }
              finish(review.status === "review-disabled" ? "Complete · review disabled by portal" : "Complete · questions unavailable");
              return;
            }

            let quiz;
            try {
              quiz = await api.readQuiz(activity.id, signal);
            } catch (error) {
              if (!(error instanceof BackendError) || error.kind !== "server") throw error;
              let review;
              try { review = await api.readQuizReview(activity.id, signal); }
              catch (reviewError) {
                if (signal.aborted || reviewError?.name === "AbortError" || (reviewError instanceof BackendError && ["authentication", "condition", "locked"].includes(reviewError.kind))) throw reviewError;
                throw error;
              }
              if (review.status === "not-started") {
                finish("Not started · click Finish quizzes to load");
                return;
              }
              if (review.status === "ok" && review.questions.length > 0) {
                const matches = matchAnswers(review.questions, answers.entries);
                upsertRecord(records, activity, review.questions, matches, review.passed);
                if (review.passed) finish(`Passed · portal syncing (${review.questions.length} questions)`);
                else if (review.retakesLeft === 0) finish(`Failed · no retakes left (${review.questions.length} questions)`);
                else finish(`Failed attempt · ${review.questions.length} questions (click Finish quizzes to retry)`);
                return;
              }
              if (review.status === "review-disabled") {
                if (review.passed) finish("Passed · portal syncing");
                else if (review.retakesLeft === 0) finish("Failed · no retakes left");
                else finish("Failed attempt · click Finish quizzes to retry");
                return;
              }
              throw error;
            }
            if (quiz.blocked) throw new BackendError("locked");
            if (!quiz.supported) { finish("Unsupported question format"); return; }
            const matches = matchAnswers(quiz.questions, answers.entries);
            upsertRecord(records, activity, quiz.questions, matches, false);
            finish(`${matches.filter(x => x?.length).length}/${matches.length} answers found`);
            return;
          }

          // Complete quiz / course-wide completion
          if (activity.complete) { finish("Already complete"); return; }
          let quiz;
          let retried = false;
          try {
            quiz = await api.readQuiz(activity.id, signal);
          } catch (error) {
            if (!(error instanceof BackendError) || error.kind !== "server") throw error;
            let failedAttempt = null;
            try {
              failedAttempt = await api.readFailedAttempt(activity.id, signal);
            } catch (attemptError) {
              if (signal.aborted || attemptError?.name === "AbortError" || (attemptError instanceof BackendError && ["authentication", "condition", "locked"].includes(attemptError.kind))) throw attemptError;
              let noticeResult = null;
              try {
                noticeResult = await api.readResult(activity.id, signal);
              } catch (resultError) {
                if (signal.aborted || resultError?.name === "AbortError" || (resultError instanceof BackendError && ["authentication", "condition", "locked"].includes(resultError.kind))) throw resultError;
                mark("Initializing quiz");
                quiz = await api.initializeQuiz(activity.id, signal);
                retried = true;
              }
              if (noticeResult) {
                if (noticeResult.suspended) throw new BackendError("locked");
                if (noticeResult.complete && noticeResult.passed) {
                  const synced = await api.syncQuizCompletion(activity.id, signal);
                  confirmed.add(activity.id);
                  finish(synced.complete ? "Passed" : "Passed · portal syncing");
                  return;
                }
                if (!noticeResult.complete) {
                  mark("Initializing quiz");
                  quiz = await api.initializeQuiz(activity.id, signal);
                  retried = true;
                } else {
                  throw error;
                }
              }
            }
            if (failedAttempt) {
              if (failedAttempt.attempt === 0) {
                finish("Failed · no retakes left");
                return;
              }
              mark("Retrying failed attempt");
              quiz = await api.retryQuiz(activity.id, failedAttempt, signal);
              retried = true;
            }
          }

          if (quiz.complete) {
            if (retried) throw new BackendError("expired");
            const result = await api.readResult(activity.id, signal);
            if (result.suspended) throw new BackendError("locked");
            if (result.passed) {
              const synced = await api.syncQuizCompletion(activity.id, signal);
              confirmed.add(activity.id);
              finish(synced.complete ? "Passed" : "Passed · portal syncing");
              return;
            }
            const failedAttempt = await api.readFailedAttempt(activity.id, signal);
            if (failedAttempt.attempt === 0) { finish("Failed · no retakes left"); return; }
            mark("Retrying failed attempt");
            quiz = await api.retryQuiz(activity.id, failedAttempt, signal);
            retried = true;
            if (quiz.complete) throw new BackendError("expired");
          }

          if (quiz.blocked) throw new BackendError("locked");
          if (!quiz.supported) { finish("Unsupported question format"); return; }

          let matches = matchAnswers(quiz.questions, answers.entries);
          upsertRecord(records, activity, quiz.questions, matches, false);
          if (!matches.every(x => x?.length)) { finish("Needs answers · click Save questions"); return; }

          if (!quiz.inProgress) quiz = await api.startQuiz(activity.id, signal);
          // Re-resolve against refreshed question and option IDs after starting or retrying.
          matches = matchAnswers(quiz.questions, answers.entries);
          upsertRecord(records, activity, quiz.questions, matches, false);
          if (!matches.every(x => x?.length)) throw new Error("Questions changed · click Save questions again.");

          mark("Submitting");
          const result = await api.submitQuiz(
            activity.id,
            quiz.questions.map((q, i) => ({ key: q.key, answers: matches[i] })),
            signal,
            { id: quiz.id, startedAt: quiz.startedAt },
          );
          if (!result.complete) throw new Error("Submission result not confirmed. Check the portal before retrying.");
          if (result.passed) {
            confirmed.add(activity.id);
            upsertRecord(records, activity, quiz.questions, matches, true);
            // In sequential courses, verify the portal flipped status to LearnerCompleted before moving to the next lesson.
            if (sequentialMode) {
              mark("Rechecking status");
              const refreshed = await apiFor(id).readCourse(signal);
              course.activities = refreshed.activities;
              update({ percent: refreshed.percent });
              const current = refreshed.activities.find(a => a.id === activity.id);
              if (current && !current.complete) {
                try { await api.syncQuizCompletion(activity.id, signal); } catch {}
              }
            }
          }
          finish(result.passed ? "Passed" : "Not passed · review answers");
        } catch (error) {
          const blocked = describeBlock(error, activity, course);
          if (blocked && !signal.aborted) {
            const isInOrderBlock = error?.conditions?.some(c => c.code === "CSE_StudyInOrder");
            if (isInOrderBlock && completing && !sequentialMode) {
              sequentialMode = true;
            }
            const retryable = Boolean(blocked.retryable && completing);
            finish(blocked.text, { isSettled: !retryable });
            if (retryable) waiting.set(activity.id, { activity, dependencies: blocked.dependencyIds });
            return;
          }
          if (!signal.aborted) failed++;
          finish(signal.aborted ? "Stopped · verify portal" : error instanceof BackendError ? `Portal error: ${error.kind}${error.detail ? ` (${error.detail})` : ""}` : error.message);
        } finally {
          checked.add(activity.id);
          done = checked.size;
        }
      };

      const refreshCourseState = async () => {
        const latest = await apiFor(id).readCourse(signal);
        course.activities = latest.activities;
        update({ percent: latest.percent });
        return latest;
      };

      do {
        const before = confirmed.size;
        if (completing && sequentialMode) {
          // Strict 1-by-1 syllabus order: complete item -> recheck portal state -> advance to next.
          const latest = await refreshCourseState();
          const orderedPending = latest.activities.filter(item => !settled.has(item.id));
          for (const item of orderedPending) {
            if (signal.aborted) break;
            const prevConfirmed = confirmed.size;
            const freshItem = course.activities.find(a => a.id === item.id) ?? item;
            await handleActivity(freshItem);
            outcomes.push({ status: "fulfilled" });
            if (confirmed.size > prevConfirmed && !signal.aborted) {
              await refreshCourseState();
            }
          }
          pending = [];
          if (confirmed.size > before && waiting.size && !signal.aborted) {
            const latestAfter = await refreshCourseState();
            pending = [...waiting.values()]
              .filter(item => item.dependencies.every(dependency => latestAfter.activities.some(a => a.id === dependency && a.complete)))
              .map(item => latestAfter.activities.find(a => a.id === item.activity.id) ?? item.activity);
            if (pending.length) update({ status: "In-order course · rechecking unlocked lessons" });
          }
        } else {
          const switchedFromParallel = () => completing && sequentialMode;
          const batchOutcomes = (await Promise.all([
            parallel(pending.filter(item => item.type === "video"), 4, handleActivity, signal, switchedFromParallel),
            parallel(pending.filter(item => item.type === "quiz"), 3, handleActivity, signal, switchedFromParallel),
            parallel(pending.filter(item => item.type === "other"), 1, handleActivity, signal, switchedFromParallel),
          ])).flat();
          outcomes.push(...batchOutcomes);
          pending = [];
          if (completing && sequentialMode && !signal.aborted) {
            // Auto-detected CSE_StudyInOrder mid-parallel: switch immediately to strict 1-by-1 syllabus order for all unsettled lessons!
            const latest = await refreshCourseState();
            const remaining = latest.activities.filter(item => !settled.has(item.id));
            if (remaining.length && (confirmed.size > before || remaining.some(item => !checked.has(item.id)))) {
              pending = remaining;
              update({ status: "In-order requirement detected · switching to sequential mode" });
            }
          } else if (confirmed.size > before && waiting.size && !signal.aborted) {
            const latest = await refreshCourseState();
            pending = [...waiting.values()]
              .filter(item => item.dependencies.every(dependency => latest.activities.some(a => a.id === dependency && a.complete)))
              .map(item => latest.activities.find(a => a.id === item.activity.id) ?? item.activity);
            if (pending.length) update({ status: "Prerequisites changed · rechecking dependent lessons" });
          }
        }
      } while (pending.length && !signal.aborted && ++pass < activities.length);

      let scanSummary = null;
      if (quizAction) {
        records.sort((a, b) => a.lessonId - b.lessonId);
        const scanFile = { version: 2, courseId: id, title: course.title, quizzes: records };
        scans.set(id, scanFile);
        scanSummary = summarizeScan(scanFile);
        try { await chrome.storage.local.set({ [`quiz.scan.${id}`]: scanFile }); } catch {}
      }

      let latest = null;
      if (!signal.aborted) {
        try { latest = await apiFor(id).readCourse(signal); } catch {}
      }
      if (latest) update({ percent: latest.percent });
      const complete = latest?.percent === 100 && latest.remaining === 0 && latest.completed > 0;
      const blockedCount = rows.filter(row => BLOCKER_STATUS.test(row.status)).length;
      const result = signal.aborted
        ? "Stopped"
        : completing
          ? complete ? "Course complete" : "Stopped · course has blockers or pending portal confirmation"
          : "Finished";
      const completedNote = !completing && scanSummary?.completedQuestions > 0
        ? ` Grabbed ${scanSummary.completedQuestions} completed question${scanSummary.completedQuestions === 1 ? "" : "s"}.`
        : "";
      const watchNote = !completing && watchRemaining > 0 ? ` Total watch time still needed: ${formatDuration(watchRemaining)}.` : "";
      update({
        status: `${result}: ${done}/${activities.length} checked, ${blockedCount} blocked, ${failed} errors · ${((performance.now() - started) / 1000).toFixed(1)}s.${completedNote}${watchNote}${answers ? ` ${answers.source}` : ""}`,
      });
      return outcomes.length;
    } catch (error) {
      if (signal.aborted || error?.name === "AbortError") {
        update({ status: "Stopped." });
        return 0;
      }
      throw error;
    } finally {
      if (locked) { try { await send("unlock", { courseId: id }); } catch {} }
      controller = null;
      update({ busy: false });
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
      if (!selected) throw new Error("Choose a detected course first.");
      const rawFile = scans.get(selected) ?? (await chrome.storage.local.get(`quiz.scan.${selected}`))[`quiz.scan.${selected}`];
      if (!rawFile) throw new Error("Click Check quizzes first.");
      const summary = summarizeScan(rawFile);
      if (summary.totalQuestions === 0) {
        throw new Error("No quiz questions found to save. Completed or locked quizzes did not expose questions.");
      }
      if (message.mode === "check" && summary.completedQuestions > 0) {
        return { confirmCompleted: true, summary };
      }
      if (message.mode === "incomplete") {
        if (summary.incompleteQuestions === 0) throw new Error("No incomplete quiz questions available to export.");
        return { file: buildExportFile(rawFile, { includeCompleted: false }), summary };
      }
      return { file: buildExportFile(rawFile, { includeCompleted: true }), summary };
    }
    if (message.action === "import") {
      if (!selected) throw new Error("Choose a detected course first.");
      const file = validateFile(message.file, selected);
      await chrome.storage.local.set({ [`quiz.answers.${selected}`]: file });
      update({ status: `${entriesOf(file).filter(q => q.answers.length).length} answers loaded. Click Check quizzes or Finish quizzes.` });
      return state;
    }
    if (["scan-video", "complete-video", "scan-quiz", "complete-quiz"].includes(message.action)) {
      void execute(message.action, { inOrder: message.inOrder === true }).catch(error => update({ busy: false, status: error.message }));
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
  let discoverTimer = null;
  const scheduleDiscover = () => { clearTimeout(discoverTimer); discoverTimer = setTimeout(discover, 300); };
  const observer = new MutationObserver(scheduleDiscover);
  observer.observe(document.body ?? document.documentElement, { childList: true, subtree: true });
  window.addEventListener("popstate", discover);
  window.addEventListener("hashchange", discover);
  window.addEventListener("pagehide", () => {
    clearTimeout(discoverTimer);
    controller?.abort();
    observer.disconnect();
    window.removeEventListener("popstate", discover);
    window.removeEventListener("hashchange", discover);
  });
  publish();
}
