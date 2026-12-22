# Shared answer files

Name each file `<courseId>.json`. Prefer the version 2 quiz JSON produced by **Export quizz**, with exact question and option text and filled `answers` arrays. Preserve `courseId`, `lessonId`, `type`, and choices. Single choice requires exactly one answer; multiple choice accepts several. Leave unknown answers empty.

The existing 341.json is a legacy version 1 bank of 117 shared answers. Not all entries have verified grading results. An answer file is data, not executable code. Do not add login credentials, account details, session headers, or exported logs.

The extension looks up this folder after a scan and offers immediate completion only for quizzes with a complete matching answer set. Review answer correctness before using Complete quizz. Imported answers take priority over matching shared entries; conflicting shared entries are skipped.
