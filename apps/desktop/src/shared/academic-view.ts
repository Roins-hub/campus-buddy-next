/** 课表/成绩/考试的展示排序与分组纯函数（桌面端页面与测试共用；见 ADR-0017）。 */

import type { CourseItem, ExamItem, GradeItem } from './ipc-types'

export type GradeSortMode = 'default' | 'gradePoint' | 'credit'

function periodOrder(periods: string): number {
  const matched = /^\d+/.exec(periods)
  return matched ? Number(matched[0]) : 99
}

/** 课表排序：星期升序 → 节次升序 → 课程名。 */
export function sortCourses(courses: CourseItem[]): CourseItem[] {
  return [...courses].sort(
    (left, right) =>
      left.weekday - right.weekday ||
      periodOrder(left.periods) - periodOrder(right.periods) ||
      left.periods.localeCompare(right.periods) ||
      left.name.localeCompare(right.name)
  )
}

/** 按星期分组（仅返回有课的星期），用于本周/下周视图。 */
export function groupCoursesByWeekday(
  courses: CourseItem[]
): Array<{ weekday: number; courses: CourseItem[] }> {
  const grouped = new Map<number, CourseItem[]>()
  for (const course of sortCourses(courses)) {
    const list = grouped.get(course.weekday) ?? []
    list.push(course)
    grouped.set(course.weekday, list)
  }
  return [...grouped.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([weekday, items]) => ({ weekday, courses: items }))
}

/** 成绩着色：数字分数 >=90 绿、<60 红；文字成绩按常见等级/不及格关键词判断。 */
export function scoreTone(score?: string): 'emerald' | 'slate' | 'rose' {
  const text = (score ?? '').trim()
  if (!text) return 'slate'
  const numeric = Number(text)
  if (Number.isFinite(numeric)) {
    if (numeric >= 90) return 'emerald'
    if (numeric < 60) return 'rose'
    return 'slate'
  }
  if (/不及格|挂科|缺考|作弊|未通过/.test(text)) return 'rose'
  if (/优秀|良好|优|良/.test(text)) return 'emerald'
  return 'slate'
}

/** 成绩排序：默认保持接口顺序；可按绩点或学分降序。 */
export function sortGrades(items: GradeItem[], mode: GradeSortMode): GradeItem[] {
  if (mode === 'default') return items
  return [...items].sort((left, right) =>
    mode === 'gradePoint' ? right.gradePoint - left.gradePoint : right.credit - left.credit
  )
}

/** 考试排序：按时间字符串升序（无时间排最后）。 */
export function sortExams(items: ExamItem[]): ExamItem[] {
  return [...items].sort((left, right) => {
    if (!left.time && !right.time) return left.course.localeCompare(right.course)
    if (!left.time) return 1
    if (!right.time) return -1
    return left.time.localeCompare(right.time) || left.course.localeCompare(right.course)
  })
}
