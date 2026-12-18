import type { HTMLAttributes, JSX, ReactNode } from 'react'

import { describeError } from '../../shared/errors'
import type { WireError } from '../../shared/ipc-types'

/* 设计系统基础样式（暖中性单色 + 无边框软面板 + 大留白，对齐桌面原生工作台气质）。 */
export const btnPrimary =
  'inline-flex h-10 items-center justify-center gap-2 rounded-full bg-accent px-5 text-[13.5px] font-medium text-accent-ink shadow-ds-control transition-colors outline-none hover:bg-accent-hover focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnSecondary =
  'inline-flex h-10 items-center justify-center gap-2 rounded-full border border-hairline bg-surface px-5 text-[13.5px] font-medium text-ink transition-colors outline-none hover:border-hairline-strong hover:bg-hover focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnGhost =
  'inline-flex h-9 items-center justify-center gap-2 rounded-full px-4 text-[13.5px] font-medium text-muted transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnDanger =
  'inline-flex h-10 items-center justify-center gap-2 rounded-full border border-danger-border bg-danger-bg px-5 text-[13.5px] font-medium text-danger transition-colors outline-none hover:bg-danger-bg focus-visible:ring-2 focus-visible:ring-danger-border disabled:cursor-not-allowed disabled:opacity-45'
export const inputCls =
  'w-full rounded-[14px] border border-transparent bg-panel px-4 py-3 text-[14px] text-ink transition-[border-color,box-shadow,background-color] outline-none placeholder:text-subtle-ink hover:border-hairline-strong focus:border-hairline-strong focus:bg-surface focus:ring-2 focus:ring-hairline disabled:cursor-not-allowed disabled:opacity-45'
export const fieldLabel = 'flex flex-col gap-2 text-[12.5px] font-semibold text-ink-2'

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

type CardPadding = 'none' | 'sm' | 'md' | 'lg'

const CARD_PADDING: Record<CardPadding, string> = {
  none: '',
  sm: 'p-5',
  md: 'p-6',
  lg: 'p-8'
}

export function Card({
  children,
  className = '',
  padding = 'md',
  ...rest
}: {
  children: ReactNode
  className?: string
  padding?: CardPadding
} & Omit<HTMLAttributes<HTMLElement>, 'children'>): JSX.Element {
  return (
    <section
      {...rest}
      className={`rounded-[24px] bg-surface shadow-ds-elevated ${CARD_PADDING[padding]} ${className}`}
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
    slate: 'bg-panel text-ink-2',
    emerald: 'bg-success-bg text-success',
    amber: 'bg-warning-bg text-warning',
    rose: 'bg-danger-bg text-danger',
    sky: 'bg-info-bg text-info',
    accent: 'bg-accent text-accent-ink'
  }
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-medium leading-none whitespace-nowrap ${tones[tone]}`}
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
      className="rounded-[16px] bg-danger-bg px-4 py-3 text-[13px] leading-relaxed text-danger"
    >
      {describeError(error)}
    </div>
  )
}

export function SuccessNotice({ children }: { children: ReactNode }): JSX.Element {
  return (
    <div
      role="status"
      className="rounded-[16px] bg-success-bg px-4 py-3 text-[13px] leading-relaxed text-success"
    >
      {children}
    </div>
  )
}

export function PageHeading({
  title,
  description,
  actions,
  className = ''
}: {
  title: string
  description?: string
  actions?: ReactNode
  className?: string
}): JSX.Element {
  return (
    <header className={`flex flex-wrap items-end justify-between gap-x-8 gap-y-4 ${className}`}>
      <div className="min-w-0 max-w-[720px]">
        <h2 className="text-[32px] leading-[38px] font-semibold tracking-[-0.04em] text-ink">
          {title}
        </h2>
        {description ? (
          <p className="mt-2.5 max-w-[640px] text-[14px] leading-relaxed text-muted">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div> : null}
    </header>
  )
}

export function EmptyState({
  text,
  hint,
  icon,
  action,
  className = ''
}: {
  text: string
  hint?: string
  icon?: ReactNode
  action?: ReactNode
  className?: string
}): JSX.Element {
  return (
    <div
      className={`flex flex-col items-center justify-center px-6 py-20 text-center ${className}`}
    >
      {icon ? (
        <span className="mb-6 inline-flex h-16 w-16 items-center justify-center rounded-[22px] bg-panel text-muted">
          {icon}
        </span>
      ) : null}
      <p className="text-[16px] font-medium tracking-tight text-ink">{text}</p>
      {hint ? (
        <p className="mt-2.5 max-w-[380px] text-[13px] leading-relaxed text-muted">{hint}</p>
      ) : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  )
}
