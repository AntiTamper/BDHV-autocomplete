import assert from 'node:assert/strict';
import test from 'node:test';
import { API_BASE, COURSE_ID, createBackend, normalizeQuiz } from '../src/backend.js';
import {
  createFetchQueue,
  jsonResponse,
  syntheticCourseData,
  syntheticIds,
  syntheticLessonData,
  syntheticQuizData,
  syntheticStorage,
  syntheticToken,
} from './fixtures/backend.mjs';

function makeBackend(responses, token = syntheticToken, beforeWrite) {
  const queue = createFetchQueue(responses);
  return {
    backend: createBackend({ fetchImpl: queue.fetchImpl, storage: syntheticStorage(token), beforeWrite }),
    calls: queue.calls,
  };
}

test('nullable learner-work flag is accepted only for an unstarted quiz', () => {
  const raw = syntheticQuizData({ isLearnerWork: null, startDate: null, completeDate: null });
  const lesson = { id: syntheticIds.quiz, complete: false, blocked: false };
  const quiz = normalizeQuiz(raw, lesson);
  assert.equal(quiz.inProgress, false);
  assert.equal(quiz.supported, true);
  assert.equal(quiz.questions.length, 3);
  assert.throws(() => normalizeQuiz({ ...raw, startDate: '2026-12-01T09:00:00Z' }, lesson), error => error.kind === 'schema');
  assert.throws(() => normalizeQuiz({ ...raw, isLearnerWork: 'false' }, lesson), error => error.kind === 'schema');
});

function quizResponses({ lesson = {}, quiz = {}, course = syntheticCourseData() } = {}) {
  return [
    jsonResponse(course),
    jsonResponse(syntheticLessonData(syntheticIds.quiz, lesson)),
    jsonResponse(syntheticQuizData(quiz)),
  ];
}

function validSelections() {
  return [
    { key: '97011', answers: ['Sample Cedar'] },
    { key: '97021', answers: ['Descriptive title', 'Axis label'] },
    { key: '97031', answers: ['Sai'] },
  ];
}

function methodOf(call) {
  return call.options.method;
}

function postCalls(calls) {
  return calls.filter((call) => methodOf(call) !== 'GET');
}

async function rejectsWithKind(promise, kind) {
  await assert.rejects(promise, (error) => error?.kind === kind);
}

