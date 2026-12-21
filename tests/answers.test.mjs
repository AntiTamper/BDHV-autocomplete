import assert from 'node:assert/strict';
import test from 'node:test';
import { exportAnswers, findAnswers, importAnswers, saveAnswers } from '../src/answers.js';
import { installChromeLocal } from './helpers/mock-chrome.mjs';
import { mockAnswerEntries, mockLesson } from './fixtures/mock-lessons.mjs';

const storageKey = 'bdhvAutocompleteAnswersV1';
const envelope = (entries = []) => ({ version: 1, entries: structuredClone(entries) });
const normalizedAnswerSet = (answers) => answers.map((answer) => answer.normalize('NFC').toLowerCase()).sort();

function quizQuestion(index) {
  const question = mockLesson.sections[1].questions[index];
  return {
    key: question.key,
    text: question.text,
    type: question.type,
    options: [...question.options],
    selected: [],
  };
}

test('exports an empty versioned answer bank when storage is empty', async (t) => {
  const storage = installChromeLocal();
  t.after(storage.restore);

  assert.deepEqual(await exportAnswers(), envelope());
});

test('uses bundled answers for shuffled options while preserving conflicting local overrides', async (t) => {
  const storage = installChromeLocal();
  t.after(storage.restore);
  const entry = mockAnswerEntries[0];
  const query = { ...quizQuestion(0), options: [...entry.options].reverse() };
  assert.deepEqual(await findAnswers([query], [entry]), [entry.answers]);
  const override = { ...entry, answers: [entry.options.find(option => !entry.answers.includes(option))] };
  await saveAnswers([override]);
  assert.deepEqual(await findAnswers([query], [entry]), [override.answers]);
  await saveAnswers([entry]);
  assert.deepEqual(await findAnswers([query], [entry]), [null]);
});

test('imports and saves valid entries by merging them with the local answer bank', async (t) => {
  const storage = installChromeLocal();
  t.after(storage.restore);

  const imported = await importAnswers(envelope([mockAnswerEntries[0]]));
  assert.equal(imported.version, 1);
  assert.equal(imported.entries.length, 1);
  assert.deepEqual(await findAnswers([quizQuestion(0)]), [mockAnswerEntries[0].answers]);

  const saved = await saveAnswers([mockAnswerEntries[1]]);
  assert.equal(saved.version, 1);
  assert.equal(saved.entries.length, 2);
  const savedAnswers = await findAnswers([quizQuestion(0), quizQuestion(1)]);
  assert.deepEqual(normalizedAnswerSet(savedAnswers[0]), normalizedAnswerSet(mockAnswerEntries[0].answers));
  assert.deepEqual(normalizedAnswerSet(savedAnswers[1]), normalizedAnswerSet(mockAnswerEntries[1].answers));
  assert.deepEqual(await exportAnswers(), saved);
  assert.deepEqual(storage.snapshot()[storageKey], saved);
});

test('replaces an equivalent question and option set without deleting unrelated entries', async (t) => {
  const storage = installChromeLocal();
  t.after(storage.restore);
  await saveAnswers(mockAnswerEntries);

  const first = mockAnswerEntries[0];
  const replacement = {
    question: `  ${first.question.toLowerCase()}  `,
    options: [...first.options].reverse(),
    answers: [first.answers[0]],
  };
  const result = await saveAnswers([replacement]);

  assert.equal(result.entries.length, 2);
  const matched = await findAnswers([quizQuestion(0), quizQuestion(1)]);
  assert.deepEqual(matched[0], [first.answers[0]]);
  assert.deepEqual(normalizedAnswerSet(matched[1]), normalizedAnswerSet(mockAnswerEntries[1].answers));
});

test('matches normalized question text and shuffled options, returning current option labels', async (t) => {
  const storage = installChromeLocal({ [storageKey]: envelope(mockAnswerEntries) });
  t.after(storage.restore);

  const saved = mockAnswerEntries[0];
  const options = [...saved.options].reverse().map((option) => option.toLowerCase().normalize('NFD'));
  const query = {
    key: 'synthetic-shuffled-q1',
    text: `  ${saved.question.replace(/\s/g, '  ').toLowerCase().normalize('NFD')}  `,
    type: 'single',
    options,
    selected: [],
  };
  const matchingCurrentLabel = options.find((option) =>
    option.normalize('NFC') === saved.answers[0].toLowerCase().normalize('NFC')).normalize('NFC');

  assert.deepEqual(await findAnswers([query]), [[matchingCurrentLabel]]);
  assert.equal(matchingCurrentLabel, options[options.length - 1].normalize('NFC'));
});

test('returns null for unmatched questions and conflicting equivalent records', async (t) => {
  const saved = mockAnswerEntries[0];
  const conflictingRecord = {
    question: saved.question.toUpperCase(),
    options: [...saved.options].reverse(),
    answers: [saved.options[1]],
  };
  const storage = installChromeLocal({ [storageKey]: envelope([saved, conflictingRecord]) });
  t.after(storage.restore);

  const questions = [
    {
      key: 'synthetic-conflict-q',
      text: saved.question,
      type: 'single',
      options: [...saved.options],
      selected: [],
    },
    {
      key: 'synthetic-unmatched-q',
      text: 'How should a fictional lab label a new sample?',
      type: 'single',
      options: ['Sample Cedar', 'Sample Maple'],
      selected: [],
    },
  ];

  assert.deepEqual(await findAnswers(questions), [null, null]);
});

test('rejects malformed imports without changing saved entries', async (t) => {
  const storage = installChromeLocal({ [storageKey]: envelope([mockAnswerEntries[0]]) });
  t.after(storage.restore);
  const before = await exportAnswers();

  await assert.rejects(importAnswers({ version: 2, entries: [mockAnswerEntries[1]] }));
  await assert.rejects(importAnswers({ version: 1, entries: [{ question: 'No options' }] }));
  assert.deepEqual(await exportAnswers(), before);
});
