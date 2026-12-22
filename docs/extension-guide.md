# Extension guide — 2.0.9

Load the downloaded folder with **Load unpacked**, disable older copies, and refresh the signed-in portal tab. The panel shows its version and selected course ID.

## Actions

- **Complete all** runs videos and quizzes together, following cross-type prerequisites. Unsupported activities and missing answers are reported as blockers.
- **Complete videos** and **Complete quizzes** act only on their own activity type. Use Complete all when a video requires a quiz or vice versa.
- **Concurrent** runs up to four video jobs and three quiz jobs. If the server requires syllabus order, the run switches to sequential processing.
- **In order** runs one activity at a time in syllabus order. The mode is saved and shared by the popup and injected panel.
- **Check videos** and **Check quizzes** are read-only. Save questions, copy the AI instructions, load the returned JSON, then complete quizzes. Imported answers override matching shared entries.
- **Stop** cancels queued work, fetches, and countdowns. Closing the popup does not stop work; closing the course tab does.

## Video requests

Version 2.0.9 restores the v2.0.1-style percentage-first path and payload: send `completeRatio: 100` with `allTimeLearned` preserved from fresh lesson metadata. It requests and verifies completion afterward, with the basic completion endpoint as a fallback. It does not replace recorded time with a guessed minimum or full duration. Progress and actual lesson completion are checked independently from fresh API reads. Only official course progress 100% with no unfinished activities is reported as Course complete.

Live checks confirmed fast completion on eligible lessons. Fresh lessons also rejected the same shape. A bounded live ramp test with 100% plus 1, 30, 60, 90 and required seconds returned validation errors. Proportional partial-progress updates were accepted, but that did not establish an immediate 100% method. Omitting time was also rejected on a fresh lesson. There is no supported immediate-completion guarantee.

`allTimeLearned` is an absolute total, not a per-request increment. The public client merges it with `Math.max`: [client source](https://cdn1-gov1.cls.net.vn/js/ViewContentCourse.a11b8619.js). The [v2.0.1 source](https://github.com/AntiTamper/BDHV-autocomplete/blob/60490f36c17dfd3df56719f0b1e08fca5282db3ee054f80052fa113543436a31/src/backend.js) preserves recorded time. Repeatedly posting larger values is not used as a production strategy because the tested final requests were rejected.

On a time-validation rejection, the extension retains one automatic retry after the declared remaining time plus a two-second margin. The countdown makes no network polling requests and needs no manual playback instruction. If that attempt fails, the actual error remains visible. Server timing rules and course requirements still determine acceptance.

## Shared answers

Shared JSON lives under `answers/<courseId>.json`. GitHub updates are loaded as data only; no remote code runs. Precedence: local import, GitHub, bundled entries. Conflicting matches are skipped. Question and complete option-set text must match; shuffled choices are supported. Imports are scoped to the selected course and never submit by themselves.

## Checks

`npm test` runs focused unit tests. `npm run test:browser` uses an isolated synthetic Chromium extension profile and requires `BDHV_PLAYWRIGHT_MODULE` and `BDHV_CHROMIUM_EXECUTABLE`. Browser checks cover both modes, activity scopes, prerequisite switching, persistence and cancellation. Live API checks are separate and are not replaced by synthetic test results.
