/**
 * 真实端到端集成（P1-E1：管理台内容配置 10-A2/A3/A4）。
 * 默认跳过；运行前提：真实控制面已启动并 seed example-univ，环境变量 CAMPUS_INTEGRATION=1，
 * CAMPUS_DESKTOP_CONTROL_PLANE_URL 指向控制面，CAMPUS_INTEGRATION_ADMIN_TOKEN（或
 * CAMPUS_CP_ADMIN_TOKEN）与控制面的 CAMPUS_CP_ADMIN_TOKEN 一致。
 *
 * 所有写入均作用于本测试新建的独立学校，不修改 example-univ 的校历/审核策略，避免并发干扰其他集成用例。
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

import { afterAll, describe, expect, it } from 'vitest'

import {
  computeCalendarData,
  scheduleWeekOverride
} from '../src/main/calendar'
import { ControlPlaneClient, plainCodec } from '../src/main/control-plane/client'
import { computeTeachingWeek } from '../src/shared/format'

const RUN = process.env.CAMPUS_INTEGRATION === '1'
const describeIntegration = RUN ? describe : describe.skip

const CONTROL_PLANE_URL = process.env.CAMPUS_DESKTOP_CONTROL_PLANE_URL ?? 'http://127.0.0.1:8000'
const ADMIN_TOKEN =
  process.env.CAMPUS_INTEGRATION_ADMIN_TOKEN ??
  process.env.CAMPUS_CP_ADMIN_TOKEN ??
  'ci-admin-token-0123456789'

interface AdminResponse {
  status: number
  body: Record<string, any>
  text: string
}

async function adminRequest(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { token?: string | null; body?: unknown } = {}
): Promise<AdminResponse> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.token !== null) {
    headers.Authorization = `Bearer ${options.token ?? ADMIN_TOKEN}`
  }
  if (method === 'POST' || method === 'PUT') {
    headers['Content-Type'] = 'application/json'
    headers['Idempotency-Key'] = `integration-${randomUUID()}`
  }
  const response = await fetch(`${CONTROL_PLANE_URL}/v1/admin${path}`, {
    method,
    headers,
    body:
      method === 'POST' || method === 'PUT' ? JSON.stringify(options.body ?? {}) : undefined
  })
  const text = await response.text()
  let body: Record<string, any> = {}
  if (text) {
    try {
      body = JSON.parse(text) as Record<string, any>
    } catch {
      body = {}
    }
  }
  return { status: response.status, body, text }
}

async function pendingItemFor(
  targetType: 'post' | 'report',
  targetId: string,
  schoolId: string
): Promise<Record<string, any>> {
  const response = await adminRequest(
    'GET',
    `/moderation/queue?schoolId=${schoolId}&targetType=${targetType}&status=pending&limit=100`
  )
  expect(response.status).toBe(200)
  const item = (response.body.items as Array<Record<string, any>>).find(
    (entry) => entry.targetId === targetId
  )
  expect(item, `未找到 ${targetType}:${targetId} 的待处理审核项`).toBeTruthy()
  return item as Record<string, any>
}

async function searchKnowledge(
  token: string,
  schoolId: string,
  query: string
): Promise<Array<Record<string, any>>> {
  const response = await fetch(`${CONTROL_PLANE_URL}/v1/knowledge/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ schoolId, query, topK: 5 })
  })
  expect(response.status).toBe(200)
  const body = (await response.json()) as { chunks: Array<Record<string, any>> }
  return body.chunks
}

async function publicCalendar(
  token: string,
  slug: string
): Promise<{ status: number; body: Record<string, any> }> {
  const response = await fetch(`${CONTROL_PLANE_URL}/v1/schools/${slug}/calendar`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  const text = await response.text()
  let body: Record<string, any> = {}
  if (text) {
    try {
      body = JSON.parse(text) as Record<string, any>
    } catch {
      body = {}
    }
  }
  return { status: response.status, body }
}

// ---------------------------------------------------------------------------
// 测试用最小 PDF（两页 + FlateDecode + ToUnicode CMap 中文）
// ---------------------------------------------------------------------------
function streamObject(data: Buffer, compress = true): Buffer {
  const payload = compress ? deflateSync(data) : data
  const extra = compress ? ' /Filter /FlateDecode' : ''
  return Buffer.concat([
    Buffer.from(`<< /Length ${payload.length}${extra} >>\nstream\n`, 'ascii'),
    payload,
    Buffer.from('\nendstream', 'ascii')
  ])
}

function assemblePdf(objects: Record<number, Buffer>): Buffer {
  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'ascii')]
  let offset = chunks[0].length
  const offsets: number[] = []
  const maxNum = Math.max(...Object.keys(objects).map(Number))
  for (let num = 1; num <= maxNum; num += 1) {
    offsets.push(offset)
    const head = Buffer.from(`${num} 0 obj\n`, 'ascii')
    const body = objects[num] ?? Buffer.from('<< >>', 'ascii')
    const tail = Buffer.from('\nendobj\n', 'ascii')
    chunks.push(head, body, tail)
    offset += head.length + body.length + tail.length
  }
  const xrefPos = offset
  const xrefHeader = Buffer.from(`xref\n0 ${maxNum + 1}\n0000000000 65535 f \n`, 'ascii')
  const entries = offsets.map((value) =>
    Buffer.from(`${String(value).padStart(10, '0')} 00000 n \n`, 'ascii')
  )
  const trailer = Buffer.from(
    `trailer\n<< /Size ${maxNum + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`,
    'ascii'
  )
  return Buffer.concat([...chunks, xrefHeader, ...entries, trailer])
}

function buildChinesePdf(): Buffer {
  const cmap = Buffer.from(
    [
      '/CIDInit /ProcSet findresource begin',
      '12 dict begin',
      'begincmap',
      '1 begincodespacerange',
      '<0000> <FFFF>',
      'endcodespacerange',
      '15 beginbfchar',
      '<0001> <56FE>',
      '<0002> <4E66>',
      '<0003> <9986>',
      '<0004> <5F00>',
      '<0005> <653E>',
      '<0006> <65F6>',
      '<0007> <95F4>',
      '<0010> <8003>',
      '<0011> <8BD5>',
      '<0012> <4F5C>',
      '<0013> <5F0A>',
      '<0014> <5904>',
      '<0015> <7406>',
      '<0016> <529E>',
      '<0017> <6CD5>',
      'endbfchar',
      'endcmap',
      'end',
      'end',
      ''
    ].join('\n'),
    'ascii'
  )
  const page1 = Buffer.from('BT /F1 12 Tf 72 720 Td <0001000200030004000500060007> Tj ET', 'ascii')
  const page2 = Buffer.from('BT /F1 12 Tf 72 720 Td <00100011001200130014001500160017> Tj ET', 'ascii')
  return assemblePdf({
    1: Buffer.from('<< /Type /Catalog /Pages 2 0 R >>', 'ascii'),
    2: Buffer.from('<< /Type /Pages /Kids [5 0 R 7 0 R] /Count 2 /MediaBox [0 0 612 792] >>', 'ascii'),
    3: Buffer.from(
      '<< /Type /Font /Subtype /Type0 /BaseFont /Test /Encoding /Identity-H /ToUnicode 4 0 R >>',
      'ascii'
    ),
    4: streamObject(cmap, false),
    5: Buffer.from(
      '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents 6 0 R >>',
      'ascii'
    ),
    6: streamObject(page1),
    7: Buffer.from(
      '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents 8 0 R >>',
      'ascii'
    ),
    8: streamObject(page2)
  })
}

function b64(data: Buffer | string): string {
  return (typeof data === 'string' ? Buffer.from(data, 'utf8') : data).toString('base64')
}

function futureIso(hours = 24): string {
  return new Date(Date.now() + hours * 3600_000).toISOString()
}

describeIntegration('真实端到端集成：管理台内容配置（P1-E1：10-A2/A3/A4）', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'campus-buddy-admin-config-integration-'))
  const clients: ControlPlaneClient[] = []

  function makeClient(name: string): ControlPlaneClient {
    const client = new ControlPlaneClient({
      baseUrl: CONTROL_PLANE_URL,
      stateFilePath: join(tempDir, `${name}.json`),
      appVersion: '0.1.0',
      platform: 'win32',
      arch: 'x64',
      codec: plainCodec
    })
    clients.push(client)
    return client
  }

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true })
  })

  it('校历读写与桌面端周次计算、知识库上传/检索/删除、审核策略先发后审/敏感词/上限与审计', async () => {
    const author = makeClient('author')
    const viewer = makeClient('viewer')
    expect((await author.status()).signedIn).toBe(true)
    expect((await viewer.status()).signedIn).toBe(true)
    const authorToken = await author.getAccessToken()
    const viewerToken = await viewer.getAccessToken()

    const slug = `p1e-${Date.now()}-${randomUUID().slice(0, 4)}`
    const createdSchool = await adminRequest('POST', '/schools', {
      body: {
        slug,
        name: '管理配置测试大学',
        shortName: '配置大',
        city: '测试市',
        status: 'pilot',
        campuses: [{ id: 'main', name: '主校区', code: '01' }]
      }
    })
    expect(createdSchool.status).toBe(201)
    const schoolId = String(createdSchool.body.id)
    const marker = `P1E-${Date.now()}-${randomUUID().slice(0, 6)}`

    // ---- 管理端权限：未带/错误令牌与普通用户令牌均 401 ----
    for (const path of [
      `/schools/${schoolId}/calendar`,
      `/schools/${schoolId}/knowledge/docs`,
      `/schools/${schoolId}/moderation-policy`
    ]) {
      expect((await adminRequest('GET', path, { token: null })).status).toBe(401)
      expect((await adminRequest('GET', path, { token: 'wrong-token' })).status).toBe(401)
    }
    const unauthorizedPut = await fetch(
      `${CONTROL_PLANE_URL}/v1/admin/schools/${schoolId}/calendar`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `idem-${randomUUID()}` },
        body: JSON.stringify({ terms: [], holidays: [] })
      }
    )
    expect(unauthorizedPut.status).toBe(401)
    const unauthorizedDelete = await fetch(
      `${CONTROL_PLANE_URL}/v1/admin/schools/${schoolId}/knowledge/docs/${randomUUID()}`,
      { method: 'DELETE' }
    )
    expect(unauthorizedDelete.status).toBe(401)
    const unauthorizedAdminWithUser = await fetch(
      `${CONTROL_PLANE_URL}/v1/admin/schools/${schoolId}/moderation-policy`,
      { headers: { Authorization: `Bearer ${authorToken}` } }
    )
    expect(unauthorizedAdminWithUser.status).toBe(401)
    const unauthorizedPublicCalendar = await fetch(
      `${CONTROL_PLANE_URL}/v1/schools/${slug}/calendar`
    )
    expect(unauthorizedPublicCalendar.status).toBe(401)

    // ---- 10-A2 校历与学期 ----
    const emptyCalendar = await adminRequest('GET', `/schools/${schoolId}/calendar`)
    expect(emptyCalendar.status).toBe(200)
    expect(emptyCalendar.body).toEqual({
      schoolId,
      calendarNote: '',
      terms: [],
      holidays: []
    })
    expect((await publicCalendar(authorToken, slug)).status).toBe(404)

    const terms = [
      {
        name: '2026-2027 学年第一学期',
        startDate: '2026-09-07',
        endDate: '2027-01-15',
        firstWeekMonday: '2026-09-07'
      },
      {
        name: '2026-2027 学年第二学期',
        startDate: '2027-03-01',
        endDate: '2027-07-09',
        firstWeekMonday: '2027-03-01'
      }
    ]
    const savedCalendar = await adminRequest('PUT', `/schools/${schoolId}/calendar`, {
      body: {
        calendarNote: `${marker} 校历备注`,
        terms,
        holidays: ['2026-10-03', '2026-10-01', '2026-10-01']
      }
    })
    expect(savedCalendar.status).toBe(200)
    expect(savedCalendar.body.calendarNote).toBe(`${marker} 校历备注`)
    expect(savedCalendar.body.holidays).toEqual(['2026-10-01', '2026-10-03'])
    expect(savedCalendar.body.updatedBy).toBe('admin')
    expect(savedCalendar.body.updatedAt).toBeTruthy()

    // 非法校历 422（firstWeekMonday > endDate）
    const invalidCalendar = await adminRequest('PUT', `/schools/${schoolId}/calendar`, {
      body: {
        terms: [{ ...terms[0], firstWeekMonday: '2027-01-18' }],
        holidays: []
      }
    })
    expect(invalidCalendar.status).toBe(422)

    // 公共接口与桌面 real 客户端读取并计算周次
    const publicCal = await publicCalendar(authorToken, slug)
    expect(publicCal.status).toBe(200)
    expect(publicCal.body.terms).toEqual(terms)
    expect(publicCal.body.holidays).toEqual(['2026-10-01', '2026-10-03'])

    const desktopCalendar = await author.getSchoolCalendar(slug)
    expect(desktopCalendar?.terms).toEqual(terms)
    const todayData = computeCalendarData(desktopCalendar!, '2026-12-17')
    expect(todayData).toMatchObject({
      date: '2026-12-17',
      weekday: 4,
      term: '2026-2027 学年第一学期',
      teachingWeek: computeTeachingWeek('2026-09-07', 1, '2026-12-17'),
      calendarNote: `${marker} 校历备注`,
      source: 'school_profile'
    })
    expect(computeCalendarData(desktopCalendar!, '2026-10-01').calendarNote).toBe('假期中')
    expect(scheduleWeekOverride(desktopCalendar!, { day: 'today' }, '2026-12-17')).toEqual({
      term: '2026-2027 学年第一学期',
      week: computeTeachingWeek('2026-09-07', 1, '2026-12-17')
    })
    expect(computeCalendarData(desktopCalendar!, '2027-03-08').teachingWeek).toBe(2)

    // 修改校历（改第 1 周周一与备注）→ 客户端刷新后按新配置计算
    const shiftedTerms = [
      { ...terms[0], firstWeekMonday: '2026-09-14' },
      terms[1]
    ]
    const updatedCalendar = await adminRequest('PUT', `/schools/${schoolId}/calendar`, {
      body: { calendarNote: `${marker} 更新后备注`, terms: shiftedTerms, holidays: [] }
    })
    expect(updatedCalendar.status).toBe(200)
    const refreshed = await author.getSchoolCalendar(slug)
    expect(refreshed?.calendarNote).toBe(`${marker} 更新后备注`)
    expect(computeCalendarData(refreshed!, '2026-12-17').teachingWeek).toBe(
      computeTeachingWeek('2026-09-14', 1, '2026-12-17')
    )

    // 审计：school.calendar.update 记录数量/备注长度，不落校历备注全文
    const calendarAudit = await adminRequest(
      'GET',
      `/audit-logs?schoolId=${schoolId}&action=school.calendar.update&limit=100`
    )
    expect(calendarAudit.status).toBe(200)
    const calendarLogs = calendarAudit.body.items as Array<Record<string, any>>
    expect(calendarLogs).toHaveLength(2)
    expect(calendarLogs[0].detail.termCount).toBe(2)
    expect(calendarLogs[0].detail).toHaveProperty('holidayCount')
    expect(calendarLogs[0].detail).toHaveProperty('calendarNoteLength')
    expect(JSON.stringify(calendarLogs)).not.toContain('更新后备注')

    // ---- 10-A3 学校知识库上传 ----
    const txtTitle = `转专业办理指南 ${marker}`
    const txtUpload = await adminRequest('POST', `/schools/${schoolId}/knowledge/docs`, {
      body: {
        title: txtTitle,
        filename: 'transfer.txt',
        contentBase64: b64(
          '转专业申请须在每学期第 8 周前提交，逾期不予受理。\n\n申请结果在教务处网站公示。'
        )
      }
    })
    expect(txtUpload.status).toBe(201)
    const txtDoc = txtUpload.body
    expect(txtDoc).toMatchObject({
      title: txtTitle,
      sourceUrl: 'upload://transfer.txt',
      filename: 'transfer.txt',
      contentType: 'text/plain',
      status: 'active'
    })
    expect(txtDoc.chunkCount).toBeGreaterThanOrEqual(1)
    const txtHits = await searchKnowledge(authorToken, schoolId, '转专业申请')
    expect(txtHits.length).toBeGreaterThan(0)
    expect(txtHits[0]).toMatchObject({
      docTitle: txtTitle,
      sourceUrl: 'upload://transfer.txt'
    })
    expect(txtHits[0].snippet).toContain('转专业')
    expect(txtHits[0].page).toBeUndefined()

    // PDF：两页中文（FlateDecode + ToUnicode CMap），按页检索命中
    const pdfTitle = `考试纪律规定 ${marker}`
    const pdfUpload = await adminRequest('POST', `/schools/${schoolId}/knowledge/docs`, {
      body: {
        title: pdfTitle,
        filename: 'exam-rules.pdf',
        contentBase64: b64(buildChinesePdf())
      }
    })
    expect(pdfUpload.status).toBe(201)
    expect(pdfUpload.body).toMatchObject({
      title: pdfTitle,
      contentType: 'application/pdf',
      sourceUrl: 'upload://exam-rules.pdf',
      chunkCount: 2
    })
    const pdfPage2Hits = await searchKnowledge(viewerToken, schoolId, '作弊处理')
    expect(pdfPage2Hits.length).toBeGreaterThan(0)
    expect(pdfPage2Hits[0]).toMatchObject({
      docTitle: pdfTitle,
      page: 2,
      sourceUrl: 'upload://exam-rules.pdf'
    })
    const pdfPage1Hits = await searchKnowledge(viewerToken, schoolId, '图书馆开放时间')
    expect(pdfPage1Hits[0]).toMatchObject({ docTitle: pdfTitle, page: 1 })

    // 同校同内容 sha256 去重 409；不支持扩展名 422
    const duplicate = await adminRequest('POST', `/schools/${schoolId}/knowledge/docs`, {
      body: {
        title: '重复文档',
        filename: 'transfer-copy.txt',
        contentBase64: b64(
          '转专业申请须在每学期第 8 周前提交，逾期不予受理。\n\n申请结果在教务处网站公示。'
        )
      }
    })
    expect(duplicate.status).toBe(409)
    const unsupported = await adminRequest('POST', `/schools/${schoolId}/knowledge/docs`, {
      body: { title: '不支持', filename: 'rules.docx', contentBase64: b64('docx') }
    })
    expect(unsupported.status).toBe(422)

    // 管理列表
    const docList = await adminRequest('GET', `/schools/${schoolId}/knowledge/docs?limit=20`)
    expect(docList.status).toBe(200)
    const docIds = (docList.body.items as Array<Record<string, any>>).map((item) => item.id)
    expect(docIds).toEqual(expect.arrayContaining([txtDoc.id, pdfUpload.body.id]))

    // 删除后不可检索
    expect(
      (
        await adminRequest('DELETE', `/schools/${schoolId}/knowledge/docs/${txtDoc.id}`)
      ).status
    ).toBe(204)
    expect(await searchKnowledge(authorToken, schoolId, '转专业申请')).toEqual([])
    expect(
      (
        await adminRequest('DELETE', `/schools/${schoolId}/knowledge/docs/${pdfUpload.body.id}`)
      ).status
    ).toBe(204)
    expect(await searchKnowledge(authorToken, schoolId, '作弊处理')).toEqual([])

    // 审计：knowledge.doc.upload / delete 不含正文
    const uploadAudit = await adminRequest(
      'GET',
      `/audit-logs?schoolId=${schoolId}&action=knowledge.doc.upload&limit=100`
    )
    expect((uploadAudit.body.items as Array<Record<string, any>>).length).toBe(2)
    const uploadAuditJson = JSON.stringify(uploadAudit.body.items)
    expect(uploadAuditJson).toContain(txtTitle)
    expect(uploadAuditJson).not.toContain('逾期不予受理')
    const deleteAudit = await adminRequest(
      'GET',
      `/audit-logs?schoolId=${schoolId}&action=knowledge.doc.delete&limit=100`
    )
    expect((deleteAudit.body.items as Array<Record<string, any>>).length).toBe(2)

    // ---- 10-A4 审核策略 ----
    const defaultPolicy = await adminRequest('GET', `/schools/${schoolId}/moderation-policy`)
    expect(defaultPolicy.status).toBe(200)
    expect(defaultPolicy.body.reviewMode).toBe('pre')
    expect(defaultPolicy.body.sensitiveWords).toEqual([])
    expect(defaultPolicy.body.effectivePostDailyLimit).toBeGreaterThanOrEqual(0)
    expect(defaultPolicy.body).not.toHaveProperty('postDailyLimit')

    const postPolicy = await adminRequest('PUT', `/schools/${schoolId}/moderation-policy`, {
      body: {
        reviewMode: 'post',
        sensitiveWords: ['校园贷', ' 代写 ', '代写'],
        postDailyLimit: 1
      }
    })
    expect(postPolicy.status).toBe(200)
    expect(postPolicy.body).toMatchObject({
      schoolId,
      reviewMode: 'post',
      sensitiveWords: ['校园贷', '代写'],
      postDailyLimit: 1,
      effectivePostDailyLimit: 1,
      updatedBy: 'admin'
    })

    // 敏感词不通过公开学校接口暴露
    const publicSchool = await fetch(`${CONTROL_PLANE_URL}/v1/schools/${slug}`, {
      headers: { Authorization: `Bearer ${authorToken}` }
    })
    expect(publicSchool.status).toBe(200)
    expect(await publicSchool.text()).not.toContain('校园贷')

    // 先发后审：新帖立即 published、立即可见、进入待复核队列并命中自定义敏感词
    const postInput = {
      type: 'help' as const,
      title: `校园贷求助 ${marker}`,
      body: '遇到校园贷怎么办，手机 13800138000，请有经验的同学支招。',
      tags: ['求助'],
      startsAt: futureIso(24),
      location: '主校区图书馆',
      campusId: 'main',
      capacity: 2,
      contact: 'wx_p1e',
      contactPolicy: 'on_accept' as const
    }
    const createdPost = await author.communityCreate(schoolId, postInput)
    expect(createdPost.ok).toBe(true)
    expect(createdPost.post?.status).toBe('published')
    expect(createdPost.post?.body).toContain('[已打码:手机号]')
    expect(createdPost.post?.body).not.toContain('13800138000')
    const immediateList = await viewer.communityList(schoolId, { q: marker })
    expect(immediateList.items.map((item) => item.id)).toContain(createdPost.post?.id)
    const postItem = await pendingItemFor('post', createdPost.post!.id, schoolId)
    expect(postItem.content.reviewMode).toBe('post')
    expect(postItem.matchedRules).toContain('sensitive_word:校园贷')
    expect(postItem.riskScore).toBeGreaterThanOrEqual(0.7)

    // 复核通过：队列项关闭、帖子保持发布、作者收到复核通过通知
    const approve = await adminRequest('POST', `/moderation/${postItem.id}/decision`, {
      body: { decision: 'approve', reason: '复核无误' }
    })
    expect(approve.status).toBe(200)
    expect(approve.body.status).toBe('approved')
    expect((await viewer.communityGet(schoolId, createdPost.post!.id)).post?.status).toBe(
      'published'
    )
    const authorNotes = await author.notifyList({ limit: 50 })
    expect(
      authorNotes.items.some((item) => item.type === 'post_approved' && item.title.includes('复核通过'))
    ).toBe(true)

    // 学校发布上限覆盖 1：作者第二条 429；另一用户第一条成功、第二条同样 429
    const overLimit = await author.communityCreate(schoolId, {
      ...postInput,
      title: `超限帖子 ${marker}`,
      body: '这是同一用户在 24 小时内的第二条帖子，应被学校覆盖上限拦截。'
    })
    expect(overLimit.ok).toBe(false)
    expect(overLimit.error?.kind).toBe('RATE_LIMITED_API')

    const viewerPost = await viewer.communityCreate(schoolId, {
      ...postInput,
      title: `复核驳回测试 ${marker}`,
      body: '这是一条将用于先发后审复核驳回流程的帖子内容。'
    })
    expect(viewerPost.ok).toBe(true)
    expect(viewerPost.post?.status).toBe('published')
    const viewerSecond = await viewer.communityCreate(schoolId, {
      ...postInput,
      title: `另一用户超限 ${marker}`,
      body: '同一用户在 24 小时内的第二条帖子，应被上限拦截。'
    })
    expect(viewerSecond.ok).toBe(false)
    expect(viewerSecond.error?.kind).toBe('RATE_LIMITED_API')

    const viewerItem = await pendingItemFor('post', viewerPost.post!.id, schoolId)
    const reject = await adminRequest('POST', `/moderation/${viewerItem.id}/decision`, {
      body: { decision: 'reject', reason: '内容不符合板块定位，请修改' }
    })
    expect(reject.status).toBe(200)
    expect(reject.body.status).toBe('rejected')
    const rejectedDetail = await viewer.communityGet(schoolId, viewerPost.post!.id)
    expect(rejectedDetail.post?.status).toBe('rejected')
    expect(rejectedDetail.post?.rejectionReason).toBe('内容不符合板块定位，请修改')
    const viewerNotes = await viewer.notifyList({ limit: 50 })
    expect(viewerNotes.items.some((item) => item.type === 'post_rejected')).toBe(true)

    // 切回先审后发并清除覆盖：恢复默认模式与全局上限，学校敏感词不再生效
    const prePolicy = await adminRequest('PUT', `/schools/${schoolId}/moderation-policy`, {
      body: { reviewMode: 'pre', sensitiveWords: [], postDailyLimit: null }
    })
    expect(prePolicy.status).toBe(200)
    expect(prePolicy.body.reviewMode).toBe('pre')
    expect(prePolicy.body.sensitiveWords).toEqual([])
    expect(prePolicy.body).not.toHaveProperty('postDailyLimit')
    expect(prePolicy.body.effectivePostDailyLimit).toBe(5)

    const thirdUser = makeClient('third')
    expect((await thirdUser.status()).signedIn).toBe(true)
    const prePost = await thirdUser.communityCreate(schoolId, {
      ...postInput,
      title: `校园贷咨询 ${marker}`,
      body: '校园贷清理后不应再命中学校词库，这条帖子应进入先审后发队列。'
    })
    expect(prePost.ok).toBe(true)
    expect(prePost.post?.status).toBe('pending_review')
    const preItem = await pendingItemFor('post', prePost.post!.id, schoolId)
    expect(preItem.content.reviewMode).toBe('pre')
    expect(preItem.matchedRules).not.toContain('sensitive_word:校园贷')
    await adminRequest('POST', `/moderation/${preItem.id}/decision`, {
      body: { decision: 'approve', reason: '先审后发通过' }
    })

    // 审核策略审计：记录模式/词数量/覆盖值，不记录词表全文
    const policyAudit = await adminRequest(
      'GET',
      `/audit-logs?schoolId=${schoolId}&action=school.moderation_policy.update&limit=100`
    )
    expect(policyAudit.status).toBe(200)
    const policyLogs = policyAudit.body.items as Array<Record<string, any>>
    expect(policyLogs).toHaveLength(2)
    expect(policyLogs[0].detail).toEqual({
      reviewMode: 'pre',
      sensitiveWordCount: 0,
      postDailyLimit: null
    })
    expect(policyLogs[1].detail).toEqual({
      reviewMode: 'post',
      sensitiveWordCount: 2,
      postDailyLimit: 1
    })
    expect(JSON.stringify(policyLogs)).not.toContain('校园贷')
    expect(JSON.stringify(policyLogs)).not.toContain('代写')
  }, 90_000)
})