test('normalizes a synthetic course tree with null child leaves, completion, eligibility, and suspension', async () => {
  const { backend, calls } = makeBackend([jsonResponse(syntheticCourseData())]);

  assert.equal(API_BASE, 'https://apiv4-gov1.cls.vn/api/');
  assert.deepEqual(await backend.readCourse(), {
    id: COURSE_ID,
    title: syntheticCourseData().courseName,
    percent: 41.5,
    activities: [
      {
        id: syntheticIds.video,
        title: 'Synthetic lesson: prepare a sample table',
        type: 'video',
        complete: false,
        eligible: true,
        suspended: false,
      },
      {
        id: syntheticIds.quiz,
        title: 'Synthetic quiz: review sample labels',
        type: 'quiz',
        complete: true,
        eligible: false,
        suspended: false,
      },
      {
        id: syntheticIds.suspended,
        title: 'Synthetic lesson: check a suspended section',
        type: 'video',
        complete: false,
        eligible: false,
        suspended: true,
      },
      {
        id: syntheticIds.reading,
        title: 'Synthetic lesson: read the sample notes',
        type: 'other',
        complete: false,
        eligible: true,
        suspended: false,
      },
    ],
    completed: 1,
    remaining: 3,
    suspended: false,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.origin, new URL(API_BASE).origin);
  assert.equal(calls[0].url.pathname, '/api/Learner/list-my-course');
  assert.equal(calls[0].url.searchParams.get('courseId'), String(COURSE_ID));
});

test('reads lesson and quiz data only through the allowlisted GET routes with bearer auth', async () => {
  const quizData = syntheticQuizData();
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.video)),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(quizData),
  ]);

  await backend.readCourse();
  assert.deepEqual(await backend.readLesson(syntheticIds.video), {
    id: syntheticIds.video,
    enrollmentId: syntheticIds.video + 100_000,
    type: 'video',
    complete: false,
    blocked: false,
    conditions: [],
    speedAllowed: true,
    seekingAllowed: false,
    learnedSeconds: 90,
    requiredSeconds: 300,
    completionEligible: false,
  });
  const quiz = await backend.readQuiz(syntheticIds.quiz);

  assert.deepEqual(quiz, {
    id: syntheticIds.quizAttempt,
    lessonId: syntheticIds.quiz,
    questions: [
      {
        key: '97011',
        text: 'Synthetic question: Which label belongs on the sample?',
        type: 'single',
        options: ['Sample Cedar', 'Sample Maple'],
        selected: ['Sample Cedar'],
        choices: [
          { id: 97012, text: 'Sample Cedar', selected: true },
          { id: 97013, text: 'Sample Maple', selected: false },
        ],
        submissionId: 97010,
        marked: false,
        trueFalse: false,
      },
      {
        key: '97021',
        text: 'Synthetic question: Select each useful chart label.',
        type: 'multiple',
        options: ['Descriptive title', 'Axis label', 'Unrelated decoration'],
        selected: ['Descriptive title'],
        choices: [
          { id: 97022, text: 'Descriptive title', selected: true },
          { id: 97023, text: 'Axis label', selected: false },
          { id: 97024, text: 'Unrelated decoration', selected: false },
        ],
        submissionId: 97020,
        marked: false,
        trueFalse: false,
      },
      {
        key: '97031',
        text: 'Synthetic question: Is this sample label present?',
        type: 'single',
        options: ['\u0110\u00fang', 'Sai'],
        selected: ['Sai'],
        choices: [
          { id: 97032, text: '\u0110\u00fang', selected: false },
          { id: 97032, text: 'Sai', selected: true },
        ],
        submissionId: 97030,
        marked: false,
        trueFalse: true,
      },
    ],
    supported: true,
    inProgress: true,
    blocked: false,
    startedAt: '2026-12-01T09:00:00Z',
    durationSeconds: 180,
    complete: false,
    fullscreen: true,
    pageSwitchingRestricted: true,
  });

  assert.deepEqual(calls.map((call) => call.url.pathname), [
    '/api/Learner/list-my-course',
    '/api/learner/get-course-content-detail',
    '/api/learner/get-course-content-detail',
    '/api/learner/get-list-course-content-test-question',
  ]);
  assert.equal(calls[1].url.searchParams.get('courseContentId'), String(syntheticIds.video));
  assert.equal(calls[3].url.searchParams.get('CourseContentId'), String(syntheticIds.quiz));
  for (const call of calls) {
    assert.equal(methodOf(call), 'GET');
    assert.equal(call.url.origin, new URL(API_BASE).origin);
    assert.equal(call.options.headers.Authorization, `Bearer ${syntheticToken}`);
    assert.equal(call.url.href.includes(syntheticToken), false);
    assert.equal(call.options.mode, 'cors');
    assert.equal(call.options.credentials, 'omit');
    assert.equal(call.options.redirect, 'error');
    assert.equal(call.options.cache, 'no-store');
    assert.equal(call.options.body, undefined);
  }
});

test('rejects lessons outside the selected course without requesting lesson details', async () => {
  const { backend, calls } = makeBackend([jsonResponse(syntheticCourseData())]);

  await rejectsWithKind(backend.readLesson(syntheticIds.missing), 'scope');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.pathname, '/api/Learner/list-my-course');
});

test('rejects invalid course data and invalid lesson IDs as schema errors', async () => {
  for (const course of [
    syntheticCourseData({ courseId: COURSE_ID + 1 }),
    syntheticCourseData({ progress: 101 }),
    syntheticCourseData({ progress: Number.NaN }),
  ]) {
    const { backend, calls } = makeBackend([jsonResponse(course)]);
    await rejectsWithKind(backend.readCourse(), 'schema');
    assert.equal(calls.length, 1);
  }

  const { backend, calls } = makeBackend([]);
  await rejectsWithKind(backend.readLesson(0), 'schema');
  assert.equal(calls.length, 0);
});

