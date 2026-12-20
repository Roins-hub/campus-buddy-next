/** IPC 入参 zod 校验（主进程在执行前校验）。通道名与 packages/contracts/ipc/channels.yaml 一致。 */

import { z } from 'zod'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/

const empty = z.object({}).strict()

export const emailSchema = z.string().max(254).regex(EMAIL_RE, '邮箱格式不正确')

const termSchema = z
  .object({
    year: z.number().int().min(2000).max(2100).optional(),
    semester: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional()
  })
  .strict()

const scheduleQuerySchema = z
  .object({
    term: termSchema.optional(),
    day: z.enum(['today', 'tomorrow', 'this_week', 'next_week']).optional(),
    weekday: z.number().int().min(1).max(7).optional(),
    week: z.number().int().min(1).max(30).optional()
  })
  .strict()

const gradesQuerySchema = z.object({ term: termSchema.optional() }).strict()

const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD')

const postTypeSchema = z.enum(['study', 'sport', 'team', 'activity', 'help'])
const contactPolicySchema = z.enum(['on_accept', 'public'])
const postStatusSchema = z.enum(['pending_review', 'published', 'rejected', 'removed', 'closed'])
const applicationStatusSchema = z.enum(['pending', 'accepted', 'rejected', 'withdrawn', 'removed'])
const reportTargetSchema = z.enum(['post', 'user', 'application'])
const reportReasonSchema = z.enum(['spam', 'abuse', 'fraud', 'privacy', 'inappropriate', 'other'])
const uuidSchema = z.string().uuid()
const startsAtSchema = z.string().min(10).max(40)
const tagsSchema = z.array(z.string().min(1).max(16)).max(5)
const cursorSchema = z.string().max(128).optional()
const limitSchema = z.number().int().min(1).max(50).optional()

const communityPostFields = {
  type: postTypeSchema,
  title: z.string().min(2).max(60),
  body: z.string().min(4).max(1000),
  tags: tagsSchema.optional(),
  startsAt: startsAtSchema,
  location: z.string().min(1).max(80),
  campusId: z.string().max(32).optional(),
  capacity: z.number().int().min(1).max(100),
  contact: z.string().min(2).max(80),
  contactPolicy: contactPolicySchema.optional()
}

const adapterFieldNameSchema = z
  .string()
  .max(32)
  .regex(/^[A-Za-z_][A-Za-z0-9_]{0,31}$/, '字段名需为字母或下划线开头的 1～32 位标识符')
const adapterTermCodeSchema = z
  .string()
  .regex(/^[0-9]{1,3}$/, '学期编码需为 1～3 位数字')
const adapterFieldMapSchema = z
  .object({
    courseName: adapterFieldNameSchema.optional(),
    teacher: adapterFieldNameSchema.optional(),
    weekday: adapterFieldNameSchema.optional(),
    periods: adapterFieldNameSchema.optional(),
    weeks: adapterFieldNameSchema.optional(),
    location: adapterFieldNameSchema.optional()
  })
  .strict()
const adapterTermEncodingSchema = z
  .object({
    '1': adapterTermCodeSchema.optional(),
    '2': adapterTermCodeSchema.optional(),
    '3': adapterTermCodeSchema.optional()
  })
  .strict()

const schoolAdapterConfigSchema = z
  .object({
    authMode: z.enum(['cas', 'jw_password']),
    authEntryUrl: z.string().url().max(300),
    academicBaseUrl: z.string().url().max(300),
    captchaType: z.enum(['none', 'image', 'slider', 'sms']).optional(),
    kit: z.enum(['jwglxt_v9', 'jwglxt_v9_json']).optional(),
    schedulePath: z.string().max(200).optional(),
    gradesPath: z.string().max(200).optional(),
    examsPath: z.string().max(200).optional(),
    fieldMap: adapterFieldMapSchema.optional(),
    termEncoding: adapterTermEncodingSchema.optional()
  })
  .strict()

