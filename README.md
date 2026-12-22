# BDHV Course Assistant

Chrome MV3 extension for `bacninhedu.cls.vn`. Version `2.0.8` provides a unified light/dark dashboard in both the extension popup and the injected **Course tools** panel.

## Use

1. Load the `BDHV-backend-extension` folder unpacked, or extract `BDHV-backend-extension.zip` and load its contents. Reload an existing installation, then refresh the portal tab.
2. Select a detected course. Detection supports `/students/detail-course/:id`, `/edu/students/detail-course/:id`, `/course/detail/:id`, and `/edu/course/detail/:id` links and updates automatically on SPA navigation.
3. **Check videos** lists video status without writing. **Finish videos in order** runs the selected course in syllabus order and skips completed items. Video completion now follows the portal button's sequence: request `set-complete-course-content-basic` with recorded study time, verify actual completion, then save requested percentage/time separately. If basic completion is not confirmed, `update-status-complete` is also tried even when the progress save returns `TimeLearned:USR_ValueInvalid`. A rejected time update on an unfinished video schedules one automatic retry after its declared remaining time plus a two-second margin. A local countdown is shown, with Stop available; no playback or repeated API polling is required. If the delayed attempt also fails, that item stops with the real server error. A confirmed lesson can show **Complete · percentage sync blocked**; this means completion was verified but 100% percentage was not. The course-complete label still requires official 100% course progress and zero unfinished lessons.
4. **Check quizzes** reads every quiz in the selected course and checks loaded, shared, and bundled answers without mutating anything. For already-completed quizzes (or prior failed attempts), it reads the portal's **Xem kết quả** endpoint (`learner/get-list-course-content-test-question-result`) to grab questions and any server-revealed official answers (`reviewId = 3`). If the portal disables review (`reviewId = 1`), it reports that clearly.
5. **Save questions** validates that questions exist (blocking empty 0-question saves). When found questions include already-completed quizzes, an inline banner asks whether to save **Unfinished only** or **Save all** / **Save completed**. Open **Get quiz answers with AI** to copy instructions, attach the saved JSON to an AI, then click **Load answers**.
6. **Finish quizzes** runs course-wide completion (auto-switching to sequential order if `CSE_StudyInOrder` is detected). For never-started quizzes on new courses, it initializes the quiz attempt once via `learner/generate-data-user`. Failed attempts with remaining retakes are retried at most once per click; attempts with zero retakes left stop cleanly.

**Stop** cancels queued work, pending fetches, and answer-bank lookups immediately without counting stopped items as errors. Per-course locks prevent simultaneous jobs from different tabs without blocking behind GitHub lookups.

## Shared answers

`answers/341.json` holds 116 shared answer entries (not all verified against portal grading). Precedence is: imported local answers > GitHub answers > bundled answers; conflicting entries within the same source are skipped.

After a quiz scan, the extension checks `https://raw.githubusercontent.com/AntiTamper/BDHV-autocomplete/HEAD/answers/<courseId>.json`. The repository can be changed in the dashboard (`owner/repository`, rejecting `.`/`..` path segments). Public GitHub JSON is fetched as data only; no remote JavaScript runs and no GitHub token is requested.

## Verification

- Unit tests: `npm test` (`tests/backend.test.mjs`, `tests/answers.test.mjs`, `tests/exchange.test.mjs`, `tests/conditions.test.mjs`, `tests/background-v2.test.mjs`)
- Browser E2E tests: `npm run test:browser` (`tests/dashboard-browser.mjs` — synthetic Chromium extension verification covering courses 456, 341 completed-review, and 214 fresh-initialization; requires `BDHV_PLAYWRIGHT_MODULE` and `BDHV_CHROMIUM_EXECUTABLE`)

## Progress validation

The server rejected full-duration and minimum-duration requests with the same generic `TimeLearned:USR_ValueInvalid` error. That response contains no allowed value and does not establish the exact validation rule. Version 2.0.7 fixes an independent flow bug: the extension previously aborted before calling either completion endpoint when percentage saving failed. Both normal completion paths are now independently verified. Version 2.0.8 adds a bounded timed retry for the observed time-dependent rejection. If all routes reject the item, the operation stops and reports the rejection without claiming a completed lesson or 100% percentage.

Public client evidence: `https://cdn1-gov1.cls.net.vn/js/ViewContentCourse.a11b8619.js`, `setCompleteContent`, dispatches the basic completion route first using recorded/client-observed study time and saves progress separately. Live API testing reproduced rejection on fresh enrollments and acceptance of the unchanged request after the declared time window. A fresh read confirmed completed status, 100% progress, and stored time. This establishes timing-dependent live behavior, not access to the server validation code. Synthetic tests additionally cover all-route rejection and Stop.

## Running the correct copy

The panel displays its manifest version and selected course ID, including a notice when the selected course differs from the tab URL. Disable older copies, load the freshly downloaded GitHub folder, and refresh the portal tab. Keep the course tab open during a timing countdown; closing the popup or the injected panel does not stop the run. A new enrollment with a six-minute requirement may need that time before its request is accepted, so under-one-minute completion is not guaranteed. No manual video-player instruction is shown.
