/**
 * 桌面端更新清单验签默认公钥（Ed25519 32 字节原始公钥 base64，公开信息，可入仓库）。
 * 运行时可被环境变量 CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY 覆盖（测试/预发/轮换密钥时使用）；
 * 对应私钥种子只保存在发布流水线秘密/运维本地，不落仓库。
 */
export const DEFAULT_UPDATE_PUBLIC_KEY = 'Jij3iw5kWcRFn3Jxuncz/ZSLWsDibwpEet59+T2j3FA='
