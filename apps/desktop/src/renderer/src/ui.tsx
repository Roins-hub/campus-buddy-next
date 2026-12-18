import type { HTMLAttributes, JSX, ReactNode } from 'react'

import { describeError } from '../../shared/errors'
import type { WireError } from '../../shared/ipc-types'

/* 设计系统基础样式（对齐原项目暖中性风格：胶囊按钮 / 12px 控件圆角 / 20px 面板圆角 / 柔和投影）。 */
export const btnPrimary =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-accent px-4 text-[13px] font-medium text-accent-ink shadow-ds-control transition-colors outline-none hover:bg-accent-hover focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnSecondary =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-hairline bg-surface px-4 text-[13px] font-medium text-ink transition-colors outline-none hover:border-hairline-strong hover:bg-hover focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnGhost =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-muted transition-colors outline-none hover:bg-hover hover:text-ink focus-visible:ring-2 focus-visible:ring-hairline-strong disabled:cursor-not-allowed disabled:opacity-45'
export const btnDanger =
  'inline-flex h-9 items-center justify-center gap-1.5 rounded-full border border-danger-border bg-danger-bg px-4 text-[13px] font-medium text-danger transition-colors outline-none hover:bg-danger-bg focus-visible:ring-2 focus-visible:ring-danger-border disabled:cursor-not-allowed disabled:opacity-45'
export const inputCls =
  'w-full rounded-[12px] border border-hairline bg-surface px-3.5 py-2.5 text-[13px] text-ink shadow-xs transition-[border-color,box-shadow,background-color] outline-none placeholder:text-subtle-ink hover:border-hairline-strong focus:border-hairline-strong focus:ring-2 focus:ring-hairline disabled:cursor-not-allowed disabled:opacity-45'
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

type CardPadding = 'none' | 'sm' | 'md' | 'lg'

const CARD_PADDING: Record<CardPadding, string> = {
  none: '',
  sm: 'p-4',
  md: 'p-5',
  lg: 'p-6'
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
      className={`rounded-[20px] border border-hairline bg-surface shadow-ds-elevated ${CARD_PADDING[padding]} ${className}`}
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
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold leading-4 whitespace-nowrap ${tones[tone]}`}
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
  description,
  eyebrow,
  actions,
  className = ''
}: {
  title: string
  description?: string
  eyebrow?: string
  actions?: ReactNode
  className?: string
}): JSX.Element {
  return (
    <header className={`flex flex-wrap items-end justify-between gap-x-6 gap-y-3 ${className}`}>
      <div className="min-w-0 max-w-[780px]">
        {eyebrow ? (
          <p className="mb-1.5 text-[10.5px] font-semibold tracking-[0.18em] text-muted uppercase">
            {eyebrow}
          </p>
        ) : null}
        <h2 className="text-[28px] leading-[34px] font-semibold tracking-[-0.035em] text-ink">
          {title}
        </h2>
        {description ? (
          <p className="mt-1.5 max-w-[720px] text-[13px] leading-relaxed text-muted">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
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
      className={`flex flex-col items-center justify-center rounded-[20px] border border-dashed border-hairline-strong bg-panel/60 px-6 py-10 text-center ${className}`}
    >
      {icon ? (
        <span className="mb-3.5 inline-flex h-11 w-11 items-center justify-center rounded-[14px] border border-hairline bg-surface text-muted shadow-ds-elevated">
          {icon}
        </span>
      ) : null}
      <p className="text-[14px] font-medium text-ink-2">{text}</p>
      {hint ? (
        <p className="mt-1.5 max-w-md text-[12.5px] leading-relaxed text-muted">{hint}</p>
      ) : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  )
}
