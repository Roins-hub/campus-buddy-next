import type { JSX } from 'react'

import type { ConnectorStatus, SchoolItem } from '../../../shared/ipc-types'
import { NavIcon } from '../components/Icons'
import { Badge, btnDanger, btnPrimary, btnSecondary, capabilityLabels, Card } from '../ui'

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
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[10px] border border-hairline bg-panel text-ink-2">
            <NavIcon name="privacy" className="h-4 w-4" />
          </span>
          <h3 className="text-[15px] font-semibold tracking-tight text-ink">校园账号绑定</h3>
        </div>
        {bound ? (
          <Badge tone="emerald">已绑定</Badge>
        ) : (
          <Badge tone="amber">{status?.loginPending ? '等待本机登录页…' : '未绑定'}</Badge>
        )}
      </div>

      {bound ? (
        <>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="rounded-[14px] border border-hairline bg-panel p-3">
              <p className="text-[10.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                绑定账号
              </p>
              <p className="mt-1 text-[14px] font-semibold text-ink">{status?.maskedAccount}</p>
            </div>
            <div className="rounded-[14px] border border-hairline bg-panel p-3">
              <p className="text-[10.5px] font-semibold tracking-[0.12em] text-subtle-ink uppercase">
                最近校验
              </p>
              <p className="mt-1 truncate text-[12.5px] font-medium text-ink-2">
                {status?.lastCheckedAt ? formatTime(status.lastCheckedAt) : '刚刚'}
              </p>
            </div>
          </div>
          <div>
            <p className="text-[11px] font-medium text-muted">可用能力</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {capabilityLabels(status?.capabilities ?? []).length > 0 ? (
                capabilityLabels(status?.capabilities ?? []).map((label) => (
                  <span
                    key={label}
                    className="rounded-full border border-hairline bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink-2"
                  >
                    {label}
                  </span>
                ))
              ) : (
                <span className="text-[12px] text-muted">无</span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-hairline pt-3">
            <button
              type="button"
              className={`${btnSecondary} h-8 px-3 text-[12px]`}
              disabled={busy}
              onClick={() => onBind(true)}
            >
              换绑账号
            </button>
            <button
              type="button"
              className={`${btnDanger} h-8 px-3 text-[12px]`}
              disabled={busy}
              onClick={onLogout}
            >
              退出绑定
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-[13px] leading-relaxed text-ink-2">
            绑定 {school.name} 校园账号后，可查询校历、课表、成绩与考试安排。登录将在本机
            127.0.0.1 的一次性页面完成，密码不会出现在应用界面、日志或云端。
          </p>
          <div className="rounded-[14px] border border-hairline bg-panel p-3.5">
            <p className="text-[11.5px] font-semibold text-ink-2">绑定前隐私说明</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              首次绑定前需先阅读并主动同意隐私摘要（采集什么、存在哪、给谁看、怎么删）；点击绑定后会先弹出隐私摘要确认，同意后自动继续绑定。
            </p>
          </div>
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
