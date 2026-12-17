#!/usr/bin/env node
/**
 * P1-E 发布硬化：生成桌面端更新签名清单（ADR-0012）。
 *
 * 用法：
 *   node scripts/release-manifest.mjs --platform win32 --arch x64 --channel stable \
 *     --version 0.2.0 --url https://downloads.example.com/campus-buddy-0.2.0-x64-setup.exe \
 *     --file release/campus-buddy-0.2.0-x64-setup.exe [--notes "更新说明"] [--published-at ISO] \
 *     [--out manifest.json] [--print-public-key]
 *
 * 环境变量：CAMPUS_RELEASE_SIGNING_KEY = base64 编码的 Ed25519 32 字节私钥种子（不落仓库）。
 * 签名原文：campus-buddy-desktop-update-v1\n{platform}\n{arch}\n{channel}\n{version}\n{sha256}\n{downloadUrl}\n{releaseNotes}
 */
import { createHash } from 'node:crypto'
import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'

const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    if (key === 'print-public-key') {
      args.printPublicKey = true
      continue
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`缺少参数值：--${key}`)
    }
    args[key] = value
    index += 1
  }
  return args
}

function fail(message) {
  console.error(`release-manifest: ${message}`)
  process.exit(1)
}

function canonical(fields) {
  return [
    'campus-buddy-desktop-update-v1',
    fields.platform,
    fields.arch,
    fields.channel,
    fields.version,
    fields.sha256,
    fields.downloadUrl,
    fields.releaseNotes ?? ''
  ].join('\n')
}

try {
  const args = parseArgs(process.argv.slice(2))
  const platform = args.platform
  const arch = args.arch
  const channel = args.channel ?? 'stable'
  const version = args.version
  const downloadUrl = args.url
  if (!['win32', 'darwin', 'linux'].includes(platform)) throw new Error('platform 非法')
  if (!['x64', 'arm64'].includes(arch)) throw new Error('arch 非法')
  if (!['stable', 'beta'].includes(channel)) throw new Error('channel 非法')
  if (!version || !SEMVER_RE.test(version)) throw new Error('version 必须为 semver')
  if (!downloadUrl || !downloadUrl.startsWith('https://')) {
    throw new Error('url 必须为 https 地址')
  }

  let sha256 = args.sha256
  let sizeBytes
  if (args.file) {
    const buffer = readFileSync(args.file)
    if (!sha256) sha256 = createHash('sha256').update(buffer).digest('hex')
    sizeBytes = statSync(args.file).size
  }
  if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('需要 --file 或 --sha256（64 位小写十六进制）')
  }
  const seedText = process.env.CAMPUS_RELEASE_SIGNING_KEY ?? ''
  const seed = Buffer.from(seedText, 'base64')
  if (seed.length !== 32) {
    throw new Error('CAMPUS_RELEASE_SIGNING_KEY 必须为 base64 的 32 字节 Ed25519 私钥种子')
  }
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8'
  })
  const publicDer = createPublicKey(privateKey).export({ format: 'der', type: 'spki' })
  const publicRaw = publicDer.subarray(publicDer.length - 32).toString('base64')
  const publishedAt = args['published-at'] ?? new Date().toISOString()
  const releaseNotes = args.notes ?? ''
  const fields = {
    platform,
    arch,
    channel,
    version,
    sha256,
    downloadUrl,
    publishedAt,
    releaseNotes
  }
  const signature = sign(null, Buffer.from(canonical(fields), 'utf8'), privateKey).toString(
    'base64'
  )
  const manifest = { ...fields, signature, sizeBytes }
  if (!releaseNotes) delete manifest.releaseNotes
  const output = `${JSON.stringify(manifest, null, 2)}\n`
  if (args.out) {
    writeFileSync(args.out, output, 'utf8')
  } else {
    process.stdout.write(output)
  }
  if (args.printPublicKey) {
    console.error(`publicKey=${publicRaw}`)
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
