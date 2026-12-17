import { useCallback, useEffect, useState, type JSX } from 'react'

import { describeError } from '../../../shared/errors'
import type { ConsentItem, PrivacyDeleteResult } from '../../../shared/ipc-types'
import {
  findConsent,
  formatDateTime,
  PRIVACY_DELETE_GRACE_DAYS,
  PRIVACY_PURPOSES,
  PRIVACY_SUMMARY_SECTIONS,
  PRIVACY_SUMMARY_VERSION
} from '../privacy-model'
import { Badge, btnDanger, btnPrimary, btnSecondary, Card, PageHeading } from '../ui'

interface PrivacyPageProps {
  onAccountDeleted: (receipt: PrivacyDeleteResult) => void
}

export function PrivacyPage({ onAccountDeleted }: PrivacyPageProps): JSX.Element {
  const api = window.campusBuddy
  const [consents, setConsents] = useState<ConsentItem[]>([])
  const [loadingConsents, setLoadingConsents] = useState(true)
  const [consentBusy, setConsentBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [exportBusy, setExportBusy] = useState(false)
  const [exportResult, setExportResult] = useState<{
    filePath?: string
    requestId?: string
    exportedAt?: string
  } | null>(null)

  const [deleteStage, setDeleteStage] = useState<'idle' | 'confirm' | 'deleting'>('idle')

  const loadConsents = useCallback(async (): Promise<void> => {
    setLoadingConsents(true)
    try {
      const result = await api.privacy.consents()
      if (result.ok) {
        setConsents(result.items)
      } else {
        setError(describeError(result.error))
      }
    } catch {
      setError('读取同意记录失败，请稍后重试')
    } finally {
      setLoadingConsents(false)
    }
  }, [api])

  useEffect(() => {
    void loadConsents()
  }, [loadConsents])

  const updateConsent = async (
    purpose: string,
    policyVersion: string,
    granted: boolean
  ): Promise<void> => {
    setConsentBusy(`${purpose}:${policyVersion}:${String(granted)}`)
    setError(null)
    setNotice(null)
    try {
      const result = await api.privacy.setConsent({ purpose, policyVersion, granted })
      if (!result.ok) {
        setError(describeError(result.error))
        return
      }
      setNotice(granted ? '已记录同意' : '已撤回该用途授权')
      await loadConsents()
    } catch {
      setError('保存同意记录失败，请稍后重试')
    } finally {
      setConsentBusy(null)
    }
  }

  const exportData = async (): Promise<void> => {
    setExportBusy(true)
    setError(null)
    setNotice(null)
    try {
      const result = await api.privacy.export()
      if (!result.ok) {
        setError(describeError(result.error))
        return
      }
      setExportResult({
        filePath: result.filePath,
        requestId: result.requestId,
        exportedAt: result.exportedAt
      })
      setNotice('数据导出完成，JSON 文件已保存到本机')
    } catch {
      setError('数据导出失败，请稍后重试')
    } finally {
      setExportBusy(false)
    }
  }

  const confirmDelete = async (): Promise<void> => {
    setDeleteStage('deleting')
    setError(null)
    setNotice(null)
    try {
      const result = await api.privacy.delete({ confirm: true })
      if (!result.ok) {
        setError(describeError(result.error))
        setDeleteStage('confirm')
        return
      }
      onAccountDeleted(result)
    } catch {
      setError('删除账号失败，请稍后重试')
      setDeleteStage('confirm')
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeading
        title="隐私中心"
        description="查看隐私摘要、管理用途同意，导出或删除你的数据。"
      />

      {notice ? (
        <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          {error}
        </div>
      ) : null}

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">隐私摘要</h3>
          <Badge tone="emerald">策略版本 {PRIVACY_SUMMARY_VERSION}</Badge>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {PRIVACY_SUMMARY_SECTIONS.map((section) => (
            <div
              key={section.title}
              className="rounded-xl border border-white/10 bg-slate-900/40 p-3"
            >
              <p className="text-sm font-medium text-slate-200">{section.title}</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-400">
                {section.points.map((point) => (
                  <li key={point}>{point}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">用途同意</h3>
          <span className="text-xs text-slate-500">
            {loadingConsents ? '正在读取同意记录…' : '按用途与策略版本记录，可随时授权或撤回'}
          </span>
        </div>
        <div className="flex flex-col gap-2">
          {PRIVACY_PURPOSES.map((definition) => {
            const consent = findConsent(
              consents,
              definition.purpose,
              definition.policyVersion
            )
            const granted = consent?.granted === true
            const busy =
              consentBusy === `${definition.purpose}:${definition.policyVersion}:true` ||
              consentBusy === `${definition.purpose}:${definition.policyVersion}:false`
            return (
              <div
                key={`${definition.purpose}@${definition.policyVersion}`}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-white/10 bg-slate-900/40 p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-100">{definition.title}</span>
                    {definition.required ? <Badge tone="amber">绑定前置</Badge> : null}
                    {granted ? (
                      <Badge tone="emerald">已同意</Badge>
                    ) : consent?.revokedAt ? (
                      <Badge tone="amber">已撤回</Badge>
                    ) : (
                      <Badge>未同意</Badge>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {definition.description}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    purpose={definition.purpose} · policyVersion={definition.policyVersion}
                    {consent?.grantedAt ? ` · 同意于 ${formatDateTime(consent.grantedAt)}` : ''}
                    {consent?.revokedAt ? ` · 撤回于 ${formatDateTime(consent.revokedAt)}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {granted ? (
                    <button
                      type="button"
                      className={btnSecondary}
                      disabled={busy}
                      onClick={() =>
                        void updateConsent(
                          definition.purpose,
                          definition.policyVersion,
                          false
                        )
                      }
                    >
                      {busy ? '保存中…' : '撤回'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={btnPrimary}
                      disabled={busy}
                      onClick={() =>
                        void updateConsent(definition.purpose, definition.policyVersion, true)
                      }
                    >
                      {busy ? '保存中…' : '同意'}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">数据导出</h3>
          <button
            type="button"
            className={btnPrimary}
            disabled={exportBusy}
            onClick={() => void exportData()}
          >
            {exportBusy ? '正在生成导出文件…' : '导出我的数据（JSON）'}
          </button>
        </div>
        <p className="text-sm leading-relaxed text-slate-400">
          一键生成包含账号摘要、设备、同意记录、绑定、本人发布的帖子、本人提交的报名申请、通知与举报的
          JSON 文件并保存到本机；不包含密码、令牌、哈希、设备公钥或他人信息。导出包 24 小时内有效。
        </p>
        {exportResult ? (
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">
            <p>已保存到：{exportResult.filePath ?? '—'}</p>
            <p className="mt-1 text-xs text-emerald-300/80">
              工单号：{exportResult.requestId ?? '—'} · 生成时间：
              {formatDateTime(exportResult.exportedAt)}
            </p>
          </div>
        ) : null}
      </Card>

      <Card className="flex flex-col gap-3 border-rose-400/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-rose-200">删除账号与数据</h3>
          {deleteStage === 'idle' ? (
            <button
              type="button"
              className={btnDanger}
              onClick={() => {
                setError(null)
                setNotice(null)
                setDeleteStage('confirm')
              }}
            >
              删除我的账号与数据
            </button>
          ) : null}
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-slate-400">
          <li>立即清除本机凭据、校园绑定会话、助手记录、课表缓存与本地设置。</li>
          <li>
            云端立即撤销全部会话与设备、清空邮箱与学院、昵称改为「已注销用户」、删除个人申请/通知/举报/资料；待审或驳回帖删除，已发布帖关闭并清空联系方式。
          </li>
          <li>
            记录删除工单与计划硬删时间（{PRIVACY_DELETE_GRACE_DAYS} 天后由云端清理任务硬删残留）；删除后原账号不可登录。
          </li>
        </ul>
        {deleteStage !== 'idle' ? (
          <div className="flex flex-col gap-3 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3">
            <p className="text-sm text-rose-200">
              删除后不可恢复：确认立即删除当前账号与数据吗？
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnDanger}
                disabled={deleteStage === 'deleting'}
                onClick={() => void confirmDelete()}
              >
                {deleteStage === 'deleting' ? '正在删除并清理本机数据…' : '确认删除（不可恢复）'}
              </button>
              <button
                type="button"
                className={btnSecondary}
                disabled={deleteStage === 'deleting'}
                onClick={() => setDeleteStage('idle')}
              >
                取消
              </button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  )
}
