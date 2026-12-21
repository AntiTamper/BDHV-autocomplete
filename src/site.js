export const COURSE_TITLE = "Tập huấn cho CBQL, GV cấp THPT triển khai giáo dục trí tuệ nhân tạo cho học sinh phổ thông";

export function detectCoursePage(url) {
  return url.origin === "https://bacninhedu.cls.vn" && url.pathname !== "/login";
}

export function nextActivity(activities, preferredId) {
  const pending = activities.filter(activity => !activity.complete && activity.eligible);
  return pending.find(activity => activity.type === "quiz" && activity.id === preferredId)
    ?? pending.find(activity => activity.type === "quiz")
    ?? pending[0] ?? null;
}
