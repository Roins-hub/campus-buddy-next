/** 虚构示例学校 example-univ 的桌面端 fixture（与 packages/contracts 示例 profile 及 M2 连接器 fixture 对齐）。 */

import type { CourseItem, ExamItem, GradeItem, SchoolItem } from '../../shared/ipc-types'

export const DEMO_EMAIL_CODE = '123456'
export const DEMO_CAPTCHA = '7+3'
export const DEMO_ACCOUNT = '20230134'
export const DEMO_PASSWORD_HINT = '任意非空密码（输入 wrong-password 可模拟密码错误）'

export const CAPABILITY_LABELS: Record<string, string> = {
  'auth.cas': '统一认证',
  'auth.jw_password': '教务密码',
  'academic.calendar': '校历',
  'academic.schedule': '课表',
  'academic.grades': '成绩',
  'academic.exams': '考试'
}

export interface FixtureTerm {
  name: string
  startDate: string
  endDate: string
}

export interface SchoolFixture {
  school: SchoolItem
  profileVersion: string
  minClient: string
  capabilities: string[]
  terms: FixtureTerm[]
  anchorDate: string
  anchorWeek: number
  holidays: string[]
  calendarNote: string
  courses: CourseItem[]
  grades: GradeItem[]
  exams: ExamItem[]
}

export const EXAMPLE_UNIV: SchoolFixture = {
  school: {
    slug: 'example-univ',
    name: '示例大学',
    shortName: '示例大',
    city: '示例市',
    domains: ['example.edu.cn'],
    status: 'pilot',
    campuses: [{ id: 'main', name: '主校区', code: '01' }],
    capabilities: [
      'auth.cas',
      'auth.jw_password',
      'academic.calendar',
      'academic.schedule',
      'academic.grades',
      'academic.exams'
    ],
    policy: {
      allowCloudOrchestration: false,
      allowTelemetry: false,
      allowOfflineCache: false,
      contentRetentionDays: 30
    }
  },
  profileVersion: '2026.12.1',
  minClient: '1.0.0',
  capabilities: [
    'auth.cas',
    'auth.jw_password',
    'academic.calendar',
    'academic.schedule',
    'academic.grades',
    'academic.exams'
  ],
  terms: [
    { name: '2026-2027 学年第一学期', startDate: '2026-09-07', endDate: '2027-01-15' },
    { name: '2026-2027 学年第二学期', startDate: '2027-03-01', endDate: '2027-07-09' }
  ],
  anchorDate: '2026-09-07',
  anchorWeek: 1,
  holidays: ['2026-10-01', '2026-10-02', '2026-10-03'],
  calendarNote: '校历以学校官网公布为准；节假日仅用于课表推算。',
  courses: [
    {
      name: '高等数学',
      teacher: '张老师',
      weekday: 1,
      periods: '1-2',
      weeks: '1-16',
      location: 'A101'
    },
    {
      name: '大学英语',
      teacher: '李老师',
      weekday: 2,
      periods: '3-4',
      weeks: '1-16双',
      location: 'B203'
    },
    {
      name: '数据结构',
      teacher: '王老师',
      weekday: 4,
      periods: '5-6',
      weeks: '1-8,10-16',
      location: 'C305'
    },
    {
      name: '体育',
      teacher: '赵老师',
      weekday: 4,
      periods: '7-8',
      weeks: '1-16单',
      location: '体育馆'
    },
    {
      name: '线性代数',
      teacher: '陈老师',
      weekday: 5,
      periods: '1-2',
      weeks: '1-16',
      location: 'A202'
    }
  ],
  grades: [
    { name: '高等数学', credit: 4, score: '92', gradePoint: 4.2, nature: '必修' },
    { name: '大学英语', credit: 2, score: '85', gradePoint: 3.5, nature: '必修' }
  ],
  exams: [
    { course: '数据结构', time: '2026-12-28 09:00-11:00', location: 'C305', seat: '12' },
    { course: '高等数学', time: '2026-12-30 14:00-16:00', location: 'A101', seat: '08' }
  ]
}

export function capabilityLabel(capability: string): string {
  return CAPABILITY_LABELS[capability] ?? capability
}

export function capabilityLabels(capabilities: string[]): string[] {
  return capabilities.map(capabilityLabel)
}
