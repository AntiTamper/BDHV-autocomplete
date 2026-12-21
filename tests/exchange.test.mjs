import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFile, matchAnswers, parallel } from '../src/exchange.js';
import { createBackend } from '../src/backend.js';
import { syntheticCourseData, syntheticStorage, jsonResponse } from './fixtures/backend.mjs';

const question = { question: 'Choose one', type: 'single', options: ['A', 'B'], answers: ['A'] };
const file = { version: 2, courseId: 456, quizzes: [{ lessonId: 10, questions: [question] }] };
test('exchange rejects wrong course, invalid answers, duplicate quizzes, and malformed data', () => {
  assert.equal(validateFile(file, 456).quizzes.length, 1);
  assert.throws(() => validateFile(file, 341));
  assert.throws(() => validateFile({ ...file, quizzes: [...file.quizzes, ...file.quizzes] }, 456));
  for (const patch of [{ answers: ['C'] }, { answers: ['A', 'B'] }, { options: ['a', 'A'] }, { question: '' }]) {
    assert.throws(() => validateFile({ ...file, quizzes: [{ lessonId: 10, questions: [{ ...question, ...patch }] }] }, 456));
  }
});
test('matching survives shuffle and refuses conflicting answers or changed option sets', () => {
  const input = [{ text: 'Choose one', type: 'single', options: ['B', 'A'] }];
  assert.deepEqual(matchAnswers(input, [question]), [['A']]);
  assert.deepEqual(matchAnswers(input, [question, { ...question, answers: ['B'] }]), [null]);
  assert.deepEqual(matchAnswers([{ ...input[0], options: ['A', 'C'] }], [question]), [null]);
});
test('parallel queue runs concurrent work with a fixed ceiling and isolates item failure', async () => {
  let active = 0, peak = 0;
  const results = await parallel([1, 2, 3, 4, 5], 3, async value => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 10));
    active--; if (value === 2) throw new Error('synthetic'); return value;
  });
  assert.equal(peak, 3);
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[4].value, 5);
});
test('dynamic backend scopes every course request to selected course ID and rejects mismatches', async () => {
  const seen = [];
  const backend = createBackend({ courseId: 456, storage: syntheticStorage(), fetchImpl: async url => {
    seen.push(url); return jsonResponse(syntheticCourseData({ courseId: 456, courseName: 'Another course' }));
  } });
  assert.equal((await backend.readCourse()).id, 456);
  assert.equal(new URL(seen[0]).searchParams.get('courseId'), '456');
  const wrong = createBackend({ courseId: 789, storage: syntheticStorage(), fetchImpl: async () => jsonResponse(syntheticCourseData()) });
  await assert.rejects(wrong.readCourse(), error => error.kind === 'schema');
});
