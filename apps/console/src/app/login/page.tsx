import { redirect } from 'next/navigation'

import { readAdminToken } from '@/lib/control-plane'

import { LoginForm } from './LoginForm'

export default async function LoginPage() {
  const token = await readAdminToken()
  if (token) redirect('/queue')
  return (
    <main className="login-wrap">
      <div className="login-card">
        <p className="brand-kicker">Campus Buddy Console</p>
        <h1>校园搭子管理台</h1>
        <p className="muted">
          请输入控制面配置的管理员令牌（CAMPUS_CP_ADMIN_TOKEN，仅本地/测试环境启用）。
          令牌只保存在服务端 httpOnly Cookie 中，浏览器脚本不可读取。
        </p>
        <LoginForm />
      </div>
    </main>
  )
}
