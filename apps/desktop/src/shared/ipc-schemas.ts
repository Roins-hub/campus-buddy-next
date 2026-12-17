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

export const ipcSchemas = {
  'campus:app:info': empty,
  'campus:auth:status': empty,
  'campus:auth:login': z
    .object({
      provider: z.enum(['phone', 'email', 'wechat', 'qq']),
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
  'campus:shell:openExternal': z.object({ url: z.string().url().max(2048) }).strict(),
  'campus:update:check': z
    .object({ channel: z.enum(['stable', 'beta']).optional() })
    .strict(),
  'campus:community:list': z
    .object({
      type: z.enum(['study', 'sport', 'meal', 'entertainment', 'travel', 'other']).optional(),
      q: z.string().max(40).optional(),
      cursor: z.string().max(128).optional()
    })
    .strict(),
  'campus:notify:list': empty
} as const

export type IpcChannel = keyof typeof ipcSchemas

export function validateRequest(channel: IpcChannel, payload: unknown): unknown {
  return ipcSchemas[channel].parse(payload ?? {})
}
