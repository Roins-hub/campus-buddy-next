import type { NextConfig } from 'next'

// 部署在反向代理路径前缀下时设置 NEXT_PUBLIC_BASE_PATH（如 /campus-buddy-admin）；本地开发留空即可
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').replace(/\/+$/, '')

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // 独立部署：构建产物 .next/standalone 自带最小运行时，可由 node server.js 直接启动
  output: 'standalone',
  ...(basePath ? { basePath } : {})
}

export default nextConfig
