import { useState, type JSX } from 'react'

import type {
  CommunityPost,
  CommunityPostType,
  ContactPolicy,
  SchoolItem,
  WireError
} from '../../../../shared/ipc-types'
import {
  COMMUNITY_TYPES,
  COMMUNITY_TYPE_LABELS,
  CONTACT_POLICY_LABELS,
  defaultStartsAtInput,
  isoToLocalInput,
  parseTags,
  toIsoFromLocalInput,
  validatePostForm,
  type CommunityPostFormValues
} from '../../community-model'
import { btnPrimary, btnSecondary, Card, ErrorNotice, inputCls } from '../../ui'

interface PostFormProps {
  school: SchoolItem
  editing?: CommunityPost | null
  onCancel: () => void
  onSaved: (post: CommunityPost, mode: 'create' | 'edit') => void
}

const labelCls = 'mb-1 block text-xs text-slate-400'

function initialValues(editing?: CommunityPost | null): CommunityPostFormValues {
  if (!editing) {
    return {
      type: 'study',
      title: '',
      body: '',
      tags: '',
      startsAt: defaultStartsAtInput(),
      location: '',
      campusId: '',
      capacity: '3',
      contact: '',
      contactPolicy: 'on_accept'
    }
  }
  return {
    type: editing.type,
    title: editing.title,
    body: editing.body,
    tags: editing.tags.join('，'),
    startsAt: isoToLocalInput(editing.startsAt),
    location: editing.location,
    campusId: editing.campusId ?? '',
    capacity: String(editing.capacity),
    contact: editing.contact ?? '',
    contactPolicy: editing.contactPolicy
  }
}

