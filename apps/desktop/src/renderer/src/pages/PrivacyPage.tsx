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
        eyebrow="PRIVACY CENTER"
        description="查看隐私摘要、管理用途同意，导出或删除你的数据。"
      />

      {notice ? (
        <div className="ds-toast-in rounded-[14px] border border-success-border bg-success-bg px-4 py-2.5 text-[13px] text-success">
          {notice}
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="rounded-[14px] border border-danger-border bg-danger-bg px-4 py-2.5 text-[13px] text-danger"
        >
          {error}
        </div>
      ) : null}

      <div className="grid gap-4 min-[1100px]:grid-cols-[minmax(0,1fr)_312px] min-[1100px]:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-ink">隐私摘要</h3>
                <p className="mt-1 text-[12.5px] text-muted">
                  采集什么、存在哪、给谁看、怎么删，都在这里说明。
                </p>
              </div>
              <Badge tone="emerald">策略版本 {PRIVACY_SUMMARY_VERSION}</Badge>
            </div>
            <div className="grid gap-2.5 md:grid-cols-2">
              {PRIVACY_SUMMARY_SECTIONS.map((section, index) => (
                <div
                  key={section.title}
                  className="rounded-[16px] border border-hairline bg-panel p-4"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-accent text-[10.5px] font-semibold tabular-nums text-accent-ink">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <p className="text-[13.5px] font-semibold text-ink">{section.title}</p>
                  </div>
                  <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-muted">
                    {section.points.map((point) => (
                      <li key={point}>{point}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Card>

          <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[17px] font-semibold tracking-tight text-ink">用途同意</h3>
                <p className="mt-1 text-[12.5px] text-muted">
                  按用途与策略版本记录，可随时授权或撤回。
                </p>
              </div>
              <span className="text-[11.5px] text-subtle-ink">
                {loadingConsents ? '正在读取同意记录…' : `共 ${PRIVACY_PURPOSES.length} 项用途`}
              </span>
            </div>
            <div className="flex flex-col gap-2.5">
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
                    className="flex flex-wrap items-start justify-between gap-3 rounded-[16px] border border-hairline bg-panel p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13.5px] font-semibold text-ink">
                          {definition.title}
                        </span>
                        {definition.required ? <Badge tone="amber">绑定前置</Badge> : null}
                        {granted ? (
                          <Badge tone="emerald">已同意</Badge>
                        ) : consent?.revokedAt ? (
                          <Badge tone="amber">已撤回</Badge>
                        ) : (
                          <Badge>未同意</Badge>
                        )}
                      </div>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">
                        {definition.description}
                      </p>
                      <p className="mt-1.5 break-all text-[11px] leading-relaxed text-subtle-ink">
                        purpose={definition.purpose} · policyVersion={definition.policyVersion}
                        {consent?.grantedAt ? ` · 同意于 ${formatDateTime(consent.grantedAt)}` : ''}
                        {consent?.revokedAt ? ` · 撤回于 ${formatDateTime(consent.revokedAt)}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {granted ? (
                        <button
                          type="button"
                          className={`${btnSecondary} h-8 px-3.5 text-[12px]`}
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
                          className={`${btnPrimary} h-8 px-3.5 text-[12px]`}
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
        </div>

        <aside className="flex min-w-0 flex-col gap-4 min-[1100px]:sticky min-[1100px]:top-0">
          <Card className="flex flex-col gap-3">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[13px] border border-hairline bg-panel font-mono text-[11px] font-semibold text-ink-2">
                {'{ }'}
              </span>
              <div>
                <h3 className="text-[16px] font-semibold tracking-tight text-ink">数据导出</h3>
                <p className="mt-1 text-[12px] text-muted">JSON 导出包 24 小时内有效</p>
              </div>
            </div>
            <p className="text-[12px] leading-relaxed text-muted">
              一键生成包含账号摘要、设备、同意记录、绑定、本人发布的帖子、本人提交的报名申请、通知与举报的
              JSON 文件并保存到本机；不包含密码、令牌、哈希、设备公钥或他人信息。导出包 24 小时内有效。
            </p>
            <button
              type="button"
              className={`${btnPrimary} w-full`}
              disabled={exportBusy}
              onClick={() => void exportData()}
            >
              {exportBusy ? '正在生成导出文件…' : '导出我的数据（JSON）'}
            </button>
            {exportResult ? (
              <div className="rounded-[14px] border border-success-border bg-success-bg p-3 text-[12px] leading-relaxed text-success">
                <p className="break-all">已保存到：{exportResult.filePath ?? '—'}</p>
                <p className="mt-1 break-all text-success/80">
                  工单号：{exportResult.requestId ?? '—'} · 生成时间：
                  {formatDateTime(exportResult.exportedAt)}
                </p>
              </div>
            ) : null}
          </Card>

          <section className="flex flex-col gap-3 rounded-[20px] border border-danger-border bg-surface p-5 shadow-ds-elevated">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-[16px] font-semibold tracking-tight text-danger">删除账号与数据</h3>
              {deleteStage === 'idle' ? (
                <button
                  type="button"
                  className={`${btnDanger} h-8 px-3 text-[12px]`}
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
            <ul className="list-disc space-y-1.5 pl-5 text-[12px] leading-relaxed text-muted">
              <li>立即清除本机凭据、校园绑定会话、助手记录、课表缓存与本地设置。</li>
              <li>
                云端立即撤销全部会话与设备、清空邮箱与学院、昵称改为「已注销用户」、删除个人申请/通知/举报/资料；待审或驳回帖删除，已发布帖关闭并清空联系方式。
              </li>
              <li>
                记录删除工单与计划硬删时间（{PRIVACY_DELETE_GRACE_DAYS}{' '}
                天后由云端清理任务硬删残留）；删除后原账号不可登录。
              </li>
            </ul>
            {deleteStage !== 'idle' ? (
              <div className="flex flex-col gap-3 rounded-[14px] border border-danger-border bg-danger-bg p-3.5">
                <p className="text-[12.5px] leading-relaxed font-medium text-danger">
                  删除后不可恢复：确认立即删除当前账号与数据吗？
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={`${btnDanger} h-8 px-3 text-[12px]`}
                    disabled={deleteStage === 'deleting'}
                    onClick={() => void confirmDelete()}
                  >
                    {deleteStage === 'deleting' ? '正在删除并清理本机数据…' : '确认删除（不可恢复）'}
                  </button>
                  <button
                    type="button"
                    className={`${btnSecondary} h-8 px-3 text-[12px]`}
                    disabled={deleteStage === 'deleting'}
                    onClick={() => setDeleteStage('idle')}
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  )
}