export const ipcSchemas = {
  'campus:app:info': empty,
  'campus:auth:status': empty,
  'campus:auth:login': z
    .object({
      provider: z.enum(['phone', 'email', 'wechat', 'qq', 'device']),
      payload: z.record(z.string(), z.unknown())
    })
    .strict(),
  'campus:auth:logout': empty,
  'campus:auth:emailCode': z
    .object({
      email: emailSchema,
      purpose: z.enum(['bind_email', 'login'])
    })
    .strict(),
  'campus:auth:emailVerify': z
    .object({
      email: emailSchema,
      code: z.string().regex(/^[0-9]{4,8}$/, '验证码格式不正确'),
      purpose: z.enum(['bind_email', 'login'])
    })
    .strict(),
  'campus:school:list': z
    .object({ query: z.string().max(40).optional() })
    .strict(),
  'campus:school:select': z.object({ schoolSlug: z.string().regex(SLUG_RE) }).strict(),
  'campus:school:create': z
    .object({
      slug: z.string().regex(SLUG_RE).optional(),
      name: z.string().min(2).max(80),
      shortName: z.string().min(2).max(24),
      city: z.string().max(40).optional(),
      domains: z.array(z.string().min(1).max(253)).max(20).optional(),
      adapter: schoolAdapterConfigSchema.optional()
    })
    .strict(),
  'campus:school:diagnoseAdapter': z
    .object({
      schoolSlug: z.string().regex(SLUG_RE).optional(),
      name: z.string().min(2).max(80).optional(),
      shortName: z.string().min(2).max(24).optional(),
      adapter: schoolAdapterConfigSchema.optional()
    })
    .strict()
    .refine((value) => Boolean(value.schoolSlug) !== Boolean(value.adapter), {
      message: 'schoolSlug 与 adapter 必须二选一'
    }),
  'campus:school:mine': empty,
  'campus:school:getAdapter': z.object({ schoolSlug: z.string().regex(SLUG_RE) }).strict(),
  'campus:school:updateAdapter': z
    .object({
      schoolSlug: z.string().regex(SLUG_RE),
      adapter: schoolAdapterConfigSchema
    })
    .strict(),
  'campus:connector:status': empty,
  'campus:connector:bind': z
    .object({
      adapterId: z.string().max(64).optional(),
      switchAccount: z.boolean().optional()
    })
    .strict(),
  'campus:connector:logout': empty,
  'campus:academic:calendar': empty,
  'campus:academic:schedule': scheduleQuerySchema,
  'campus:academic:grades': gradesQuerySchema,
  'campus:academic:exams': gradesQuerySchema,
  'campus:timetable:import': z
    .object({
      format: z.enum(['ics', 'csv']),
      content: z.string().min(1).max(200000),
      termStartDate: dateOnlySchema.optional()
    })
    .strict(),
  'campus:timetable:clear': empty,
  'campus:chat:send': z
    .object({
      conversationId: z.string().min(8).max(64),
      text: z.string().min(1).max(4000)
    })
    .strict(),
  'campus:chat:cancel': z.object({ runId: z.string().min(1).max(64) }).strict(),
  'campus:settings:get': z.object({ key: z.string().min(1).max(64) }).strict(),
  'campus:settings:set': z
    .object({ key: z.string().min(1).max(64), value: z.unknown() })
    .strict(),
  'campus:runtime:get': empty,
  'campus:runtime:set': z
    .object({
      mode: z.enum(['mock', 'real']),
      controlPlaneUrl: z.string().min(1).max(200)
    })
    .strict(),
  'campus:runtime:test': z.object({ controlPlaneUrl: z.string().min(1).max(200) }).strict(),
  'campus:runtime:relaunch': empty,
  'campus:shell:openExternal': z.object({ url: z.string().url().max(2048) }).strict(),
  'campus:update:check': z
    .object({ channel: z.enum(['stable', 'beta']).optional() })
    .strict(),
  'campus:update:download': z
    .object({
      downloadUrl: z.string().url().max(2048),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      version: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
    })
    .strict(),
  'campus:update:install': z.object({ filePath: z.string().min(1).max(1024) }).strict(),
  'campus:community:list': z
    .object({
      type: postTypeSchema.optional(),
      q: z.string().max(40).optional(),
      time: z.enum(['all', 'today', 'this_week']).optional(),
      campusId: z.string().max(32).optional(),
      cursor: cursorSchema,
      limit: limitSchema
    })
    .strict(),
  'campus:community:mine': z
    .object({ status: postStatusSchema.optional(), cursor: cursorSchema, limit: limitSchema })
    .strict(),
  'campus:community:get': z.object({ id: uuidSchema }).strict(),
  'campus:community:create': z.object(communityPostFields).strict(),
  'campus:community:update': z
    .object({
      id: uuidSchema,
      type: postTypeSchema.optional(),
      title: z.string().min(2).max(60).optional(),
      body: z.string().min(4).max(1000).optional(),
      tags: tagsSchema.optional(),
      startsAt: startsAtSchema.optional(),
      location: z.string().min(1).max(80).optional(),
      campusId: z.string().max(32).optional(),
      capacity: z.number().int().min(1).max(100).optional(),
      contact: z.string().min(2).max(80).optional(),
      contactPolicy: contactPolicySchema.optional()
    })
    .strict(),
  'campus:community:setContactPolicy': z
    .object({ id: uuidSchema, contactPolicy: contactPolicySchema })
    .strict(),
  'campus:community:close': z.object({ id: uuidSchema }).strict(),
  'campus:community:appeal': z
    .object({ id: uuidSchema, reason: z.string().min(4).max(300) })
    .strict(),
  'campus:community:applications': z
    .object({
      postId: uuidSchema,
      status: applicationStatusSchema.optional(),
      cursor: cursorSchema,
      limit: limitSchema
    })
    .strict(),
  'campus:community:apply': z
    .object({ postId: uuidSchema, message: z.string().min(1).max(200) })
    .strict(),
  'campus:community:decideApplication': z
    .object({
      applicationId: uuidSchema,
      decision: z.enum(['accept', 'reject']),
      note: z.string().max(200).optional()
    })
    .strict(),
  'campus:community:removeApplicant': z
    .object({ postId: uuidSchema, applicationId: uuidSchema })
    .strict(),
  'campus:community:myApplications': z
    .object({ cursor: cursorSchema, limit: limitSchema })
    .strict(),
  'campus:community:report': z
    .object({
      targetType: reportTargetSchema,
      targetId: uuidSchema,
      reason: reportReasonSchema,
      detail: z.string().max(300).optional()
    })
    .strict(),
  'campus:community:myReports': z
    .object({ cursor: cursorSchema, limit: limitSchema })
    .strict(),
  'campus:community:getProfile': empty,
  'campus:community:updateProfile': z
    .object({
      nickname: z.string().min(2).max(16).optional(),
      college: z.string().max(40).optional()
    })
    .strict(),
  'campus:community:getUser': z.object({ userId: uuidSchema }).strict(),
  'campus:notify:list': z
    .object({
      unreadOnly: z.boolean().optional(),
      cursor: cursorSchema,
      limit: limitSchema
    })
    .strict(),
  'campus:notify:markRead': z.object({ id: uuidSchema }).strict(),
  'campus:notify:markAllRead': empty,
  'campus:privacy:consents': empty,
  'campus:privacy:setConsent': z
    .object({
      purpose: z.string().regex(/^[a-z][a-z0-9_.-]{1,63}$/),
      policyVersion: z.string().min(1).max(32),
      granted: z.boolean()
    })
    .strict(),
  'campus:privacy:export': empty,
  'campus:privacy:delete': z.object({ confirm: z.literal(true) }).strict(),
  'campus:model:get': empty,
  'campus:model:set': z
    .object({
      enabled: z.boolean(),
      baseUrl: z.string().max(2048),
      model: z.string().max(128),
      apiKey: z.string().max(512).optional(),
      clearApiKey: z.boolean().optional()
    })
    .strict(),
  'campus:model:test': z
    .object({
      baseUrl: z.string().max(2048),
      model: z.string().max(128),
      apiKey: z.string().max(512).optional()
    })
    .strict()
} as const

export type IpcChannel = keyof typeof ipcSchemas

export function validateRequest(channel: IpcChannel, payload: unknown): unknown {
  return ipcSchemas[channel].parse(payload ?? {})
}
