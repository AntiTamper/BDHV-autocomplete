const STORAGE_KEY = "bdhvAutocompleteAnswersV1";
const WRITE_LOCK_NAME = "bdhv-autocomplete-answers-v1";

let fallbackWriteQueue = Promise.resolve();

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value, label) {
  if (typeof value !== "string") {
    throw new TypeError(`${label} must be a string`);
  }

  const cleaned = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (!cleaned) {
    throw new TypeError(`${label} must not be empty`);
  }
  return cleaned;
}

function textKey(value) {
  return cleanText(value, "Text").toLowerCase();
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function chooseCanonicalText(values) {
  return [...values].sort(compareText)[0];
}

function normalizeEntry(entry) {
  if (!isRecord(entry)) {
    throw new TypeError("Each answer entry must be an object");
  }
  if (!Array.isArray(entry.options) || !Array.isArray(entry.answers)) {
    throw new TypeError("Each answer entry must contain options and answers arrays");
  }

  const question = cleanText(entry.question, "Question");
  const optionsByKey = new Map();

  for (const value of entry.options) {
    const option = cleanText(value, "Option");
    const key = textKey(option);
    if (optionsByKey.has(key)) {
      throw new TypeError("Answer entry options must be unique after normalization");
    }
    optionsByKey.set(key, option);
  }

  const answerKeys = new Set();
  for (const value of entry.answers) {
    const answer = cleanText(value, "Answer");
    const key = textKey(answer);
    if (!optionsByKey.has(key)) {
      throw new TypeError("Each answer must match an option");
    }
    answerKeys.add(key);
  }

  const optionKeys = [...optionsByKey.keys()].sort(compareText);
  return {
    question,
    questionKey: textKey(question),
    optionsByKey,
    optionKeys,
    answerKeys: [...answerKeys].sort(compareText),
  };
}

function canonicalizeEntries(entries) {
  if (!Array.isArray(entries)) {
    throw new TypeError("Entries must be an array");
  }

  const groups = new Map();
  for (const sourceEntry of entries) {
    const entry = normalizeEntry(sourceEntry);
    const groupKey = JSON.stringify([entry.questionKey, entry.optionKeys]);
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        questionKey: entry.questionKey,
        questionTexts: new Set(),
        optionTexts: new Map(entry.optionKeys.map((key) => [key, new Set()])),
        answerVariants: new Map(),
      };
      groups.set(groupKey, group);
    }

    group.questionTexts.add(entry.question);
    for (const [key, option] of entry.optionsByKey) {
      group.optionTexts.get(key).add(option);
    }

    const answerSignature = JSON.stringify(entry.answerKeys);
    if (!group.answerVariants.has(answerSignature)) {
      group.answerVariants.set(answerSignature, entry.answerKeys);
    }
  }

  const result = [];
  for (const group of groups.values()) {
    const question = chooseCanonicalText(group.questionTexts);
    const options = [...group.optionTexts.entries()]
      .sort(([left], [right]) => compareText(left, right))
      .map(([, values]) => chooseCanonicalText(values));
    const optionLabelByKey = new Map(
      [...group.optionTexts.entries()].map(([key, values]) => [key, chooseCanonicalText(values)]),
    );

    for (const answerKeys of group.answerVariants.values()) {
      result.push({
        question,
        options,
        answers: answerKeys.map((key) => optionLabelByKey.get(key)),
      });
    }
  }

  result.sort((left, right) => {
    const leftKeys = normalizeEntry(left);
    const rightKeys = normalizeEntry(right);
    return compareText(leftKeys.questionKey, rightKeys.questionKey)
      || compareText(JSON.stringify(leftKeys.optionKeys), JSON.stringify(rightKeys.optionKeys))
      || compareText(JSON.stringify(leftKeys.answerKeys), JSON.stringify(rightKeys.answerKeys));
  });

  return result;
}

function validateEnvelope(data) {
  if (!isRecord(data) || data.version !== 1 || !Array.isArray(data.entries)) {
    throw new TypeError("Answer data must use schema version 1");
  }
  return { version: 1, entries: canonicalizeEntries(data.entries) };
}

