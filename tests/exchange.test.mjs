import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateFile,
  validateBankEntries,
  matchAnswers,
  parallel,
  isValidRepository,
  summarizeScan,
  buildExportFile,
} from '../src/exchange.js';
import { createBackend } from '../src/backend.js';
import { syntheticCourseData, syntheticStorage, jsonResponse } from './fixtures/backend.mjs';

const question = { question: 'Choose one', type: 'single', options: ['A', 'B'], answers: ['A'] };
const file = { version: 2, courseId: 456, quizzes: [{ lessonId: 10, questions: [question] }] };

test('exchange rejects wrong course, invalid answers, duplicate quizzes, and malformed data', () => {
  assert.equal(validateFile(file, 456).quizzes.length, 1);
  assert.throws(() => validateFile(file, 341));
  assert.throws(() => validateFile({ ...file, quizzes: [...file.quizzes, ...file.quizzes] }, 456));
  assert.throws(() => validateFile({ ...file, quizzes: [null] }, 456), /Invalid or duplicate quiz/);
  assert.throws(() => validateFile({ ...file, quizzes: [{ lessonId: 10, questions: [null] }] }, 456), /Invalid question/);
  for (const patch of [{ answers: ['C'] }, { answers: ['A', 'B'] }, { options: ['a', 'A'] }, { question: '' }]) {
    assert.throws(() => validateFile({ ...file, quizzes: [{ lessonId: 10, questions: [{ ...question, ...patch }] }] }, 456));
  }
  // NFD vs NFC Vietnamese normalization succeeds cleanly.
  const vnOption = 'Tiếng Việt'.normalize('NFC');
  const vnNfd = 'Tiếng Việt'.normalize('NFD');
  const normalized = validateFile({
    version: 2,
    courseId: 341,
    quizzes: [{ lessonId: 9141, questions: [{ question: 'Chọn đáp án', type: 'single', options: [vnOption, 'Khác'], answers: [vnNfd] }] }],
  }, 341);
  assert.deepEqual(normalized.quizzes[0].questions[0].answers, [vnOption]);
});

test('matching survives shuffle, ignores malformed entries, and refuses conflicting answers or changed option sets', () => {
  const input = [{ text: 'Choose one', type: 'single', options: ['B', 'A'] }];
  assert.deepEqual(matchAnswers(input, [question]), [['A']]);
  assert.deepEqual(matchAnswers(input, [question, { ...question, answers: ['B'] }]), [null]);
  assert.deepEqual(matchAnswers([{ ...input[0], options: ['A', 'C'] }], [question]), [null]);
  // Malformed or duplicate-answer entries in a bank cannot poison valid matches or crash.
  assert.deepEqual(matchAnswers(input, [null, { question: 'Choose one', options: ['A', 'B'], answers: ['A', 'A'] }, question]), [['A']]);
});

test('repository validation blocks path traversal segments', () => {
  assert.equal(isValidRepository('AntiTamper/BDHV-autocomplete'), true);
  assert.equal(isValidRepository('org.name/repo_v2.0'), true);
  for (const bad of ['', 'owner', 'owner/..', '../repo', './repo', 'a/.', 'a/b/c', 'owner/repo?x=1']) {
    assert.equal(isValidRepository(bad), false, bad);
  }
});

test('bank extraction, scan summary, and export filtering separate completed and incomplete questions', () => {
  const v1 = validateBankEntries({ version: 1, entries: [null, question, { question: 'Bad', options: ['A'], answers: ['A'] }] }, 456);
  assert.equal(v1.length, 1);

  const scan = {
    version: 2,
    courseId: 341,
    title: 'Course 341',
    quizzes: [
      { lessonId: 9141, title: 'Quiz 1', completed: true, questions: [{ ...question, answers: ['A'] }] },
      { lessonId: 9143, title: 'Quiz 2', completed: false, questions: [{ ...question, question: 'Second', answers: [] }] },
    ],
  };
  const summary = summarizeScan(scan);
  assert.deepEqual(summary, {
    totalQuizzes: 2,
    populatedQuizzes: 2,
    totalQuestions: 2,
    unansweredQuestions: 1,
    completedQuestions: 1,
    incompleteQuestions: 1,
    completedQuizzes: 1,
    incompleteQuizzes: 1,
  });

  const allExport = buildExportFile(scan, { includeCompleted: true });
  assert.equal(allExport.quizzes.length, 2);
  assert.equal('completed' in allExport.quizzes[0], false);
  const incompleteOnly = buildExportFile(scan, { includeCompleted: false });
  assert.equal(incompleteOnly.quizzes.length, 1);
  assert.equal(incompleteOnly.quizzes[0].lessonId, 9143);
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