test('rejects a non-quiz lesson before requesting quiz questions', async () => {
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.video)),
  ]);

  await rejectsWithKind(backend.readQuiz(syntheticIds.video), 'unsupported');
  assert.equal(calls.length, 2);
  assert.equal(calls.every((call) => call.url.pathname !== '/api/learner/get-list-course-content-test-question'), true);
});

test('requires a nonempty single-line storage token before making a request', async () => {
  for (const token of [null, '', '   ', `synthetic\r\ntoken`]) {
    const { backend, calls } = makeBackend([], token);
    await rejectsWithKind(backend.readCourse(), 'authentication');
    assert.equal(calls.length, 0);
  }

  const storage = { getItem() { throw new Error(syntheticToken); } };
  const { calls } = createFetchQueue([]);
  const backend = createBackend({ fetchImpl: async (...args) => { calls.push(args); }, storage });
  await rejectsWithKind(backend.readCourse(), 'authentication');
  assert.equal(calls.length, 0);
});

test('redacts token-bearing network and authentication failures', async () => {
  const token = 'synthetic-private-token-for-redaction-test';
  const { backend: networkBackend } = makeBackend([
    async () => { throw new Error(`Synthetic transport failure for ${token}`); },
  ], token);
  await assert.rejects(networkBackend.readCourse(), (error) =>
    error.kind === 'network' && !error.message.includes(token));

  for (const response of [
    jsonResponse({ diagnostic: token }, { status: 401 }),
    jsonResponse({ diagnostic: token }, { code: 403 }),
  ]) {
    const { backend } = makeBackend([response], token);
    await assert.rejects(backend.readCourse(), (error) =>
      error.kind === 'authentication' && !error.message.includes(token));
  }
});

test('converts malformed JSON and non-success API results into sanitized errors', async () => {
  const malformedJson = {
    ok: true,
    status: 200,
    async json() { throw new Error(syntheticToken); },
  };
  const { backend: malformedBackend } = makeBackend([malformedJson]);
  await assert.rejects(malformedBackend.readCourse(), (error) =>
    error.kind === 'schema' && !error.message.includes(syntheticToken));

  const { backend: serverBackend } = makeBackend([
    jsonResponse({ diagnostic: syntheticToken }, { code: 503 }),
  ]);
  await assert.rejects(serverBackend.readCourse(), (error) =>
    error.kind === 'server' && !error.message.includes(syntheticToken));
});

test('aborts a pending read when the caller cancels and does not retry', async () => {
  const controller = new AbortController();
  const queue = createFetchQueue([(_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new DOMException('Synthetic cancellation', 'AbortError')),
      { once: true });
  })]);
  const backend = createBackend({ fetchImpl: queue.fetchImpl, storage: syntheticStorage() });

  const pending = backend.readCourse(controller.signal);
  controller.abort();
  await assert.rejects(pending, (error) => error.name === 'AbortError');
  assert.equal(queue.calls.length, 1);
});

test('invalidates cached course scope when the local token changes', async () => {
  const storage = syntheticStorage('synthetic-first-token');
  const queue = createFetchQueue([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.video)),
  ]);
  const backend = createBackend({ fetchImpl: queue.fetchImpl, storage });

  await backend.readCourse();
  storage.setItem('accessToken', 'synthetic-second-token');
  await backend.readLesson(syntheticIds.video);

  assert.equal(queue.calls.length, 3);
  assert.equal(queue.calls[0].url.pathname, '/api/Learner/list-my-course');
  assert.equal(queue.calls[1].url.pathname, '/api/Learner/list-my-course');
  assert.equal(queue.calls[0].options.headers.Authorization, 'Bearer synthetic-first-token');
  assert.equal(queue.calls[1].options.headers.Authorization, 'Bearer synthetic-second-token');
  assert.equal(queue.calls[2].options.headers.Authorization, 'Bearer synthetic-second-token');
});