function getStorageArea() {
  const storageArea = globalThis.chrome?.storage?.local ?? globalThis.browser?.storage?.local;
  if (!storageArea || typeof storageArea.get !== "function" || typeof storageArea.set !== "function") {
    throw new Error("Extension storage.local is unavailable");
  }
  return storageArea;
}

async function readStoredEnvelope() {
  const storageArea = getStorageArea();
  const stored = await storageArea.get(STORAGE_KEY);
  if (!isRecord(stored) || !Object.hasOwn(stored, STORAGE_KEY)) {
    return { version: 1, entries: [] };
  }
  return validateEnvelope(stored[STORAGE_KEY]);
}

async function withWriteLock(operation) {
  const locks = globalThis.navigator?.locks;
  if (locks && typeof locks.request === "function") {
    return locks.request(WRITE_LOCK_NAME, { mode: "exclusive" }, operation);
  }

  // The fallback serializes calls in this module instance only.
  const pending = fallbackWriteQueue.then(operation, operation);
  fallbackWriteQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

async function mergeAndStore(entries) {
  return withWriteLock(async () => {
    const current = await readStoredEnvelope();
    const merged = { version: 1, entries: canonicalizeEntries([...current.entries, ...entries]) };
    await getStorageArea().set({ [STORAGE_KEY]: merged });
    return merged;
  });
}

function normalizeLookupQuestion(question) {
  if (!isRecord(question) || typeof question.text !== "string" || !Array.isArray(question.options)) {
    return null;
  }

  try {
    const text = cleanText(question.text, "Question");
    const optionsByKey = new Map();
    for (const value of question.options) {
      const option = cleanText(value, "Option");
      const key = textKey(option);
      if (optionsByKey.has(key)) {
        return null;
      }
      optionsByKey.set(key, option);
    }
    return {
      questionKey: textKey(text),
      optionKeys: [...optionsByKey.keys()].sort(compareText),
      optionsByKey,
    };
  } catch {
    return null;
  }
}

export async function exportAnswers() {
  return readStoredEnvelope();
}

export async function importAnswers(data) {
  const incoming = validateEnvelope(data);
  return mergeAndStore(incoming.entries);
}

export async function saveAnswers(entries) {
  const incoming = canonicalizeEntries(entries);
  return mergeAndStore(incoming);
}

export async function findAnswers(questions, defaults = []) {
  if (!Array.isArray(questions)) {
    throw new TypeError("Questions must be an array");
  }

  const stored = await readStoredEnvelope();
  const localKeys = new Set(stored.entries.map(entry => {
    const normalized = normalizeEntry(entry);
    return JSON.stringify([normalized.questionKey, normalized.optionKeys]);
  }));
  const entries = [...defaults.filter(entry => {
    const normalized = normalizeEntry(entry);
    return !localKeys.has(JSON.stringify([normalized.questionKey, normalized.optionKeys]));
  }), ...stored.entries];
  const answerIndex = new Map();
  for (const entry of entries) {
    const normalized = normalizeEntry(entry);
    const lookupKey = JSON.stringify([normalized.questionKey, normalized.optionKeys]);
    let variants = answerIndex.get(lookupKey);
    if (!variants) {
      variants = new Map();
      answerIndex.set(lookupKey, variants);
    }
    variants.set(JSON.stringify(normalized.answerKeys), normalized.answerKeys);
  }

  return questions.map((question) => {
    const lookup = normalizeLookupQuestion(question);
    if (!lookup) {
      return null;
    }

    const lookupKey = JSON.stringify([lookup.questionKey, lookup.optionKeys]);
    const answerVariants = answerIndex.get(lookupKey);
    if (!answerVariants) {
      return null;
    }
    if (answerVariants.size !== 1) {
      return null;
    }

    const [answerKeys] = answerVariants.values();
    return answerKeys.map((key) => lookup.optionsByKey.get(key));
  });
}
