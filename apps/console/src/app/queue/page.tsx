import { redirect } from 'next/navigation'

import { ConsoleClient } from '@/components/ConsoleClient'
import { readAdminToken } from '@/lib/control-plane'

export default async function QueuePage() {
  const token = await readAdminToken()
  if (!token) redirect('/login')
  return <ConsoleClient />
}
