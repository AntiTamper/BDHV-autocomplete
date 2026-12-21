export function describeBlock(error, activity, course) {
  const conditions = error?.conditions ?? [];
  const codes = conditions.map(x => x.code);
  if (codes.includes("CRS_CourseLock")) return { retryable: false, text: "Enrollment required · register or unlock this course in the portal" };
  if (codes.includes("CSE_CourseContentEndDateRequire")) return { retryable: false, text: "Deadline passed · contact the course administrator" };
  if (codes.includes("CSE_CourseContentStartDateRequire")) return { retryable: false, text: "Not open yet · wait for the portal opening date" };
  const prerequisite = codes.includes("CSE_StudyInOrder") || codes.includes("CSE_CourseContentConditionalStudy");
  const activities = Array.isArray(course?.activities) ? course.activities : [];
  const named = conditions.map(x => activities.find(a => a.id === x.lessonId)).filter(Boolean);
  const index = activities.findIndex(a => a.id === activity?.id);
  const prior = index > 0 ? activities.slice(0, index).filter(a => !a.complete) : [];
  const needed = named.length ? named : prior.slice(-1);
  if (prerequisite) return { retryable: true, dependencyIds: needed.map(a => a.id), text: `Blocked · complete ${needed.map(a => `${a.type}: ${a.title}`).join(", ") || "earlier required lessons"} first` };
  if (error?.kind === "locked") return { retryable: false, text: "Locked or suspended by portal · check course requirements" };
  if (codes.length) return { retryable: false, text: `Portal requirement: ${[...new Set(codes)].join(", ")}` };
  return null;
}
