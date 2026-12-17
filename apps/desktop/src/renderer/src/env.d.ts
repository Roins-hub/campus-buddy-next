/// <reference types="vite/client" />

interface CampusBuddyBridge {
  versions: {
    electron: string
    chrome: string
    node: string
  }
}

interface Window {
  campusBuddy: CampusBuddyBridge
}
