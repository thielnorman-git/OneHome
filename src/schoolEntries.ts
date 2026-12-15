/** Newest date first (ISO `YYYY-MM-DD` keys sort lexicographically). */
export function compareNewestFirst(a: string, b: string): number {
  return b.localeCompare(a);
}

/** An exam counts as done once its day has passed or a grade has been entered. */
export function isExamDone(exam: { examDate: string; grade?: string | null }, todayKey: string): boolean {
  return exam.examDate < todayKey || Boolean(exam.grade);
}