test('starts an unstarted supported quiz once, then verifies the refreshed attempt', async () => {
  const startedQuiz = syntheticQuizData({ isLearnerWork: true, startDate: '2026-12-01T09:00:00Z' });
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(syntheticQuizData({ isLearnerWork: false, startDate: null })),
    jsonResponse({ updated: true }),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(startedQuiz),
  ]);

  const started = await backend.startQuiz(syntheticIds.quiz);
  assert.equal(started.inProgress, true);
  assert.equal(started.id, syntheticIds.quizAttempt);
  const posts = postCalls(calls);
  assert.equal(posts.length, 1);
  assert.equal(methodOf(posts[0]), 'POST');
  assert.equal(posts[0].url.pathname, '/api/learner/update-start-date');
  assert.deepEqual(JSON.parse(posts[0].options.body), { id: syntheticIds.quizAttempt });
});

test('does not restart an active quiz attempt', async () => {
  const { backend, calls } = makeBackend(quizResponses());

  const quiz = await backend.startQuiz(syntheticIds.quiz);
  assert.equal(quiz.inProgress, true);
  assert.equal(postCalls(calls).length, 0);
});

test('does not restart an inactive quiz with an existing start date', async () => {
  const { backend, calls } = makeBackend(quizResponses({
    quiz: { isLearnerWork: false, startDate: '2026-12-01T09:00:00Z' },
  }));

  await rejectsWithKind(backend.startQuiz(syntheticIds.quiz), 'expired');
  assert.equal(postCalls(calls).length, 0);
});

test('rejects a stale expected attempt before writing answers', async () => {
  const { backend, calls } = makeBackend(quizResponses());

  await rejectsWithKind(backend.submitQuiz(
    syntheticIds.quiz,
    validSelections(),
    undefined,
    { id: syntheticIds.quizAttempt, startedAt: '2026-12-02T09:00:00Z' },
  ), 'attempt');
  assert.equal(postCalls(calls).length, 0);
});

test('runs the write guard after reads and before any mutation', async () => {
  const writeKinds = [];
  const { backend, calls } = makeBackend(quizResponses(), syntheticToken, async (kind) => {
    writeKinds.push(kind);
    throw new Error('Synthetic write guard stopped the mutation');
  });

  await assert.rejects(backend.submitQuiz(syntheticIds.quiz, validSelections()), /Synthetic write guard/);
  assert.deepEqual(writeKinds, ['quiz']);
  assert.equal(calls.length, 3);
  assert.equal(postCalls(calls).length, 0);
});

test('rejects a mutation if the token changes while the write guard is running', async () => {
  const storage = syntheticStorage('synthetic-original-token');
  const queue = createFetchQueue(quizResponses());
  const backend = createBackend({
    fetchImpl: queue.fetchImpl,
    storage,
    beforeWrite: async () => storage.setItem('accessToken', 'synthetic-replacement-token'),
  });

  await assert.rejects(backend.submitQuiz(syntheticIds.quiz, validSelections()), (error) =>
    error.kind === 'authentication' && !error.message.includes('synthetic-original-token') &&
    !error.message.includes('synthetic-replacement-token'));
  assert.equal(queue.calls.length, 3);
  assert.equal(postCalls(queue.calls).length, 0);
});

test('does not submit locked, suspended, unsupported, or inactive quizzes', async () => {
  const unsupported = syntheticQuizData();
  unsupported.items[0].isQuestionGroup = true;
  const cases = [
    { name: 'locked lesson', lesson: { isLock: true }, kind: 'locked' },
    { name: 'suspended attempt', quiz: { isSuspended: true }, kind: 'locked' },
    { name: 'suspended course', course: syntheticCourseData({ isSuspended: true }), kind: 'locked' },
    { name: 'unsupported question group', quiz: unsupported, kind: 'unsupported' },
    { name: 'inactive attempt', quiz: { isLearnerWork: false, startDate: null }, kind: 'attempt' },
  ];

  for (const scenario of cases) {
    const { backend, calls } = makeBackend(quizResponses(scenario));
    await rejectsWithKind(backend.submitQuiz(syntheticIds.quiz, validSelections()), scenario.kind);
    assert.equal(postCalls(calls).length, 0, scenario.name);
  }
});

