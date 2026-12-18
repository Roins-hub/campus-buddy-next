import type { JSX } from 'react'

export type NavIconName =
  | 'assistant'
  | 'community'
  | 'notify'
  | 'today'
  | 'schedule'
  | 'grades'
  | 'exams'
  | 'import'
  | 'me'
  | 'privacy'
  | 'theme'

const PATHS: Record<NavIconName, JSX.Element> = {
  assistant: (
    <>
      <path d="M3 6.5A2.5 2.5 0 0 1 5.5 4h5A2.5 2.5 0 0 1 13 6.5v3A2.5 2.5 0 0 1 10.5 12H8l-2.8 2.2c-.4.3-.7.1-.7-.4V12A2.5 2.5 0 0 1 3 9.5z" />
      <path d="M6.2 8.2h3.6M6.2 6.4h4.6" />
    </>
  ),
  community: (
    <>
      <circle cx="6" cy="5.5" r="2" />
      <path d="M2.5 13c0-2 1.6-3.4 3.5-3.4s3.5 1.4 3.5 3.4" />
      <path d="M10.5 4.2a2 2 0 0 1 0 2.7M11.6 9.9c1.1.4 1.9 1.4 1.9 3.1" />
    </>
  ),
  notify: (
    <>
      <path d="M8 2.2a4 4 0 0 0-4 4v2.3L2.7 11h10.6L12 8.5V6.2a4 4 0 0 0-4-4z" />
      <path d="M6.4 12.7a1.7 1.7 0 0 0 3.2 0" />
    </>
  ),
  today: (
    <>
      <circle cx="8" cy="8" r="3.2" />
      <path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.6 3.6l1 1M11.4 11.4l1 1M12.4 3.6l-1 1M4.6 11.4l-1 1" />
    </>
  ),
  schedule: (
    <>
      <rect x="2.5" y="3.5" width="11" height="10" rx="2" />
      <path d="M2.5 6.5h11M5.5 2.2v2.6M10.5 2.2v2.6M5.5 9.5h2M8.5 9.5h2" />
    </>
  ),
  grades: (
    <>
      <path d="M8 2.4l1.6 3.2 3.6.5-2.6 2.5.6 3.5L8 10.4l-3.2 1.7.6-3.5L2.8 6.1l3.6-.5z" />
    </>
  ),
  exams: (
    <>
      <path d="M4 2.5h5.5L12.5 5.5v8H4z" />
      <path d="M9.2 2.5v3h3.3M5.8 8.2h4.4M5.8 10.4h3.2" />
    </>
  ),
  import: (
    <>
      <path d="M8 10.5V2.8M5 5.6l3-3 3 3" />
      <path d="M2.8 10.5v1.7c0 .6.5 1.1 1.1 1.1h8.2c.6 0 1.1-.5 1.1-1.1v-1.7" />
    </>
  ),
  me: (
    <>
      <circle cx="8" cy="5.2" r="2.4" />
      <path d="M3 13.2c0-2.4 2.2-4 5-4s5 1.6 5 4" />
    </>
  ),
  privacy: (
    <>
      <path d="M8 2.2l4.6 1.7v3.6c0 2.7-1.8 4.8-4.6 6.3-2.8-1.5-4.6-3.6-4.6-6.3V3.9z" />
      <path d="M6.2 8l1.3 1.3 2.4-2.6" />
    </>
  ),
  theme: (
    <>
      <circle cx="8" cy="8" r="5.4" />
      <path d="M8 2.6a5.4 5.4 0 0 1 0 10.8z" fill="currentColor" stroke="none" />
    </>
  )
}

export function NavIcon({
  name,
  className = ''
}: {
  name: NavIconName
  className?: string
}): JSX.Element {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-4 w-4 shrink-0 ${className}`}
    >
      {PATHS[name]}
    </svg>
  )
}
