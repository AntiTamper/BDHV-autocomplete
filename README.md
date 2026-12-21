# BDHV Course Assistant

Chrome MV3 extension for bacninhedu.cls.vn. Version 2.0.2 adds the same plain light/dark dashboard in the extension popup and an injected **Course tools** panel.

## Use

1. Load the `BDHV-backend-extension` folder unpacked, or extract the ZIP and load its contents. Reload an existing installation, then refresh the portal tab.
2. Select a detected course. Detection uses the current course URL and course links on the current page; visit the portal course listing to expose other course links.
3. **Scan video** lists video status. **Complete video** starts the selected course operation: it sends and verifies video progress and completion, and automatically completes quizzes with known answers when needed. Four video jobs run concurrently.
4. **Scan quizz** reads every quiz in the selected course and checks local and GitHub answers. Already completed quizzes are listed; the portal may not expose their questions. Locked, unavailable, and unsupported quizzes remain visible as errors rather than silently disappearing.
5. **Export quizz** downloads a version 2 JSON file. Copy the prompt under **AI prompt & answer source**, attach the JSON to an AI of your choice, then use **Import quizz** on its returned JSON. Import validates the selected course, questions, choices, and answer counts and never submits anything.
6. **Complete quizz** starts the same course operation, automatically completing videos and scanning fresh quiz attempts. It matches answers by question plus the entire option set and submits quizzes with all answers available. Three quiz jobs run concurrently. Unknown or conflicting answers are skipped. Failed completed attempts can be retried once per click through the portal's ordinary retry endpoint.

**Stop** cancels queued work and pending fetches. A request already accepted by the server may still finish; inspect the portal before retrying after cancellation or an ambiguous error. There is no automatic mutation retry and no fixed runtime guarantee. Per-course locks prevent simultaneous jobs from different tabs. Reload a stale locked tab to release its lock.

## Shared answers

`answers/341.json` holds 79 existing inferred answer entries. They are not all verified against portal grading. Review incorrect answers before retrying. An imported nonempty answer overrides shared answers for the same question and choices; conflicting shared answers are skipped.

After a quiz scan, the extension checks `https://raw.githubusercontent.com/AntiTamper/BDHV-autocomplete/HEAD/answers/<courseId>.json`. The repository can be changed in the dashboard. Public GitHub JSON is fetched as data only; no remote JavaScript runs. No GitHub token is requested. Private repositories require local import instead.

New course answer files should use the version 2 JSON exported by that course. Existing version 1 `{ "version": 1, "entries": [{ "question": "...", "options": ["..."], "answers": ["..."] }] }` banks are also supported for shared files.

The extension uses the signed-in portal session in memory. Exported files contain course IDs, quiz IDs, question text, choices, and answers, without credentials or session tokens. Nothing is automatically uploaded to GitHub or an AI. Only the selected course is requested; server locks and suspension checks remain enforced. Different portal deployments and media/grouped questions may need adapters.

## Verification

`node --test tests/backend.test.mjs tests/answers.test.mjs tests/exchange.test.mjs`

`tests/dashboard-browser.mjs` uses an isolated Chromium extension profile and entirely synthetic intercepted portal responses. Set `BDHV_PLAYWRIGHT_MODULE` and `BDHV_CHROMIUM_EXECUTABLE` to existing local installations before running it. Earlier runner/background browser tests target the retired one-button interface and are not validation for version 2.

## Course prerequisites

Scans are read-only and report structured portal requirements, including ordered lessons (`CSE_StudyInOrder`), named prerequisites (`CSE_CourseContentConditionalStudy`), opening dates, deadlines, and enrollment locks. Completion keeps parallel jobs for accessible lessons and rechecks dependent lessons only after another item is confirmed complete. It stops when no progress can be made. Either **Complete video** or **Complete quizz** now runs the entire selected course, automatically alternating video and quiz work as prerequisites unlock. Scans remain limited to their selected activity type. Unknown requirements are reported by code and never treated as permission to submit.

Evidence: the public portal client `course-disable.1e40be5e.js` and `chunk-6a375be2.44381d61.js` map lesson-detail API `errors[].message/location` to the prerequisite page. The signed-in configuration of course 11 was not inspected. Validation uses synthetic API responses for the observed contracts; the extension will report additional live codes if encountered.

Both Complete buttons share one course operation and the Stop control. Video and quiz pools run concurrently (up to four videos and three quizzes), with fresh course status between prerequisite waves. A completion label requires portal progress 100% and zero unfinished activities. Missing answers, failed quiz results, cycles, unknown activity types, permanent restrictions, and unconfirmed portal progress end the run with visible blockers. New answers can be imported and either Complete button used to resume; a failed submitted quiz is not repeatedly retried within one run.
