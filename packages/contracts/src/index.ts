/**
 * 能力契约索引：集中存放契约文件路径与工具名，避免各端硬编码字符串。
 * 契约本身分别位于 openapi/ 与 mcp/ 目录。
 */

export const contractFiles = {
  controlPlaneOpenApi: 'openapi/control-plane.v1.yaml',
  campusConnectorTools: 'mcp/campus-connector.tools.json'
} as const

/** 校园连接器对外暴露的 MCP 工具名，与 mcp/campus-connector.tools.json 保持一致。 */
export const campusConnectorTools = [
  'portal_search_notices',
  'jwxt_get_schedule',
  'xg_get_leave_balance'
] as const

export type CampusConnectorTool = (typeof campusConnectorTools)[number]

/** MCP 工具描述结构，用于消费 tools schema 时做类型约束。 */
export interface McpToolDescriptor {
  name: CampusConnectorTool
  title: string
  description: string
  inputSchema: Record<string, unknown>
}
