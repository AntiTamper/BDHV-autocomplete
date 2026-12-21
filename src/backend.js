export const API_BASE = "https://apiv4-gov1.cls.vn/api/";
export const COURSE_ID = 341;
const COMPLETE = "CourseService.LearnerCompleted";
const ELIGIBLE = new Set(["CourseService.LearnerStudying", "CourseService.LearnerHaveNotStudiedYet"]);

const ERROR_TEXT = {
  authentication: "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại trên trang.",
  network: "Không kết nối được API học tập. Hãy kiểm tra mạng rồi thử lại.",
  server: "API học tập từ chối yêu cầu. Kiểm tra khóa học trên trang.",
  schema: "Dữ liệu API đã thay đổi. Cần kiểm tra lại tích hợp.",
  scope: "Mục học không thuộc khóa học đã chọn.",
  locked: "Máy chủ đang khóa hoặc tạm đình chỉ mục học.",
  unsupported: "Dạng câu hỏi hiện tại cần được xử lý trên trang học.",
  attempt: "Chưa có lượt làm bài đang mở. Hãy bắt đầu bài kiểm tra trên trang.",
  expired: "Lượt làm bài đã hết thời gian hoặc đã được nộp.",
  answers: "Cần xác nhận đầy đủ đáp án cho mọi câu hỏi trước khi nộp.",
  participation: "Máy chủ chưa ghi nhận đủ thời gian hoặc điều kiện tham gia học.",
  duplicate: "Yêu cầu đã được gửi trước đó. Kiểm tra kết quả trên trang trước khi thử lại.",
};

export class BackendError extends Error {
  constructor(kind, conditions = []) {
    super(ERROR_TEXT[kind] ?? ERROR_TEXT.server);
    this.name = "BackendError";
    this.kind = kind;
    this.conditions = normalizeConditions(conditions);
  }
}

export function normalizeConditions(errors) {
  return (Array.isArray(errors) ? errors : []).slice(0, 100).map(error => ({
    code: error?.message ?? error?.error ?? error?.code,
    lessonId: Number(error?.location ?? error?.courseContentId),
  })).filter(error => typeof error.code === "string" && /^C(?:SE|RS)_[A-Za-z0-9_]{1,80}$/u.test(error.code))
    .map(error => ({ code: error.code, lessonId: Number.isSafeInteger(error.lessonId) && error.lessonId > 0 ? error.lessonId : null }));
}

