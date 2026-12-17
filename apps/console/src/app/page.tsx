import { redirect } from 'next/navigation'

import { readAdminToken } from '@/lib/control-plane'

export default async function HomePage() {
  const token = await readAdminToken()
  redirect(token ? '/queue' : '/login')
}
