# BDHV Course Assistant

Chrome MV3 extension for `bacninhedu.cls.vn`. Version `2.0.6` provides a unified light/dark dashboard in both the extension popup and the injected **Course tools** panel.

## Use

1. Load the `BDHV-backend-extension` folder unpacked, or extract `BDHV-backend-extension.zip` and load its contents. Reload an existing installation, then refresh the portal tab.
2. Select a detected course. Detection supports `/students/detail-course/:id`, `/edu/students/detail-course/:id`, `/course/detail/:id`, and `/edu/course/detail/:id` links and updates automatically on SPA navigation.
3. **Check videos** lists video status and any remaining portal watch-time requirement without writing. **Finish videos in order** runs course-wide completion step by step in syllabus order (skips already-completed videos, sends and verifies 100% progress with `allTimeLearned` set to the declared required time (`minuteOfLearn`, in seconds; full duration is used when there is no positive requirement), confirms completion via `update-status-complete` with fallback to `set-complete-course-content-basic`, rechecks, and advances to unlock dependent quizzes/lessons). Completion auto-sends the required-duration payload immediately. Rejected requests stop that item with the sanitized portal error; there is no playback wait or watch-time polling. **Check videos** shows each remaining watch time plus a course total.
4. **Check quizzes** reads every quiz in the selected course and checks loaded, shared, and bundled answers without mutating anything. For already-completed quizzes (or prior failed attempts), it reads the portal's **Xem kết quả** endpoint (`learner/get-list-course-content-test-question-result`) to grab questions and any server-revealed official answers (`reviewId = 3`). If the portal disables review (`reviewId = 1`), it reports that clearly.
5. **Save questions** validates that questions exist (blocking empty 0-question saves). When found questions include already-completed quizzes, an inline banner asks whether to save **Unfinished only** or **Save all** / **Save completed**. Open **Get quiz answers with AI** to copy instructions, attach the saved JSON to an AI, then click **Load answers**.
6. **Finish quizzes** runs course-wide completion (auto-switching to sequential order if `CSE_StudyInOrder` is detected). For never-started quizzes on new courses, it initializes the quiz attempt once via `learner/generate-data-user`. Failed attempts with remaining retakes are retried at most once per click; attempts with zero retakes left stop cleanly.

**Stop** cancels queued work, pending fetches, and answer-bank lookups immediately without counting stopped items as errors. Per-course locks prevent simultaneous jobs from different tabs without blocking behind GitHub lookups.

## Shared answers

`answers/341.json` holds 79 existing inferred answer entries (not all verified against portal grading). Precedence is: imported local answers > GitHub answers > bundled answers; conflicting entries within the same source are skipped.

After a quiz scan, the extension checks `https://raw.githubusercontent.com/AntiTamper/BDHV-autocomplete/HEAD/answers/<courseId>.json`. The repository can be changed in the dashboard (`owner/repository`, rejecting `.`/`..` path segments). Public GitHub JSON is fetched as data only; no remote JavaScript runs and no GitHub token is requested.

## Verification

- Unit tests: `npm test` (`tests/backend.test.mjs`, `tests/answers.test.mjs`, `tests/exchange.test.mjs`, `tests/conditions.test.mjs`, `tests/background-v2.test.mjs`)
- Browser E2E tests: `npm run test:browser` (`tests/dashboard-browser.mjs` — synthetic Chromium extension verification covering courses 456, 341 completed-review, and 214 fresh-initialization; requires `BDHV_PLAYWRIGHT_MODULE` and `BDHV_CHROMIUM_EXECUTABLE`)

Version 2.0.4 fixes the progress payload for videos whose stored watch time is zero: sends full declared duration with 100% progress to both video progress and basic completion routes. A 344-second video with a 240-second minimum sends 344 seconds. Progress is confirmed only when a fresh lesson response contains both 100% and the requested stored time. Then normal completion is requested and verified; there is no separate forced course-completion request. Server-side elapsed-time limits may still reject the request. These payload changes are covered by synthetic tests; live acceptance remains unverified.

Version 2.0.5 removes the watch-and-advance polling fallback. Both ordered and parallel completion use direct full-duration requests, verify persisted progress and time, and then request completion. Failed requests are not repeatedly sent or hidden behind playback instructions.

Version 2.0.6 changes the requested time to the declared minimum rather than the full video length: a 42-second video with a 30-second requirement sends 30 seconds, retaining a higher already-recorded value up to the duration. If no requirement is provided, it uses the duration. A minimum larger than the declared duration is reported as inconsistent metadata. The live rejection of 42 seconds shows that the previous full-duration hypothesis was insufficient; the server does not explain its exact allowed value. This is a candidate payload adjustment, not verified live acceptance. Progress and stored time must still be confirmed after the request; rejected writes are not retried with guessed values.
