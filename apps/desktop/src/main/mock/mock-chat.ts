/** 桌面端 mock 助手（离线演示/默认后端）：不访问控制面与外部模型，按确定性规则调用本地连接器与内置示例知识库。
 *
 * 事件结构与真实 agent-runtime 一致（run.started / message.delta / tool.call / tool.result / run.completed / run.failed），
 * 用于无后端环境下演示流式回答、工具卡片、引用与取消；不代表真实模型效果。
 */

import { randomUUID } from 'node:crypto'

import { describeError } from '../../shared/errors'
import { addDays, isoDateOf, isoWeekdayOf, WEEKDAY_NAMES } from '../../shared/format'
import type {
  CalendarData,
  ChatEventName,
  ChatEventPayload,
  ChatSendRequest,
  ChatCitation,
  CourseItem,
  ExamsData,
  GradesData,
  ScheduleData,
  ScheduleQuery,
  SchoolItem,
  WireError
} from '../../shared/ipc-types'
import type { ChatBackend, ChatEventEmitter, ConnectorBackend, MaybePromise } from '../backend/types'
import { EXAMPLE_UNIV } from './fixture-data'

interface MockChunk {
  docId: string
  docTitle: string
  sourceUrl: string
  page: number
  content: string
}

/** 与 services/control-plane/app/domains/knowledge/sample_docs.py 保持一致的演示文档 */
export const MOCK_KNOWLEDGE_CHUNKS: MockChunk[] = [
  {
    docId: 'mock-makeup-exam',
    docTitle: '补考申请指南',
    sourceUrl: 'https://www.example.edu.cn/rules/makeup-exam',
    page: 1,
    content:
      '课程考核不及格的本科生可在下一学期开学第 1-2 周通过教务系统提交补考申请，逾期不再受理。补考不收取费用，申请前请核对课程名称与学分。'
  },
  {
    docId: 'mock-makeup-exam',
    docTitle: '补考申请指南',
    sourceUrl: 'https://www.example.edu.cn/rules/makeup-exam',
    page: 2,
    content:
      '补考安排一般在第 4 周公布，学生可在教务系统查询补考时间与考场。补考成绩按及格记 60 分，具体以教务处公布为准。'
  },
  {
    docId: 'mock-leave',
    docTitle: '学生请假办理指南',
    sourceUrl: 'https://www.example.edu.cn/services/leave',
    page: 1,
    content:
      '学生请假须本人通过学校网办大厅提交申请：病假需上传校医院证明，事假需说明事由并由辅导员审批。请假 1 天以内由辅导员审批，3 天以上需学院分管领导审批。'
  },
  {
    docId: 'mock-leave',
    docTitle: '学生请假办理指南',
    sourceUrl: 'https://www.example.edu.cn/services/leave',
    page: 2,
    content: '请假申请需本人到网办大厅提交，本应用仅提供办理指南与官方入口链接，不代为提交。'
  },
  {
    docId: 'mock-grade-review',
    docTitle: '成绩复核办法',
    sourceUrl: 'https://www.example.edu.cn/rules/grade-review',
    page: 1,
    content:
      '对成绩有异议的学生可在成绩公布后 5 个工作日内向开课学院提交成绩复核申请，复核范围包括漏评、错统、错登，不重新评阅试卷。'
  }
]

const TOOL_TITLES: Record<string, string> = {
  academic_get_calendar: '查询校历与教学周',
  academic_get_schedule: '查询课表',
  academic_get_grades: '查询成绩',
  academic_get_exams: '查询考试安排',
  knowledge_search: '检索校内制度和办事指南'
}

const KNOWLEDGE_KEYWORDS = [
  '补考',
  '请假',
  '复核',
  '制度',
  '规定',
  '办法',
  '指南',
  '材料',
  '流程',
  '申请',
  '规章',
  '政策',
  '手续',
  '办事'
]

const GRADE_KEYWORDS = ['成绩', '绩点', '分数', 'gpa', 'GPA', '挂科']
const EXAM_KEYWORDS = ['考试', '考场', '座位']
const CALENDAR_KEYWORDS = ['校历', '第几周', '教学周']
const SCHEDULE_KEYWORDS = ['课', '明天', '今天', '本周', '下周', '几节', '上课']

interface DateContext {
  date: string
  weekday: number
  weekdayName: string
  hour: number
  tomorrowDate: string
  tomorrowWeekdayName: string
}

