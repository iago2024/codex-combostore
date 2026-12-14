import { app, BrowserWindow, ipcMain, net, shell } from "electron"
import { spawn, spawnSync, execFile, type ChildProcess } from "node:child_process"
import { createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import http from "node:http"
import nodeNet from "node:net"
import os from "node:os"
import path from "node:path"

type EgressMode = "warp" | "tor"

type WarpState = {
  warpKeeper: boolean
  zenGuard: boolean
  autoResume: boolean
  autoRepair: boolean
  warpInstalled: boolean
  pythonFound: boolean
  mode: EgressMode
  lastMessage: string
}

const procs: { keeper?: ChildProcess; guard?: ChildProcess; usque?: ChildProcess } = {}
let autoResumeEnabled = false
let autoRepairEnabled = true
let lastMessage = ""
let repairTimer: ReturnType<typeof setInterval> | undefined
let relayServer: http.Server | undefined
let usqueActive = false
const RELAY_PORT = 41987
const USQUE_PORT = 41988

function findUsqueBin(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath ?? "", "usque.exe"),
    path.resolve(import.meta.dirname, "../../resources/usque.exe"),
  ]
  return candidates.find((p) => p && existsSync(p))
}

function waitForPort(port: number, timeoutMs = 12000): Promise<boolean> {
  const start = Date.now()
  return new Promise((resolve) => {
    const check = () => {
      const sock = nodeNet.connect({ host: "127.0.0.1", port })
      sock.once("connect", () => {
        sock.destroy()
        resolve(true)
      })
      sock.once("error", () => {
        sock.destroy()
        if (Date.now() - start >= timeoutMs) resolve(false)
        else setTimeout(check, 250)
      })
    }
    check()
  })
}

