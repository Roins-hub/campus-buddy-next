'use client'

import { useEffect, useState } from 'react'

import { readProblem, redirectIfUnauthorized, apiFetch } from '@/lib/client'
import type { AdminSchool, AdminSchoolListResponse } from '@/lib/types'

/** 内容配置页签共用：加载学校列表（最多 100 所）供学校选择器使用。 */
export function useAdminSchools(): {
  schools: AdminSchool[]
  loading: boolean
  error: string | null
} {
  const [schools, setSchools] = useState<AdminSchool[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const load = async (): Promise<void> => {
      try {
        const response = await apiFetch('/api/admin/schools?limit=100', { cache: 'no-store' })
        if (redirectIfUnauthorized(response)) return
        if (!response.ok) {
          const problem = await readProblem(response)
          if (!cancelled) setError(problem.message ?? '加载学校列表失败')
          return
        }
        const body = (await response.json()) as AdminSchoolListResponse
        if (!cancelled) setSchools(body.items)
      } catch {
        if (!cancelled) setError('加载学校列表失败，请检查控制面是否可用')
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [])

  return { schools, loading, error }
}