interface ToolDecision {
  name: string
  arguments: Record<string, unknown>
}

interface ToolOutcome {
  ok: boolean
  summary: string
  answer: string
  error?: WireError
}

export interface MockChatOptions {
  connector: ConnectorBackend
  getSelectedSchool: () => MaybePromise<SchoolItem | undefined>
  now?: () => Date
  delayMs?: number
}

function summarizeArguments(arguments_: Record<string, unknown>): string {
  const text = JSON.stringify(arguments_)
  return text.length <= 120 ? text : `${text.slice(0, 119)}…`
}

function tokenize(text: string): string[] {
  const tokens = new Set<string>()
  const normalized = text.toLowerCase()
  for (const word of normalized.match(/[a-z0-9]+/g) ?? []) {
    if (word.length >= 2) tokens.add(word)
  }
  const cjk = normalized.replace(/[^\u4e00-\u9fff]+/g, ' ')
  for (const segment of cjk.split(' ')) {
    if (segment.length === 1) {
      tokens.add(segment)
      continue
    }
    for (let index = 0; index < segment.length - 1; index += 1) {
      tokens.add(segment.slice(index, index + 2))
    }
  }
  return [...tokens]
}

export function searchMockKnowledge(
  query: string
): Array<{ chunk: MockChunk; score: number }> {
  const tokens = tokenize(query)
  if (tokens.length === 0) return []
  const scored = MOCK_KNOWLEDGE_CHUNKS.map((chunk) => {
    const title = chunk.docTitle.toLowerCase()
    const content = chunk.content.toLowerCase()
    let score = 0
    for (const token of tokens) {
      if (title.includes(token)) score += 2
      const occurrences = content.split(token).length - 1
      if (occurrences > 0) score += Math.min(occurrences, 3)
    }
    return { chunk, score }
  })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
  const max = scored[0]?.score ?? 1
  return scored.map((item) => ({
    chunk: item.chunk,
    score: Math.round((item.score / max) * 100) / 100
  }))
}

function chooseTool(text: string, capabilities: string[]): ToolDecision | null {
  const has = (capability: string): boolean => capabilities.includes(capability)
  if (KNOWLEDGE_KEYWORDS.some((keyword) => text.includes(keyword))) {
    return { name: 'knowledge_search', arguments: { query: text.slice(0, 500), topK: 5 } }
  }
  if (GRADE_KEYWORDS.some((keyword) => text.includes(keyword))) {
    return has('academic.grades') ? { name: 'academic_get_grades', arguments: {} } : null
  }
  if (EXAM_KEYWORDS.some((keyword) => text.includes(keyword))) {
    return has('academic.exams') ? { name: 'academic_get_exams', arguments: {} } : null
  }
  if (CALENDAR_KEYWORDS.some((keyword) => text.includes(keyword))) {
    return has('academic.calendar') ? { name: 'academic_get_calendar', arguments: {} } : null
  }
  if (SCHEDULE_KEYWORDS.some((keyword) => text.includes(keyword))) {
    if (!has('academic.schedule')) return null
    let day = 'today'
    if (text.includes('明天')) day = 'tomorrow'
    else if (text.includes('下周')) day = 'next_week'
    else if (['本周', '这周', '还有', '几节', '剩余'].some((keyword) => text.includes(keyword))) {
      day = 'this_week'
    }
    return { name: 'academic_get_schedule', arguments: { day } }
  }
  return null
}

function formatToolError(kind: string): string {
  if (kind === 'AUTH_REQUIRED') {
    return (
      '你还没有绑定校园账号，暂时不能查询个人课表、成绩等数据。' +
      '请先在「我的」或「今天」页面点击「绑定学校账号」，完成后再来问我；' +
      '也可以在「导入」页面手工导入课表。'
    )
  }
  if (kind === 'UPSTREAM_DOWN') {
    return '学校系统暂时不可用，本次没有查到最新数据。请稍后重试，我不会用旧数据代替。'
  }
  if (kind === 'RATE_LIMITED') return '学校系统请求过于频繁，请稍后再试。'
  if (kind === 'SCHEMA_CHANGED') {
    return '学校系统页面结构发生变化，该查询暂时维护中，请稍后再试或前往学校官方入口查看。'
  }
  if (kind === 'NOT_CONFIGURED') {
    return '当前学校尚未配置该查询能力，请稍后再试或联系管理员。'
  }
  return '本次查询没有成功，请稍后重试；如果持续失败，可以前往学校官方入口查询。'
}

