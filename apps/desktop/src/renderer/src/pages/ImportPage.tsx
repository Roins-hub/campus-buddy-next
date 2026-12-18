import { useState, type ChangeEvent, type JSX } from 'react'

import type { SchoolItem, WireError } from '../../../shared/ipc-types'
import { Select } from '../components/Select'
import {
  Badge,
  btnDanger,
  btnPrimary,
  btnSecondary,
  Card,
  ErrorNotice,
  inputCls,
  PageHeading
} from '../ui'

interface ImportPageProps {
  school: SchoolItem
  onImported: () => void
}

const ICS_SAMPLE = `BEGIN:VCALENDAR
BEGIN:VEVENT
SUMMARY:高等数学
DTSTART:20261214T080000
DTEND:20261214T094000
LOCATION:A101
END:VEVENT
END:VCALENDAR`

const CSV_SAMPLE = `课程,星期,节次,周次,地点,教师
高等数学,1,1-2,1-16,A101,张老师
大学英语,2,3-4,1-16双,B203,李老师`

const CSV_FIELDS = ['课程', '星期', '节次', '周次', '地点', '教师']

/** 手工导入课表（ICS / CSV）：无需对接学校系统，本地解析并按学校隔离存储。 */
export function ImportPage({ school, onImported }: ImportPageProps): JSX.Element {
  const api = window.campusBuddy
  const [format, setFormat] = useState<'ics' | 'csv'>('csv')
  const [content, setContent] = useState('')
  const [termStartDate, setTermStartDate] = useState('')
  const [fileName, setFileName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<WireError | null>(null)
  const [result, setResult] = useState<{
    imported: number
    skipped: number
    warnings: string[]
  } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const handleFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    if (!file) return
    setFileName(file.name)
    setError(null)
    try {
      const text = await file.text()
      setContent(text)
      const lower = file.name.toLowerCase()
      if (lower.endsWith('.ics')) setFormat('ics')
      else if (lower.endsWith('.csv')) setFormat('csv')
    } catch {
      setError({ kind: 'BAD_REQUEST', message: '读取文件失败，请重试', retryable: false })
    }
  }

  const submit = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    setResult(null)
    if (!content.trim()) {
      setError({ kind: 'BAD_REQUEST', message: '请粘贴课表内容或选择文件', retryable: false })
      return
    }
    setBusy(true)
    try {
      const response = await api.timetable.import({
        format,
        content,
        termStartDate: termStartDate.trim() || undefined
      })
      if (response.ok) {
        setResult({
          imported: response.imported ?? 0,
          skipped: response.skipped ?? 0,
          warnings: response.warnings ?? []
        })
        setNotice('导入完成，已保存到本机当前学校的课表')
        onImported()
      } else {
        setError(response.error ?? { kind: 'INTERNAL', message: '导入失败', retryable: true })
      }
    } catch {
      setError({ kind: 'INTERNAL', message: '导入失败，请稍后重试', retryable: true })
    } finally {
      setBusy(false)
    }
  }

  const clear = async (): Promise<void> => {
    setError(null)
    setNotice(null)
    setResult(null)
    try {
      await api.timetable.clear()
      setNotice('已清空当前学校的手工导入课表')
      onImported()
    } catch {
      setError({ kind: 'INTERNAL', message: '清空失败，请稍后重试', retryable: true })
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeading
        title="导入课表"
        eyebrow="TIMETABLE IMPORT"
        description="无需对接学校系统：导入 ICS/CSV 课表后可在本机离线查看今日与周课表，并标注数据来源。"
      />

      <div className="grid gap-4 min-[1100px]:grid-cols-[minmax(0,1fr)_300px] min-[1100px]:items-start">
        <Card padding="none" className="min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-3 border-b border-hairline px-5 py-4">
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] font-semibold text-ink-2">格式</span>
              <Select
                ariaLabel="导入格式"
                triggerClassName="w-28"
                value={format}
                options={[
                  { value: 'csv', label: 'CSV' },
                  { value: 'ics', label: 'ICS' }
                ]}
                onChange={(value) => setFormat(value as 'ics' | 'csv')}
              />
            </div>
            <label className="flex flex-col gap-1.5 text-[11px] font-semibold text-ink-2">
              开学日期（可选，用于计算教学周）
              <input
                type="date"
                className={`${inputCls} w-44`}
                value={termStartDate}
                onChange={(event) => setTermStartDate(event.target.value)}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <label className={`${btnSecondary} cursor-pointer`}>
                选择文件
                <input
                  type="file"
                  accept=".ics,.csv,.txt,text/calendar,text/csv,text/plain"
                  className="hidden"
                  onChange={(event) => void handleFile(event)}
                />
              </label>
              {fileName ? <Badge>{fileName}</Badge> : null}
            </div>
          </div>

          <div className="px-5 pt-4">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="import-content"
                className="text-[11px] font-semibold text-ink-2"
              >
                课表内容
              </label>
              <span className="text-[11px] text-subtle-ink">支持直接粘贴或从文件读取</span>
            </div>
            <textarea
              id="import-content"
              className={`${inputCls} mt-2 min-h-[300px] resize-y bg-panel font-mono text-[12.5px] leading-6`}
              value={content}
              placeholder={format === 'ics' ? ICS_SAMPLE : CSV_SAMPLE}
              onChange={(event) => setContent(event.target.value)}
            />
          </div>

          {error || notice || result ? (
            <div className="flex flex-col gap-2.5 px-5 pt-4">
              {error ? <ErrorNotice error={error} /> : null}
              {notice ? (
                <div className="rounded-[14px] border border-success-border bg-success-bg px-4 py-2.5 text-[13px] text-success">
                  {notice}
                </div>
              ) : null}
              {result ? (
                <div className="rounded-[14px] border border-hairline bg-panel px-4 py-3 text-[13px] text-ink-2">
                  已导入 <span className="font-semibold text-success">{result.imported}</span> 条，跳过{' '}
                  {result.skipped} 条
                  {result.warnings.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-warning">
                      {result.warnings.map((warning, index) => (
                        <li key={`${warning}-${index}`}>{warning}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-hairline bg-panel/60 px-5 py-4">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={btnPrimary}
                disabled={busy}
                onClick={() => void submit()}
              >
                {busy ? '导入中…' : '开始导入'}
              </button>
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setContent('')}
              >
                清空输入
              </button>
            </div>
            <button type="button" className={btnDanger} onClick={() => void clear()}>
              清空已导入课表
            </button>
          </div>
        </Card>

        <aside className="flex min-w-0 flex-col gap-3 min-[1100px]:sticky min-[1100px]:top-0">
          <Card className="flex flex-col gap-3">
            <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
              格式说明
            </p>
            <p className="text-[12.5px] leading-relaxed text-muted">
              CSV 表头支持：课程/星期/节次/周次/地点/教师（星期支持 1-7 或 周一…周日；周次支持
              1-16、1-8,10-16、1-16单/双）。ICS 按日程开始日期换算教学周；未填写开学日期时沿用「
              {school.name}」校历锚点。导入内容仅保存在本机，并按学校隔离。
            </p>
            <div className="flex flex-wrap gap-1.5 border-t border-hairline pt-3">
              {CSV_FIELDS.map((field) => (
                <span
                  key={field}
                  className="rounded-full border border-hairline bg-panel px-2.5 py-0.5 text-[11px] font-medium text-ink-2"
                >
                  {field}
                </span>
              ))}
            </div>
          </Card>

          <Card padding="none" className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-hairline px-4 py-3">
              <p className="text-[10.5px] font-semibold tracking-[0.16em] text-subtle-ink uppercase">
                {format === 'ics' ? 'ICS 示例' : 'CSV 示例'}
              </p>
              <span className="text-[10.5px] text-subtle-ink">可直接粘贴</span>
            </div>
            <pre className="ds-hero m-3 overflow-x-auto rounded-[14px] p-3.5 font-mono text-[11px] leading-5 whitespace-pre-wrap">
              <code className="block whitespace-pre-wrap font-mono">
                {format === 'ics' ? ICS_SAMPLE : CSV_SAMPLE}
              </code>
            </pre>
            <p className="px-4 pb-4 text-[11.5px] leading-relaxed text-muted">
              导入仅影响当前学校的手工课表，不会修改校园系统或云端数据。
            </p>
          </Card>
        </aside>
      </div>
    </div>
  )
}
