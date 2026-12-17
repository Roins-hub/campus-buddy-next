/**
 * 能力目录的类型化镜像。运行时真相源是同目录的 capabilities.yaml；
 * 本文件只提供类型与常量，不含业务逻辑。修改 YAML 后需同步更新本文件，
 * 后续由 scripts/generate_contracts.py 生成，避免手写漂移。
 */

export const CAPABILITY_IDS = [
  "CAP-IDENTITY",
  "CAP-SCHOOL",
  "CAP-CAMPUS-AUTH",
  "CAP-ACADEMIC",
  "CAP-KNOWLEDGE",
  "CAP-ASSISTANT",
  "CAP-SOCIAL",
  "CAP-CONTENT",
  "CAP-NOTIFY",
  "CAP-PRIVACY",
  "CAP-ADMIN",
  "CAP-AFFAIRS",
  "CAP-PORTAL",
  "CAP-CREATIVE",
  "CAP-IM",
] as const;

export type CapabilityId = (typeof CAPABILITY_IDS)[number];

export type CapabilityStage = "mvp" | "post-mvp" | "removed";

export type Workstream = "desktop" | "agent" | "fullstack" | "design" | "qa";

export type Surface = "desktop" | "cloud" | "console" | "local";

export type DataClass = "L0" | "L1" | "L2" | "L3";

export interface CapabilityContracts {
  openapi?: string[];
  tools?: string[];
  ipc?: string[];
  events?: string[];
}

export interface CapabilityDescriptor {
  id: CapabilityId;
  name: string;
  summary: string;
  stage: CapabilityStage;
  owners: Workstream[];
  surfaces: Surface[];
  depends_on?: CapabilityId[];
  data_classes: DataClass[];
  features: string[];
  contracts?: CapabilityContracts;
  acceptance: string[];
}