function formatSchedule(
  data: ScheduleData,
  arguments_: Record<string, unknown>,
  context: DateContext,
  userText: string
): string {
  const courses = Array.isArray(data.courses) ? data.courses : []
  const term = data.term || '本学期'
  const week = data.teachingWeek
  const askedRemaining = ['还剩', '还有几', '剩余'].some((keyword) => userText.includes(keyword))
  if (askedRemaining && week !== undefined) {
    const remaining =
      context.hour < 12
        ? courses.filter((course) => course.weekday >= context.weekday)
        : courses.filter((course) => course.weekday > context.weekday)
    if (remaining.length === 0) {
      return `${term} 第 ${week} 教学周，按当前时间计算，本周剩余时间已经没有课程了。`
    }
    const parts = remaining.map((course) => {
      const location = course.location ? `（${course.location}）` : ''
      return `${WEEKDAY_NAMES[course.weekday] ?? ''} ${course.periods} ${course.name}${location}`.trim()
    })
    return (
      `${term} 第 ${week} 教学周，按当前时间计算，本周还剩 ${remaining.length} 节课：\n` +
      parts.map((part) => `- ${part}`).join('\n') +
      '\n已过去的课程未计入。'
    )
  }
  if (courses.length === 0) {
    return `${term} 第 ${week ?? '?'} 教学周没有课程安排。`
  }
  const day = String(arguments_.day ?? 'today')
  let prefix: string
  if (day === 'tomorrow') {
    prefix = `明天（${context.tomorrowDate}，${context.tomorrowWeekdayName}）`
  } else if (day === 'next_week') {
    prefix = '下周'
  } else if (day === 'this_week') {
    prefix = '本周'
  } else {
    prefix = `今天（${context.date}，${context.weekdayName}）`
  }
  const lines = [`${prefix}是 ${term} 第 ${week ?? '?'} 教学周，共 ${courses.length} 门课程：`]
  for (const course of courses) {
    const teacher = course.teacher ? `，${course.teacher}` : ''
    const location = course.location || '地点未公布'
    lines.push(
      `- ${WEEKDAY_NAMES[course.weekday] ?? ''} ${course.periods} ${course.name}（${location}${teacher}）`
    )
  }
  return lines.join('\n')
}

function formatGrades(data: GradesData): string {
  const items = Array.isArray(data.items) ? data.items : []
  if (items.length === 0) return '本学期暂无成绩记录。'
  const lines = [`本学期学分加权绩点为 ${data.weightedGpa ?? '—'}（仅供参考，以教务处为准）。成绩明细：`]
  for (const item of items.slice(0, 10)) {
    lines.push(
      `- ${item.name}：${item.score ?? '—'}（${item.credit} 学分，绩点 ${item.gradePoint}）`
    )
  }
  return lines.join('\n')
}

function formatExams(data: ExamsData): string {
  const items = Array.isArray(data.items) ? data.items : []
  if (items.length === 0) return '暂无考试安排。'
  const lines = [`共 ${items.length} 场考试：`]
  for (const item of items) {
    const seat = item.seat ? `，座位 ${item.seat}` : ''
    lines.push(`- ${item.course}：${item.time}，${item.location}${seat}`)
  }
  return lines.join('\n')
}

function formatCalendar(data: CalendarData): string {
  return `${data.date} 是${data.weekdayName ?? ''}，${data.term ?? ''} 第 ${
    data.teachingWeek ?? '?'
  } 教学周。${data.calendarNote ?? ''}`.trim()
}

function fallbackAnswer(text: string): string {
  const hasQueryIntent = ['课', '成绩', '考试', '校历', '第几周'].some((keyword) =>
    text.includes(keyword)
  )
  if (!hasQueryIntent && text.trim()) {
    return (
      '我可以帮你查询校历与教学周、课表、成绩、考试安排，以及校内制度和办事指南。' +
      '涉及选课、评教、请假提交、缴费等写操作，请前往学校官方入口办理，我不能代为提交。'
    )
  }
  return '当前学校暂未开通该查询能力，或需要先在「我的」绑定校园账号后再试。'
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
}

