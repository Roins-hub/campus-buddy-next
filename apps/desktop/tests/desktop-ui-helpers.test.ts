import { describe, expect, it } from 'vitest'

import { adapterFormFromConfig, buildAdapterFromForm } from '../src/shared/adapter-form'
import {
  groupCoursesByWeekday,
  scoreTone,
  sortCourses,
  sortExams,
  sortGrades
} from '../src/shared/academic-view'
import type { CourseItem, ExamItem, GradeItem } from '../src/shared/ipc-types'

const baseForm = adapterFormFromConfig(undefined)

describe('适配器配置表单转换（P1-I/J）', () => {
  it('默认表单只提交必填与默认 kit，不写多余覆盖项', () => {
    const built = buildAdapterFromForm({
      ...baseForm,
      authEntryUrl: 'https://ids.example.edu.cn/authserver',
      academicBaseUrl: 'https://jw.example.edu.cn'
    })
    expect(built.error).toBeUndefined()
    expect(built.adapter).toEqual({
      authMode: 'cas',
      authEntryUrl: 'https://ids.example.edu.cn/authserver',
      academicBaseUrl: 'https://jw.example.edu.cn',
      captchaType: 'none',
      kit: 'jwglxt_v9'
    })
  })

  it('仅提交与默认值不同的字段映射/学期编码覆盖，并保留 kit 与路径', () => {
    const built = buildAdapterFromForm({
      ...baseForm,
      authMode: 'jw_password',
      authEntryUrl: 'https://cas.example.edu.cn/login',
      academicBaseUrl: 'https://jw.example.edu.cn',
      kit: 'jwglxt_v9_json',
      schedulePath: ' /jwglxt/kb.json ',
      fieldMap: { ...baseForm.fieldMap, courseName: 'kc_mc', location: 'cdmc' },
      termEncoding: { ...baseForm.termEncoding, '2': '22' }
    })
    expect(built.error).toBeUndefined()
    expect(built.adapter).toMatchObject({
      authMode: 'jw_password',
      kit: 'jwglxt_v9_json',
      schedulePath: '/jwglxt/kb.json',
      fieldMap: { courseName: 'kc_mc' },
      termEncoding: { '2': '22' }
    })
    expect(built.adapter?.fieldMap).not.toHaveProperty('location')
    expect(built.adapter?.termEncoding).not.toHaveProperty('1')
  })

  it('回填已保存配置并校验必填/https/标识符/学期编码', () => {
    const restored = adapterFormFromConfig({
      authMode: 'cas',
      authEntryUrl: 'https://ids.a.edu.cn',
      academicBaseUrl: 'https://jw.a.edu.cn',
      kit: 'jwglxt_v9_json',
      fieldMap: { teacher: 'js_m' },
      termEncoding: { '3': '99' }
    })
    expect(restored.kit).toBe('jwglxt_v9_json')
    expect(restored.fieldMap).toMatchObject({ teacher: 'js_m', courseName: 'kcmc' })
    expect(restored.termEncoding).toEqual({ '1': '3', '2': '12', '3': '99' })
    const withTerms = adapterFormFromConfig({
      authMode: 'cas',
      authEntryUrl: 'https://ids.a.edu.cn',
      academicBaseUrl: 'https://jw.a.edu.cn',
      termEncoding: { '3': '99' }
    })
    expect(withTerms.termEncoding).toEqual({ '1': '3', '2': '12', '3': '99' })

    expect(buildAdapterFromForm(baseForm).error).toContain('必填')
    expect(
      buildAdapterFromForm({
        ...baseForm,
        authEntryUrl: 'http://ids.a.edu.cn',
        academicBaseUrl: 'https://jw.a.edu.cn'
      }).error
    ).toContain('https')
    expect(
      buildAdapterFromForm({
        ...baseForm,
        authEntryUrl: 'https://ids.a.edu.cn',
        academicBaseUrl: 'https://jw.a.edu.cn',
        fieldMap: { ...baseForm.fieldMap, courseName: '1bad' }
      }).error
    ).toContain('字段映射')
    expect(
      buildAdapterFromForm({
        ...baseForm,
        authEntryUrl: 'https://ids.a.edu.cn',
        academicBaseUrl: 'https://jw.a.edu.cn',
        termEncoding: { ...baseForm.termEncoding, '2': 'abc' }
      }).error
    ).toContain('学期编码')
  })
})

describe('课表/成绩/考试展示排序（P1-K）', () => {
  const courses: CourseItem[] = [
    { name: '体育', weekday: 4, periods: '7-8', weeks: '1-16' },
    { name: '大学英语', weekday: 2, periods: '3-4', weeks: '1-16' },
    { name: '数据结构', weekday: 4, periods: '5-6', weeks: '1-16' },
    { name: '高等数学', weekday: 1, periods: '1-2', weeks: '1-16' }
  ]

  it('课表按星期与节次排序并按星期分组', () => {
    expect(sortCourses(courses).map((item) => item.name)).toEqual([
      '高等数学',
      '大学英语',
      '数据结构',
      '体育'
    ])
    const groups = groupCoursesByWeekday(courses)
    expect(groups.map((group) => group.weekday)).toEqual([1, 2, 4])
    expect(groups[2].courses.map((item) => item.name)).toEqual(['数据结构', '体育'])
  })

  it('成绩可按绩点/学分排序，考试按时间升序并处理空时间', () => {
    const grades: GradeItem[] = [
      { name: 'A', credit: 2, gradePoint: 3.0 },
      { name: 'B', credit: 4, gradePoint: 4.2 },
      { name: 'C', credit: 3, gradePoint: 3.8 }
    ]
    expect(sortGrades(grades, 'default').map((item) => item.name)).toEqual(['A', 'B', 'C'])
    expect(sortGrades(grades, 'gradePoint').map((item) => item.name)).toEqual(['B', 'C', 'A'])
    expect(sortGrades(grades, 'credit').map((item) => item.name)).toEqual(['B', 'C', 'A'])
    const exams: ExamItem[] = [
      { course: '待定', time: '', location: '' },
      { course: '晚', time: '2026-12-30 14:00', location: 'A' },
      { course: '早', time: '2026-12-28 09:00', location: 'B' }
    ]
    expect(sortExams(exams).map((item) => item.course)).toEqual(['早', '晚', '待定'])
    expect(scoreTone('92')).toBe('emerald')
    expect(scoreTone('58')).toBe('rose')
    expect(scoreTone('良好')).toBe('emerald')
    expect(scoreTone('不及格')).toBe('rose')
    expect(scoreTone('')).toBe('slate')
  })
})
