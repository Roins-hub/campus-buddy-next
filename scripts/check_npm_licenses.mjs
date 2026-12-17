#!/usr/bin/env node
// 桌面端 npm 依赖许可门禁（SCA）。规则见 scripts/license_policy.json。
// 用法：node scripts/check_npm_licenses.mjs apps/desktop
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const policy = JSON.parse(fs.readFileSync(path.join(scriptDir, 'license_policy.json'), 'utf8'))
const deny = policy.deny.map((pattern) => new RegExp(pattern, 'i'))
const allowed = new Set(policy.allowed)
const review = policy.review

const projectDir = path.resolve(process.argv[2] ?? 'apps/desktop')
const lockPath = path.join(projectDir, 'package-lock.json')
const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'))

function normalize(raw) {
  if (!raw) return []
  const value = typeof raw === 'string' ? raw : raw.type || ''
  if (!value) return []
  return value
    .split(/\s+(?:OR|AND)\s+/i)
    .map((part) => part.replace(/^\(|\)$/g, '').trim())
    .filter(Boolean)
}

const failures = []
const reviews = []
let checked = 0

for (const [pkgPath, info] of Object.entries(lock.packages ?? {})) {
  if (!pkgPath || !pkgPath.startsWith('node_modules/')) continue
  const name = pkgPath.replace(/^node_modules\//, '')
  let license = info.license
  if (!license) {
    try {
      const pkgJson = JSON.parse(fs.readFileSync(path.join(projectDir, pkgPath, 'package.json'), 'utf8'))
      license = pkgJson.license
    } catch {
      license = ''
    }
  }
  checked += 1
  const tokens = normalize(license)
  if (tokens.length === 0) {
    failures.push(`${name}@${info.version ?? '?'}: 未识别到许可证信息`)
    continue
  }
  for (const token of tokens) {
    if (deny.some((pattern) => pattern.test(token))) {
      failures.push(`${name}@${info.version ?? '?'}: 命中拒绝许可 ${token}`)
    } else if (allowed.has(token)) {
      continue
    } else if (Object.prototype.hasOwnProperty.call(review, token)) {
      reviews.push(`${name}@${info.version ?? '?'}: ${token}（${review[token]}）`)
    } else {
      failures.push(`${name}@${info.version ?? '?'}: 未在白名单中的许可 ${token}`)
    }
  }
}

for (const item of [...new Set(reviews)].sort()) {
  console.log(`REVIEW: ${item}`)
}

if (failures.length > 0) {
  console.log(`FAILED: npm 许可门禁未通过（${failures.length} 项，检查 ${checked} 个依赖）`)
  for (const item of failures) console.log(`  - ${item}`)
  process.exit(1)
}

console.log(`OK: npm 许可门禁通过（${checked} 个依赖，${new Set(reviews).size} 项待法务复核）`)