export class MockChatBackend implements ChatBackend {
  private readonly runs = new Map<string, { cancelled: boolean }>()

  constructor(private readonly options: MockChatOptions) {}

  private get delayMs(): number {
    return this.options.delayMs ?? 16
  }

  private buildContext(): DateContext {
    const now = this.options.now?.() ?? new Date()
    const date = isoDateOf(now)
    const weekday = isoWeekdayOf(date)
    const tomorrow = addDays(date, 1)
    return {
      date,
      weekday,
      weekdayName: WEEKDAY_NAMES[weekday] ?? '',
      hour: now.getHours(),
      tomorrowDate: tomorrow,
      tomorrowWeekdayName: WEEKDAY_NAMES[isoWeekdayOf(tomorrow)] ?? ''
    }
  }

  async send(input: ChatSendRequest, emit: ChatEventEmitter): Promise<{ runId: string }> {
    const runId = randomUUID()
    const state = { cancelled: false }
    this.runs.set(runId, state)
    setTimeout(() => {
      void this.execute(runId, input, emit, state)
    }, 0)
    return { runId }
  }

  async cancel(runId: string): Promise<{ ok: boolean }> {
    const state = this.runs.get(runId)
    if (!state) return { ok: false }
    state.cancelled = true
    return { ok: true }
  }

  reset(): void {
    for (const state of this.runs.values()) state.cancelled = true
    this.runs.clear()
  }

  dispose(): void {
    this.reset()
  }

  private async execute(
    runId: string,
    input: ChatSendRequest,
    emit: ChatEventEmitter,
    state: { cancelled: boolean }
  ): Promise<void> {
    const emitEvent = (event: ChatEventName, data: Record<string, unknown>): void => {
      if (state.cancelled && event !== 'run.failed') return
      const payload: ChatEventPayload = { runId, event, data }
      emit(payload)
    }
    const cancelled = (): void => {
      emitEvent('run.failed', { kind: 'CANCELLED', message: '已取消本次回答', retryable: true })
    }
    try {
      emitEvent('run.started', { conversationId: input.conversationId })
      if (state.cancelled) {
        cancelled()
        return
      }
      const school = await Promise.resolve(this.options.getSelectedSchool())
      if (!school) {
        emitEvent('run.failed', {
          kind: 'NOT_CONFIGURED',
          message: '尚未选择学校，请先选择学校后再提问',
          retryable: false
        })
        return
      }
      const context = this.buildContext()
      const decision = chooseTool(input.text, school.capabilities)
      let answer = ''
      let citations: ChatCitation[] = []
      let toolCallCount = 0

      if (decision) {
        const callId = `call_${randomUUID().slice(0, 12)}`
        const title = TOOL_TITLES[decision.name] ?? '校园数据查询'
        emitEvent('tool.call', {
          callId,
          tool: decision.name,
          title,
          argsSummary: summarizeArguments(decision.arguments)
        })
        await sleep(this.delayMs)
        if (state.cancelled) {
          cancelled()
          return
        }
        const outcome = await this.invokeTool(
          decision.name,
          decision.arguments,
          school,
          context,
          input.text
        )
        toolCallCount = 1
        const resultData: Record<string, unknown> = {
          callId,
          tool: decision.name,
          title,
          ok: outcome.ok,
          summary: outcome.summary
        }
        if (outcome.error) resultData.error = outcome.error
        emitEvent('tool.result', resultData)
        answer = outcome.answer
        if (decision.name === 'knowledge_search' && outcome.ok) {
          citations = this.citationsFor(String(decision.arguments.query ?? ''))
        }
        await sleep(this.delayMs)
        if (state.cancelled) {
          cancelled()
          return
        }
      } else {
        answer = fallbackAnswer(input.text)
      }

      for (let offset = 0; offset < answer.length; offset += 12) {
        if (state.cancelled) {
          cancelled()
          return
        }
        emitEvent('message.delta', { delta: answer.slice(offset, offset + 12) })
        await sleep(this.delayMs)
      }
      if (state.cancelled) {
        cancelled()
        return
      }
      emitEvent('run.completed', { content: answer, citations, toolCalls: toolCallCount })
    } finally {
      this.runs.delete(runId)
    }
  }

