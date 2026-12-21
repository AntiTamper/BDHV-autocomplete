import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
const { chromium } = await import(pathToFileURL(process.env.BDHV_PLAYWRIGHT_MODULE).href);
const source = resolve('.');
const context = await chromium.launchPersistentContext('', { headless: true, executablePath: process.env.BDHV_CHROMIUM_EXECUTABLE, args: [`--disable-extensions-except=${source}`, `--load-extension=${source}`] });
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const origin = 'https://bacninhedu.cls.vn';
  const completed = new Set();
  const ratio = new Set();
  let active = 0, peak = 0;
  const writes = [];
  let sequential = false;
  let deadline = false;
  let alternating = false;
  const chain = [11, 21, 12, 22, 13, 23, 14];
  const quizIds = [21, 22, 23];
  const videos = [11, 12, 13, 14];
  const ids = [...videos, ...quizIds];
  await context.route('https://raw.githubusercontent.com/**', route => route.fulfill({ status: 404, body: '{}' }));
  await context.route(`${origin}/**`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Fixture</title><a href="/students/detail-course/456">Sample course</a><a href="/students/detail-course/789">Second course</a>' }));
  await context.route('https://apiv4-gov1.cls.vn/api/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    const url = new URL(request.url());
    const path = url.pathname.toLowerCase();
    const body = request.postDataJSON();
    const id = Number(url.searchParams.get('courseContentId') ?? url.searchParams.get('CourseContentId'));
    if (path.endsWith('/get-course-content-detail') && (alternating || sequential && videos.includes(id))) {
      const order = alternating ? chain : videos;
      const previous = order[order.indexOf(id) - 1];
      const code = deadline && id === 14 ? 'CSE_CourseContentEndDateRequire' : previous && !completed.has(previous) ? 'CSE_StudyInOrder' : null;
      if (code) return route.fulfill({ status: 400, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': origin }, body: JSON.stringify({ code: 400, data: null, errors: [{ message: code, location: previous }] }) });
    }
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 15));
    let data;
    if (path.endsWith('/list-my-course')) {
      assert.equal(url.searchParams.get('courseId'), '456');
      data = { courseId: 456, courseName: 'Sample course', progress: completed.size / ids.length * 100, contents: [{ children: [], listCourseContent: ids.map(id => ({ courseContentId: id, courseContentName: `Activity ${id}`, contentArchiveTypeId: videos.includes(id) ? 4 : 10, statusName: completed.has(id) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying' })) }] };
    } else if (path.endsWith('/get-course-content-detail')) data = { courseContentId: id, id: id + 1000, contentArchiveTypeId: videos.includes(id) ? 4 : 10, isComplete: completed.has(id), statusName: completed.has(id) ? 'CourseService.LearnerCompleted' : 'CourseService.LearnerStudying', timeLearned: 10, time: 120, completeRatio: ratio.has(id) ? 100 : 8 };
    else if (path.endsWith('/update-course-content-user')) { writes.push({ path, body }); assert.equal(body.completeRatio, 100); assert.equal(body.allTimeLearned, 10); ratio.add(body.id - 1000); data = true; }
    else if (path.endsWith('/update-status-complete')) { writes.push({ path, body }); completed.add(body.id - 1000); data = true; }
    else if (path.endsWith('/get-list-course-content-test-question')) data = { id: id + 2000, isLearnerWork: true, startDate: '2026-01-01T00:00:00Z', completeDate: null, items: [{ id: id + 3000, listQuestions: [{ questionId: id + 4000, content: `Question ${id}`, questionTypeId: 1, answers: [{ answerId: id + 5000, content: 'Yes' }, { answerId: id + 6000, content: 'No' }] }] }] };
    else if (path.endsWith('/set-answer-question')) { writes.push({ path, body }); assert.equal(body.listData[0].questionId, body.courseContentId + 3000); assert.deepEqual(body.listData[0].listAnswer.map(x => x.answeredValue), [1, null]); completed.add(body.courseContentId); data = true; }
    else if (path.endsWith('/get-notice-result')) data = { isComplete: true, isPass: true };
    else throw new Error(`Unexpected request ${path}`);
    active--;
    await route.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': origin }, body: JSON.stringify({ code: 200, data }) });
  });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('accessToken', 'synthetic-token'));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${origin}/students/detail-course/456`);
  await page.waitForSelector('#bdhv-course-dashboard', { state: 'attached' });
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id);
  const command = message => worker.evaluate(async ({ tabId, message }) => chrome.tabs.sendMessage(tabId, { type: 'dashboard:command', ...message }), { tabId, message });
  const waitDone = async () => {
    for (let i = 0; i < 300; i++) {
      const state = await command({ action: 'state' });
      if (!state.busy) return state;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw new Error('Operation timed out');
  };
  assert.equal((await command({ action: 'state' })).courses.length, 2);
  await command({ action: 'complete-video' });
  const videoState = await waitDone();
  assert.equal(completed.size, 4, videoState.status);
  assert.equal(videoState.rows.filter(x => x.status === '100% · Complete').length, 4);
  assert.ok(peak >= 3 && peak <= 7, `Concurrent requests: ${peak}`);
  await command({ action: 'scan-quiz' });
  await waitDone();
  const exported = (await command({ action: 'export' })).file;
  assert.equal(exported.courseId, 456);
  assert.equal(exported.quizzes.length, 3);
  for (const quiz of exported.quizzes) for (const q of quiz.questions) q.answers = ['Yes'];
  assert.equal((await command({ action: 'import', file: { ...exported, courseId: 789 } })).error.length > 0, true);
  await command({ action: 'import', file: exported });
  await command({ action: 'complete-quiz' });
  const quizState = await waitDone();
  assert.equal(quizState.rows.filter(x => x.status === 'Passed').length, 3, JSON.stringify(quizState));
  assert.equal(completed.size, 7);
  assert.equal(writes.filter(x => x.path.endsWith('/set-answer-question')).length, 3);
  assert.deepEqual(errors, []);
  sequential = true; completed.clear(); ratio.clear();
  const beforeScanWrites = writes.length;
  await command({ action: 'scan-video' });
  const scanState = await waitDone();
  assert.equal(writes.length, beforeScanWrites, 'Scan must be read-only');
  assert.equal(scanState.rows.filter(x => x.status.startsWith('Blocked')).length, 3);
  await command({ action: 'complete-video' });
  const orderedState = await waitDone();
  assert.equal(completed.size, 7, JSON.stringify(orderedState));
  assert.equal(orderedState.rows.filter(x => x.status === '100% · Complete').length, 4);
  deadline = true; completed.clear(); ratio.clear();
  await command({ action: 'complete-video' });
  const deadlineState = await waitDone();
  assert.equal(completed.size, 6, JSON.stringify(deadlineState));
  assert.ok(deadlineState.rows.some(x => x.status.startsWith('Deadline passed')));
  assert.match(deadlineState.status, /1 blocked/);
  sequential = false; deadline = false; alternating = true; completed.clear(); ratio.clear();
  const chainWrites = writes.length;
  await command({ action: 'complete-video' });
  const alternatingState = await waitDone();
  assert.equal(completed.size, 7, JSON.stringify(alternatingState));
  assert.match(alternatingState.status, /^Course complete/);
  const acceptedOrder = writes.slice(chainWrites).filter(x => x.path.endsWith('/update-status-complete') || x.path.endsWith('/set-answer-question')).map(x => x.body.courseContentId ?? x.body.id - 1000);
  assert.deepEqual(acceptedOrder, chain, 'Video and quiz dependencies must alternate in server-confirmed order');
  completed.clear(); ratio.clear();
  for (const quiz of exported.quizzes) for (const q of quiz.questions) q.answers = [];
  await command({ action: 'import', file: exported });
  const stoppedWrites = writes.length;
  await command({ action: 'complete-quiz' });
  const missingState = await waitDone();
  assert.equal(completed.size, 1, JSON.stringify(missingState));
  assert.ok(missingState.rows.some(x => x.status.startsWith('Needs answers')));
  assert.match(missingState.status, /^Stopped/);
  assert.equal(writes.slice(stoppedWrites).filter(x => x.path.endsWith('/set-answer-question')).length, 0);
  const popup = await context.newPage(); await popup.setViewportSize({ width: 410, height: 900 });
  await popup.goto(`${worker.url().split('/background.js')[0]}/popup.html`);
  await popup.waitForTimeout(300);
  await mkdir('output/playwright', { recursive: true });
  await popup.screenshot({ path: 'output/playwright/popup-light.png' });
  await worker.evaluate(() => chrome.storage.local.set({ dashboardTheme: 'dark' }));
  await popup.waitForTimeout(100);
  await popup.screenshot({ path: 'output/playwright/popup-dark.png' });
  console.log('PASS: two detected courses; selected-course requests; four parallel videos; three parallel quizzes; JSON round trip; wrong-course import rejected; seven verified completions; sequential unlock passes; read-only locked scan; permanent deadline lock; video/quiz alternating chain; missing-answer stop; no page errors.');
} finally { await context.close(); }

