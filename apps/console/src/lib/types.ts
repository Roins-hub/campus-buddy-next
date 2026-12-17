/** 管理台前端类型（与 packages/contracts/openapi/campus-buddy.v1.yaml 对齐）。 */

export interface Problem {
  code?: string
  kind?: string
  message?: string
  retryable?: boolean
  traceId?: string
  details?: Record<string, unknown>
}

export type ModerationDecisionKind = 'approve' | 'reject' | 'takedown' | 'ban'

export interface ModerationItem {
  id: string
  targetType: 'post' | 'application' | 'report'
  targetId: string
  schoolId: string
  riskScore: number
  matchedRules: string[]
  status: 'pending' | 'approved' | 'rejected' | 'takedown'
  preview?: string
  content?: Record<string, unknown>
  decision?: ModerationDecisionKind
  decisionReason?: string
  decisionNote?: string
  decidedBy?: string
  decidedAt?: string
  createdAt: string
}

export interface PageMeta {
  nextCursor?: string
  hasMore?: boolean
}

export interface ModerationQueueResponse {
  items: ModerationItem[]
  page: PageMeta
}

export interface ModerationBatchResponse {
  items: ModerationItem[]
  errors: Array<{ id: string; kind: string; message: string }>
}

export interface Appeal {
  id: string
  postId: string
  schoolId: string
  userId: string
  reason: string
  status: 'pending' | 'accepted' | 'rejected'
  postTitle: string
  postStatus: string
  note?: string
  createdAt: string
  decidedAt?: string
}

export interface AppealListResponse {
  items: Appeal[]
  page: PageMeta
}
