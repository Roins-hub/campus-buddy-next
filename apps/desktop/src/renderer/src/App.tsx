import type { JSX } from 'react'

const services = [
  {
    name: '本地智能体运行时',
    detail: 'camel-ai · FastAPI · 127.0.0.1:8765',
    status: '待接入'
  },
  {
    name: '校园连接器',
    detail: 'MCP stdio · 门户 / 教务 / 学工',
    status: '待接入'
  },
  {
    name: '云端控制面',
    detail: 'FastAPI · PostgreSQL · Valkey · 对象存储',
    status: '待接入'
  }
] as const

function App(): JSX.Element {
  const versions = window.campusBuddy?.versions

  return (
    <main className="min-h-screen bg-slate-950 px-10 py-12 text-slate-100">
      <div className="mx-auto flex max-w-3xl flex-col gap-10">
        <header className="flex flex-col gap-3">
          <span className="text-xs font-medium tracking-[0.3em] text-emerald-400 uppercase">
            Campus Buddy
          </span>
          <h1 className="text-3xl font-semibold">校园搭子 · 桌面端骨架</h1>
          <p className="text-sm leading-relaxed text-slate-400">
            当前为占位界面，用于验证 Electron 主进程、预加载桥接与 React 渲染链路是否连通。
            业务能力将在契约确认后接入本地运行时与校园连接器。
          </p>
        </header>

        <section className="grid gap-4 sm:grid-cols-3">
          {services.map((service) => (
            <article
              key={service.name}
              className="rounded-xl border border-white/10 bg-white/5 p-5 backdrop-blur"
            >
              <h2 className="text-sm font-medium text-slate-100">{service.name}</h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">{service.detail}</p>
              <span className="mt-4 inline-flex rounded-full bg-amber-400/10 px-2.5 py-1 text-xs text-amber-300">
                {service.status}
              </span>
            </article>
          ))}
        </section>

        <footer className="rounded-xl border border-white/10 bg-slate-900/60 p-5 text-xs text-slate-400">
          <p>
            Electron {versions?.electron ?? '—'} · Chromium {versions?.chrome ?? '—'} · Node{' '}
            {versions?.node ?? '—'}
          </p>
          <p className="mt-2">
            占位入口：src/main/index.ts（主进程）、src/preload/index.ts（桥接）、
            src/renderer/src/App.tsx（界面）。
          </p>
        </footer>
      </div>
    </main>
  )
}

export default App