test('rejects incomplete, duplicate, or unknown answers without a submission request', async () => {
  const invalidSelections = [
    [{ key: '97011', answers: ['Sample Cedar'] }],
    [
      { key: '97011', answers: ['Sample Cedar'] },
      { key: '97011', answers: ['Sample Cedar'] },
    ],
    [
      { key: '97011', answers: ['Not a displayed choice'] },
      { key: '97021', answers: ['Descriptive title'] },
    ],
    [
      { key: '97011', answers: ['Sample Cedar', 'Sample Maple'] },
      { key: '97021', answers: ['Descriptive title'] },
    ],
  ];

  for (const selections of invalidSelections) {
    const { backend, calls } = makeBackend(quizResponses());
    await rejectsWithKind(backend.submitQuiz(syntheticIds.quiz, selections), 'answers');
    assert.equal(postCalls(calls).length, 0);
  }
});

test('submits complete answers including zero for a false true/false choice and reads fresh result state', async () => {
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(syntheticQuizData()),
    jsonResponse({ accepted: true }),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse({ isComplete: true, isPass: true, isSuspended: false }),
  ]);

  const result = await backend.submitQuiz(syntheticIds.quiz, validSelections());
  assert.deepEqual(result, { complete: true, passed: true, suspended: false });
  const post = postCalls(calls);
  assert.equal(post.length, 1);
  assert.equal(methodOf(post[0]), 'POST');
  assert.equal(post[0].url.pathname, '/api/learner/set-answer-question');
  assert.deepEqual(JSON.parse(post[0].options.body), {
    courseContentId: syntheticIds.quiz,
    listData: [
      {
        questionId: 97010,
        isMark: false,
        listAnswer: [
          { answerId: 97012, answeredValue: 1 },
          { answerId: 97013, answeredValue: null },
        ],
      },
      {
        questionId: 97020,
        isMark: false,
        listAnswer: [
          { answerId: 97022, answeredValue: 1 },
          { answerId: 97023, answeredValue: 1 },
          { answerId: 97024, answeredValue: null },
        ],
      },
      {
        questionId: 97030,
        isMark: false,
        listAnswer: [{ answerId: 97032, answeredValue: 0 }],
      },
    ],
  });
  assert.equal(post[0].options.headers['Content-Type'], 'application/json');
  assert.equal(calls[2].url.pathname, '/api/learner/get-list-course-content-test-question');
  assert.equal(calls[3].url.pathname, '/api/learner/set-answer-question');
  assert.equal(calls[4].url.pathname, '/api/learner/get-course-content-detail');
  assert.equal(calls[5].url.pathname, '/api/learner/get-notice-result');
});

test('does not retry a failed quiz submission mutation', async () => {
  const { backend, calls } = makeBackend([
    ...quizResponses(),
    async () => { throw new Error('Synthetic transient POST failure'); },
  ]);

  await rejectsWithKind(backend.submitQuiz(syntheticIds.quiz, validSelections()), 'network');
  assert.equal(postCalls(calls).length, 1);
  assert.equal(calls.at(-1).url.pathname, '/api/learner/set-answer-question');
});

test('does not retry a failed completion mutation', async () => {
  const eligibleLesson = syntheticLessonData(syntheticIds.video, {
    isAfterTime: true,
    timeLearned: 300,
    minuteOfLearn: 300,
    isAnswerTheQuestion: false,
  });
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(eligibleLesson),
    async () => { throw new Error('Synthetic transient PUT failure'); },
  ]);

  await rejectsWithKind(backend.completeLesson(syntheticIds.video), 'network');
  const puts = calls.filter((call) => methodOf(call) === 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].url.pathname, '/api/CourseContent/update-status-complete');
});

test('treats fullscreen and page-switch flags as informative while preserving server lock state', async () => {
  const { backend, calls } = makeBackend([
    ...quizResponses(),
    jsonResponse({ accepted: true }),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse({ isComplete: false, isPass: false, isSuspended: false }),
  ]);

  const result = await backend.submitQuiz(syntheticIds.quiz, validSelections());
  assert.deepEqual(result, { complete: false, passed: false, suspended: false });
  assert.equal(postCalls(calls).length, 1);
});

test('marks locked lessons and suspended courses as blocked for server-side gates', async () => {
  const { backend: lockedBackend } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.video, { isLock: true })),
  ]);
  const locked = await lockedBackend.readLesson(syntheticIds.video);
  assert.equal(locked.blocked, true);

  const { backend: suspendedBackend } = makeBackend([
    jsonResponse(syntheticCourseData({ isSuspended: true })),
  ]);
  const suspended = await suspendedBackend.readCourse();
  assert.equal(suspended.suspended, true);
});