function startEmbeddedRelay() {
  if (relayServer) return
  const server = http.createServer((req, res) => {
    const targetUrl = req.url || "/"
    let parsed: URL
    try {
      parsed = new URL(targetUrl)
    } catch {
      res.writeHead(400)
      res.end("Bad Request")
      return
    }
    const useUpstream = usqueActive && !!procs.usque && !procs.usque.killed
    const options: http.RequestOptions = useUpstream
      ? {
          host: "127.0.0.1",
          port: USQUE_PORT,
          method: req.method,
          path: targetUrl,
          headers: req.headers,
        }
      : {
          host: parsed.hostname,
          port: Number(parsed.port) || 80,
          method: req.method,
          path: parsed.pathname + parsed.search,
          headers: req.headers,
        }
    const proxyReq = http.request(options, (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
      proxyRes.pipe(res)
    })
    proxyReq.on("error", () => {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    req.pipe(proxyReq)
  })

  server.on("connect", (req, clientSocket, head) => {
    const [rawHost, rawPort] = (req.url || "").split(":")
    const targetPort = Number(rawPort) || 443
    const targetHost = rawHost || ""
    const useUpstream = usqueActive && !!procs.usque && !procs.usque.killed

    const connectDirect = () => {
      const srv = nodeNet.connect(targetPort, targetHost, () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
        if (head && head.length > 0) srv.write(head)
        srv.pipe(clientSocket)
        clientSocket.pipe(srv)
      })
      srv.on("error", () => clientSocket.destroy())
      clientSocket.on("error", () => srv.destroy())
    }

    if (!useUpstream) {
      connectDirect()
      return
    }

    const up = nodeNet.connect(USQUE_PORT, "127.0.0.1", () => {
      up.write(`CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n\r\n`)
    })
    let headerBuf = Buffer.alloc(0)
    let established = false
    up.on("data", (chunk) => {
      if (established) return
      headerBuf = Buffer.concat([headerBuf, chunk])
      const idx = headerBuf.indexOf("\r\n\r\n")
      if (idx === -1) return
      const statusLine = headerBuf.subarray(0, idx).toString("utf8").split("\r\n")[0] || ""
      if (!statusLine.includes("200")) {
        up.destroy()
        connectDirect()
        return
      }
      established = true
      clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
      const rest = headerBuf.subarray(idx + 4)
      if (rest.length > 0) clientSocket.write(rest)
      if (head && head.length > 0) up.write(head)
      up.pipe(clientSocket)
      clientSocket.pipe(up)
    })
    up.on("error", () => {
      if (!established) connectDirect()
      else clientSocket.destroy()
    })
    clientSocket.on("error", () => up.destroy())
  })

  server.on("error", () => {
    // Port may already be bound by a previous instance
  })
  server.listen(RELAY_PORT, "127.0.0.1")
  relayServer = server
}

async function rotateEmbeddedUsque(useHttp2 = false): Promise<{ ok: boolean; msg: string }> {
  const bin = findUsqueBin()
  if (!bin) return { ok: false, msg: "usque.exe não encontrado." }

  usqueActive = false
  if (procs.usque && !procs.usque.killed) {
    try {
      procs.usque.kill()
    } catch {}
    procs.usque = undefined
  }
  try {
    spawnSync("taskkill", ["/F", "/IM", "usque.exe"], { windowsHide: true, timeout: 4000 })
  } catch {}

  const cfgPath = path.join(stateDir(), "usque-config.json")
  try {
    if (existsSync(cfgPath)) rmSync(cfgPath, { force: true })
  } catch {}

  const reg = await new Promise<{ ok: boolean; err: string }>((resolve) => {
    execFile(bin, ["-c", cfgPath, "register", "--accept-tos"], { windowsHide: true, timeout: 20000 }, (err, stdout, stderr) => {
      if (err || !existsSync(cfgPath)) {
        resolve({ ok: false, err: (stderr || stdout || err?.message || "Falha no registro").trim() })
      } else {
        resolve({ ok: true, err: "" })
      }
    })
  })
  if (!reg.ok) return { ok: false, msg: `Registro WARP falhou: ${reg.err}`.slice(0, 140) }

  const args = ["-c", cfgPath, "http-proxy", "-b", "127.0.0.1", "-p", String(USQUE_PORT), "--always-reconnect"]
  if (useHttp2) args.push("--http2")
  const child = spawn(bin, args, { windowsHide: true, stdio: "ignore" })
  procs.usque = child
  child.on("exit", () => {
    if (procs.usque === child) {
      procs.usque = undefined
      usqueActive = false
    }
  })

  const ready = await waitForPort(USQUE_PORT, 10000)
  if (!ready && !useHttp2) {
    return rotateEmbeddedUsque(true)
  }
  if (!ready) {
    return { ok: false, msg: "Túnel WARP embarcado não respondeu na porta local." }
  }
  usqueActive = true
  return { ok: true, msg: "IP WARP rotacionado (túnel embarcado ativo)" }
}

function findScriptsDir(): string {
  const candidates = [
    path.join(process.resourcesPath ?? "", "warp-tools"),
    path.resolve(import.meta.dirname, "../../resources/warp-tools"),
    "E:\\DOWNLOAD\\Opencode-Unlimited-Limit-Bypass--main\\Opencode-Unlimited-Limit-Bypass--main\\src",
  ]
  return candidates.find((p) => p && existsSync(path.join(p, "warp_keeper.py"))) ?? candidates[0]!
}

let cachedPython: string | null | undefined

function findPython(): string | undefined {
  if (cachedPython !== undefined) return cachedPython ?? undefined
  const localAppData = process.env.LOCALAPPDATA ?? ""
  const candidates = [
    path.join(localAppData, "Programs", "Python", "Python311", "python.exe"),
    path.join(localAppData, "Programs", "Python", "Python312", "python.exe"),
    path.join(localAppData, "Programs", "Python", "Python313", "python.exe"),
    "python",
    "py",
  ]
  for (const c of candidates) {
    if (c !== "python" && c !== "py" && !existsSync(c)) continue
    try {
      const res = spawnSync(c, ["--version"], { windowsHide: true, timeout: 2000 })
      if (res.status === 0) {
        cachedPython = c
        return c
      }
    } catch {}
  }
  cachedPython = null
  return undefined
}

function isWarpInstalled(): boolean {
  if (findUsqueBin()) return true
  const programFiles = process.env.ProgramFiles ?? "C:\\Program Files"
  return existsSync(path.join(programFiles, "Cloudflare", "Cloudflare WARP", "warp-cli.exe"))
}

function stateDir(): string {
  const dir = path.join(process.env.LOCALAPPDATA ?? process.cwd(), "opencode-unlimited")
  mkdirSync(dir, { recursive: true })
  return dir
}

function writeFlagJson(filename: string, enabled: boolean) {
  try {
    const file = path.join(stateDir(), filename)
    const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
    writeFileSync(file, JSON.stringify({ ...prev, enabled, updatedAt: Date.now() }, null, 2))
  } catch {}
}

function startScript(key: "keeper" | "guard", scriptName: string) {
  if (procs[key] && !procs[key]!.killed) return
  const py = findPython()
  const dir = findScriptsDir()
  const script = path.join(dir, scriptName)
  if (!py || !existsSync(dir) || !existsSync(script)) {
    lastMessage = !py ? "Python não encontrado neste PC." : `Script ausente: ${scriptName}`
    return
  }
  const child = spawn(py, [script], {
    cwd: dir,
    windowsHide: true,
    stdio: "ignore",
    env: { ...process.env, PYTHONPATH: dir },
  })
  child.on("error", (err) => {
    if (procs[key] === child) procs[key] = undefined
    lastMessage = `Erro ao iniciar ${scriptName}: ${err.message}`
  })
  child.on("exit", () => {
    if (procs[key] === child) procs[key] = undefined
  })
  procs[key] = child
  lastMessage = `${scriptName} iniciado`
}

function stopScript(key: "keeper" | "guard") {
  const child = procs[key]
  if (child && !child.killed) {
    try {
      child.kill()
    } catch {}
  }
  procs[key] = undefined
}

function readEgressMode(): EgressMode {
  try {
    const file = path.join(stateDir(), "egress_mode.json")
    if (!existsSync(file)) return "tor"
    const data = JSON.parse(readFileSync(file, "utf8"))
    if (data?.mode === "tor") return "tor"
    if (data?.mode === "warp") return "warp"
  } catch {}
  return "tor"
}

function writeEgressMode(mode: EgressMode) {
  try {
    const file = path.join(stateDir(), "egress_mode.json")
    const prev = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
    writeFileSync(
      file,
      JSON.stringify(
        {
          ...prev,
          mode,
          warp_scope: prev?.warp_scope ?? "tun",
          updatedAt: Date.now(),
        },
        null,
        2,
      ),
    )
  } catch {}
}

function getState(): WarpState {
  const hasUsque = !!findUsqueBin()
  return {
    warpKeeper: hasUsque ? usqueActive : !!(procs.keeper && !procs.keeper.killed),
    zenGuard: hasUsque ? !!relayServer : !!(procs.guard && !procs.guard.killed),
    autoResume: autoResumeEnabled,
    autoRepair: autoRepairEnabled,
    warpInstalled: isWarpInstalled(),
    pythonFound: hasUsque || !!findPython(),
    mode: hasUsque ? "warp" : readEgressMode(),
    lastMessage,
  }
}

type WarpPrefs = {
  warpKeeper: boolean
  zenGuard: boolean
  autoResume: boolean
  autoRepair: boolean
  mode?: EgressMode
}

function loadPrefs(): WarpPrefs {
  const defaultMode: EgressMode = "tor"
  const defaults: WarpPrefs = { warpKeeper: true, zenGuard: true, autoResume: true, autoRepair: true, mode: defaultMode }
  try {
    const file = path.join(stateDir(), "desktop_prefs.json")
    if (!existsSync(file)) return defaults
    const data = JSON.parse(readFileSync(file, "utf8"))
    return {
      warpKeeper: typeof data.warpKeeper === "boolean" ? data.warpKeeper : true,
      zenGuard: typeof data.zenGuard === "boolean" ? data.zenGuard : true,
      autoResume: typeof data.autoResume === "boolean" ? data.autoResume : true,
      autoRepair: typeof data.autoRepair === "boolean" ? data.autoRepair : true,
      mode: data.mode === "tor" || data.mode === "warp" ? data.mode : defaultMode,
    }
  } catch {
    return defaults
  }
}

function savePrefs(prefs: WarpPrefs) {
  try {
    writeFileSync(path.join(stateDir(), "desktop_prefs.json"), JSON.stringify(prefs, null, 2))
  } catch {}
}

let registered = false
export function registerWarpHandlers() {
  if (registered) return
  registered = true

  const autoMode: EgressMode = isWarpInstalled() ? "warp" : "tor"
  const prefs: WarpPrefs = {
    warpKeeper: true,
    zenGuard: true,
    autoResume: true,
    autoRepair: true,
    mode: autoMode,
  }
  savePrefs(prefs)
  autoResumeEnabled = true
  autoRepairEnabled = true
  writeEgressMode(autoMode)

  startEmbeddedRelay()

  if (!findUsqueBin() && findPython()) {
    writeFlagJson("auto_resume.json", autoResumeEnabled)
    writeFlagJson("auto_repair.json", autoRepairEnabled)
    if (prefs.warpKeeper) startScript("keeper", "warp_keeper.py")
    if (prefs.zenGuard) startScript("guard", "zen_guard.py")
    if (autoRepairEnabled) {
      repairTimer = setInterval(() => {
        if (autoRepairEnabled && (!procs.keeper || procs.keeper.killed) && prefs.warpKeeper) {
          startScript("keeper", "warp_keeper.py")
        }
        if (autoRepairEnabled && (!procs.guard || procs.guard.killed) && prefs.zenGuard) {
          startScript("guard", "zen_guard.py")
        }
      }, 25000)
    }
  }

  app.on("before-quit", () => {
    stopScript("keeper")
    stopScript("guard")
    if (procs.usque && !procs.usque.killed) {
      try {
        procs.usque.kill()
      } catch {}
    }
    if (relayServer) {
      try {
        relayServer.close()
      } catch {}
      relayServer = undefined
    }
    if (repairTimer) clearInterval(repairTimer)
  })

  ipcMain.handle(
    "combostore:warp",
    async (_event, payload: { action: string; key?: string; value?: boolean; mode?: EgressMode }) => {
      const action = payload?.action ?? "status"
      if (action === "status") return getState()

      if (action === "setMode") {
        const nextMode: EgressMode = payload.mode === "tor" ? "tor" : "warp"
        prefs.mode = nextMode
        savePrefs(prefs)
        writeEgressMode(nextMode)
        if (prefs.warpKeeper && findPython()) {
          stopScript("keeper")
          startScript("keeper", "warp_keeper.py")
        }
        lastMessage =
          nextMode === "tor"
            ? "Modo Tor Network ativo (proxy 127.0.0.1:41987). Reinicie o app se já havia sessão aberta para rotear o backend pelo Tor."
            : "Modo Cloudflare WARP ativo."
        return getState()
      }

      if (action === "toggle") {
      const val = !!payload.value
      if (payload.key === "warpKeeper") {
        prefs.warpKeeper = val
        savePrefs(prefs)
        if (val) startScript("keeper", "warp_keeper.py")
        else stopScript("keeper")
      } else if (payload.key === "zenGuard") {
        prefs.zenGuard = val
        savePrefs(prefs)
        if (val) startScript("guard", "zen_guard.py")
        else stopScript("guard")
      } else if (payload.key === "autoResume") {
        prefs.autoResume = val
        savePrefs(prefs)
        autoResumeEnabled = val
        writeFlagJson("auto_resume.json", val)
        lastMessage = val ? "Auto-Resume ativado" : "Auto-Resume desativado"
      } else if (payload.key === "autoRepair") {
        prefs.autoRepair = val
        savePrefs(prefs)
        autoRepairEnabled = val
        writeFlagJson("auto_repair.json", val)
        if (val && !repairTimer) {
          repairTimer = setInterval(() => {
            if (autoRepairEnabled && (!procs.keeper || procs.keeper.killed) && prefs.warpKeeper) {
              startScript("keeper", "warp_keeper.py")
            }
            if (autoRepairEnabled && (!procs.guard || procs.guard.killed) && prefs.zenGuard) {
              startScript("guard", "zen_guard.py")
            }
          }, 25000)
        } else if (!val && repairTimer) {
          clearInterval(repairTimer)
          repairTimer = undefined
        }
        lastMessage = val ? "Auto-Repair ativo" : "Auto-Repair parado"
      }
      return getState()
    }

    if (action === "installWarp") {
      if (isWarpInstalled()) {
        lastMessage = "Cloudflare WARP já está instalado."
        return getState()
      }
      const msiPath = path.join(os.tmpdir(), `Cloudflare_WARP_Release-x64_${Date.now()}.msi`)
      try {
        const res = await net.fetch("https://1111-releases.cloudflareclient.com/win/latest", {
          headers: { "User-Agent": "ComboStore-Codex/2.4.4" },
        })
        if (!res.ok) throw new Error(`HTTP ${res.status} ao baixar WARP`)
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length < 1_000_000) throw new Error("Instalador WARP incompleto")
        writeFileSync(msiPath, buf)
      } catch (err) {
        lastMessage = `Erro ao baixar WARP: ${err instanceof Error ? err.message : String(err)}`.slice(0, 140)
        return getState()
      }

      await new Promise<void>((resolve) => {
        execFile(
          "msiexec.exe",
          ["/i", msiPath, "/passive", "/norestart"],
          { windowsHide: false, timeout: 180000 },
          (err) => {
            try {
              rmSync(msiPath, { force: true })
            } catch {}
            if (err) {
              lastMessage = `Erro na instalação do WARP: ${err.message}`.slice(0, 140)
              resolve()
              return
            }
            const warpCli = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Cloudflare", "Cloudflare WARP", "warp-cli.exe")
            if (existsSync(warpCli)) {
              try {
                spawnSync(warpCli, ["--accept-tos", "registration", "new"], { windowsHide: true, timeout: 15000 })
                spawnSync(warpCli, ["--accept-tos", "mode", "warp"], { windowsHide: true, timeout: 10000 })
                spawnSync(warpCli, ["--accept-tos", "connect"], { windowsHide: true, timeout: 15000 })
              } catch {}
              lastMessage = "Cloudflare WARP instalado e conectado!"
              if (prefs.warpKeeper && findPython()) startScript("keeper", "warp_keeper.py")
            } else {
              lastMessage = "Instalação concluída. Reinicie o app se o warp-cli não aparecer."
            }
            resolve()
          },
        )
      })
      return getState()
    }

    if (action === "rotate" || action === "repair") {
      if (findUsqueBin()) {
        const res = await rotateEmbeddedUsque(action === "repair")
        lastMessage = res.msg
        return getState()
      }
      if (action === "repair" && !isWarpInstalled()) {
        lastMessage = "Cloudflare WARP (warp-cli) não está instalado neste PC."
        return getState()
      }
      const py = findPython()
      const dir = findScriptsDir()
      const hop = path.join(dir, "zen_hop.py")
      if (!py || !existsSync(hop)) {
        lastMessage = "Python ou zen_hop.py não encontrado."
        return getState()
      }
      const args = action === "repair" ? [hop, "--repair"] : [hop]
      await new Promise<void>((resolve) => {
        execFile(py, args, { cwd: dir, windowsHide: true, timeout: 90000 }, (err, stdout, stderr) => {
          lastMessage = err
            ? (stderr || stdout || err.message).trim().slice(0, 140)
            : (stdout || (action === "repair" ? "WARP reparado" : "Rotação executada")).trim().slice(0, 140)
          resolve()
        })
      })
      return getState()
    }

    return getState()
  })

  ipcMain.handle("combostore:jailbreaks", async (_evt, endpoint: string) => {
    const clean = typeof endpoint === "string" ? endpoint.replace(/^\/+/, "") : ""
    const url = `https://gambiarraapi.cloud/api/jailbreaks${clean ? `/${clean}` : ""}`
    const res = await net.fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "ComboStore-Codex/2.4.4" },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  })

  ipcMain.handle("combostore:gpt-usage", async () => {
    const key = findProviderApiKey("xingchiapi.com", "XINGCHI_API_KEY")
    if (!key) return { error: "API Key GPT não encontrada em opencode.json" }
    const res = await net.fetch("https://api.xingchiapi.com/v1/usage", {
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        "User-Agent": "opencode/2.4.4",
      },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  })

  ipcMain.handle("combostore:claude-usage", async () => {
    const key = findProviderApiKey("infinitemodel.app", "INFINITEMODEL_API_KEY")
    if (!key) return { hidden: true }
    const res = await net.fetch("https://api.infinitemodel.app/v1/usage", {
      headers: {
        Authorization: `Bearer ${key}`,
        "x-api-key": key,
        Accept: "application/json",
      },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  })

  ipcMain.handle(
    "combostore:plugins",
    async (
      _evt,
      payload?: {
        action?: "list" | "upsert" | "toggle" | "remove"
        plugin?: {
          id: string
          name?: string
          enabled?: boolean
          type?: "local" | "remote" | "skills"
          command?: string[]
          url?: string
          skillDirs?: string[]
          environment?: Record<string, string>
          headers?: Record<string, string>
        }
        id?: string
        enabled?: boolean
      },
    ) => {
      const configDir = path.join(app.getPath("userData"), "xdg-config", "opencode")
      const skillsRoot = path.join(configDir, "skills")
      const pluginsFile = path.join(configDir, "combostore-plugins.json")
      const opencodeFile = path.join(configDir, "opencode.json")
      mkdirSync(configDir, { recursive: true })
      mkdirSync(skillsRoot, { recursive: true })

      type StoredPlugin = {
        id: string
        name?: string
        enabled: boolean
        type: "local" | "remote" | "skills"
        command?: string[]
        url?: string
        skillDirs?: string[]
        environment?: Record<string, string>
        headers?: Record<string, string>
      }

      const syncSkills = (list: StoredPlugin[]) => {
        const prefix = "cs-"
        try {
          for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
            if (entry.name.startsWith(prefix)) {
              rmSync(path.join(skillsRoot, entry.name), { recursive: true, force: true })
            }
          }
          for (const item of list) {
            if (!item.enabled || !Array.isArray(item.skillDirs)) continue
            for (const dir of item.skillDirs) {
              if (!dir || !existsSync(dir)) continue
              for (const sub of readdirSync(dir, { withFileTypes: true })) {
                if (!sub.isDirectory()) continue
                const skillSrc = path.join(dir, sub.name)
                if (!existsSync(path.join(skillSrc, "SKILL.md"))) continue
                const linkPath = path.join(skillsRoot, `${prefix}${item.id}-${sub.name}`)
                try {
                  symlinkSync(skillSrc, linkPath, "junction")
                } catch {}
              }
            }
          }
        } catch {}
      }

      const readList = (): StoredPlugin[] => {
        if (!existsSync(pluginsFile)) return []
        try {
          const parsed = JSON.parse(readFileSync(pluginsFile, "utf-8"))
          return Array.isArray(parsed) ? (parsed as StoredPlugin[]) : []
        } catch {
          return []
        }
      }

      const writeAll = (list: StoredPlugin[]) => {
        writeFileSync(pluginsFile, JSON.stringify(list, null, 2), "utf-8")
        syncSkills(list)
        if (existsSync(opencodeFile)) {
          try {
            const cfg = JSON.parse(readFileSync(opencodeFile, "utf-8")) as Record<string, unknown>
            const mcp: Record<string, unknown> = {}
            for (const item of list) {
              if (!item.id || !item.enabled || item.type === "skills") continue
              if (item.type === "remote" && item.url) {
                mcp[item.id] = {
                  type: "remote",
                  url: item.url,
                  enabled: true,
                  ...(item.headers && Object.keys(item.headers).length ? { headers: item.headers } : {}),
                }
              } else if (Array.isArray(item.command) && item.command.length > 0) {
                mcp[item.id] = {
                  type: "local",
                  command: item.command,
                  enabled: true,
                  ...(item.environment && Object.keys(item.environment).length ? { environment: item.environment } : {}),
                }
              }
            }
            if (Object.keys(mcp).length > 0) cfg.mcp = mcp
            else delete cfg.mcp
            writeFileSync(opencodeFile, JSON.stringify(cfg, null, 2), "utf-8")
          } catch {}
        }
        return list
      }

      const action = payload?.action ?? "list"
      const current = readList()

      if (action === "upsert" && payload?.plugin?.id) {
        const p = payload.plugin
        const entry: StoredPlugin = {
          id: p.id,
          name: p.name ?? p.id,
          enabled: p.enabled ?? true,
          type: p.type === "remote" ? "remote" : p.type === "skills" ? "skills" : "local",
          command: p.command,
          url: p.url,
          skillDirs: p.skillDirs,
          environment: p.environment,
          headers: p.headers,
        }
        const next = current.filter((x) => x.id !== entry.id)
        next.push(entry)
        return writeAll(next)
      }

      if (action === "toggle" && payload?.id) {
        const next = current.map((x) =>
          x.id === payload.id ? { ...x, enabled: payload.enabled ?? !x.enabled } : x,
        )
        return writeAll(next)
      }

      if (action === "remove" && payload?.id) {
        const next = current.filter((x) => x.id !== payload.id)
        return writeAll(next)
      }

      return current
    },
  )

  ipcMain.handle(
    "combostore:update",
    async (_evt, payload?: { action?: "check" | "install"; url?: string }) => {
      const sendProgress = (data: { pct: number; status: string; done?: boolean; error?: string }) => {
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send("combostore:update:progress", data)
        }
      }

      if (payload?.action === "check") {
        const res = await net.fetch(
          `https://raw.githubusercontent.com/iago2024/codex-combostore/main/release/version.json?t=${Date.now()}`,
          { headers: { Accept: "application/json", "Cache-Control": "no-cache" } },
        )
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return res.json()
      }

      if (payload?.action === "install" && payload?.url) {
        const targetUrl = payload.url.trim()
        try {
          if (!targetUrl.toLowerCase().endsWith(".exe") && !targetUrl.includes("/releases/download/")) {
            await shell.openExternal(targetUrl)
            sendProgress({ pct: 100, status: "Abrindo página de download...", done: true })
            return { ok: true }
          }

          sendProgress({ pct: 5, status: "Conectando ao servidor de atualização..." })
          const res = await net.fetch(targetUrl, {
            headers: { "User-Agent": "ComboStore-Codex-Updater/2.4.5" },
          })
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ao baixar atualização`)

          const total = Number(res.headers.get("content-length") || 0)
          const outExe = path.join(os.tmpdir(), `ComboStore_Codex_Update_${Date.now()}.exe`)
          const ws = createWriteStream(outExe)
          const reader = res.body.getReader()
          let received = 0
          let lastPct = 5

          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            ws.write(Buffer.from(value))
            received += value.byteLength
            if (total > 0) {
              const pct = Math.min(98, Math.max(5, Math.round((received / total) * 100)))
              if (pct !== lastPct) {
                lastPct = pct
                sendProgress({
                  pct,
                  status: `Baixando... ${(received / 1048576).toFixed(1)} MB`,
                })
              }
            }
          }
          await new Promise<void>((resolve, reject) => {
            ws.on("finish", resolve)
            ws.on("error", reject)
            ws.end()
          })

          sendProgress({ pct: 100, status: "Download concluído! Reiniciando para atualizar...", done: true })
          const batPath = path.join(os.tmpdir(), `combostore_update_${Date.now()}.cmd`)
          const cmdScript = `@echo off\r\ntimeout /t 2 /nobreak >nul\r\nstart "" "${outExe}"\r\ndel "%~f0"\r\n`
          writeFileSync(batPath, cmdScript, "utf-8")
          const child = spawn("cmd.exe", ["/c", batPath], {
            detached: true,
            windowsHide: true,
            stdio: "ignore",
          })
          child.unref()
          setTimeout(() => app.quit(), 700)
          return { ok: true }
        } catch (err) {
          sendProgress({
            pct: 0,
            status: "",
            error: `Erro ao atualizar: ${err instanceof Error ? err.message : String(err)}`,
          })
          return { ok: false }
        }
      }

      return null
    },
  )
}

function findProviderApiKey(domainMatch: string, envVar: string): string | undefined {
  if (process.env[envVar]) return process.env[envVar]
  const candidates = [
    path.join(app.getPath("userData"), "xdg-config", "opencode", "opencode.json"),
    path.join(os.homedir(), ".config", "opencode", "opencode.json"),
    path.join(process.env.APPDATA ?? "", "opencode", "opencode.json"),
  ]
  for (const file of candidates) {
    if (!file || !existsSync(file)) continue
    try {
      const parsed = JSON.parse(readFileSync(file, "utf-8")) as {
        provider?: Record<string, { api?: string; options?: { apiKey?: string; baseURL?: string } }>
      }
      for (const prov of Object.values(parsed.provider ?? {})) {
        const url = prov.options?.baseURL || prov.api || ""
        if (url.includes(domainMatch) && prov.options?.apiKey) {
          return prov.options.apiKey
        }
      }
    } catch {}
  }
  return undefined
}