/** 发布 / 修改重提搭子帖表单（06-A1：必填项缺失时不可提交）。 */
export function PostForm({ school, editing, onCancel, onSaved }: PostFormProps): JSX.Element {
  const [values, setValues] = useState<CommunityPostFormValues>(() => initialValues(editing))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<WireError | null>(null)
  const [busy, setBusy] = useState(false)
  const isEdit = Boolean(editing)

  const update = <K extends keyof CommunityPostFormValues>(
    key: K,
    value: CommunityPostFormValues[K]
  ): void => {
    setValues((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) => {
      if (!previous[key]) return previous
      const next = { ...previous }
      delete next[key]
      return next
    })
  }

  const fieldError = (key: string): JSX.Element | null =>
    errors[key] ? <p className="mt-1 text-xs text-rose-300">{errors[key]}</p> : null

  const submit = async (): Promise<void> => {
    const validation = validatePostForm(values)
    if (Object.keys(validation).length > 0) {
      setErrors(validation)
      setError({ kind: 'BAD_REQUEST', message: '请先修正表单中的必填项错误', retryable: false })
      return
    }
    setBusy(true)
    setError(null)
    try {
      const startsAt = toIsoFromLocalInput(values.startsAt) as string
      const tags = parseTags(values.tags)
      const campusId = values.campusId.trim()
      const response = editing
        ? await window.campusBuddy.community.update({
            id: editing.id,
            type: values.type,
            title: values.title.trim(),
            body: values.body.trim(),
            tags,
            startsAt,
            location: values.location.trim(),
            campusId,
            capacity: Number(values.capacity),
            contact: values.contact.trim(),
            contactPolicy: values.contactPolicy
          })
        : await window.campusBuddy.community.create({
            type: values.type,
            title: values.title.trim(),
            body: values.body.trim(),
            tags: tags.length > 0 ? tags : undefined,
            startsAt,
            location: values.location.trim(),
            campusId: campusId || undefined,
            capacity: Number(values.capacity),
            contact: values.contact.trim(),
            contactPolicy: values.contactPolicy
          })
      if (response.ok && response.post) {
        onSaved(response.post, editing ? 'edit' : 'create')
      } else {
        setError(response.error ?? { kind: 'INTERNAL', message: '保存失败，请稍后重试', retryable: true })
      }
    } catch {
      setError({ kind: 'INTERNAL', message: '保存失败，请稍后重试', retryable: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-100">
            {isEdit ? '修改帖子并重新提交' : '发布搭子帖'}
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            当前学校：{school.name}。默认先审后发，审核通过前仅你本人可见；若学校开启先发后审，
            机审打码后会立即发布并进入人工复核。联系方式不会出现在正文中，默认仅报名通过后向双方可见。
          </p>
        </div>
        <button type="button" className={btnSecondary} onClick={onCancel}>
          返回
        </button>
      </div>

      {error ? (
        <div className="mb-3">
          <ErrorNotice error={error} />
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label className={labelCls} htmlFor="post-type">
            类型 *
          </label>
          <select
            id="post-type"
            className={inputCls}
            value={values.type}
            onChange={(event) => update('type', event.target.value as CommunityPostType)}
          >
            {COMMUNITY_TYPES.map((type) => (
              <option key={type} value={type}>
                {COMMUNITY_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="post-starts">
            活动时间 *
          </label>
          <input
            id="post-starts"
            type="datetime-local"
            className={inputCls}
            value={values.startsAt}
            onChange={(event) => update('startsAt', event.target.value)}
          />
          {fieldError('startsAt')}
        </div>
        <div className="md:col-span-2">
          <label className={labelCls} htmlFor="post-title">
            标题 *（2～60 字）
          </label>
          <input
            id="post-title"
            className={inputCls}
            maxLength={60}
            placeholder="例如：周五晚图书馆高数复习搭子"
            value={values.title}
            onChange={(event) => update('title', event.target.value)}
          />
          {fieldError('title')}
        </div>
        <div className="md:col-span-2">
          <label className={labelCls} htmlFor="post-body">
            说明 *（4～1000 字，请勿在正文写手机号/学号/身份证号，系统会自动打码）
          </label>
          <textarea
            id="post-body"
            className={`${inputCls} min-h-28`}
            maxLength={1000}
            placeholder="说明活动内容、集合方式、对搭子的期待等"
            value={values.body}
            onChange={(event) => update('body', event.target.value)}
          />
          {fieldError('body')}
        </div>
        <div>
          <label className={labelCls} htmlFor="post-location">
            地点或校区 *
          </label>
          <input
            id="post-location"
            className={inputCls}
            maxLength={80}
            placeholder="例如：主校区图书馆 3 楼"
            value={values.location}
            onChange={(event) => update('location', event.target.value)}
          />
          {fieldError('location')}
        </div>
        <div>
          <label className={labelCls} htmlFor="post-campus">
            校区（可选，用于筛选）
          </label>
          <select
            id="post-campus"
            className={inputCls}
            value={values.campusId}
            onChange={(event) => update('campusId', event.target.value)}
          >
            <option value="">不指定校区</option>
            {school.campuses.map((campus) => (
              <option key={campus.id} value={campus.id}>
                {campus.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls} htmlFor="post-capacity">
            人数上限 *
          </label>
          <input
            id="post-capacity"
            type="number"
            min={1}
            max={100}
            className={inputCls}
            value={values.capacity}
            onChange={(event) => update('capacity', event.target.value)}
          />
          {fieldError('capacity')}
        </div>
        <div>
          <label className={labelCls} htmlFor="post-tags">
            标签（可选，最多 5 个，逗号或空格分隔）
          </label>
          <input
            id="post-tags"
            className={inputCls}
            placeholder="例如：高数，复习"
            value={values.tags}
            onChange={(event) => update('tags', event.target.value)}
          />
          {fieldError('tags')}
        </div>
        <div>
          <label className={labelCls} htmlFor="post-contact">
            联系方式 *（不展示在正文）
          </label>
          <input
            id="post-contact"
            className={inputCls}
            maxLength={80}
            placeholder="例如：13800138000 或 微信号 wx123456"
            value={values.contact}
            onChange={(event) => update('contact', event.target.value)}
          />
          {fieldError('contact')}
        </div>
        <div>
          <label className={labelCls} htmlFor="post-policy">
            联系方式可见性 *
          </label>
          <select
            id="post-policy"
            className={inputCls}
            value={values.contactPolicy}
            onChange={(event) => update('contactPolicy', event.target.value as ContactPolicy)}
          >
            <option value="on_accept">{CONTACT_POLICY_LABELS.on_accept}</option>
            <option value="public">{CONTACT_POLICY_LABELS.public}</option>
          </select>
          <p className="mt-1 text-xs text-slate-500">
            发布后仍可随时在帖子详情改回「仅报名通过后可见」。
          </p>
        </div>
      </div>

      <div className="mt-5 flex items-center gap-3">
        <button type="button" className={btnPrimary} disabled={busy} onClick={() => void submit()}>
          {busy ? '正在提交…' : isEdit ? '保存并提交' : '提交发布'}
        </button>
        <button type="button" className={btnSecondary} disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </Card>
  )
}
