# Extension guide — 2.0.11

Load the downloaded folder with **Load unpacked**, disable older copies, and refresh the signed-in portal tab. The panel shows its version and selected course ID.

## Actions

- **Complete all** runs videos and quizzes together, following cross-type prerequisites. Unsupported activities and missing answers are reported as blockers.
- **Complete videos** and **Complete quizzes** act only on their own activity type. Use Complete all when a video requires a quiz or vice versa.
- **Concurrent** runs up to four video jobs and three quiz jobs. If the server requires syllabus order, the run switches to sequential processing.
- **In order** runs one activity at a time in syllabus order. The mode is saved and shared by the popup and injected panel.
- **Check videos** and **Check quizzes** are read-only. Save questions, copy the AI instructions, load the returned JSON, then complete quizzes. Imported answers override matching shared entries.
- **Stop** cancels queued work, fetches, and countdowns. Closing the popup does not stop work; closing the course tab does.

## Video requests

Version 2.0.10 first sends `completeRatio: 100` with recorded `allTimeLearned` from fresh lesson metadata. If the server rejects that request with `TimeLearned:USR_ValueInvalid`, it makes one more request with `allTimeLearned` set to the full video duration returned by the server. The duration must be finite and greater than the recorded total. No increasing-time loop is used. The stored percentage and time are checked after acceptance, and actual lesson completion is checked independently. Normal status completion and the basic completion endpoint remain fallbacks. Only official course progress 100% with no unfinished activities is reported as Course complete.

Live testing on course 341 confirmed that full duration 469 seconds completed video 9167, with a fresh read showing 100% and completed status. Another video rejected both recorded time zero and full duration 665 seconds. Full-duration requests therefore do not guarantee immediate completion; a rejection remains visible.

`allTimeLearned` is an absolute total, not a per-request increment. The public client merges it with `Math.max`: [client source](https://cdn1-gov1.cls.net.vn/js/ViewContentCourse.a11b8619.js). The [v2.0.1 source](https://github.com/AntiTamper/BDHV-autocomplete/blob/60490f36c17dfd3df56719f0b1e08fca5282db3ee054f80052fa113543436a31/src/backend.js) preserves recorded time. The fallback uses the selected lesson's current duration rather than hardcoded course IDs or time values.

On a time-validation rejection, the extension retains one automatic retry after the declared remaining time plus a two-second margin. The countdown makes no network polling requests and needs no manual playback instruction. If that attempt fails, the actual error remains visible. Server timing rules and course requirements still determine acceptance.

## Fresh quizzes

Version 2.0.11 accepts the portal's nullable `isLearnerWork` flag only when both attempt dates are also null. This allows fresh quizzes to be read and started normally. A null flag on an existing attempt remains a schema error; completed and active attempts retain their normal checks.

## Shared answers

Shared JSON lives under `answers/<courseId>.json`. GitHub updates are loaded as data only; no remote code runs. Precedence: local import, GitHub, bundled entries. Conflicting matches are skipped. Question and complete option-set text must match; shuffled choices are supported. Imports are scoped to the selected course and never submit by themselves.

## Checks

`npm test` runs focused unit tests. `npm run test:browser` uses an isolated synthetic Chromium extension profile and requires `BDHV_PLAYWRIGHT_MODULE` and `BDHV_CHROMIUM_EXECUTABLE`. Browser checks cover both modes, activity scopes, prerequisite switching, persistence and cancellation. Live API checks are separate and are not replaced by synthetic test results.
