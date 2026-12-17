/// <reference types="vite/client" />

import type { CampusBuddyBridge } from '../../shared/bridge'

declare global {
  interface Window {
    campusBuddy: CampusBuddyBridge
  }
}

export {}
