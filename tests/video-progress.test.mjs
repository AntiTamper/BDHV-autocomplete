import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackend, videoCompletionSeconds } from '../src/backend.js';
import { createFetchQueue, jsonResponse, syntheticCourseData, syntheticLessonData, syntheticStorage, syntheticIds } from './fixtures/backend.mjs';

test('completion time uses duration in seconds, falls back to required time, and rejects invalid metadata', () => {
  assert.equal(videoCompletionSeconds({ time: 344, minuteOfLearn: 240, timeLearned: 0 }), 344);
  assert.equal(videoCompletionSeconds({ time: 0, minuteOfLearn: 240, timeLearned: 1 }), 240);
  assert.equal(videoCompletionSeconds({ time: null, minuteOfLearn: null, timeLearned: 8 }), 8);
  assert.equal(videoCompletionSeconds({ time: 100, minuteOfLearn: 240, timeLearned: 0 }), 100);
  for (const value of [-1, NaN, Infinity, '344']) assert.throws(() => videoCompletionSeconds({ time: value }), error => error.kind === 'schema');
});

test('reported 344s video sends full duration then completes only after fresh confirmations', async () => {
  const raw = syntheticLessonData(syntheticIds.video, { time: 344, minuteOfLearn: 240, timeLearned: 0, completeRatio: 0 });
  const updated = { ...raw, completeRatio: 100, timeLearned: 344 };
  const completeCourse = syntheticCourseData();
  completeCourse.contents[0].listCourseContent[0].statusName = 'CourseService.LearnerCompleted';
  const queue = createFetchQueue([
    jsonResponse(syntheticCourseData()), jsonResponse(raw), jsonResponse(raw),
    (url, options) => {
      assert.deepEqual(JSON.parse(options.body), { id: raw.id, completeRatio: 100, allTimeLearned: 344 });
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
