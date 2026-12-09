import { contextBridge, ipcRenderer, webUtils } from "electron"
import {
  DragCancelEvent,
  IpcTransportPort,
  WindowSnapshotChannel,
  storageSnapshotNames,
  type WindowSnapshot,
} from "../shared/ipc-transport"
import { windowBootstrapFromArguments } from "../shared/window-bootstrap"

ipcRenderer.on(IpcTransportPort, (event) => {
  const port = event.ports[0]

  if (port) window.postMessage(IpcTransportPort, "*", [port])
})

ipcRenderer.on(DragCancelEvent, () => window.dispatchEvent(new Event(DragCancelEvent)))

const bootstrap = windowBootstrapFromArguments(process.argv)

// Asked before the page runs, so the stores the shell reads are hydrated on the first render.
const snapshot: Promise<WindowSnapshot> = ipcRenderer
  .invoke(WindowSnapshotChannel, storageSnapshotNames(bootstrap.id))
  .catch(() => ({ storage: {} }))

contextBridge.exposeInMainWorld("electron", {
  windowID: bootstrap.id,
  bootstrap,
  storageSnapshot: snapshot.then((snapshot) => snapshot.storage),
  plugins: snapshot.then((snapshot) => snapshot.plugins),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  comboWarp: (payload: unknown) => ipcRenderer.invoke("combostore:warp", payload),
  comboMusicStream: (query: string) => ipcRenderer.invoke("combostore:music:stream", query),
  comboJailbreaks: (endpoint: string) => ipcRenderer.invoke("combostore:jailbreaks", endpoint),
  comboGptUsage: () => ipcRenderer.invoke("combostore:gpt-usage"),
  comboClaudeUsage: () => ipcRenderer.invoke("combostore:claude-usage"),
  comboPlugins: (payload: unknown) => ipcRenderer.invoke("combostore:plugins", payload),
  comboUpdate: (payload: unknown) => ipcRenderer.invoke("combostore:update", payload),
  onComboUpdateProgress: (cb: (data: unknown) => void) => {
    const handler = (_evt: unknown, data: unknown) => cb(data)
    ipcRenderer.on("combostore:update:progress", handler)
    return () => ipcRenderer.removeListener("combostore:update:progress", handler)
  },
})
