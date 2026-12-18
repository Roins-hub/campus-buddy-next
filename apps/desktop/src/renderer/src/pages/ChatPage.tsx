import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react'

import { describeError } from '../../../shared/errors'
import type { ChatCitation, ConnectorStatus, SchoolItem } from '../../../shared/ipc-types'
import { applyChatEvent, type ChatMessage, type ToolCardState } from '../chat-model'
import { Badge, btnPrimary, btnSecondary, Card, PageHeading } from '../ui'

interface ChatPageProps {
  school: SchoolItem
  connector: ConnectorStatus | null
  resetToken: number
}

const SUGGESTIONS = [
  '明天有什么课？',
  '补考怎么申请？',
  '本周还剩几节课？',
  '成绩复核的流程是什么？'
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

export function ChatPage({ school, connector, resetToken }: ChatPageProps): JSX.Element {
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
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3">
        <PageHeading
          title="助手"
          description={`${school.name} · 校内制度检索与只读查询（回答仅供参考，以学校官方为准）`}
        />
        <div className="flex shrink-0 items-center gap-2">
          {byokModel ? <Badge tone="slate">自定义模型 · {byokModel}</Badge> : null}
          <button
            type="button"
            className={`${btnSecondary} h-8 shrink-0 px-3 text-[12px]`}
            onClick={() => void clearConversation()}
          >
            清空会话
          </button>
        </div>
      </div>

      {noticeAcknowledged === false ? (
        <Card className="border-warning-border bg-warning-bg">
          <div className="flex flex-col gap-3">
            <div className="text-[13px] leading-relaxed text-warning">
              <p className="font-medium">提问前请了解</p>
              <p className="mt-1">
                你的问题文本、当前学校与脱敏后的必要字段（如校历上下文、工具查询结果摘要）会发送给模型服务用于生成回答；
                不会发送校园密码、Cookie、验证码或完整学号。涉及个人查询时模型只读取当前账号的只读结果，回答可能出错，请以学校官方为准。
              </p>
              <p className="mt-1">
                校园系统仅支持只读查询，助手不会代你提交选课、评教、请假、缴费等任何申请。
              </p>
            </div>
            <div>
              <button type="button" className={btnPrimary} onClick={() => void acknowledgeNotice()}>
                我已知晓，开始提问
              </button>
            </div>
          </div>
        </Card>
      ) : null}

      {!connector?.bound ? (
        <p className="rounded-[12px] border border-hairline bg-panel px-4 py-2.5 text-[12px] text-muted">
          尚未绑定校园账号：可以咨询校内制度与办事指南；课表、成绩、考试等个人查询会提示你先绑定，不会展示示例数据。
        </p>
      ) : null}

      <div className="flex flex-col gap-3">
        {messages.map((message) =>
          message.role === 'user' ? (
            <div key={message.id} className="ds-message-in flex justify-end">
              <div className="max-w-[80%] rounded-2xl rounded-br-md border border-hairline-strong bg-active px-4 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap text-ink">
                {message.content}
              </div>
            </div>
          ) : (
            <div key={message.id} className="ds-message-in flex justify-start">
              <div className="w-full max-w-[92%] rounded-2xl rounded-bl-md border border-hairline bg-panel px-4 py-3">
                {message.tools.length > 0 ? (
                  <div className="mb-2 flex flex-col gap-2">
                    {message.tools.map((tool) => (
                      <ToolCardView key={tool.callId || tool.title} tool={tool} />
                    ))}
                  </div>
                ) : null}
                {message.content ? (
                  <p className="text-sm leading-relaxed whitespace-pre-wrap text-slate-100">
                    {message.content}
                    {message.status === 'streaming' ? (
                      <span className="ml-1 inline-block h-3.5 w-1.5 animate-pulse rounded-full bg-ink align-middle" />
                    ) : null}
                  </p>
                ) : message.status === 'streaming' ? (
                  <p className="animate-pulse text-sm text-slate-400">正在思考…</p>
                ) : null}
                {message.status === 'failed' ? (
                  <div className="mt-2 rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    <p>{message.error?.message || describeError(message.error)}</p>
                    <button
                      type="button"
                      className="mt-2 rounded-md border border-white/15 px-2.5 py-1 text-xs text-slate-100 hover:bg-white/10 disabled:opacity-50"
                      disabled={busy}
                      onClick={retryLast}
                    >
                      重试
                    </button>
                  </div>
                ) : null}
                {message.status === 'cancelled' ? (
                  <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
                    <span>已停止回答</span>
                    <button
                      type="button"
                      className="rounded-md border border-white/15 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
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
          <div className="ds-message-in flex justify-start">
            <div className="rounded-2xl rounded-bl-md border border-hairline bg-panel px-4 py-3">
              <p className="animate-pulse text-[13px] text-muted">正在思考…</p>
            </div>
          </div>
        ) : null}

        {messages.length === 0 && !thinking ? (
          <Card className="flex flex-col gap-4 border-dashed bg-transparent shadow-none">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-[12px] font-semibold text-accent-ink">
                AI
              </span>
              <p className="text-[13px] leading-relaxed text-ink-2">
                我是校园助手，可以帮你查校历、课表、成绩、考试安排，也能检索校内制度与办事指南并给出出处。
              </p>
            </div>
            <div className="flex flex-wrap gap-2 pl-10">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="rounded-full border border-hairline bg-surface px-3 py-1.5 text-[12px] text-ink-2 transition-colors hover:border-hairline-strong hover:bg-hover hover:text-ink disabled:opacity-45"
                  disabled={!acknowledged || busy}
                  onClick={() => setInput(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </Card>
        ) : null}
        <div ref={bottomRef} />
      </div>

      {sendError ? (
        <p role="alert" className="text-[13px] text-danger">
          {sendError}
        </p>
      ) : null}

      <div className="rounded-2xl border border-hairline bg-surface p-3 shadow-ds-elevated">
        <textarea
          className="min-h-[76px] w-full resize-none rounded-[12px] border border-hairline bg-panel px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none transition-[border-color,box-shadow] placeholder:text-subtle-ink focus:border-hairline-strong focus:ring-2 focus:ring-hairline disabled:opacity-45"
          value={input}
          maxLength={4000}
          placeholder={acknowledged ? '输入你的问题，例如：明天有什么课？' : '请先阅读并确认上方说明'}
          disabled={!acknowledged}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-subtle-ink">
            Enter 发送 · Shift+Enter 换行 · 内容会发送给模型服务
          </span>
          <div className="flex gap-2">
            {busy ? (
              <button type="button" className={btnSecondary} onClick={() => void stopAnswer()}>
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
  )
}
