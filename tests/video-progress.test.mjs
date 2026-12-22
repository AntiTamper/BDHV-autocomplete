import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackend } from '../src/backend.js';
import { createFetchQueue, jsonResponse, syntheticCourseData, syntheticLessonData, syntheticStorage, syntheticIds } from './fixtures/backend.mjs';

test('v2.0.1-style progress preserves zero stored seconds and independently verifies completion', async () => {
  const raw = syntheticLessonData(syntheticIds.video, { time: 344, minuteOfLearn: 240, timeLearned: 0, completeRatio: 0 });
  const updated = { ...raw, completeRatio: 100, timeLearned: 240 };
  const completeCourse = syntheticCourseData();
  completeCourse.contents[0].listCourseContent[0].statusName = 'CourseService.LearnerCompleted';
  const queue = createFetchQueue([
    jsonResponse(syntheticCourseData()), jsonResponse(raw), jsonResponse(raw),
    (url, options) => {
      assert.deepEqual(JSON.parse(options.body), { id: raw.id, completeRatio: 100, allTimeLearned: 0 });
      return jsonResponse(true);
    }, jsonResponse(updated),
    jsonResponse(syntheticCourseData()), jsonResponse(updated), jsonResponse(true), jsonResponse(completeCourse),
  ]);
  const api = createBackend({ fetchImpl: queue.fetchImpl, storage: syntheticStorage() });
  assert.deepEqual(await api.setVideoProgress(raw.courseContentId), { progress: true });
  assert.deepEqual(await api.completeLesson(raw.courseContentId), { complete: true });
  assert.equal(queue.remaining, 0);
});

test('already stored 100% skips redundant percentage writes', async () => {
  const raw = syntheticLessonData(syntheticIds.video, { time: 344, minuteOfLearn: 240, timeLearned: 0, completeRatio: 100 });
  const queue = createFetchQueue([jsonResponse(syntheticCourseData()), jsonResponse(raw), jsonResponse(raw), jsonResponse(true), jsonResponse(raw)]);
  const api = createBackend({ fetchImpl: queue.fetchImpl, storage: syntheticStorage() });
  assert.deepEqual(await api.setVideoProgress(raw.courseContentId), { progress: true });
  assert.equal(queue.calls.filter(x => x.options.method === 'POST').length, 0);
});

