import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackend, videoCompletionSeconds } from '../src/backend.js';
import { createFetchQueue, jsonResponse, syntheticCourseData, syntheticLessonData, syntheticStorage, syntheticIds } from './fixtures/backend.mjs';

test('completion time prefers required seconds, preserves recorded time, and rejects inconsistent metadata', () => {
  assert.equal(videoCompletionSeconds({ time: 344, minuteOfLearn: 240, timeLearned: 0 }), 240);
  assert.equal(videoCompletionSeconds({ time: 0, minuteOfLearn: 240, timeLearned: 1 }), 240);
  assert.equal(videoCompletionSeconds({ time: null, minuteOfLearn: null, timeLearned: 8 }), 8);
  assert.throws(() => videoCompletionSeconds({ time: 100, minuteOfLearn: 240, timeLearned: 0 }), error => error.kind === 'schema');
  assert.equal(videoCompletionSeconds({ time: 42, minuteOfLearn: 30, timeLearned: 0 }), 30);
  assert.equal(videoCompletionSeconds({ time: 42, minuteOfLearn: 30, timeLearned: 35 }), 35);
  assert.equal(videoCompletionSeconds({ time: 42, minuteOfLearn: 0, timeLearned: 0 }), 42);
  for (const value of [-1, NaN, Infinity, '344']) assert.throws(() => videoCompletionSeconds({ time: value }), error => error.kind === 'schema');
});

test('344s video requests its 240s requirement then completes only after fresh confirmations', async () => {
  const raw = syntheticLessonData(syntheticIds.video, { time: 344, minuteOfLearn: 240, timeLearned: 0, completeRatio: 0 });
  const updated = { ...raw, completeRatio: 100, timeLearned: 240 };
  const completeCourse = syntheticCourseData();
  completeCourse.contents[0].listCourseContent[0].statusName = 'CourseService.LearnerCompleted';
  const queue = createFetchQueue([
    jsonResponse(syntheticCourseData()), jsonResponse(raw), jsonResponse(raw),
    (url, options) => {
      assert.deepEqual(JSON.parse(options.body), { id: raw.id, completeRatio: 100, allTimeLearned: 240 });
      return jsonResponse(true);
    }, jsonResponse(updated),
    jsonResponse(syntheticCourseData()), jsonResponse(updated), jsonResponse(true), jsonResponse(completeCourse),
  ]);
  const api = createBackend({ fetchImpl: queue.fetchImpl, storage: syntheticStorage() });
  assert.deepEqual(await api.setVideoProgress(raw.courseContentId), { progress: true });
  assert.deepEqual(await api.completeLesson(raw.courseContentId), { complete: true });
  assert.equal(queue.remaining, 0);
});

test('100% ratio without stored completion time is not skipped or reported as confirmed', async () => {
  const raw = syntheticLessonData(syntheticIds.video, { time: 344, minuteOfLearn: 240, timeLearned: 0, completeRatio: 100 });
  const queue = createFetchQueue([jsonResponse(syntheticCourseData()), jsonResponse(raw), jsonResponse(raw), jsonResponse(true), jsonResponse(raw)]);
  const api = createBackend({ fetchImpl: queue.fetchImpl, storage: syntheticStorage() });
  assert.deepEqual(await api.setVideoProgress(raw.courseContentId), { progress: false });
  assert.equal(queue.calls.filter(x => x.options.method === 'POST').length, 1);
});

function completionScenario({ basic = true, status = false, progressRejected = true, blocked = false } = {}) {
  let complete = false;
  const writes = [];
  const api = createBackend({ storage: syntheticStorage(), fetchImpl: async (url, options) => {
    const path = new URL(url).pathname;
    if (options.method === 'GET') {
      if (path.endsWith('/list-my-course')) {
        const course = syntheticCourseData();
        if (complete) course.contents[0].listCourseContent[0].statusName = 'CourseService.LearnerCompleted';
        return jsonResponse(course);
      }
      return jsonResponse(syntheticLessonData(syntheticIds.video, { time: 401, minuteOfLearn: 360, timeLearned: 0, completeRatio: 0,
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
      assert.equal(body.allTimeLearned, 360);
      return progressRejected ? new Response(JSON.stringify({ code: 400, data: false, errors: [{ location: 'TimeLearned', message: 'USR_ValueInvalid' }] }), { status: 400 }) : jsonResponse(true);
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
  assert.deepEqual(writes.map(x => x.path.split('/').pop()), ['set-complete-course-content-basic', 'update-course-content-user']);
});

test('status completion is still attempted after basic and progress rejection', async () => {
  const { api, writes } = completionScenario({ basic: false, status: true });
  assert.equal((await api.finishVideo(syntheticIds.video)).complete, true);
  assert.deepEqual(writes.map(x => x.path.split('/').pop()), ['set-complete-course-content-basic', 'update-course-content-user', 'update-status-complete']);
});

test('all-route rejection never reports success and no mutation is retried', async () => {
  const { api, writes } = completionScenario({ basic: false, status: false });
  await assert.rejects(api.finishVideo(syntheticIds.video), error => error.kind === 'participation' &&
    error.detail.includes('basic=rejected') && error.detail.includes('status=rejected') &&
    error.retryAfterMs > 0 && error.retryAfterMs <= 362000);
  assert.equal(writes.length, 3);
  assert.equal(new Set(writes.map(x => x.path)).size, 3);
  const locked = completionScenario({ blocked: true });
  await assert.rejects(locked.api.finishVideo(syntheticIds.video), error => error.kind === 'locked');
  assert.equal(locked.writes.length, 0);
});
