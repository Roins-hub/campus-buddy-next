import type { JSX } from 'react'

import type { ConnectorStatus, SchoolItem } from '../../../shared/ipc-types'
import { Badge, btnDanger, btnPrimary, capabilityLabels, Card } from '../ui'

interface BindingCardProps {
  school: SchoolItem
  status: ConnectorStatus | null
  busy: boolean
  onBind: (switchAccount?: boolean) => void
  onLogout: () => void
}

function formatTime(value?: string): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString('zh-CN', { hour12: false })
}

/** 校园绑定状态卡：未绑定时只给绑定引导，不展示任何占位/假数据。 */
export function BindingCard({
  school,
  status,
  busy,
  onBind,
  onLogout
}: BindingCardProps): JSX.Element {
  const bound = status?.bound === true
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-slate-100">校园账号绑定</h3>
          {bound ? (
            <Badge tone="emerald">已绑定</Badge>
          ) : (
            <Badge tone="amber">{status?.loginPending ? '等待本机登录页…' : '未绑定'}</Badge>
          )}
        </div>
        {bound ? (
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
              disabled={busy}
              onClick={() => onBind(true)}
            >
              换绑账号
            </button>
            <button
              type="button"
              className={`${btnDanger} px-3 py-1.5 text-xs`}
              disabled={busy}
              onClick={onLogout}
            >
              退出绑定
            </button>
          </div>
        ) : null}
      </div>

      {bound ? (
        <div className="grid gap-1 text-sm text-slate-300">
          <p>
            绑定账号：<span className="font-medium text-slate-100">{status?.maskedAccount}</span>
            {status?.lastCheckedAt ? (
              <span className="ml-3 text-xs text-slate-500">
                绑定时间：{formatTime(status.lastCheckedAt)}
              </span>
            ) : null}
          </p>
          <p className="text-xs text-slate-500">
            可用能力：{capabilityLabels(status?.capabilities ?? []).join('、') || '无'}
          </p>
        </div>
      ) : (
        <>
          <p className="text-sm text-slate-400">
            绑定 {school.name} 校园账号后，可查询校历、课表、成绩与考试安排。登录将在本机
            127.0.0.1 的一次性页面完成，密码不会出现在应用界面、日志或云端。
          </p>
          <p className="text-xs leading-relaxed text-slate-500">
            首次绑定前需先阅读并主动同意隐私摘要（采集什么、存在哪、给谁看、怎么删）；点击绑定后会先弹出隐私摘要确认，同意后自动继续绑定。
          </p>
          <div>
            <button
              type="button"
              className={btnPrimary}
              disabled={busy}
              onClick={() => onBind(false)}
            >
              {busy ? '等待在本机页面完成绑定…' : '绑定学校账号'}
            </button>
          </div>
        </>
      )}
    </Card>
  )
}