  private citationsFor(query: string): ChatCitation[] {
    const seen = new Set<string>()
    const citations: ChatCitation[] = []
    for (const hit of searchMockKnowledge(query)) {
      const key = `${hit.chunk.docId}:${hit.chunk.page}`
      if (seen.has(key)) continue
      seen.add(key)
      citations.push({
        docId: hit.chunk.docId,
        docTitle: hit.chunk.docTitle,
        page: hit.chunk.page,
        sourceUrl: hit.chunk.sourceUrl,
        snippet: hit.chunk.content.slice(0, 160)
      })
    }
    return citations
  }

  private async invokeTool(
    name: string,
    arguments_: Record<string, unknown>,
    school: SchoolItem,
    context: DateContext,
    userText: string
  ): Promise<ToolOutcome> {
    if (name === 'knowledge_search') {
      const query = String(arguments_.query ?? '')
      const hits = searchMockKnowledge(query)
      if (hits.length === 0) {
        return {
          ok: true,
          summary: '命中 0 条相关条款',
          answer: '知识库里没有找到相关规定，建议咨询辅导员或查阅学校官网；我不会编造条款。'
        }
      }
      const lines = ['根据知识库检索结果：']
      for (const hit of hits.slice(0, 3)) {
        lines.push(
          `- 《${hit.chunk.docTitle}》第 ${hit.chunk.page} 页：${hit.chunk.content.slice(0, 80)}`
        )
      }
      lines.push(
        '以上为知识库原文摘录，具体办理请以学校最新通知为准；需要本人提交的事项请前往学校官方入口办理，我不能代为提交。'
      )
      return {
        ok: true,
        summary: `命中 ${hits.length} 条相关条款`,
        answer: lines.join('\n')
      }
    }
    try {
      const connector = this.options.connector
      if (name === 'academic_get_calendar') {
        const response = await Promise.resolve(connector.calendar())
        if (!response.ok || !response.data) {
          return this.failedOutcome(response.error)
        }
        const data = response.data
        return {
          ok: true,
          summary: `${data.date} · 第 ${data.teachingWeek ?? '?'} 教学周`,
          answer: formatCalendar(data)
        }
      }
      if (name === 'academic_get_grades') {
        const response = await Promise.resolve(connector.grades({}))
        if (!response.ok || !response.data) return this.failedOutcome(response.error)
        const data = response.data
        const gpa = data.weightedGpa !== undefined ? `，学分加权绩点 ${data.weightedGpa}` : ''
        return {
          ok: true,
          summary: `返回 ${data.items.length} 条成绩${gpa}`,
          answer: formatGrades(data)
        }
      }
      if (name === 'academic_get_exams') {
        const response = await Promise.resolve(connector.exams({}))
        if (!response.ok || !response.data) return this.failedOutcome(response.error)
        const data = response.data
        return {
          ok: true,
          summary: `返回 ${data.items.length} 场考试`,
          answer: formatExams(data)
        }
      }
      if (name === 'academic_get_schedule') {
        const query: ScheduleQuery = {}
        if (arguments_.day === 'today' || arguments_.day === 'tomorrow' || arguments_.day === 'this_week' || arguments_.day === 'next_week') {
          query.day = arguments_.day
        }
        const response = await Promise.resolve(connector.schedule(query))
        if (!response.ok || !response.data) return this.failedOutcome(response.error)
        const data = response.data
        const courses: CourseItem[] = Array.isArray(data.courses) ? data.courses : []
        return {
          ok: true,
          summary: `返回 ${courses.length} 门课程`,
          answer: formatSchedule({ ...data, courses }, arguments_, context, userText)
        }
      }
      return this.failedOutcome({
        kind: 'UNSUPPORTED_CAPABILITY',
        message: describeError({ kind: 'UNSUPPORTED_CAPABILITY' }),
        retryable: false
      })
    } catch {
      return this.failedOutcome({
        kind: 'UPSTREAM_DOWN',
        message: describeError({ kind: 'UPSTREAM_DOWN' }),
        retryable: true
      })
    }
  }

  private failedOutcome(error?: WireError): ToolOutcome {
    const wire: WireError = error ?? {
      kind: 'INTERNAL',
      message: '连接器返回异常',
      retryable: true
    }
    return {
      ok: false,
      summary: `查询失败（${wire.kind}）`,
      error: wire,
      answer: formatToolError(wire.kind)
    }
  }
}

export const MOCK_CHAT_SCHOOL = EXAMPLE_UNIV.school