function completionScenario({ basic = true, status = false, progressRejected = true, forcedProgressRejected = progressRejected, progressCompletes = false, blocked = false } = {}) {
  let complete = false;
  let ratio = 0;
  let learned = 0;
  const writes = [];
  const api = createBackend({ storage: syntheticStorage(), fetchImpl: async (url, options) => {
    const path = new URL(url).pathname;
    if (options.method === 'GET') {
      if (path.endsWith('/list-my-course')) {
        const course = syntheticCourseData();
        if (complete) course.contents[0].listCourseContent[0].statusName = 'CourseService.LearnerCompleted';
        return jsonResponse(course);
      }
      return jsonResponse(syntheticLessonData(syntheticIds.video, { time: 401, minuteOfLearn: 360, timeLearned: learned, completeRatio: ratio,
        isLock: blocked, statusName: complete ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying' }));
    }
    const body = JSON.parse(options.body);
    writes.push({ path, body });
    if (path.endsWith('/set-complete-course-content-basic')) {
      assert.equal(body.allTimeLearned, 0);
      complete = basic;
      return jsonResponse(basic);
    }
    if (path.endsWith('/update-course-content-user')) {
      assert.ok([0, 401].includes(body.allTimeLearned));
      const rejected = body.allTimeLearned === 0 ? progressRejected : forcedProgressRejected;
      if (!rejected) { ratio = 100; learned = body.allTimeLearned; if (progressCompletes) complete = true; }
      return rejected ? new Response(JSON.stringify({ code: 400, data: false, errors: [{ location: 'TimeLearned', message: 'USR_ValueInvalid' }] }), { status: 400 }) : jsonResponse(true);
    }
    if (path.endsWith('/update-status-complete')) { complete = status; return jsonResponse(status); }
    throw new Error('Unexpected synthetic endpoint');
  } });
  return { api, writes };
}

test('normal button completion can succeed when reported 360-second progress request is rejected', async () => {
  const { api, writes } = completionScenario();
  const result = await api.finishVideo(syntheticIds.video);
  assert.equal(result.complete, true);
  assert.equal(result.progress, false);
  assert.equal(result.progressError.kind, 'participation');
  assert.deepEqual(writes.map(x => x.path.split('/').pop()), ['update-course-content-user', 'update-course-content-user', 'update-status-complete', 'set-complete-course-content-basic']);
});

test('status completion is still attempted after basic and progress rejection', async () => {
  const { api, writes } = completionScenario({ basic: false, status: true });
  assert.equal((await api.finishVideo(syntheticIds.video)).complete, true);
  assert.deepEqual(writes.map(x => x.path.split('/').pop()), ['update-course-content-user', 'update-course-content-user', 'update-status-complete']);
});

test('all-route rejection never reports success and full-duration fallback is bounded', async () => {
  const { api, writes } = completionScenario({ basic: false, status: false });
  await assert.rejects(api.finishVideo(syntheticIds.video), error => error.kind === 'participation' &&
    error.detail.includes('basic=rejected') && error.detail.includes('status=rejected') &&
    error.retryAfterMs > 0 && error.retryAfterMs <= 362000);
  assert.equal(writes.length, 4);
  assert.deepEqual(writes.filter(x => x.path.endsWith('/update-course-content-user')).map(x => x.body.allTimeLearned), [0, 401]);
  assert.equal(new Set(writes.map(x => x.path)).size, 3);
  const locked = completionScenario({ blocked: true });
  await assert.rejects(locked.api.finishVideo(syntheticIds.video), error => error.kind === 'locked');
  assert.equal(locked.writes.length, 0);
});

test('v2.0.1 fast path confirms server-completed video with one progress mutation', async () => {
  const { api, writes } = completionScenario({ progressRejected: false, progressCompletes: true });
  const result = await api.finishVideo(syntheticIds.video);
  assert.equal(result.complete, true);
  assert.equal(result.progress, true);
  assert.deepEqual(writes.map(x => x.path.split('/').pop()), ['update-course-content-user']);
});

test('full duration replaces rejected stored time and completion is independently verified', async () => {
  const { api, writes } = completionScenario({ forcedProgressRejected: false, progressCompletes: true });
  const result = await api.finishVideo(syntheticIds.video);
  assert.equal(result.complete, true);
  assert.equal(result.progress, true);
  assert.equal(result.progressError, null);
  assert.deepEqual(writes.map(x => x.body.allTimeLearned), [0, 401]);
});

test('a successful response cannot confirm a full-duration update that was not stored', async () => {
  const raw = syntheticLessonData(syntheticIds.video, { time: 344, timeLearned: 0, completeRatio: 0 });
  const queue = createFetchQueue([
    jsonResponse(syntheticCourseData()), jsonResponse(raw), jsonResponse(raw),
    new Response(JSON.stringify({ code: 400, data: false, errors: [{ location: 'TimeLearned', message: 'USR_ValueInvalid' }] }), { status: 400 }),
    jsonResponse(true), jsonResponse({ ...raw, completeRatio: 100, timeLearned: 1 }),
  ]);
  const api = createBackend({ fetchImpl: queue.fetchImpl, storage: syntheticStorage() });
  assert.deepEqual(await api.setVideoProgress(raw.courseContentId), { progress: false });
  assert.deepEqual(queue.calls.filter(x => x.options.method === 'POST').map(x => JSON.parse(x.options.body).allTimeLearned), [0, 344]);
  assert.equal(queue.remaining, 0);
});