test('sends normal completion with real enrollment ID and lets server reject insufficient participation', async () => {
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.video, {
      isAfterTime: true,
      timeLearned: 299,
      minuteOfLearn: 300,
      isAnswerTheQuestion: false,
    })),
    jsonResponse(false),
  ]);

  assert.deepEqual(await backend.completeLesson(syntheticIds.video), { complete: false, rejected: true });
  assert.equal(postCalls(calls).length, 1);
  assert.equal(calls.length, 3);
  assert.equal(methodOf(calls.at(-1)), 'PUT');
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { id: syntheticIds.video + 100_000 });
});

test('writes completion using the enrollment ID and returns true only after refreshed course state', async () => {
  const completedCourse = syntheticCourseData();
  completedCourse.contents[0].listCourseContent[0].statusName = 'CourseService.LearnerCompleted';
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.video, {
      isAfterTime: true,
      timeLearned: 300,
      minuteOfLearn: 300,
      isAnswerTheQuestion: false,
    })),
    jsonResponse({ updated: true }),
    jsonResponse(completedCourse),
  ]);

  assert.deepEqual(await backend.completeLesson(syntheticIds.video), { complete: true });
  const puts = calls.filter((call) => methodOf(call) === 'PUT');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].url.pathname, '/api/CourseContent/update-status-complete');
  assert.deepEqual(JSON.parse(puts[0].options.body), { id: syntheticIds.video + 100_000 });
  assert.equal(calls.at(-1).url.pathname, '/api/Learner/list-my-course');
});

test('does not claim completion when the refreshed course still reports the lesson incomplete', async () => {
  const { backend } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.video, {
      isAfterTime: true,
      timeLearned: 300,
      minuteOfLearn: 300,
      isAnswerTheQuestion: false,
    })),
    jsonResponse({ updated: true }),
    jsonResponse(syntheticCourseData()),
  ]);

  assert.deepEqual(await backend.completeLesson(syntheticIds.video), { complete: false });
});

test('does not write completion for locked or suspended lessons', async () => {
  for (const scenario of [
    {
      course: syntheticCourseData(),
      lesson: syntheticLessonData(syntheticIds.video, {
        isLock: true,
        isAfterTime: true,
        timeLearned: 300,
        minuteOfLearn: 300,
        isAnswerTheQuestion: false,
      }),
    },
    {
      course: syntheticCourseData({ isSuspended: true }),
      lesson: syntheticLessonData(syntheticIds.video, {
        isAfterTime: true,
        timeLearned: 300,
        minuteOfLearn: 300,
        isAnswerTheQuestion: false,
      }),
    },
  ]) {
    const { backend, calls } = makeBackend([
      jsonResponse(scenario.course),
      jsonResponse(scenario.lesson),
    ]);
    await rejectsWithKind(backend.completeLesson(syntheticIds.video), 'locked');
    assert.equal(postCalls(calls).length, 0);
  }
});

test('updates the video percentage while preserving stored time and verifies progress', async () => {
  const raw = syntheticLessonData(syntheticIds.video, { completeRatio: 12, time: 600, timeLearned: 90 });
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()), jsonResponse(raw), jsonResponse(raw),
    jsonResponse(true), jsonResponse({ ...raw, completeRatio: 100, timeLearned: 300 }),
  ]);
  assert.deepEqual(await backend.setVideoProgress(syntheticIds.video), { progress: true });
  const write = calls.find(call => methodOf(call) === 'POST');
  assert.equal(write.url.pathname, '/api/learner/update-course-content-user');
  assert.deepEqual(JSON.parse(write.options.body), {
    id: syntheticIds.video + 100_000, completeRatio: 100, allTimeLearned: 90,
  });
});

