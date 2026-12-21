import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackend, normalizeConditions } from '../src/backend.js';
import { describeBlock } from '../src/conditions.js';
import { syntheticCourseData, syntheticStorage, jsonResponse } from './fixtures/backend.mjs';

const course = { activities: [{ id: 1, title: 'Introduction', type: 'video', complete: false }, { id: 2, title: 'Assessment', type: 'quiz', complete: false }, { id: 3, title: 'Next video', type: 'video', complete: false }] };

test('identifies ordered, named, scheduled, enrollment, unknown, and generic locks', () => {
  for (const code of ['CSE_StudyInOrder', 'CSE_CourseContentConditionalStudy']) {
    const block = describeBlock({ conditions: [{ code, lessonId: 2 }] }, course.activities[2], course);
    assert.equal(block.retryable, true);
    assert.match(block.text, /quiz: Assessment/);
  }
  for (const [code, text] of [['CSE_CourseContentStartDateRequire', /Not open/], ['CSE_CourseContentEndDateRequire', /Deadline/], ['CRS_CourseLock', /Enrollment/], ['CSE_NewRequirement', /Portal requirement/]]) {
    const block = describeBlock({ conditions: [{ code }] }, course.activities[2], course);
    assert.equal(block.retryable, false); assert.match(block.text, text);
  }
  assert.equal(describeBlock({ kind: 'locked' }, course.activities[2], course).retryable, false);
  assert.equal(describeBlock({ kind: 'network' }, course.activities[2], course), null);
});

test('permanent blockers take precedence over retryable prerequisites and missing activity does not slice all prior lessons', () => {
  const mixed = describeBlock(
    { conditions: [{ code: 'CSE_StudyInOrder', lessonId: 2 }, { code: 'CSE_CourseContentEndDateRequire' }] },
    course.activities[2],
    course,
  );
  assert.equal(mixed.retryable, false);
  assert.match(mixed.text, /Deadline passed/);

  const missingActivity = describeBlock(
    { conditions: [{ code: 'CSE_StudyInOrder' }] },
    { id: 999, title: 'Unknown', type: 'video' },
    course,
  );
  assert.equal(missingActivity.retryable, true);
  assert.deepEqual(missingActivity.dependencyIds, []);
});

test('condition errors on HTTP 400 retain only bounded codes and prerequisite IDs', async () => {
  const api = createBackend({ storage: syntheticStorage(), fetchImpl: async () => new Response(JSON.stringify({ code: 400, data: null, errors: [{ message: 'CSE_StudyInOrder', location: '2', locationType: 'ignored' }, { message: 'untrusted raw error' }] }), { status: 400 }) });
  await assert.rejects(api.readCourse(), error => error.kind === 'condition' && error.conditions.length === 1 && error.conditions[0].lessonId === 2 && !error.message.includes('untrusted'));
  assert.deepEqual(normalizeConditions([{ message: '<script>bad</script>', location: 2 }]), []);
});

test('successful response with prerequisite errors is never treated as lesson data', async () => {
  let calls = 0;
  const api = createBackend({ storage: syntheticStorage(), fetchImpl: async () => ++calls === 1 ? jsonResponse(syntheticCourseData()) : new Response(JSON.stringify({ code: 200, data: null, errors: [{ message: 'CSE_CourseContentStartDateRequire' }] })) });
  await api.readCourse();
  await assert.rejects(api.readLesson(99001), error => error.kind === 'condition');
  assert.equal(calls, 2);
});
