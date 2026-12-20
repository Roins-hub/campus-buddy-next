/**
 * 构建桌面端内置 Python 侧车（PyInstaller 单文件可执行程序）并暂存到 sidecar-dist/。
 *
 * 产物结构（electron-builder extraResources 会复制到 resources/sidecar/）：
 *   sidecar-dist/connector/campus-connector(.exe)
 *   sidecar-dist/agent-runtime/campus-agent-runtime(.exe)
 *   sidecar-dist/contracts/example-univ.profile.yaml
 *   sidecar-dist/fixtures/example-univ/*
 *
 * 前置：apps/campus-connector/.venv 与 apps/agent-runtime/.venv 已按 pyproject 安装依赖；
 * 缺少 PyInstaller 时会尝试通过 uv pip install 自动安装。用法：npm run sidecar:build
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const desktopDir = resolve(scriptDir, '..')
const repoRoot = resolve(desktopDir, '..', '..')
const distRoot = join(desktopDir, 'sidecar-dist')
const workRoot = join(desktopDir, '.sidecar-build')
const isWin = process.platform === 'win32'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} 失败（exit=${result.status ?? 'unknown'}）`)
  }
}

function ensurePyInstaller(python) {
  const check = spawnSync(python, ['-m', 'PyInstaller', '--version'], { stdio: 'ignore' })
  if (check.status === 0) return
  console.log('[sidecar] 未检测到 PyInstaller，尝试通过 uv 安装…')
  run('uv', ['pip', 'install', '--python', python, 'pyinstaller'])
}

function buildOne({ appDir, name, entry, pyInstallerArgs, outputSubdir }) {
  const python = isWin
    ? join(appDir, '.venv', 'Scripts', 'python.exe')
    : join(appDir, '.venv', 'bin', 'python')
  if (!existsSync(python)) {
    throw new Error(`缺少 Python 虚拟环境：${python}（请先在 ${appDir} 执行 uv sync）`)
  }
  ensurePyInstaller(python)
  const distDir = join(distRoot, outputSubdir)
  const workDir = join(workRoot, outputSubdir)
  rmSync(distDir, { recursive: true, force: true })
  rmSync(workDir, { recursive: true, force: true })
  mkdirSync(distDir, { recursive: true })
  mkdirSync(workDir, { recursive: true })
  console.log(`[sidecar] 构建 ${name}…`)
  run(python, [
    '-m',
    'PyInstaller',
    '--noconfirm',
    '--clean',
    '--onefile',
    '--name',
    name,
    '--paths',
    join(appDir, 'src'),
    '--distpath',
    distDir,
    '--workpath',
    join(workDir, 'work'),
    '--specpath',
    join(workDir, 'spec'),
    ...pyInstallerArgs,
    join(appDir, entry)
  ])
  const exe = join(distDir, isWin ? `${name}.exe` : name)
  if (!existsSync(exe)) throw new Error(`未找到侧车产物：${exe}`)
  const sizeMb = (statSync(exe).size / 1024 / 1024).toFixed(1)
  console.log(`[sidecar] ${name} 完成：${exe}（${sizeMb} MB）`)
}

if (existsSync(distRoot)) {
  // 清空旧产物，保留 .gitkeep 占位
  for (const entry of ['connector', 'agent-runtime', 'contracts', 'fixtures']) {
    rmSync(join(distRoot, entry), { recursive: true, force: true })
  }
} else {
  mkdirSync(distRoot, { recursive: true })
}
mkdirSync(workRoot, { recursive: true })

buildOne({
  appDir: join(repoRoot, 'apps', 'campus-connector'),
  name: 'campus-connector',
  entry: join('scripts', 'pyinstaller_entry.py'),
  outputSubdir: 'connector',
  pyInstallerArgs: ['--collect-submodules', 'mcp.server', '--collect-submodules', 'keyring', '--collect-submodules', 'anyio']
})

buildOne({
  appDir: join(repoRoot, 'apps', 'agent-runtime'),
  name: 'campus-agent-runtime',
  entry: join('scripts', 'pyinstaller_entry.py'),
  outputSubdir: 'agent-runtime',
  pyInstallerArgs: [
    '--collect-all',
    'uvicorn',
    '--collect-submodules',
    'campus_buddy_agent_runtime',
    '--collect-all',
    'fastapi',
    '--collect-all',
    'starlette',
    '--collect-all',
    'pydantic',
    '--collect-all',
    'pydantic_settings',
    '--collect-submodules',
    'anyio'
  ]
})

// 示例学校 profile 与匿名化 HTML fixture（随包内置，供 example-univ 离线演示/真实模式使用）
const contractsOut = join(distRoot, 'contracts')
mkdirSync(contractsOut, { recursive: true })
cpSync(
  join(repoRoot, 'packages', 'contracts', 'school-profile', 'examples', 'example-univ.profile.yaml'),
  join(contractsOut, 'example-univ.profile.yaml')
)
const fixturesOut = join(distRoot, 'fixtures', 'example-univ')
mkdirSync(fixturesOut, { recursive: true })
cpSync(
  join(repoRoot, 'apps', 'campus-connector', 'tests', 'fixtures', 'example-univ'),
  fixturesOut,
  { recursive: true }
)

console.log(`[sidecar] 全部完成，产物目录：${distRoot}`)
