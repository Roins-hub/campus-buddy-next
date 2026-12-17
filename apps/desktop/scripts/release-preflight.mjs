#!/usr/bin/env node
/**
 * P1-E 发布硬化：桌面端发布前预检（ADR-0012）。
 *
 * 用法：
 *   node scripts/release-preflight.mjs [--version 0.1.0] [--platform win32] [--require-signing] [--require-artifacts]
 *
 * 检查内容：
 * - 版本号与 package.json 一致（如传入 --version）；
 * - Windows 发布需提供代码签名证书环境变量（CSC_LINK / CSC_KEY_PASSWORD 或 WIN_CSC_LINK / WIN_CSC_KEY_PASSWORD），
 *   阻止未签名安装包被当作正式发布包；
 * - --require-artifacts 时检查 release/ 下已生成 NSIS 安装包与便携版；
 * - 如配置了 CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY，校验其为 base64 的 32 字节 Ed25519 公钥。
 * 真实证书/Apple 公证/Linux 签名由发布流水线秘密管理，不落仓库。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const args = {}
const argv = process.argv.slice(2)
for (let index = 0; index < argv.length; index += 1) {
  const token = argv[index]
  if (!token.startsWith('--')) continue
  const key = token.slice(2)
  if (key === 'require-signing' || key === 'require-artifacts') {
    args[key] = true
    continue
  }
  const value = argv[index + 1]
  if (value === undefined || value.startsWith('--')) {
    console.error(`release-preflight: 缺少参数值：--${key}`)
    process.exit(1)
  }
  args[key] = value
  index += 1
}

function fail(message) {
  console.error(`release-preflight: ${message}`)
  process.exit(1)
}

const version = String(args.version ?? pkg.version)
if (version !== pkg.version) {
  fail(`版本不一致：--version=${version} 与 package.json=${pkg.version}`)
}
const platform = String(args.platform ?? 'win32')
if (!['win32', 'darwin', 'linux'].includes(platform)) fail(`不支持的平台：${platform}`)

if (args['require-signing'] || platform === 'win32') {
  if (platform === 'win32') {
    const cert = process.env.CSC_LINK ?? process.env.WIN_CSC_LINK ?? ''
    const password =
      process.env.CSC_KEY_PASSWORD ?? process.env.WIN_CSC_KEY_PASSWORD ?? ''
    if (!cert.trim() || !password.trim()) {
      fail(
        '缺少 Windows 代码签名环境变量（CSC_LINK/CSC_KEY_PASSWORD 或 WIN_CSC_LINK/WIN_CSC_KEY_PASSWORD）；未签名包仅用于预览，不得作为正式发布包'
      )
    }
  } else {
    console.error(
      `release-preflight: ${platform} 签名/公证需在对应平台流水线配置（macOS: CSC_LINK/APPLE_ID/APPLE_TEAM_ID；Linux: GPG 签名）`
    )
  }
}

const publicKey = (process.env.CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY ?? '').trim()
if (publicKey) {
  const raw = Buffer.from(publicKey, 'base64')
  if (raw.length !== 32) {
    fail('CAMPUS_DESKTOP_UPDATE_PUBLIC_KEY 必须为 base64 的 32 字节 Ed25519 原始公钥')
  }
}

if (args['require-artifacts']) {
  const releaseDir = join(root, 'release')
  const arch = String(args.arch ?? 'x64')
  const expected = [
    join(releaseDir, `campus-buddy-${version}-${arch}-setup.exe`),
    join(releaseDir, `campus-buddy-${version}-${arch}-portable.exe`)
  ]
  const missing = expected.filter((path) => !existsSync(path))
  if (missing.length > 0) {
    fail(`缺少发布产物：${missing.map((path) => path.replace(`${root}/`, '')).join(', ')}`)
  }
}

console.info(
  `release-preflight OK: version=${version} platform=${platform}` +
    `${publicKey ? ' updatePublicKey=configured' : ' updatePublicKey=unconfigured'}`
)