test('retries a failed quiz through the normal generate endpoint with checked attempt identity', async () => {
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse({isComplete:true,isPass:false,isSuspended:false,numberOfRetake:1}),
    jsonResponse(true),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(syntheticQuizData()),
  ]);
  const quiz = await backend.retryQuiz(syntheticIds.quiz, {
    enrollmentId: syntheticIds.quiz + 100_000, attempt:1,
  });
  assert.equal(quiz.lessonId, syntheticIds.quiz);
  const post = calls.find(call=>methodOf(call)==='POST');
  assert.equal(post.url.pathname,'/api/learner/generate-data-user');
  assert.deepEqual(JSON.parse(post.options.body),{courseContentId:syntheticIds.quiz});
});

test('readQuizReview extracts completed questions and official answers via Xem ket qua endpoint', async () => {
  const reviewData = {
    reviewId: 3,
    isCorrectAnswer: true,
    isDisplayResult: true,
    items: [
      {
        id: 88010,
        isQuestionGroup: false,
        listQuestions: [{
          questionId: 88011,
          questionTypeId: 1,
          content: 'Question about AI & Ethics?',
          isCorrect: false,
          answers: [
            { answerId: 88012, content: 'Rights & Privacy', answeredValue: null, answerValue: 1 },
            { answerId: 88013, content: 'Ignore checks', answeredValue: 1, answerValue: 0 },
          ],
        }],
      },
      {
        id: 88020,
        isQuestionGroup: false,
        listQuestions: [{
          questionId: 88021,
          questionTypeId: 4,
          content: 'Is 0 < x < 1 valid?',
          isCorrect: true,
          answers: [{ answerId: 88022, content: '', answeredValue: 0, answerValue: 0 }],
        }],
      },
    ],
  };
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz, { isComplete: true, statusName: 'CourseService.LearnerCompleted', hasCondition: true })),
    jsonResponse({ isComplete: true, isPass: true, isSuspended: false, reviewId: 3, userRetake: 1, numberOfRetake: 2 }),
    jsonResponse(reviewData),
  ]);
  const review = await backend.readQuizReview(syntheticIds.quiz);
  assert.equal(review.status, 'ok');
  assert.equal(review.supported, true);
  assert.equal(review.answersRevealed, true);
  assert.equal(review.questions.length, 2);
  assert.equal(review.questions[0].text, 'Question about AI & Ethics?');
  assert.deepEqual(review.questions[0].verifiedAnswers, ['Rights & Privacy']);
  assert.deepEqual(review.questions[1].verifiedAnswers, ['Sai']);
  assert.equal(calls.at(-1).url.pathname, '/api/learner/get-list-course-content-test-question-result');
  assert.equal(postCalls(calls).length, 0);
});

test('readQuizReview reports review-disabled and not-started states without mutating', async () => {
  const { backend: disabledBackend, calls: disabledCalls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz, { isComplete: true, statusName: 'CourseService.LearnerCompleted' })),
    jsonResponse({ isComplete: true, isPass: true, isSuspended: false, reviewId: 1, userRetake: 1 }),
  ]);
  const disabled = await disabledBackend.readQuizReview(syntheticIds.quiz);
  assert.equal(disabled.status, 'review-disabled');
  assert.equal(postCalls(disabledCalls).length, 0);

  const { backend: freshBackend } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(null, { status: 400, code: 400 }),
  ]);
  const fresh = await freshBackend.readQuizReview(syntheticIds.quiz);
  assert.equal(fresh.status, 'not-started');
});

test('initializeQuiz generates data once for uninitialized quizzes and syncQuizCompletion marks passed quizzes complete', async () => {
  const { backend: initBackend, calls: initCalls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(null, { status: 400, code: 400 }),
    jsonResponse(true),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(syntheticQuizData({ isLearnerWork: false, startDate: null })),
  ]);
  const initialized = await initBackend.initializeQuiz(syntheticIds.quiz);
  assert.equal(initialized.lessonId, syntheticIds.quiz);
  assert.equal(postCalls(initCalls).length, 1);
  assert.equal(postCalls(initCalls)[0].url.pathname, '/api/learner/generate-data-user');

  const completedCourse = syntheticCourseData();
  completedCourse.contents[0].listCourseContent[1].statusName = 'CourseService.LearnerCompleted';
  const { backend: syncBackend, calls: syncCalls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse(syntheticLessonData(syntheticIds.quiz)),
    jsonResponse({ isComplete: true, isPass: true, isSuspended: false }),
    jsonResponse(true),
    jsonResponse(completedCourse),
  ]);
  assert.deepEqual(await syncBackend.syncQuizCompletion(syntheticIds.quiz), { complete: true });
  assert.equal(syncCalls.filter(c => methodOf(c) === 'PUT').length, 1);
});

