import { useState, type ChangeEvent, type JSX } from 'react'

import type { SchoolItem, WireError } from '../../../shared/ipc-types'
import { Select } from '../components/Select'
import { Badge, btnDanger, btnPrimary, btnSecondary, Card, ErrorNotice, inputCls, PageHeading } from '../ui'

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
        description="无需对接学校系统：导入 ICS/CSV 课表后可在本机离线查看今日与周课表，并标注数据来源。"
      />

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-slate-300">
            <span className="text-[12px] font-semibold text-ink-2">格式</span>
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
          <label className="text-sm text-slate-300">
            开学日期（可选，用于计算教学周）
            <input
              type="date"
              className={`${inputCls} ml-2 w-44`}
              value={termStartDate}
              onChange={(event) => setTermStartDate(event.target.value)}
            />
          </label>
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

        <textarea
          className={`${inputCls} min-h-48 font-mono text-xs leading-relaxed`}
          value={content}
          placeholder={format === 'ics' ? ICS_SAMPLE : CSV_SAMPLE}
          onChange={(event) => setContent(event.target.value)}
        />

        <p className="text-xs leading-relaxed text-slate-500">
          CSV 表头支持：课程/星期/节次/周次/地点/教师（星期支持 1-7 或 周一…周日；周次支持
          1-16、1-8,10-16、1-16单/双）。ICS 按日程开始日期换算教学周；未填写开学日期时沿用「
          {school.name}」校历锚点。导入内容仅保存在本机，并按学校隔离。
        </p>

        {error ? <ErrorNotice error={error} /> : null}
        {notice ? (
          <p className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
            {notice}
          </p>
        ) : null}
        {result ? (
          <div className="rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-slate-300">
            已导入 <span className="text-emerald-300">{result.imported}</span> 条，跳过{' '}
            {result.skipped} 条
            {result.warnings.length > 0 ? (
              <ul className="mt-2 list-disc pl-5 text-xs text-amber-200">
                {result.warnings.map((warning, index) => (
                  <li key={`${warning}-${index}`}>{warning}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => void submit()}>
            {busy ? '导入中…' : '开始导入'}
          </button>
          <button type="button" className={btnSecondary} onClick={() => setContent('')}>
            清空输入
          </button>
          <button type="button" className={btnDanger} onClick={() => void clear()}>
            清空已导入课表
          </button>
        </div>
      </Card>
    </div>
  )
}
