import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react'

import { describeError } from '../../../shared/errors'
import type { ChatCitation, ConnectorStatus, SchoolItem } from '../../../shared/ipc-types'
import { applyChatEvent, type ChatMessage, type ToolCardState } from '../chat-model'
import { NavIcon } from '../components/Icons'
import { Badge, btnPrimary, btnSecondary, capabilityLabels, PageHeading } from '../ui'

interface ChatPageProps {
  school: SchoolItem
  connector: ConnectorStatus | null
  resetToken: number
  bindBusy?: boolean
  onBind?: (switchAccount?: boolean) => void
  onOpenToday?: () => void
  onOpenAccount?: () => void
}

const SUGGESTIONS = [
  { prompt: '明天有什么课？', hint: '按教学周查看明日课程与教室' },
  { prompt: '补考怎么申请？', hint: '检索教务制度与办理流程' },
  { prompt: '本周还剩几节课？', hint: '快速统计本周剩余课时' },
  { prompt: '成绩复核的流程是什么？', hint: '查找成绩复核要求与出处' }
]

function newConversationId(): string {
  const cryptoApi = globalThis.crypto as Crypto | undefined
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID()
  return `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function ToolCardView({ tool }: { tool: ToolCardState }): JSX.Element {
  return (
    <div className="rounded-[12px] border border-hairline bg-panel px-3 py-2 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-ink-2">{tool.title}</span>
        {tool.status === 'running' ? (
          <Badge tone="amber">查询中…</Badge>
        ) : tool.ok ? (
          <Badge tone="emerald">完成</Badge>
        ) : (
          <Badge tone="rose">未成功</Badge>
        )}
      </div>
      {tool.argsSummary ? (
        <p className="mt-1 break-all font-mono text-[11px] text-slate-500">{tool.argsSummary}</p>
      ) : null}
      {tool.status === 'done' ? (
        tool.ok ? (
          <p className="mt-1 text-slate-300">{tool.summary}</p>
        ) : (
          <p className="mt-1 text-rose-200">
            {tool.error?.message || describeError(tool.error)}
            {tool.error?.retryable ? '（可稍后重试）' : ''}
          </p>
        )
      ) : null}
    </div>
  )
}

function CitationsView({ citations }: { citations: ChatCitation[] }): JSX.Element | null {
  if (citations.length === 0) return null
  const openSource = (url: string): void => {
    void window.campusBuddy.shell.openExternal({ url })
  }
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      <p className="text-[11px] text-slate-500">参考来源</p>
      {citations.map((item, index) => (
        <button
          key={`${item.docId}-${item.page ?? 0}-${index}`}
          type="button"
          className="rounded-[12px] border border-hairline bg-surface px-3 py-2 text-left transition-colors hover:border-hairline-strong hover:bg-hover"
          onClick={() => openSource(item.sourceUrl)}
        >
          <span className="text-[12px] font-medium text-ink">
            《{item.docTitle}》{item.page ? `第 ${item.page} 页` : ''}
          </span>
          {item.snippet ? (
            <span className="mt-1 block text-xs leading-relaxed text-slate-400">
              {item.snippet}
            </span>
          ) : null}
          <span className="mt-1 block text-[11px] text-slate-500">点击在浏览器打开来源</span>
        </button>
      ))}
    </div>
  )
}

export function ChatPage({
  school,
  connector,
  resetToken,
  bindBusy = false,
  onBind,
  onOpenToday,
  onOpenAccount
}: ChatPageProps): JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [conversationId, setConversationId] = useState<string>(() => newConversationId())
  const [activeRunId, setActiveRunId] = useState<string | null>(null)
  const [noticeAcknowledged, setNoticeAcknowledged] = useState<boolean | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [byokModel, setByokModel] = useState<string | null>(null)

  const activeRunIdRef = useRef<string | null>(null)
  const lastPromptRef = useRef<string>('')
  const finishedRunsRef = useRef<Set<string>>(new Set())
  const ignoredRunsRef = useRef<Set<string>>(new Set())
  const bottomRef = useRef<HTMLDivElement | null>(null)

  // 订阅主进程对话事件（runId 维度；未知/已清空的 run 事件忽略）
  useEffect(() => {
    const unsubscribe = window.campusBuddy.chat.onEvent((payload) => {
      if (ignoredRunsRef.current.has(payload.runId)) return
      setMessages((prev) => applyChatEvent(prev, payload))
      if (payload.event === 'run.completed' || payload.event === 'run.failed') {
        finishedRunsRef.current.add(payload.runId)
        if (activeRunIdRef.current === payload.runId) {
          activeRunIdRef.current = null
          setActiveRunId(null)
        }
      }
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    let active = true
    void window.campusBuddy.model
      .get()
      .then((result) => {
        if (active && result.ok && result.config?.enabled && result.config.model) {
          setByokModel(result.config.model)
        }
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    window.campusBuddy.settings
      .get({ key: 'chatAiNoticeAcknowledged' })
      .then((result) => {
        if (!cancelled) setNoticeAcknowledged(result.value === true)
      })
      .catch(() => {
        if (!cancelled) setNoticeAcknowledged(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  // 换校/换号/退出登录/绑定变化：取消进行中的回答并开启新会话
  useEffect(() => {
    const runId = activeRunIdRef.current
    if (runId) {
      ignoredRunsRef.current.add(runId)
      activeRunIdRef.current = null
      setActiveRunId(null)
      void window.campusBuddy.chat.cancel({ runId }).catch(() => undefined)
    }
    finishedRunsRef.current.clear()
    setMessages([])
    setInput('')
    setSendError(null)
    setConversationId(newConversationId())
  }, [resetToken])

  useEffect(() => {
    // 空会话时保持欢迎区在顶部，避免自动滚动裁掉上方说明与欢迎标题
    if (messages.length === 0 && activeRunId === null) return
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, activeRunId])

  const acknowledgeNotice = async (): Promise<void> => {
    setNoticeAcknowledged(true)
    try {
      await window.campusBuddy.settings.set({ key: 'chatAiNoticeAcknowledged', value: true })
    } catch {
      // 仅本次会话生效；下次启动会再次提示
    }
  }

  const dispatch = async (text: string, appendUser: boolean): Promise<void> => {
    if (!text || activeRunIdRef.current) return
    setSendError(null)
    lastPromptRef.current = text
    if (appendUser) {
      setInput('')
      const userMessage: ChatMessage = {
        id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        role: 'user',
        content: text,
        tools: [],
        citations: [],
        status: 'done'
      }
      setMessages((prev) => [...prev, userMessage])
    }
    try {
      const result = await window.campusBuddy.chat.send({ conversationId, text })
      if (ignoredRunsRef.current.has(result.runId)) {
        void window.campusBuddy.chat.cancel({ runId: result.runId }).catch(() => undefined)
        return
      }
      if (!finishedRunsRef.current.has(result.runId)) {
        activeRunIdRef.current = result.runId
        setActiveRunId(result.runId)
      }
    } catch {
      setSendError('发送失败，请稍后重试')
      setInput(text)
    }
  }

  const sendMessage = (): void => {
    if (!noticeAcknowledged || activeRunId) return
    const text = input.trim()
    if (!text) return
    void dispatch(text, true)
  }

  const stopAnswer = async (): Promise<void> => {
    const runId = activeRunIdRef.current
    if (!runId) return
    try {
      await window.campusBuddy.chat.cancel({ runId })
    } catch {
      // 运行可能已结束，等待终态事件刷新
    }
  }

  const clearConversation = async (): Promise<void> => {
    const runId = activeRunIdRef.current
    if (runId) {
      ignoredRunsRef.current.add(runId)
      activeRunIdRef.current = null
      setActiveRunId(null)
      try {
        await window.campusBuddy.chat.cancel({ runId })
      } catch {
        // 忽略取消失败
      }
    }
    finishedRunsRef.current.clear()
    lastPromptRef.current = ''
    setMessages([])
    setSendError(null)
    setInput('')
    setConversationId(newConversationId())
  }

  const retryLast = (): void => {
    const text = lastPromptRef.current
    if (!text || activeRunId) return
    setMessages((prev) => {
      if (prev.length === 0) return prev
      const last = prev[prev.length - 1]
      if (last.role === 'assistant' && (last.status === 'failed' || last.status === 'cancelled')) {
        return prev.slice(0, -1)
      }
      return prev
    })
    void dispatch(text, false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      sendMessage()
    }
  }

  const acknowledged = noticeAcknowledged === true
  const thinking = activeRunId !== null && !messages.some((message) => message.id === activeRunId)
  const busy = activeRunId !== null

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-end justify-between gap-4 px-6 pt-6 pb-4 xl:px-8">
        <PageHeading
          title="助手"
          description={`${school.name} · 校内制度检索与只读查询（回答仅供参考，以学校官方为准）`}
          actions={
            <>
              {byokModel ? <Badge tone="slate">自定义模型 · {byokModel}</Badge> : null}
              <button
                type="button"
                className={`${btnSecondary} h-8 shrink-0 px-3 text-[12px]`}
                onClick={() => void clearConversation()}
              >
                清空会话
              </button>
            </>
          }
        />
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-4 xl:px-8">
            <div className="mx-auto flex w-full max-w-[840px] flex-col gap-4">
              {noticeAcknowledged === false ? (
                <div className="rounded-[20px] border border-warning-border bg-warning-bg p-4 sm:p-5">
                  <div className="flex flex-col gap-3">
                    <div className="text-[13px] leading-relaxed text-warning">
                      <p className="font-semibold">提问前请了解</p>
                      <p className="mt-1.5">
                        你的问题文本、当前学校与脱敏后的必要字段（如校历上下文、工具查询结果摘要）会发送给模型服务用于生成回答；
                        不会发送校园密码、Cookie、验证码或完整学号。涉及个人查询时模型只读取当前账号的只读结果，回答可能出错，请以学校官方为准。
                      </p>
                      <p className="mt-1">
                        校园系统仅支持只读查询，助手不会代你提交选课、评教、请假、缴费等任何申请。
                      </p>
                    </div>
                    <div>
                      <button
                        type="button"
                        className={btnPrimary}
                        onClick={() => void acknowledgeNotice()}
                      >
                        我已知晓，开始提问
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {!connector?.bound ? (
                <div className="flex items-start gap-2.5 rounded-[14px] border border-hairline bg-panel px-4 py-3 text-[12.5px] leading-relaxed text-muted">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warning" />
                  <p>
                    尚未绑定校园账号：可以咨询校内制度与办事指南；课表、成绩、考试等个人查询会提示你先绑定，不会展示示例数据。
                  </p>
                </div>
              ) : null}

              <div className="flex flex-col gap-4">
                {messages.map((message) =>
                  message.role === 'user' ? (
                    <div key={message.id} className="ds-message-in flex justify-end">
                      <div className="max-w-[80%] rounded-[18px] rounded-br-[6px] bg-accent px-4 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap text-accent-ink shadow-ds-control">
                        {message.content}
                      </div>
                    </div>
                  ) : (
                    <div key={message.id} className="ds-message-in flex items-start gap-2.5">
                      <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface text-[10.5px] font-semibold text-ink-2 shadow-ds-elevated">
                        AI
                      </span>
                      <div className="min-w-0 flex-1 rounded-[18px] rounded-tl-[6px] border border-hairline bg-surface px-4 py-3.5 shadow-ds-elevated">
                        {message.tools.length > 0 ? (
                          <div className="mb-2 flex flex-col gap-2">
                            {message.tools.map((tool) => (
                              <ToolCardView key={tool.callId || tool.title} tool={tool} />
                            ))}
                          </div>
                        ) : null}
                        {message.content ? (
                          <p className="text-[13.5px] leading-7 whitespace-pre-wrap text-ink">
                            {message.content}
                            {message.status === 'streaming' ? (
                              <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-full bg-ink align-middle" />
                            ) : null}
                          </p>
                        ) : message.status === 'streaming' ? (
                          <p className="animate-pulse text-[13px] text-muted">正在思考…</p>
                        ) : null}
                        {message.status === 'failed' ? (
                          <div className="mt-2 rounded-[12px] border border-danger-border bg-danger-bg px-3 py-2 text-xs text-danger">
                            <p>{message.error?.message || describeError(message.error)}</p>
                            <button
                              type="button"
                              className="mt-2 rounded-full border border-danger-border px-2.5 py-1 text-xs font-medium text-danger hover:bg-hover disabled:opacity-50"
                              disabled={busy}
                              onClick={retryLast}
                            >
                              重试
                            </button>
                          </div>
                        ) : null}
                        {message.status === 'cancelled' ? (
                          <div className="mt-2 flex items-center gap-2 text-xs text-muted">
                            <span>已停止回答</span>
                            <button
                              type="button"
                              className="rounded-full border border-hairline px-2.5 py-1 text-xs font-medium text-ink-2 hover:bg-hover disabled:opacity-50"
                              disabled={busy}
                              onClick={retryLast}
                            >
                              重新生成
                            </button>
                          </div>
                        ) : null}
                        <CitationsView citations={message.citations} />
                      </div>
                    </div>
                  )
                )}

                {thinking ? (
                  <div className="ds-message-in flex items-start gap-2.5">
                    <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface text-[10.5px] font-semibold text-ink-2 shadow-ds-elevated">
                      AI
                    </span>
                    <div className="rounded-[18px] rounded-tl-[6px] border border-hairline bg-surface px-4 py-3.5 shadow-ds-elevated">
                      <p className="animate-pulse text-[13px] text-muted">正在思考…</p>
                    </div>
                  </div>
                ) : null}

                {messages.length === 0 && !thinking ? (
                  <div className="ds-stagger flex flex-col gap-4 pt-0.5">
                    <section className="ds-hero rounded-[24px] px-6 py-7 sm:px-8 sm:py-8">
                      <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
                        <div className="max-w-[500px]">
                          <p className="text-[10.5px] font-semibold tracking-[0.18em] text-accent-ink/60 uppercase">
                            CAMPUS COPILOT
                          </p>
                          <h3 className="mt-2 text-[26px] leading-[34px] font-semibold tracking-[-0.035em] sm:text-[30px] sm:leading-[38px]">
                            把校园事务问清楚，
                            <br />
                            把时间留给正事。
                          </h3>
                          <p className="mt-3 text-[13px] leading-relaxed text-accent-ink/70">
                            我是校园助手，可以帮你查校历、课表、成绩、考试安排，也能检索校内制度与办事指南并给出出处。
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-wrap gap-1.5 sm:max-w-[164px] sm:justify-end">
                          {['校历', '课表', '成绩', '考试', '制度检索'].map((tag) => (
                            <span
                              key={tag}
                              className="rounded-full border border-accent-ink/15 bg-accent-ink/10 px-2.5 py-1 text-[11px] font-medium text-accent-ink/85"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    </section>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {SUGGESTIONS.map((item, index) => (
                        <button
                          key={item.prompt}
                          type="button"
                          className="ds-lift group flex flex-col items-start gap-2 rounded-[18px] border border-hairline bg-surface p-4 text-left shadow-ds-elevated disabled:cursor-not-allowed disabled:opacity-45"
                          disabled={!acknowledged || busy}
                          onClick={() => setInput(item.prompt)}
                        >
                          <span className="flex w-full items-center justify-between gap-2">
                            <span className="text-[10.5px] font-semibold tracking-[0.14em] text-subtle-ink">
                              0{index + 1}
                            </span>
                            <span className="flex h-6 w-6 items-center justify-center rounded-full border border-hairline text-muted transition-colors group-hover:border-hairline-strong group-hover:bg-hover group-hover:text-ink">
                              <svg
                                aria-hidden
                                viewBox="0 0 16 16"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                className="h-3 w-3"
                              >
                                <path d="M4.5 11.5l7-7M6 4.5h5.5V10" />
                              </svg>
                            </span>
                          </span>
                          <span className="text-[14px] font-semibold tracking-tight text-ink">
                            {item.prompt}
                          </span>
                          <span className="text-[12px] leading-relaxed text-muted">
                            {item.hint}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                <div ref={bottomRef} />
              </div>
            </div>
          </div>

          <div className="shrink-0 px-6 pt-1 pb-4 xl:px-8">
            <div className="mx-auto w-full max-w-[840px]">
              {sendError ? (
                <p role="alert" className="mb-2 text-[13px] text-danger">
                  {sendError}
                </p>
              ) : null}
              <div className="rounded-[20px] border border-hairline bg-surface p-2.5 shadow-ds-elevated transition-[border-color,box-shadow] focus-within:border-hairline-strong focus-within:shadow-ds-pop">
                <textarea
                  className="min-h-[58px] w-full resize-none bg-transparent px-2.5 py-2 text-[13.5px] leading-relaxed text-ink outline-none placeholder:text-subtle-ink disabled:opacity-45"
                  value={input}
                  maxLength={4000}
                  placeholder={
                    acknowledged ? '输入你的问题，例如：明天有什么课？' : '请先阅读并确认上方说明'
                  }
                  disabled={!acknowledged}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={onKeyDown}
                />
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 px-1">
                  <span className="text-[11px] text-subtle-ink">
                    Enter 发送 · Shift+Enter 换行 · 内容会发送给模型服务
                  </span>
                  <div className="flex gap-2">
                    {busy ? (
                      <button
                        type="button"
                        className={btnSecondary}
                        onClick={() => void stopAnswer()}
                      >
                        停止回答
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={btnPrimary}
                      disabled={!acknowledged || busy || !input.trim()}
                      onClick={sendMessage}
                    >
                      {busy ? '回答中…' : '发送'}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <aside className="hidden w-[264px] shrink-0 flex-col gap-3 overflow-y-auto p-4 pl-2 min-[1160px]:flex">
          <div className="ds-hero rounded-[18px] p-4">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-accent-ink/60 uppercase">
              当前空间
            </p>
            <div className="mt-3 flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-accent-ink/15 bg-accent-ink/10 text-[14px] font-semibold text-accent-ink">
                {(school.shortName || school.name).slice(0, 1)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-accent-ink">{school.name}</p>
                <p className="truncate text-[11px] text-accent-ink/60">
                  {school.campuses.map((campus) => campus.name).join(' / ') || '主校区'}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="mt-3.5 inline-flex h-8 w-full items-center justify-between rounded-full border border-accent-ink/15 bg-accent-ink/10 px-3 text-[12px] font-medium text-accent-ink transition-colors hover:bg-accent-ink/15"
              onClick={() => onOpenToday?.()}
            >
              查看今日课表
              <span aria-hidden>→</span>
            </button>
          </div>

          <div className="rounded-[16px] border border-hairline bg-surface p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                校园账号
              </p>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-2">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${connector?.bound ? 'bg-success' : 'bg-warning'}`}
                />
                {connector?.bound ? '已绑定' : '未绑定'}
              </span>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-muted">
              {connector?.bound
                ? `已连接 ${connector.maskedAccount ?? '校园账号'}，可只读查询个人数据。`
                : '绑定后可查询课表、成绩与考试；未绑定仍可咨询校内制度。'}
            </p>
            {connector?.bound ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {capabilityLabels(connector.capabilities).map((label) => (
                  <span
                    key={label}
                    className="rounded-full border border-hairline bg-panel px-2 py-0.5 text-[10.5px] font-medium text-ink-2"
                  >
                    {label}
                  </span>
                ))}
              </div>
            ) : (
              <button
                type="button"
                className={`${btnPrimary} mt-3 h-8 w-full px-3 text-[12px]`}
                disabled={bindBusy}
                onClick={() => onBind?.(false)}
              >
                {bindBusy ? '等待绑定…' : '绑定学校账号'}
              </button>
            )}
          </div>

          <div className="rounded-[16px] border border-hairline bg-surface p-4">
            <div className="flex items-center gap-2">
              <NavIcon name="theme" className="h-3.5 w-3.5 text-subtle-ink" />
              <p className="text-[10px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                对话模型
              </p>
            </div>
            <p className="mt-2 truncate text-[13px] font-medium text-ink">
              {byokModel ?? '默认模型网关'}
            </p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              {byokModel
                ? '已启用自定义模型，本机直连你配置的服务。'
                : '使用默认网关；可在「我的」中配置自己的模型与 Base URL。'}
            </p>
            <button
              type="button"
              className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-medium text-ink-2 transition-colors hover:text-ink"
              onClick={() => onOpenAccount?.()}
            >
              模型设置 <span aria-hidden>→</span>
            </button>
          </div>

          <div className="rounded-[16px] border border-dashed border-hairline-strong px-4 py-3 text-[11.5px] leading-relaxed text-muted">
            <p className="font-medium text-ink-2">只读与隐私</p>
            <p className="mt-1">
              助手仅做校内制度检索与只读查询，不会代你提交任何申请；回答仅供参考，请以学校官方为准。
            </p>
          </div>
        </aside>
      </div>
    </div>
  )
}