test('handles HTTP 502 non-JSON as server error, nullable video ratio/time, and null listCourseContent folders', async () => {
  const badGateway = { ok: false, status: 502, async json() { throw new SyntaxError('Unexpected token <'); } };
  const { backend: gwBackend } = makeBackend([badGateway]);
  await rejectsWithKind(gwBackend.readCourse(), 'server');

  const rawNull = syntheticLessonData(syntheticIds.video, { completeRatio: null, time: 600, timeLearned: null });
  const { backend: nullVideoBackend, calls: nullCalls } = makeBackend([
    jsonResponse(syntheticCourseData()), jsonResponse(rawNull), jsonResponse(rawNull),
    jsonResponse(true), jsonResponse({ ...rawNull, completeRatio: 100, timeLearned: 300 }),
  ]);
  assert.deepEqual(await nullVideoBackend.setVideoProgress(syntheticIds.video), { progress: true });
  const write = nullCalls.find(c => methodOf(c) === 'POST');
  assert.deepEqual(JSON.parse(write.options.body), { id: syntheticIds.video + 100_000, completeRatio: 100, allTimeLearned: 0 });

  const folderCourse = syntheticCourseData();
  folderCourse.contents.unshift({ listCourseContent: null, contentArchiveTypeId: 13, children: null });
  const { backend: folderBackend } = makeBackend([jsonResponse(folderCourse)]);
  assert.equal((await folderBackend.readCourse()).activities.length, 4);
});

test('completeBasicLesson uses set-complete-course-content-basic and BackendError preserves sanitized detail without leaking tokens', async () => {
  const completedCourse = syntheticCourseData();
  completedCourse.contents[0].listCourseContent[0].statusName = 'CourseService.LearnerCompleted';
  const raw = syntheticLessonData(syntheticIds.video, { completeRatio: 100, time: 600, timeLearned: 120 });
  const { backend, calls } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(raw),
    jsonResponse(raw),
    jsonResponse(true),
    jsonResponse(completedCourse),
  ]);
  assert.deepEqual(await backend.completeBasicLesson(syntheticIds.video), { complete: true });
  const post = postCalls(calls)[0];
  assert.equal(post.url.pathname, '/api/learner/set-complete-course-content-basic');
  assert.deepEqual(JSON.parse(post.options.body), { CourseContentId: syntheticIds.video, allTimeLearned: 120, completeRatio: 100 });

  const { backend: errBackend } = makeBackend([
    new Response(JSON.stringify({ code: 400, message: 'CSE_TimeFinishLargeTime', data: null }), { status: 400 }),
  ]);
  await assert.rejects(errBackend.readCourse(), error =>
    error.kind === 'server' && error.detail.includes('list-my-course HTTP 400') && error.detail.includes('CSE_TimeFinishLargeTime'));

  const timeInvalidRaw = syntheticLessonData(syntheticIds.video, { completeRatio: 0, time: 344, timeLearned: 0, minuteOfLearn: 240 });
  const { backend: participationBackend } = makeBackend([
    jsonResponse(syntheticCourseData()),
    jsonResponse(timeInvalidRaw),
    jsonResponse(timeInvalidRaw),
    new Response(JSON.stringify({
      code: 400,
      data: false,
      message: 'USR_UpdateFailed',
      errors: [{ location: 'TimeLearned', locationType: 'parameter', message: 'USR_ValueInvalid', params: [] }],
    }), { status: 400 }),
    new Response(JSON.stringify({
      code: 400,
      data: false,
      errors: [{ location: 'TimeLearned', message: 'USR_ValueInvalid' }],
    }), { status: 400 }),
  ]);
  await assert.rejects(participationBackend.setVideoProgress(syntheticIds.video), error =>
    error.kind === 'participation' && error.detail.includes('TimeLearned:USR_ValueInvalid') && error.detail.includes('[s=344,t=0,d=344,m=240]'));
});
