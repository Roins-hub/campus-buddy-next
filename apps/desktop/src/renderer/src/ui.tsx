import type { HTMLAttributes, JSX, ReactNode } from 'react'

import { describeError } from '../../shared/errors'
import type { WireError } from '../../shared/ipc-types'

/* 设计系统基础样式（对齐原项目暖中性风格：胶囊按钮 / 12px 控件圆角 / 16px 卡片圆角 / 柔和投影）。 */
export const btnPrimary =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-medium text-accent-ink shadow-ds-control transition-colors outline-none hover:bg-accent-hover focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnSecondary =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-hairline bg-surface px-4 text-[13px] font-medium text-ink transition-colors outline-none hover:border-hairline-strong hover:bg-hover focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnGhost =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-muted transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnDanger =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-danger-border bg-danger-bg px-4 text-[13px] font-medium text-danger transition-colors outline-none hover:bg-danger-bg focus-visible:ring-2 focus-visible:ring-danger-border disabled:cursor-not-allowed disabled:opacity-45'
export const inputCls =
  'w-full rounded-[12px] border border-hairline bg-surface px-3 py-2 text-[13px] text-ink shadow-xs transition-[border-color,box-shadow,background-color] outline-none placeholder:text-subtle-ink hover:border-hairline-strong focus:border-hairline-strong focus:ring-2 focus:ring-hairline disabled:cursor-not-allowed disabled:opacity-45'
export const fieldLabel = 'flex flex-col gap-1.5 text-[12px] font-semibold text-ink-2'

export const CAPABILITY_LABELS: Record<string, string> = {
  'auth.cas': '统一认证',
  'auth.jw_password': '教务密码',
  'academic.calendar': '校历',
  'academic.schedule': '课表',
  'academic.grades': '成绩',
  'academic.exams': '考试'
}

export function capabilityLabels(capabilities: string[]): string[] {
  return capabilities.map((item) => CAPABILITY_LABELS[item] ?? item)
}

export function Card({
  children,
  className = '',
  ...rest
}: {
  children: ReactNode
  className?: string
} & Omit<HTMLAttributes<HTMLElement>, 'children'>): JSX.Element {
  return (
    <section
      {...rest}
      className={`rounded-2xl border border-hairline bg-surface p-5 shadow-ds-elevated ${className}`}
    >
      {children}
    </section>
  )
}

type BadgeTone = 'slate' | 'emerald' | 'amber' | 'rose' | 'sky' | 'accent'

export function Badge({
  children,
  tone = 'slate'
}: {
  children: ReactNode
  tone?: BadgeTone
}): JSX.Element {
  const tones: Record<BadgeTone, string> = {
    slate: 'border-hairline bg-panel text-ink-2',
    emerald: 'border-success-border bg-success-bg text-success',
    amber: 'border-warning-border bg-warning-bg text-warning',
    rose: 'border-danger-border bg-danger-bg text-danger',
    sky: 'border-info-border bg-info-bg text-info',
    accent: 'border-transparent bg-accent text-accent-ink'
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-4 whitespace-nowrap ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

export function ErrorNotice({ error }: { error?: WireError | null }): JSX.Element | null {
  if (!error) return null
  return (
    <div
      role="alert"
      className="rounded-[12px] border border-danger-border bg-danger-bg px-3.5 py-2.5 text-[13px] text-danger"
    >
      {describeError(error)}
    </div>
  )
}

export function SuccessNotice({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div
      role="status"
      className="rounded-[12px] border border-success-border bg-success-bg px-3.5 py-2.5 text-[13px] text-success"
    >
      {children}
    </div>
  )
}

export function PageHeading({
  title,
  description
}: {
  title: string
  description?: string
}): JSX.Element {
  return (
    <header className="mb-5">
      <h2 className="text-[22px] leading-8 font-semibold tracking-tight text-ink">{title}</h2>
      {description ? <p className="mt-1 text-[13px] text-muted">{description}</p> : null}
    </header>
  )
}

export function EmptyState({ text }: { text: string }): JSX.Element {
  return (
    <div className="rounded-2xl border border-dashed border-hairline-strong bg-transparent px-5 py-10 text-center text-[13px] text-muted">
      {text}
    </div>
  )
}
