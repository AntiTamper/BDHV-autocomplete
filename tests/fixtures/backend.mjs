import { COURSE_TITLE } from '../../src/site.js';

export const syntheticIds = Object.freeze({
  course: 341,
  video: 99001,
  quiz: 99002,
  suspended: 99003,
  reading: 99004,
  missing: 99999,
  quizAttempt: 97001,
});

export const syntheticToken = 'synthetic-test-token-never-used-for-network-access';

export function syntheticCourseData(overrides = {}) {
  return {
    courseId: syntheticIds.course,
    courseName: COURSE_TITLE,
    progress: 41.5,
    isSuspended: false,
    contents: [{
      listCourseContent: [
        {
          courseContentId: syntheticIds.video,
          courseContentName: 'Synthetic lesson: prepare a sample table',
          contentArchiveTypeId: 4,
          statusName: 'CourseService.LearnerStudying',
          isSuspended: false,
        },
        {
          courseContentId: syntheticIds.quiz,
          courseContentName: 'Synthetic quiz: review sample labels',
          contentArchiveTypeId: 10,
          statusName: 'CourseService.LearnerCompleted',
          isSuspended: false,
        },
        {
          courseContentId: 88000,
          courseContentName: 'Synthetic optional attachment',
          contentArchiveTypeId: 13,
          statusName: 'CourseService.LearnerHaveNotStudiedYet',
          isSuspended: false,
        },
      ],
      children: [{
        listCourseContent: [
          {
            courseContentId: syntheticIds.suspended,
            courseContentName: 'Synthetic lesson: check a suspended section',
            contentArchiveTypeId: 4,
            statusName: 'CourseService.LearnerStudying',
            isSuspended: true,
          },
          {
            courseContentId: syntheticIds.reading,
            courseContentName: 'Synthetic lesson: read the sample notes',
            contentArchiveTypeId: 2,
            statusName: 'CourseService.LearnerHaveNotStudiedYet',
            isSuspended: false,
          },
        ],
        children: null,
      }],
    }],
    ...overrides,
  };
}

export function syntheticLessonData(id, overrides = {}) {
  return {
    courseContentId: id,
    id: id + 100_000,
    contentArchiveTypeId: id === syntheticIds.quiz ? 10 : id === syntheticIds.reading ? 2 : 4,
    isComplete: false,
    statusName: 'CourseService.LearnerStudying',
    isLock: false,
    isSuspended: false,
    isSpeed: true,
    isRewind: false,
    timeLearned: 90,
    minuteOfLearn: 300,
    isAfterTime: false,
    isAnswerTheQuestion: false,
    ...overrides,
  };
}

export function syntheticQuizData(overrides = {}) {
  return {
    id: syntheticIds.quizAttempt,
    isLearnerWork: true,
    startDate: '2026-12-01T09:00:00Z',
    completeDate: null,
    minuteOfWork: 180,
    isSuspended: false,
    isFullScreen: true,
    notPageSwitching: true,
    items: [
      {
        id: 97010,
        isMark: false,
        isQuestionGroup: false,
        listQuestions: [{
          questionId: 97011,
          questionTypeId: 1,
          content: 'Synthetic question: Which label belongs on the sample?',
          answers: [
            { answerId: 97012, content: 'Sample Cedar', answeredValue: true },
            { answerId: 97013, content: 'Sample Maple', answeredValue: false },
          ],
        }],
      },
      {
        id: 97020,
        isMark: false,
        isQuestionGroup: false,
        listQuestions: [{
          questionId: 97021,
          questionTypeId: 2,
          content: 'Synthetic question: Select each useful chart label.',
          answers: [
            { answerId: 97022, content: 'Descriptive title', answeredValue: true },
            { answerId: 97023, content: 'Axis label', answeredValue: false },
            { answerId: 97024, content: 'Unrelated decoration', answeredValue: false },
          ],
        }],
      },
      {
        id: 97030,
        isMark: false,
        isQuestionGroup: false,
        listQuestions: [{
          questionId: 97031,
          questionTypeId: 4,
          content: 'Synthetic question: Is this sample label present?',
          answers: [
            { answerId: 97032, content: '', answeredValue: 0 },
          ],
        }],
      },
    ],
    ...overrides,
  };
}

export function syntheticStorage(initialToken = syntheticToken) {
  let accessToken = initialToken;
  return {
    getItem(key) {
      return key === 'accessToken' ? accessToken : null;
    },
    setItem(key, value) {
      if (key === 'accessToken') accessToken = String(value);
    },
    removeItem(key) {
      if (key === 'accessToken') accessToken = null;
    },
  };
}

export function jsonResponse(data, { status = 200, code = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return { code, data };
    },
  };
}

export function createFetchQueue(responses = []) {
  const calls = [];
  let nextResponse = 0;
  const fetchImpl = async (url, options) => {
    calls.push({ url: new URL(url), options: { ...options, headers: { ...options.headers } } });
    if (nextResponse >= responses.length) throw new Error('Synthetic fetch queue exhausted');
    const response = responses[nextResponse++];
    if (typeof response === 'function') return response(url, options);
    return response;
  };
  return { fetchImpl, calls, get remaining() { return responses.length - nextResponse; } };
}
