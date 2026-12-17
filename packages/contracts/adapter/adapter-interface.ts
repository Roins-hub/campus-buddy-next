/**
 * 校园适配器的语言无关契约（TypeScript 视图）。
 * 本文件只包含类型声明，不含实现；Python 侧对应 adapter-interface.py。
 */

export type CampusCapability =
  | "auth.cas"
  | "auth.saml2"
  | "auth.oauth2"
  | "auth.jw_password"
  | "auth.xg_password"
  | "academic.calendar"
  | "academic.schedule"
  | "academic.grades"
  | "academic.exams"
  | "affairs.evaluation"
  | "affairs.warnings"
  | "affairs.awards"
  | "portal.services"
  | "portal.messages"
  | "portal.tasks";

export type AdapterKit =
  | "cas"
  | "jwglxt_v9"
  | "qz"
  | "xg"
  | "portal_html"
  | "custom";

export type AdapterErrorKind =
  | "NOT_CONFIGURED"
  | "AUTH_REQUIRED"
  | "AUTH_FAILED"
  | "CAPTCHA_REQUIRED"
  | "MFA_REQUIRED"
  | "RATE_LIMITED"
  | "UPSTREAM_DOWN"
  | "SCHEMA_CHANGED"
  | "WRITE_NOT_SUPPORTED"
  | "UNSUPPORTED_CAPABILITY"
  | "CONSENT_REQUIRED"
  | "INTERNAL";

export interface AdapterManifest {
  schemaVersion: 1;
  adapterApi: string;
  release: {
    version: string;
    channel: "stable" | "beta" | "canary";
    publishedAt: string;
    minClient: string;
  };
  package: {
    platform: "win32" | "darwin" | "linux";
    arch: "x64" | "arm64";
    url: string;
    sha256: string;
    sizeBytes: number;
  };
  schoolId: string;
  kit: AdapterKit;
  capabilities: CampusCapability[];
  egressAllowlist: string[];
  signature: { alg: "ed25519"; keyId: string; value: string };
  provenance: { buildId: string; sourceRepo: string; commit: string; sbomUrl?: string };
}

export interface AdapterError {
  kind: AdapterErrorKind;
  message: string;
  retryable: boolean;
  details?: Record<string, unknown>;
}

export interface CapabilityReport {
  capability: CampusCapability;
  available: boolean;
  reason?: AdapterErrorKind;
  checkedAt: string;
}

export interface AuthMethod {
  method: "cas" | "saml2" | "oauth2" | "jw_password" | "xg_password" | "form";
  accountHint?: string;
}

export interface AuthStart {
  sessionId: string;
  /** 本机回环绑定页地址；一次性令牌在 URL 中，禁止打印完整 URL。 */
  url: string;
  expiresAt: string;
}

export interface AuthResult {
  ok: boolean;
  /** 仅用于 UI 展示的掩码账号，例如 2023****01。 */
  maskedSubject?: string;
  /** 随机不透明标识，云端与日志均只使用该值；不得由学号推导。 */
  subjectRef?: string;
  error?: AdapterError;
}

export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  has(key: string): Promise<boolean>;
}

export interface HttpRequest {
  method: "GET" | "POST";
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface HttpTransport {
  /** 必须校验 URL 主机在 egressAllowlist 内，并拒绝重定向到白名单外。 */
  request(input: HttpRequest): Promise<HttpResponse>;
}

export interface RedactedLogger {
  debug(fields: Record<string, unknown>, message: string): void;
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

export interface Clock {
  now(): Date;
}

export interface AdapterEnvironment {
  schoolId: string;
  dataDir: string;
  secrets: SecretStore;
  http: HttpTransport;
  clock: Clock;
  logger: RedactedLogger;
}

export interface InvokeOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  idempotencyKey?: string;
}

export interface CampusAdapter {
  readonly manifest: AdapterManifest;

  /** 探测当前登录态下各能力是否可用；不得发起写操作。 */
  probe(env: AdapterEnvironment): Promise<CapabilityReport[]>;

  /** 打开本机绑定页；只返回回环 URL，不接触用户输入的凭据。 */
  startAuth(env: AdapterEnvironment, method: AuthMethod): Promise<AuthStart>;

  /** 绑定页完成后由连接器调用；返回掩码账号与随机 subjectRef。 */
  completeAuth(env: AdapterEnvironment, sessionId: string): Promise<AuthResult>;

  /** capability 必须在 manifest.capabilities 内，否则返回 UNSUPPORTED_CAPABILITY。 */
  invoke<T = unknown>(
    env: AdapterEnvironment,
    capability: CampusCapability,
    input: Record<string, unknown>,
    options?: InvokeOptions
  ): Promise<T>;

  logout(env: AdapterEnvironment): Promise<void>;

  dispose(): Promise<void>;
}