function positiveId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new BackendError("schema");
  return id;
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value) {
  if (typeof value !== "string") throw new BackendError("schema");
  if (!value.includes("<") && !value.includes("&")) return value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (typeof DOMParser === "undefined") throw new BackendError("schema");
  const doc = new DOMParser().parseFromString(value, "text/html");
  if (doc.querySelector("img,svg,math,iframe,object,embed,audio,video,canvas")) throw new BackendError("unsupported");
  doc.querySelectorAll("script,style").forEach(node => node.remove());
  doc.querySelectorAll("br").forEach(node => node.replaceWith(" "));
  doc.querySelectorAll("p,div,li,tr").forEach(node => node.append(" "));
  return (doc.body.textContent ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();
}

function normalizeCourse(data, expectedId = COURSE_ID) {
  if (!record(data) || data.courseId !== expectedId || typeof data.courseName !== "string" ||
      !Array.isArray(data.contents) || typeof data.progress !== "number" ||
      !Number.isFinite(data.progress) || data.progress < 0 || data.progress > 100) throw new BackendError("schema");

  const activities = [];
  const seen = new Set();
  const walk = (groups, depth = 0) => {
    if (depth > 30 || groups.length > 1_000) throw new BackendError("schema");
    for (const group of groups) {
      if (!record(group) || !Array.isArray(group.listCourseContent) ||
          group.children !== null && group.children !== undefined && !Array.isArray(group.children)) throw new BackendError("schema");
      for (const row of group.listCourseContent) {
        if (row.contentArchiveTypeId === 13) continue;
        const id = positiveId(row.courseContentId);
        if (seen.has(id)) throw new BackendError("schema");
        seen.add(id);
        activities.push({
          id,
          title: text(row.courseContentName),
          type: row.contentArchiveTypeId === 4 ? "video" : row.contentArchiveTypeId === 10 ? "quiz" : "other",
          complete: row.statusName === COMPLETE,
          eligible: row.isSuspended !== true && ELIGIBLE.has(row.statusName),
          suspended: row.isSuspended === true,
        });
      }
      walk(group.children ?? [], depth + 1);
    }
  };
  walk(data.contents);
  const completed = activities.filter(item => item.complete).length;
  return { id: expectedId, title: text(data.courseName), percent: data.progress, activities, completed,
    remaining: activities.length - completed, suspended: data.isSuspended === true };
}

function normalizeLesson(data, id) {
  if (!record(data) || data.courseContentId !== id || typeof data.isComplete !== "boolean") throw new BackendError("schema");
  return {
    id,
    enrollmentId: positiveId(data.id),
    type: data.contentArchiveTypeId === 4 ? "video" : data.contentArchiveTypeId === 10 ? "quiz" : "other",
    complete: data.statusName === COMPLETE,
    blocked: data.hasCondition === true || data.isLock === true || data.isSuspended === true || !ELIGIBLE.has(data.statusName) && data.statusName !== COMPLETE,
    conditions: normalizeConditions(data.conditions),
    speedAllowed: data.isSpeed === true,
    seekingAllowed: data.isRewind === true,
    learnedSeconds: data.timeLearned,
    requiredSeconds: data.minuteOfLearn,
    completionEligible: data.isAfterTime === true && Number.isFinite(data.minuteOfLearn) &&
      data.minuteOfLearn >= 0 && Number.isFinite(data.timeLearned) && data.timeLearned >= data.minuteOfLearn &&
      data.isAnswerTheQuestion === false,
  };
}

export function normalizeQuiz(data, lesson) {
  if (!record(data) || !Array.isArray(data.items) || typeof data.isLearnerWork !== "boolean") throw new BackendError("schema");
  const questions = [];
  let supported = true;
  for (const group of data.items) {
    if (!record(group) || !Array.isArray(group.listQuestions)) throw new BackendError("schema");
    if (group.isQuestionGroup === true || group.listQuestions.length !== 1) supported = false;
    for (const question of group.listQuestions) {
      if (![1, 2, 4].includes(question.questionTypeId) || !Array.isArray(question.answers) ||
          question.urlMedia || question.answers.some(answer => answer.urlMedia || answer.urlFile)) {
        supported = false;
        continue;
      }
      const trueFalse = question.questionTypeId === 4;
      if (trueFalse && question.answers.length !== 1) {
        supported = false;
        continue;
      }
      const base = question.answers[0];
      const options = trueFalse ? [
        { id: positiveId(base.answerId), text: "Đúng", selected: base.answeredValue === true || base.answeredValue === 1 },
        { id: positiveId(base.answerId), text: "Sai", selected: base.answeredValue === false || base.answeredValue === 0 },
      ] : question.answers.map(answer => ({ id: positiveId(answer.answerId), text: text(answer.content),
        selected: answer.answeredValue === true || answer.answeredValue === 1 }));
      const prompt = text(question.content);
      if (!prompt || prompt.length > 1_200 || options.length < 2 || options.length > 40 ||
          options.some(option => !option.text || option.text.length > 500) ||
          new Set(options.map(option => option.text.toLowerCase())).size !== options.length ||
          !trueFalse && new Set(options.map(option => option.id)).size !== options.length) supported = false;
      questions.push({ key: String(positiveId(question.questionId)), text: prompt,
        type: question.questionTypeId === 2 ? "multiple" : "single", options: options.map(option => option.text),
        selected: options.filter(option => option.selected).map(option => option.text), choices: options,
        submissionId: positiveId(group.id), marked: group.isMark === true, trueFalse });
    }
  }
  if (new Set(questions.map(question => question.key)).size !== questions.length) supported = false;
  return {
    id: positiveId(data.id), lessonId: lesson.id, questions, supported: supported && questions.length > 0,
    inProgress: data.isLearnerWork && Boolean(data.startDate) && !data.completeDate,
    blocked: lesson.blocked || data.isSuspended === true,
    startedAt: data.startDate,
    durationSeconds: data.minuteOfWork,
    complete: lesson.complete || Boolean(data.completeDate),
    fullscreen: data.isFullScreen === true,
    pageSwitchingRestricted: data.notPageSwitching === true,
  };
}

export function createBackend({ courseId = COURSE_ID, fetchImpl = fetch, storage = localStorage, beforeWrite = async () => {} } = {}) {
  courseId = positiveId(courseId);
  let course = null;
  let sessionToken = null;

  function token() {
    let value;
    try { value = storage.getItem("accessToken"); } catch { throw new BackendError("authentication"); }
    if (typeof value !== "string" || !value.trim() || /[\r\n]/u.test(value)) throw new BackendError("authentication");
    if (sessionToken !== value) course = null;
    sessionToken = value;
    return value;
  }

  async function request(path, params, { signal, body, method = "GET" } = {}) {
    const validatedToken = sessionToken;
    if (method !== "GET") await beforeWrite(path === "CourseContent/update-status-complete" ? "complete" : "quiz");
    const url = new URL(path, API_BASE);
    for (const [name, value] of Object.entries(params ?? {})) url.searchParams.set(name, String(value));
    const auth = token();
    if (method !== "GET" && auth !== validatedToken) throw new BackendError("authentication");
    const abort = new AbortController();
    const onAbort = () => abort.abort();
    if (signal?.aborted) abort.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const timeout = setTimeout(() => abort.abort(), 15_000);
    try {
      const response = await fetchImpl(url.href, { method, signal: abort.signal, mode: "cors", credentials: "omit",
        redirect: "error", cache: "no-store", headers: { Accept: "application/json", Authorization: `Bearer ${auth}`,
          ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if ([401, 403].includes(response.status)) throw new BackendError("authentication");
      let result;
      try { result = await response.json(); } catch { throw new BackendError("schema"); }
      const conditions = normalizeConditions(result?.errors);
      if (conditions.length) throw new BackendError("condition", result.errors);
      if (!response.ok) throw new BackendError("server");
      if (!record(result) || typeof result.code !== "number") throw new BackendError("schema");
      if ([401, 403].includes(result.code)) throw new BackendError("authentication");
      if (result.code !== 200) throw new BackendError("server");
      if (storage.getItem("accessToken") !== auth) throw new BackendError("authentication");
      return result.data;
    } catch (error) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (error instanceof BackendError) throw error;
      throw new BackendError("network");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async function readCourse(signal) {
    course = normalizeCourse(await request("Learner/list-my-course", { courseId }, { signal }), courseId);
    return course;
  }

  async function readLesson(value, signal) {
    const id = positiveId(value);
    token();
    if (!course) await readCourse(signal);
    if (!course.activities.some(activity => activity.id === id)) throw new BackendError("scope");
    return normalizeLesson(await request("learner/get-course-content-detail", { courseContentId: id }, { signal }), id);
  }

  async function readQuiz(id, signal) {
    const lesson = await readLesson(id, signal);
    if (lesson.type !== "quiz") throw new BackendError("unsupported");
    if (lesson.blocked) throw new BackendError("locked", lesson.conditions.map(c => ({ message: c.code, location: c.lessonId })));
    const data = await request("learner/get-list-course-content-test-question", { CourseContentId: lesson.id }, { signal });
    return normalizeQuiz(data, lesson);
  }

  async function startQuiz(id, signal) {
    await readCourse(signal);
    const quiz = await readQuiz(id, signal);
    if (course.suspended || quiz.blocked) throw new BackendError("locked");
    if (!quiz.supported) throw new BackendError("unsupported");
    if (quiz.complete) throw new BackendError("expired");
    if (quiz.inProgress) return quiz;
    if (quiz.startedAt) throw new BackendError("expired");
    await request("learner/update-start-date", null, { signal, method: "POST", body: { id: quiz.id } });
    const started = await readQuiz(id, signal);
    if (!started.inProgress || started.blocked) throw new BackendError("attempt");
    return started;
  }

  async function readResult(id, signal) {
    await readLesson(id, signal);
    const result = await request("learner/get-notice-result", { courseContentId: positiveId(id) }, { signal });
    if (!record(result) || typeof result.isComplete !== "boolean") throw new BackendError("schema");
    return { complete: result.isComplete, passed: result.isPass === true, suspended: result.isSuspended === true };
  }

  async function submitQuiz(id, selections, signal, expectedAttempt) {
    await readCourse(signal);
    const quiz = await readQuiz(id, signal);
    if (course.suspended || quiz.blocked) throw new BackendError("locked");
    if (!quiz.supported) throw new BackendError("unsupported");
    if (!quiz.inProgress) throw new BackendError("attempt");
    if (quiz.complete) throw new BackendError("expired");
    if (expectedAttempt && (expectedAttempt.id !== quiz.id || expectedAttempt.startedAt !== quiz.startedAt)) throw new BackendError("attempt");
    if (!Array.isArray(selections) || selections.length !== quiz.questions.length ||
        new Set(selections.map(selection => selection.key)).size !== selections.length) throw new BackendError("answers");

    const listData = quiz.questions.map(question => {
      const selection = selections.find(selection => selection.key === question.key);
      const answers = selection?.answers;
      if (!Array.isArray(answers) || answers.length === 0 || new Set(answers).size !== answers.length ||
          question.type === "single" && answers.length !== 1 ||
          !answers.every(answer => question.options.includes(answer))) throw new BackendError("answers");
      return { questionId: question.submissionId, isMark: question.marked,
        listAnswer: question.trueFalse ? [{ answerId: question.choices[0].id, answeredValue: answers[0] === "Đúng" ? 1 : 0 }]
          : question.choices.map(choice => ({ answerId: choice.id, answeredValue: answers.includes(choice.text) ? 1 : null })) };
    });
    await request("learner/set-answer-question", null, { signal, method: "POST", body: { courseContentId: quiz.lessonId, listData } });
    return readResult(id, signal);
  }

  async function completeLesson(id, signal) {
    await readCourse(signal);
    const lesson = await readLesson(id, signal);
    if (lesson.blocked || course.suspended) throw new BackendError("locked");
    if (lesson.type === "quiz") throw new BackendError("unsupported");
    if (lesson.complete) return { complete: true };
    const result = await request("CourseContent/update-status-complete", null,
      { signal, method: "PUT", body: { id: lesson.enrollmentId } });
    if (result === false) return { complete: false, rejected: true };
    if (!result) throw new BackendError("server");
    await readCourse(signal);
    return { complete: course.activities.find(item => item.id === lesson.id)?.complete === true };
  }

  async function setVideoProgress(id, signal) {
    const courseState = await readCourse(signal);
    const lesson = await readLesson(id, signal);
    if (courseState.suspended || lesson.blocked) throw new BackendError("locked");
    if (lesson.type !== "video") throw new BackendError("unsupported");
    const params = { courseContentId: lesson.id };
    const raw = await request("learner/get-course-content-detail", params, { signal });
    if (raw?.id !== lesson.enrollmentId || raw.courseContentId !== lesson.id ||
        !Number.isFinite(raw.completeRatio) || !Number.isFinite(raw.timeLearned) || raw.timeLearned < 0) {
      throw new BackendError("schema");
    }
    if (raw.completeRatio === 100) return { progress: true };
    const learned = Number.isFinite(raw.time) && raw.time >= 0 ? Math.min(raw.timeLearned, raw.time) : raw.timeLearned;
    const result = await request("learner/update-course-content-user", null, { signal, method: "POST",
      body: { id: lesson.enrollmentId, completeRatio: 100, allTimeLearned: learned } });
    if (result === false) return { progress: false, rejected: true };
    const verified = await request("learner/get-course-content-detail", params, { signal });
    return { progress: verified?.courseContentId === lesson.id && verified.id === lesson.enrollmentId && verified.completeRatio === 100 };
  }

  async function readFailedAttempt(id, signal) {
    await readCourse(signal);
    const lesson = await readLesson(id, signal);
    if (course.suspended || lesson.blocked) throw new BackendError("locked");
    if (lesson.type !== "quiz" || lesson.complete) throw new BackendError("expired");
    const result = await request("learner/get-notice-result", { courseContentId: lesson.id }, { signal });
    if (result?.isSuspended) throw new BackendError("locked");
    if (!result?.isComplete || result.isPass || !Number.isSafeInteger(result.numberOfRetake) ||
        result.numberOfRetake < 0) throw new BackendError("attempt");
    return { enrollmentId: lesson.enrollmentId, attempt: result.numberOfRetake };
  }
  async function retryQuiz(id, expected, signal) {
    const current = await readFailedAttempt(id, signal);
    if (current.attempt !== expected.attempt || current.enrollmentId !== expected.enrollmentId) throw new BackendError("attempt");
    await request("learner/generate-data-user", null, { signal, method: "POST", body: { courseContentId: positiveId(id) } });
    return readQuiz(id, signal);
  }
  return { readCourse, readLesson, readQuiz, startQuiz, submitQuiz, readResult, completeLesson, setVideoProgress,
    readFailedAttempt, retryQuiz };
}
