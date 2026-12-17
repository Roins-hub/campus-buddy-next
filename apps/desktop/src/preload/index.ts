import { contextBridge } from 'electron'

// 暴露给渲染进程的最小桥接对象，后续在这里按需增加受控的 IPC 方法
const campusBuddy = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  }
}

contextBridge.exposeInMainWorld('campusBuddy', campusBuddy)

export type CampusBuddyBridge = typeof campusBuddy
