import type { JSX, ReactNode } from 'react'

import { describeError } from '../../shared/errors'
import type { WireError } from '../../shared/ipc-types'

export const btnPrimary =
  'inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50'
export const btnSecondary =
  'inline-flex items-center justify-center rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50'
export const btnDanger =
  'inline-flex items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50'
export const inputCls =
  'w-full rounded-lg border border-white/10 bg-slate-900/70 px-3 py-2 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-emerald-400/60'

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
  className = ''
}: {
  children: ReactNode
  className?: string
}): JSX.Element {
  return (
    <section className={`rounded-2xl border border-white/10 bg-white/[0.04] p-5 ${className}`}>
      {children}
    </section>
  )
}

export function Badge({
  children,
  tone = 'slate'
}: {
  children: ReactNode
  tone?: 'slate' | 'emerald' | 'amber' | 'rose' | 'sky'
}): JSX.Element {
  const tones: Record<string, string> = {
    slate: 'bg-slate-500/15 text-slate-300 border-slate-400/20',
    emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30',
    amber: 'bg-amber-500/15 text-amber-200 border-amber-400/30',
    rose: 'bg-rose-500/15 text-rose-200 border-rose-400/30',
    sky: 'bg-sky-500/15 text-sky-200 border-sky-400/30'
  }
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs ${tones[tone]}`}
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
      className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
    >
      {describeError(error)}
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
      <h2 className="text-xl font-semibold text-slate-50">{title}</h2>
      {description ? <p className="mt-1 text-sm text-slate-400">{description}</p> : null}
    </header>
  )
}

export function EmptyState({ text }: { text: string }): JSX.Element {
  return (
    <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-slate-400">
      {text}
    </div>
  )
}
