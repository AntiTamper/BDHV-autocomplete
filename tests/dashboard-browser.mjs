import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';

const { chromium } = await import(pathToFileURL(process.env.BDHV_PLAYWRIGHT_MODULE).href);
const source = resolve('.');
const context = await chromium.launchPersistentContext('', {
  headless: true,
  executablePath: process.env.BDHV_CHROMIUM_EXECUTABLE,
  args: [`--disable-extensions-except=${source}`, `--load-extension=${source}`],
});

try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = 'https://bacninhedu.cls.vn';

  // State for synthetic courses 456 (core), 341 (completed quizzes with Xem ket qua), and 214 (fresh uninitialized quizzes).
  const completed = new Set();
  const ratio = new Set();
  const generated214 = new Set();
  const failed214 = new Set([2143]);
  let active = 0, peak = 0;
  const writes = [];
  let sequential = false;
  let deadline = false;
  let alternating = false;
  let rejectVideoProgress = false;
  let rejectVideoCompletion = false;
  const chain = [11, 21, 12, 22, 13, 23, 14];
  const quizIds = [21, 22, 23];
  const videos = [11, 12, 13, 14];
  const ids = [...videos, ...quizIds];

  // Course 341 fixtures: all completed; 3411 video complete, 3412 reviewId=3 (official answers), 3413 reviewId=2 (review-only), 3414 reviewId=1 (disabled)
  const completed341 = new Set([3411, 3412, 3413, 3414]);
  // Course 214 fixtures: 2141 video, 2142 uninitialized quiz (400 until generate-data-user), 2143 failed quiz with 1 retake, 2144 failed quiz with 0 retakes
  const completed214 = new Set();
  const ratio214 = new Set();
  const retakes214 = new Map([[2143, 1], [2144, 0]]);

  await context.route('https://raw.githubusercontent.com/**', route => {
    if (route.request().url().endsWith('/answers/341.json')) {
      // Remote override for 3413 question to verify remote overrides bundled without self-conflict.
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          version: 1,
          entries: [{
            question: 'Đâu là một trong những lợi ích của AI đối với việc hỗ trợ và giảm tải cho giáo viên?',
            options: [
              'Thay thế hoàn toàn giáo viên trong việc giảng dạy',
              'Hỗ trợ chấm bài trắc nghiệm và ghi sổ điểm nhanh',
              'Tự động phê bình học sinh thay cho giáo viên',
              'Loại bỏ hoàn toàn các công việc hành chính của nhà trường',
            ],
            answers: ['Loại bỏ hoàn toàn các công việc hành chính của nhà trường'],
          }],
        }),
      });
    }
    return route.fulfill({ status: 404, body: '{}' });
  });

  await context.route(`${origin}/**`, route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><title>Fixture</title>
      <a href="/students/detail-course/456">Sample course</a>
      <a href="/course/detail/341">Course 341 (Completed)</a>
      <a href="/edu/students/detail-course/214">Course 214 (Fresh)</a>`,
  }));

  await context.route('https://apiv4-gov1.cls.vn/api/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    }
    const url = new URL(request.url());
    const path = url.pathname.toLowerCase();
    const body = request.postDataJSON();
    const id = Number(url.searchParams.get('courseContentId') ?? url.searchParams.get('CourseContentId'));
    const cid = Number(url.searchParams.get('courseId'));

    if (path.endsWith('/get-course-content-detail') && ids.includes(id) && (alternating || sequential && videos.includes(id))) {
      const order = alternating ? chain : videos;
      const previous = order[order.indexOf(id) - 1];
      const code = deadline && id === 14 ? 'CSE_CourseContentEndDateRequire' : previous && !completed.has(previous) ? 'CSE_StudyInOrder' : null;
      if (code) {
        return route.fulfill({
          status: 400,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': origin },
          body: JSON.stringify({ code: 400, data: null, errors: [{ message: code, location: previous }] }),
        });
      }
    }

    if (rejectVideoProgress && path.endsWith('/update-course-content-user')) {
      writes.push({ path, body });
      assert.equal(body.completeRatio, 100);
      assert.ok([0, 42].includes(body.allTimeLearned));
      return route.fulfill({ status: 400, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': origin }, body: JSON.stringify({ code: 400, data: false, errors: [{ location: 'TimeLearned', message: 'USR_ValueInvalid' }] }) });
    }
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 12));
    let data;
    let status = 200;
    let code = 200;

    if (path.endsWith('/list-my-course')) {
      if (cid === 341) {
        data = {
          courseId: 341,
          courseName: 'Course 341 (Completed)',
          progress: 100,
          contents: [{
            children: [],
            listCourseContent: [
              { courseContentId: 3411, courseContentName: 'Video 341.1', contentArchiveTypeId: 4, statusName: 'CourseService.LearnerCompleted' },
              { courseContentId: 3412, courseContentName: 'Quiz 341.1 (Official Review)', contentArchiveTypeId: 10, statusName: 'CourseService.LearnerCompleted' },
              { courseContentId: 3413, courseContentName: 'Quiz 341.2 (Review Only)', contentArchiveTypeId: 10, statusName: 'CourseService.LearnerCompleted' },
              { courseContentId: 3414, courseContentName: 'Quiz 341.3 (Review Disabled)', contentArchiveTypeId: 10, statusName: 'CourseService.LearnerCompleted' },
            ],
          }],
        };
      } else if (cid === 214) {
        const items214 = [2141, 2142, 2143, 2144];
        data = {
          courseId: 214,
          courseName: 'Course 214 (Fresh)',
          progress: completed214.size / items214.length * 100,
          contents: [{
            children: [],
            listCourseContent: [
              { courseContentId: 2141, courseContentName: 'Video 214.1', contentArchiveTypeId: 4, statusName: completed214.has(2141) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerHaveNotStudiedYet' },
              { courseContentId: 2142, courseContentName: 'Quiz 214.1 (Uninitialized)', contentArchiveTypeId: 10, statusName: completed214.has(2142) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerHaveNotStudiedYet' },
              { courseContentId: 2143, courseContentName: 'Quiz 214.2 (Failed Retake)', contentArchiveTypeId: 10, statusName: completed214.has(2143) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying' },
              { courseContentId: 2144, courseContentName: 'Quiz 214.3 (No Retakes)', contentArchiveTypeId: 10, statusName: completed214.has(2144) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying' },
            ],
          }],
        };
      } else {
        assert.equal(cid, 456);
        data = {
          courseId: 456,
          courseName: 'Sample course',
          progress: completed.size / ids.length * 100,
          contents: [{
            children: [],
            listCourseContent: ids.map(itemId => ({
              courseContentId: itemId,
              courseContentName: `Activity ${itemId}`,
              contentArchiveTypeId: videos.includes(itemId) ? 4 : 10,
              statusName: completed.has(itemId) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying',
            })),
          }],
        };
      }
    } else if (path.endsWith('/get-course-content-detail')) {
      if (completed341.has(id)) {
        data = { courseContentId: id, id: id + 1000, contentArchiveTypeId: id === 3411 ? 4 : 10, isComplete: true, statusName: 'CourseService.LearnerCompleted', timeLearned: 60, time: 60, completeRatio: 100 };
      } else if (id >= 2141 && id <= 2144) {
        data = { courseContentId: id, id: id + 1000, contentArchiveTypeId: id === 2141 ? 4 : 10, isComplete: completed214.has(id), statusName: completed214.has(id) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying', timeLearned: ratio214.has(id) ? 120 : null, time: 120, completeRatio: ratio214.has(id) ? 100 : null };
      } else {
        data = { courseContentId: id, id: id + 1000, contentArchiveTypeId: videos.includes(id) ? 4 : 10, isComplete: completed.has(id), statusName: completed.has(id) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying', timeLearned: ratio.has(id) ? 30 : 0, time: 42, minuteOfLearn: rejectVideoCompletion ? 1 : 30, completeRatio: ratio.has(id) ? 100 : 8 };
      }
    } else if (path.endsWith('/update-course-content-user')) {
      writes.push({ path, body });
      const lessonId = body.id - 1000;
      if (lessonId === 2141) {
        assert.equal(body.completeRatio, 100);
        assert.equal(body.allTimeLearned, 0);
        ratio214.add(2141);
      } else {
        assert.equal(body.completeRatio, 100);
        assert.equal(body.allTimeLearned, 0);
        ratio.add(lessonId);
      }
      data = true;
    } else if (path.endsWith('/update-status-complete')) {
      writes.push({ path, body });
      const lessonId = body.id - 1000;
      if (rejectVideoCompletion) { status = 400; code = 400; data = false; }
      else if (lessonId === 2141) {
        // Simulate video whose completion uses set-complete-course-content-basic instead of update-status-complete!
        status = 400; code = 400; data = null;
      } else if (lessonId >= 2141 && lessonId <= 2144) completed214.add(lessonId);
      else completed.add(lessonId);
      if (status === 200) data = true;
    } else if (path.endsWith('/set-complete-course-content-basic')) {
      writes.push({ path, body });
      assert.equal(body.completeRatio, 100);
      if (rejectVideoCompletion) data = false;
      else {
        if (body.CourseContentId >= 2141 && body.CourseContentId <= 2144) completed214.add(body.CourseContentId);
        else completed.add(body.CourseContentId);
        data = true;
      }
    } else if (path.endsWith('/get-list-course-content-test-question')) {
      if (id >= 3412 && id <= 3414) {
        status = 500; code = 500; data = null;
      } else if (id === 2142 && !generated214.has(2142)) {
        status = 500; code = 500; data = null;
      } else if (id === 2143 && failed214.has(2143)) {
        status = 500; code = 500; data = null;
      } else if (id === 2144) {
        status = 500; code = 500; data = null;
      } else {
        data = {
          id: id + 2000,
          isLearnerWork: true,
          startDate: '2026-01-01T00:00:00Z',
          completeDate: null,
          items: [{
            id: id + 3000,
            listQuestions: [{
              questionId: id + 4000,
              content: `Question ${id}`,
              questionTypeId: 1,
              answers: [{ answerId: id + 5000, content: 'Yes' }, { answerId: id + 6000, content: 'No' }],
            }],
          }],
        };
      }
    } else if (path.endsWith('/get-notice-result')) {
      if (id === 3412) data = { isComplete: true, isPass: true, isSuspended: false, reviewId: 3, userRetake: 1, numberOfRetake: 2 };
      else if (id === 3413) data = { isComplete: true, isPass: true, isSuspended: false, reviewId: 2, userRetake: 1, numberOfRetake: 2 };
      else if (id === 3414) data = { isComplete: true, isPass: true, isSuspended: false, reviewId: 1, userRetake: 1, numberOfRetake: 0 };
      else if (id === 2142 && !generated214.has(2142)) { status = 400; code = 400; data = null; }
      else if (id === 2142 && completed214.has(2142)) data = { isComplete: true, isPass: true, isSuspended: false };
      else if (id === 2143 && failed214.has(2143)) data = { isComplete: true, isPass: false, isSuspended: false, reviewId: 2, userRetake: 1, numberOfRetake: retakes214.get(2143) };
      else if (id === 2144) data = { isComplete: true, isPass: false, isSuspended: false, reviewId: 1, userRetake: 2, numberOfRetake: retakes214.get(2144) };
      else data = { isComplete: true, isPass: true, isSuspended: false };
    } else if (path.endsWith('/get-list-course-content-test-question-result')) {
      if (id === 3412) {
        data = {
          reviewId: 3,
          isCorrectAnswer: true,
          isDisplayResult: true,
          items: [{
            id: 34120,
            listQuestions: [{
              questionId: 34121,
              questionTypeId: 1,
              content: 'Completed official question 341.1?',
              isCorrect: true,
              answers: [
                { answerId: 34122, content: 'Official Right', answeredValue: 1, answerValue: 1 },
                { answerId: 34123, content: 'Official Wrong', answeredValue: null, answerValue: 0 },
              ],
            }],
          }],
        };
      } else if (id === 3413) {
        data = {
          reviewId: 2,
          isCorrectAnswer: false,
          isDisplayResult: false,
          items: [{
            id: 34130,
            listQuestions: [{
              questionId: 34131,
              questionTypeId: 1,
              content: 'Đâu là một trong những lợi ích của AI đối với việc hỗ trợ và giảm tải cho giáo viên?',
              answers: [
                { answerId: 34132, content: 'Thay thế hoàn toàn giáo viên trong việc giảng dạy', answeredValue: null },
                { answerId: 34133, content: 'Hỗ trợ chấm bài trắc nghiệm và ghi sổ điểm nhanh', answeredValue: 1 },
                { answerId: 34134, content: 'Tự động phê bình học sinh thay cho giáo viên', answeredValue: null },
                { answerId: 34135, content: 'Loại bỏ hoàn toàn các công việc hành chính của nhà trường', answeredValue: null },
              ],
            }],
          }],
        };
      } else if (id === 2143) {
        data = {
          reviewId: 2,
          items: [{
            id: 21430,
            listQuestions: [{
              questionId: 21431,
              questionTypeId: 1,
              content: 'Question 2143',
              answers: [{ answerId: 21432, content: 'Yes', answeredValue: null }, { answerId: 21433, content: 'No', answeredValue: 1 }],
            }],
          }],
        };
      } else {
        status = 400; code = 400; data = null;
      }
    } else if (path.endsWith('/generate-data-user')) {
      writes.push({ path, body });
      if (body.courseContentId === 2142) generated214.add(2142);
      if (body.courseContentId === 2143) failed214.delete(2143);
      data = true;
    } else if (path.endsWith('/set-answer-question')) {
      writes.push({ path, body });
      assert.equal(body.listData[0].questionId, body.courseContentId + 3000);
      assert.deepEqual(body.listData[0].listAnswer.map(x => x.answeredValue), [1, null]);
      if (body.courseContentId >= 2141 && body.courseContentId <= 2144) completed214.add(body.courseContentId);
      else completed.add(body.courseContentId);
      data = true;
    } else {
      throw new Error(`Unexpected request ${path}`);
    }

    active--;
    await route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': origin },
      body: JSON.stringify({ code, data }),
    });
  });

  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('accessToken', 'synthetic-token'));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/students/detail-course/456`);
  await page.waitForSelector('#bdhv-course-dashboard', { state: 'attached' });
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
  const command = message => worker.evaluate(async ({ tabId, message }) => chrome.tabs.sendMessage(tabId, { type: 'dashboard:command', ...message }, { frameId: 0 }), { tabId, message });
  const waitDone = async () => {
    for (let i = 0; i < 300; i++) {
      const state = await command({ action: 'state' });
      if (!state.busy) return state;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Operation timed out');
  };

  // 1. Detects /students/detail-course/456, /course/detail/341, and /edu/students/detail-course/214!
  const initial = await command({ action: 'state' });
  assert.deepEqual(initial.courses.map(c => c.id), [456, 341, 214]);

  // 2. Course 456 core workflow (videos, quizzes, already-complete video skip, prerequisites, deadline, alternating, missing-answer stop)
  await command({ action: 'complete-video' });
  const videoState = await waitDone();
  assert.equal(completed.size, 4, videoState.status);
  assert.equal(videoState.rows.filter(x => x.status === '100% · Complete').length, 4);
  assert.ok(peak >= 3 && peak <= 7, `Concurrent requests: ${peak}`);

  await command({ action: 'scan-quiz' });
  await waitDone();
  const exported = (await command({ action: 'export', mode: 'check' })).file;
  assert.equal(exported.courseId, 456);
  assert.equal(exported.quizzes.length, 3);
  for (const quiz of exported.quizzes) for (const q of quiz.questions) q.answers = ['Yes'];
  assert.equal((await command({ action: 'import', file: { ...exported, courseId: 341 } })).error.length > 0, true);
  await command({ action: 'import', file: exported });

  const beforeQuizCompleteWrites = writes.length;
  await command({ action: 'complete-quiz' });
  const quizState = await waitDone();
  assert.equal(quizState.rows.filter(x => x.status === 'Passed').length, 3, JSON.stringify(quizState));
  // Already-completed videos must be skipped with 'Already complete' and ZERO redundant video writes!
  assert.equal(quizState.rows.filter(x => x.status === 'Already complete').length, 0, JSON.stringify(quizState));
  assert.equal(writes.slice(beforeQuizCompleteWrites).filter(x => x.path.endsWith('/update-course-content-user') || x.path.endsWith('/update-status-complete')).length, 0);
  assert.equal(completed.size, 7);

  assert.equal(quizState.rows.length, 3, 'Complete quizzes must show only quizzes');
  assert.equal(videoState.rows.length, 4, 'Complete videos must show only videos');
  completed.clear(); ratio.clear(); peak = 0;
  await command({ action: 'complete-all', inOrder: false });
  const concurrentAll = await waitDone();
  assert.equal(completed.size, 7);
  assert.match(concurrentAll.status, /^Course complete/);
  assert.ok(peak > 1 && peak <= 7, `Complete all concurrency: ${peak}`);

  sequential = true; completed.clear(); ratio.clear();
  const beforeScanWrites = writes.length;
  await command({ action: 'scan-video' });
  const scanState = await waitDone();
  assert.equal(writes.length, beforeScanWrites, 'Scan must be read-only');
  assert.equal(scanState.rows.filter(x => x.status.startsWith('Blocked')).length, 3);
  await command({ action: 'complete-all' });
  const orderedState = await waitDone();
  assert.equal(completed.size, 7, JSON.stringify(orderedState));
  assert.equal(orderedState.rows.filter(x => x.status === '100% · Complete').length, 4);

  deadline = true; completed.clear(); ratio.clear();
  await command({ action: 'complete-all' });
  const deadlineState = await waitDone();
  assert.equal(completed.size, 6, JSON.stringify(deadlineState));
  assert.ok(deadlineState.rows.some(x => x.status.startsWith('Deadline passed')));
  assert.match(deadlineState.status, /1 blocked/);

  sequential = false; deadline = false; alternating = true; completed.clear(); ratio.clear();
  const chainWrites = writes.length;
  await command({ action: 'complete-all' });
  const alternatingState = await waitDone();
  assert.equal(completed.size, 7, JSON.stringify(alternatingState));
  assert.match(alternatingState.status, /^Course complete/);
  const acceptedOrder = writes.slice(chainWrites)
    .filter(x => x.path.endsWith('/update-status-complete') || x.path.endsWith('/set-answer-question'))
    .map(x => x.body.courseContentId ?? x.body.CourseContentId ?? x.body.id - 1000);
  assert.deepEqual(acceptedOrder, chain, 'Video and quiz dependencies must alternate in server-confirmed order');

  completed.clear(); ratio.clear();
  for (const quiz of exported.quizzes) for (const q of quiz.questions) q.answers = [];
  await command({ action: 'import', file: exported });
  const stoppedWrites = writes.length;
  await command({ action: 'complete-all' });
  const missingState = await waitDone();
  assert.equal(completed.size, 1, JSON.stringify(missingState));
  assert.ok(missingState.rows.some(x => x.status.startsWith('Needs answers')));
  assert.match(missingState.status, /^Stopped/);
  assert.equal(writes.slice(stoppedWrites).filter(x => x.path.endsWith('/set-answer-question')).length, 0);

  // A progress rejection must not block completion through the normal portal button endpoint.
  rejectVideoProgress = true;
  completed.clear(); ratio.clear();
  const beforeRejectedWrites = writes.length;
  await command({ action: 'complete-all', inOrder: true });
  const rejectedState = await waitDone();
  assert.match(rejectedState.status, /^Stopped/);
  assert.ok(rejectedState.rows.some(row => row.status.includes('TimeLearned:USR_ValueInvalid')), JSON.stringify(rejectedState));
  assert.ok(rejectedState.rows.every(row => !/Watching|keep this video playing/.test(row.status)));
  const rejectedWrites = writes.slice(beforeRejectedWrites);
  assert.equal(rejectedWrites.filter(x => x.path.endsWith('/update-course-content-user')).length, 2);
  assert.equal(rejectedWrites.filter(x => x.path.endsWith('/update-status-complete')).length, 1);
  assert.equal(completed.size, 1, 'Basic completion must succeed independently of progress rejection');
  assert.ok(rejectedState.rows.some(row => row.status.startsWith('Complete · percentage sync blocked')));
  assert.ok(rejectedWrites[0].path.endsWith('/update-course-content-user'));
  assert.equal(rejectedWrites[0].body.allTimeLearned, 0, 'v2.0.1 progress uses recorded time');
  assert.deepEqual(rejectedWrites.filter(x => x.path.endsWith('/update-course-content-user')).map(x => x.body.allTimeLearned), [0, 42]);
  rejectVideoCompletion = true; completed.clear(); ratio.clear();
  const allRejectedStart = writes.length;
  await command({ action: 'complete-all', inOrder: true });
  const allRejectedState = await waitDone();
  assert.equal(completed.size, 0);
  assert.ok(allRejectedState.rows.some(row => row.status.startsWith('Portal error: participation')));
  const allRejectedWrites = writes.slice(allRejectedStart);
  assert.equal(allRejectedWrites.filter(x => x.path.endsWith('/set-complete-course-content-basic')).length, 2);
  assert.equal(allRejectedWrites.filter(x => x.path.endsWith('/update-course-content-user')).length, 4);
  assert.equal(allRejectedWrites.filter(x => x.path.endsWith('/update-status-complete')).length, 2);
  rejectVideoCompletion = false;
  rejectVideoProgress = false;

  // 3. Course 341 simulation: Completed quiz question detection via Xem ket qua + completed-export confirmation!
  await command({ action: 'select', courseId: 341 });
  const before341ScanWrites = writes.length;
  await command({ action: 'scan-quiz' });
  const state341 = await waitDone();
  assert.equal(writes.length, before341ScanWrites, 'Scanning completed quizzes via Xem ket qua must be read-only');
  assert.match(state341.rows[0].status, /Complete · 1 questions \(1\/1 verified\)/, JSON.stringify(state341.rows));
  assert.match(state341.rows[1].status, /Complete · 1 questions \(1\/1 answers\)/, JSON.stringify(state341.rows));
  assert.match(state341.rows[2].status, /Complete · review disabled by portal/, JSON.stringify(state341.rows));
  assert.match(state341.status, /Grabbed 2 completed questions/);

  // Export check MUST notify user about completed questions instead of silently downloading.
  const check341 = await command({ action: 'export', mode: 'check' });
  assert.equal(check341.confirmCompleted, true);
  assert.equal(check341.summary.completedQuestions, 2);
  assert.equal(check341.summary.incompleteQuestions, 0);

  // Confirmed export returns valid v2 JSON containing official verified answer AND remote-overridden answer (not self-conflicted!).
  const exported341 = (await command({ action: 'export', mode: 'all' })).file;
  assert.equal(exported341.courseId, 341);
  assert.deepEqual(exported341.quizzes[0].questions[0].answers, ['Official Right']);
  assert.deepEqual(exported341.quizzes[1].questions[0].answers, ['Loại bỏ hoàn toàn các công việc hành chính của nhà trường']);
  assert.equal('completed' in exported341.quizzes[0], false);

  // Already-completed course 341 complete-video does zero redundant writes!
  const before341CompleteWrites = writes.length;
  await command({ action: 'complete-video' });
  const done341 = await waitDone();
  assert.equal(writes.length, before341CompleteWrites, 'Completed course must not perform redundant writes');
  assert.match(done341.status, /^Videos complete/);

  // 4. Course 214 simulation: Brand-new uninitialized quiz, failed retry, 0 retakes left, nullable video fields!
  await command({ action: 'select', courseId: 214 });
  const before214ScanWrites = writes.length;
  await command({ action: 'scan-quiz' });
  const scan214 = await waitDone();
  assert.equal(writes.length, before214ScanWrites, 'Course 214 scan must be read-only');
  assert.match(scan214.rows[0].status, /Not started/, JSON.stringify(scan214.rows));
  assert.match(scan214.rows[1].status, /Failed attempt · 1 questions/, JSON.stringify(scan214.rows));
  assert.match(scan214.rows[2].status, /Failed · no retakes left/, JSON.stringify(scan214.rows));

  // Complete all on 214: completes video (nullable ratio/time), initializes 2142, retries 2143 once, skips 2144 (0 retakes), stops needing answers!
  await command({ action: 'complete-all' });
  const init214 = await waitDone();
  assert.equal(completed214.has(2141), true);
  assert.equal(generated214.has(2142), true);
  assert.equal(failed214.has(2143), false);
  assert.ok(init214.rows.some(r => r.id === 2142 && r.status.startsWith('Needs answers')), JSON.stringify(init214.rows));
  assert.ok(init214.rows.some(r => r.id === 2143 && r.status.startsWith('Needs answers')), JSON.stringify(init214.rows));
  assert.ok(init214.rows.some(r => r.id === 2144 && r.status === 'Failed · no retakes left'), JSON.stringify(init214.rows));

  // Export 214 (all incomplete -> exports directly without completed warning!), fill answers, import, and submit!
  const exported214 = (await command({ action: 'export', mode: 'check' })).file;
  assert.equal(exported214.courseId, 214);
  for (const quiz of exported214.quizzes) for (const q of quiz.questions) q.answers = ['Yes'];
  await command({ action: 'import', file: exported214 });
  await command({ action: 'complete-quiz' });
  const final214 = await waitDone();
  assert.equal(completed214.has(2142), true);
  assert.equal(completed214.has(2143), true);
  assert.ok(final214.rows.some(r => r.id === 2144 && r.status === 'Failed · no retakes left'));

  // 4b. Explicit inOrder: true mode on an in-order course: completes 1-by-1 in exact syllabus order with ZERO 400 blocks and peak=1!
  sequential = false; deadline = false; alternating = true; completed.clear(); ratio.clear();
  await command({ action: 'select', courseId: 456 });
  for (const quiz of exported.quizzes) for (const q of quiz.questions) q.answers = ['Yes'];
  await command({ action: 'import', file: exported });
  // Ensure syllabus order matches chain by verifying inOrder: true runs sequentially (peak <= 1 for in-order pass).
  const inOrderBeforeWrites = writes.length;
  peak = 0;
  await command({ action: 'complete-all', inOrder: true });
  const inOrderState = await waitDone();
  assert.equal(completed.size, 7, JSON.stringify(inOrderState));
  assert.equal(peak, 1, 'In order must issue one request at a time');
  assert.match(inOrderState.status, /^Course complete/);
  const inOrderAccepted = writes.slice(inOrderBeforeWrites)
    .filter(x => x.path.endsWith('/update-status-complete') || x.path.endsWith('/set-answer-question'))
    .map(x => x.body.courseContentId ?? x.body.CourseContentId ?? x.body.id - 1000);
  assert.deepEqual(inOrderAccepted, chain, 'Explicit inOrder mode must complete in exact dependency order');

  // 5. Visual verification of popup in light, dark, and populated completed-export warning banner!
  await command({ action: 'select', courseId: 341 });
  await command({ action: 'scan-quiz' });
  await waitDone();

  const popup = await context.newPage();
  await popup.setViewportSize({ width: 410, height: 820 });
  await popup.goto(`${worker.url().split('/background.js')[0]}/popup.html`);
  await popup.waitForTimeout(300);
  await mkdir('output/playwright', { recursive: true });
  await popup.screenshot({ path: 'output/playwright/popup-light.png' });

  await worker.evaluate(() => chrome.storage.local.set({ dashboardTheme: 'dark' }));
  await popup.waitForTimeout(150);
  await popup.screenshot({ path: 'output/playwright/popup-dark.png' });

  // Verify dark mode body background has no white strip.
  const darkBg = await popup.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(darkBg, 'rgb(24, 26, 29)', `Expected dark body background, got ${darkBg}`);

  // Verify real UI export confirmation banner + transient notice survival across polls + inOrder toggle in open shadow preview.
  await worker.evaluate(() => chrome.storage.local.set({ dashboardTheme: 'light' }));
  const uiPreview = await context.newPage();
  await uiPreview.setViewportSize({ width: 410, height: 820 });
  await uiPreview.goto(`${worker.url().split('/background.js')[0]}/popup.html`);
  const uiCheck = await uiPreview.evaluate(async () => {
    const { mountUI } = await import('./src/ui.js');
    document.body.innerHTML = '<main id="preview"></main>';
    const root = document.querySelector('#preview').attachShadow({ mode: 'open' });
    let lastCmd = null;
    const mockState = {
      courses: [{ id: 341, title: 'Course 341 (Completed)' }, { id: 214, title: 'Course 214 (Fresh)' }],
      selected: 341,
      pageCourseId: 214,
      busy: false,
      percent: 100,
      status: 'Finished: 3/3 checked, 0 blocked, 0 errors · 0.4s. Grabbed 2 completed questions.',
      rows: [
        { id: 3412, title: 'Quiz 341.1 (Official Review)', status: 'Complete · 1 questions (1/1 verified)' },
        { id: 3413, title: 'Quiz 341.2 (Review Only)', status: 'Complete · 1 questions (1/1 answers)' },
        { id: 3414, title: 'Quiz 341.3 (Review Disabled)', status: 'Complete · review disabled by portal' },
      ],
    };
    const render = mountUI(root, async msg => {
      lastCmd = msg;
      if (msg.action === 'export' && msg.mode === 'check') {
        return { confirmCompleted: true, summary: { totalQuizzes: 3, populatedQuizzes: 2, totalQuestions: 2, unansweredQuestions: 0, completedQuestions: 2, incompleteQuestions: 0, completedQuizzes: 2, incompleteQuizzes: 0 } };
      }
      if (msg.action === 'export' && msg.mode === 'all') {
        return { file: { version: 2, courseId: 341, title: 'Course 341 (Completed)', quizzes: [{ lessonId: 3412, title: 'Quiz 341.1', questions: [{ question: 'Q1', type: 'single', options: ['A', 'B'], answers: ['A'] }] }] } };
      }
      return mockState;
    });
    render(mockState);
    root.querySelector('.export').click();
    await new Promise(r => setTimeout(r, 50));
    render(mockState); // simulate 1s poll with unchanged remote status
    window.__ui = { root, render, mockState, lastCmd: () => lastCmd };
    return {
      buildInfo: root.querySelector('.build-info').textContent,
      bannerVisible: !root.querySelector('.export-banner').hidden,
      bannerText: root.querySelector('.export-banner-text').textContent,
      statusSurvivedPoll: root.querySelector('.status').textContent,
    };
  });
  assert.match(uiCheck.buildInfo, /v2\./);
  assert.match(uiCheck.buildInfo, /selected course #341/);
  assert.match(uiCheck.buildInfo, /this tab shows course #214/);
  assert.equal(uiCheck.bannerVisible, true);
  assert.match(uiCheck.bannerText, /All 2 found questions are from quizzes you already finished/);
  assert.match(uiCheck.statusSurvivedPoll, /Choose above whether to include already-finished/);
  await uiPreview.waitForTimeout(80);
  await uiPreview.screenshot({ path: 'output/playwright/popup-export-banner-light.png' });
  await uiPreview.evaluate(async () => {
    window.__ui.root.querySelector('.theme').click();
    await new Promise(r => setTimeout(r, 60));
  });
  await uiPreview.screenshot({ path: 'output/playwright/popup-export-banner-dark.png' });
  const confirmResult = await uiPreview.evaluate(async () => {
    window.__ui.root.querySelector('.export-all').click();
    await new Promise(r => setTimeout(r, 60));
    window.__ui.render(window.__ui.mockState);
    // The selected completion mode applies to Complete all and the type-specific buttons.
    window.__ui.root.querySelector('.run-mode').value = 'in-order';
    window.__ui.root.querySelector('[data-action="complete-all"]').click();
    await new Promise(r => setTimeout(r, 40));
    return {
      bannerHidden: window.__ui.root.querySelector('.export-banner').hidden,
      hasCheckbox: Boolean(window.__ui.root.querySelector('.in-order')),
      lastCmd: window.__ui.lastCmd(),
    };
  });
  assert.equal(confirmResult.bannerHidden, true);
  assert.equal(confirmResult.hasCheckbox, false);
  assert.deepEqual(confirmResult.lastCmd, { action: 'complete-all', inOrder: true });

  const modeChecks = await uiPreview.evaluate(async () => {
    const root = window.__ui.root;
    root.querySelector('.run-mode').value = 'concurrent';
    root.querySelector('.run-mode').dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 40));
    root.querySelector('[data-action="complete-all"]').click();
    await new Promise(resolve => setTimeout(resolve, 40));
    const all = window.__ui.lastCmd();
    root.querySelector('[data-action="complete-video"]').click();
    await new Promise(resolve => setTimeout(resolve, 40));
    const video = window.__ui.lastCmd();
    root.querySelector('[data-action="complete-quiz"]').click();
    await new Promise(resolve => setTimeout(resolve, 40));
    const quiz = window.__ui.lastCmd();
    window.__ui.render({ ...window.__ui.mockState, busy: true });
    const disabled = root.querySelector('.run-mode').disabled && root.querySelector('[data-action="complete-all"]').disabled;
    return { all, video, quiz, disabled, storedMode: (await chrome.storage.local.get('dashboardRunMode')).dashboardRunMode };
  });
  assert.deepEqual(modeChecks.all, { action: 'complete-all', inOrder: false });
  assert.deepEqual(modeChecks.video, { action: 'complete-video', inOrder: false });
  assert.deepEqual(modeChecks.quiz, { action: 'complete-quiz', inOrder: false });
  assert.equal(modeChecks.disabled, true);
  assert.equal(modeChecks.storedMode, 'concurrent');

  assert.deepEqual(errors, []);
  console.log('PASS: all 3 courses (456, 341 completed-review, 214 fresh-init); adaptive + explicit in-order sequential completion; completed quiz detection via Xem ket qua; completed-export confirmation banner; transient notice persistence; remote-over-bundled precedence; already-complete video skip; uninitialized quiz init; 0-retake handling; dark/light UI; Complete all and type scopes; persisted concurrent/in-order mode; progress rejection does not prevent verified completion; all-route rejection stops; no page errors.');
} finally {
  await context.close();
}
