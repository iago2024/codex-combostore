import { createSignal, For, Show } from "solid-js"
import csLogo from "@/assets/cs-logo.png"
import { SpotifyPlayer } from "@/shell/spotify-player"
import { SnowCanvas } from "@/new-session/snow"
import { codexThemeState, initCodexThemeSync } from "@/shell/codex-themes"
import { CodexStylePicker } from "@/shell/style-picker"
import { CodexTelemetryPanel, recordTelemetryUsage } from "@/shell/telemetry-panel"
import { CodexBraveBrowserPanel } from "@/shell/brave-browser-panel"
import { CodexPluginMarketplacePanel } from "@/shell/plugin-marketplace-panel"
import { JailbreaksModal } from "@/composer/jailbreaks-modal"
import {
  activeJailbreak,
  buildCombo2xPrompt,
  clearCombo2xMemory,
  combo2xEnabled,
  combo2xMemoryCount,
  recordCombo2xLearning,
  setCombo2xEnabled,
} from "@/composer/combo2x"

type ComboAndroidApi = {
  getWorkspacePath: () => string
  listFiles: (relPath: string) => string
  readFile: (relPath: string) => string
  writeFile: (relPath: string, content: string) => string
  runCommand: (cmd: string) => string
  listProcesses: () => string
  inspectProcess: (pidOrName: string) => string
  deviceInfo: () => string
  pickAnyFiles?: () => void
  httpPostAsync: (reqId: string, url: string, headersJson: string, body: string) => void
  httpAbort: (reqId: string) => void
  networkStatus?: () => string
  openVpnApp?: (kind: "tor" | "warp") => boolean
  rotateWarpEmbedded?: () => string
}

type AttachedFile = {
  name: string
  relPath: string
  absPath: string
  size: number
  isText?: boolean
  preview?: string
  error?: string
}

type ChatMessage = {
  role: "user" | "assistant"
  display: string
  tools?: string[]
}

type ApiMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string }

type ToolCall = {
  id: string
  type: "function"
  function: { name: string; arguments: string }
}

type SavedSession = {
  id: string
  title: string
  updatedAt: number
  messages: ChatMessage[]
  history: ApiMessage[]
}

type ModelPreset = {
  id: string
  label: string
  baseUrl: string
  model: string
  apiKey: string
  wireApi?: "chat" | "responses" | "anthropic"
  extraHeaders?: Record<string, string>
}

const CFG_URL_KEY = "combostore.mobile.baseUrl"
const CFG_KEY_KEY = "combostore.mobile.apiKey"
const CFG_MODEL_KEY = "combostore.mobile.model"
const CFG_WIRE_KEY = "combostore.mobile.wireApi"
const SESSIONS_KEY = "combostore.mobile.sessions.v1"

const XINGCHI_KEY = "SUA_API_KEY_AQUI"
const XINGCHI_URL = "https://api.xingchiapi.com/v1"
const XINGCHI_HDR = { "User-Agent": "opencode/2.4.4" }
if (typeof window !== "undefined") {
  ;(window as unknown as { __comboMobileGptKey?: string }).__comboMobileGptKey = XINGCHI_KEY
}

const PRESETS: ModelPreset[] = [
  {
    id: "gpt-6.1-sol",
    label: "OpenAI / GPT-6.1 Sol",
    baseUrl: XINGCHI_URL,
    model: "gpt-6.1-sol",
    apiKey: XINGCHI_KEY,
    wireApi: "responses",
    extraHeaders: XINGCHI_HDR,
  },
  {
    id: "step5",
    label: "Nvidia / Step 5 Preview",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    model: "stepfun-ai/step-5-preview",
    apiKey: "SUA_API_KEY_AQUI",
    wireApi: "chat",
  },
  {
    id: "kimi",
    label: "Nvidia / Kimi K3.1 Pro",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    model: "moonshotai/kimi-k3.1-pro",
    apiKey: "SUA_API_KEY_AQUI",
    wireApi: "chat",
  },
  {
    id: "laguna-xs-2.1",
    label: "Nvidia / Laguna XS 2.1",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    model: "poolside/laguna-xs-2.1",
    apiKey: "SUA_API_KEY_AQUI",
    wireApi: "chat",
  },
  {
    id: "polli-glm-5.3",
    label: "Pollinations / GLM 5.3",
    baseUrl: "https://gen.pollinations.ai/v1",
    model: "z-ai/glm-5.3",
    apiKey: "SUA_API_KEY_AQUI",
    wireApi: "chat",
  },
  {
    id: "polli-glm-5.3-flash",
    label: "Pollinations / GLM 5.3 Flash",
    baseUrl: "https://gen.pollinations.ai/v1",
    model: "z-ai/glm-5.3-flash",
    apiKey: "SUA_API_KEY_AQUI",
    wireApi: "chat",
  },
]

const CHAT_TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "Lista arquivos no celular.",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Lê arquivo no celular.",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Escreve arquivo no celular.",
      parameters: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Executa shell Android (sh -c).",
      parameters: { type: "object", properties: { command: { type: "string" } }, required: ["command"] },
    },
  },
  {
    type: "function",
    function: {
      name: "list_processes",
      description: "Lista processos ativos e pacotes instalados no celular/emulador.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "inspect_process",
      description: "Inspeciona /proc/<pid> (cmdline, status, maps) de um processo por PID ou nome.",
      parameters: { type: "object", properties: { target: { type: "string" } }, required: ["target"] },
    },
  },
  {
    type: "function",
    function: {
      name: "device_info",
      description: "Retorna modelo, SDK Android, ABIs e se há root (su) no celular/emulador.",
      parameters: { type: "object", properties: {} },
    },
  },
]

const RESPONSES_TOOLS = CHAT_TOOLS.map((t) => ({
  type: "function",
  name: t.function.name,
  description: t.function.description,
  parameters: t.function.parameters,
}))

const pendingHttp = new Map<string, (raw: string) => void>()
const deltaHandlers = new Map<string, (kind: string, text: string) => void>()

const winObj = window as unknown as {
  __comboHttpCb?: (id: string, raw: string) => void
  __comboHttpDelta?: (id: string, kind: string, text: string) => void
}
winObj.__comboHttpCb = (id, raw) => {
  const resolver = pendingHttp.get(id)
  if (resolver) {
    pendingHttp.delete(id)
    deltaHandlers.delete(id)
    resolver(raw)
  }
}
winObj.__comboHttpDelta = (id, kind, text) => {
  deltaHandlers.get(id)?.(kind, text)
}

function loadSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function MobileApp() {
  initCodexThemeSync()
  const [styleOpen, setStyleOpen] = createSignal(false)
  const [telemetryOpen, setTelemetryOpen] = createSignal(false)
  const [braveOpen, setBraveOpen] = createSignal(false)
  const [pluginsOpen, setPluginsOpen] = createSignal(false)
  const [jailbreaksOpen, setJailbreaksOpen] = createSignal(false)
  const [resetOpen, setResetOpen] = createSignal(false)
  const [netIp, setNetIp] = createSignal("Consultando...")
  const [hasOrbot, setHasOrbot] = createSignal(false)
  const [hasWarp, setHasWarp] = createSignal(false)
  const [resetNote, setResetNote] = createSignal("")
  const [rotatingEmbedded, setRotatingEmbedded] = createSignal(false)

  const rotateEmbeddedNow = () => {
    if (rotatingEmbedded()) return
    setRotatingEmbedded(true)
    setResetNote("Registrando nova identidade WARP embarcada (sem app externo)...")
    window.setTimeout(() => {
      try {
        const raw = getBridge()?.rotateWarpEmbedded?.()
        if (raw) {
          const d = JSON.parse(raw) as { ok?: boolean; ip?: string; msg?: string }
          if (d.ip) setNetIp(d.ip)
          setResetNote(d.msg || (d.ok ? "IP rotacionado!" : "Falha na rotação."))
        } else {
          setResetNote("Bridge WARP embarcada indisponível.")
        }
      } catch {
        setResetNote("Erro ao rotacionar WARP embarcado.")
      } finally {
        setRotatingEmbedded(false)
      }
    }, 30)
  }

  const refreshNetworkStatus = () => {
    setNetIp("Consultando...")
    window.setTimeout(() => {
      try {
        const raw = getBridge()?.networkStatus?.()
        if (raw) {
          const d = JSON.parse(raw) as { ip?: string; hasOrbot?: boolean; hasWarp?: boolean }
          setNetIp(d.ip || "Sem resposta")
          setHasOrbot(!!d.hasOrbot)
          setHasWarp(!!d.hasWarp)
          return
        }
      } catch {}
      setNetIp("Indisponível")
    }, 30)
  }

  const triggerResetDiario = () => {
    try {
      sessionStorage.clear()
      localStorage.setItem("combostore.mobile.resetAt", String(Date.now()))
    } catch {}
    setResetNote("Identidade local limpa. Para trocar o IP do limite diário, use Orbot (Tor) ou WARP abaixo.")
    setResetOpen(true)
    refreshNetworkStatus()
  }
  const bridge = (window as unknown as { ComboAndroid: ComboAndroidApi }).ComboAndroid
  const workspace = bridge.getWorkspacePath()

  const defaultPreset = PRESETS[0]!
  const [baseUrl, setBaseUrl] = createSignal(localStorage.getItem(CFG_URL_KEY) || defaultPreset.baseUrl)
  const [apiKey, setApiKey] = createSignal(localStorage.getItem(CFG_KEY_KEY) ?? defaultPreset.apiKey)
  const [model, setModel] = createSignal(localStorage.getItem(CFG_MODEL_KEY) || defaultPreset.model)
  const [wireApi, setWireApi] = createSignal<"chat" | "responses">(
    (localStorage.getItem(CFG_WIRE_KEY) as "chat" | "responses") || defaultPreset.wireApi || "chat",
  )
  const [showConfig, setShowConfig] = createSignal(false)
  const [showModelMenu, setShowModelMenu] = createSignal(false)
  const [showHistory, setShowHistory] = createSignal(false)

  const [sessions, setSessions] = createSignal<SavedSession[]>(loadSessions())
  const [sessionId, setSessionId] = createSignal<string>(`mob_${Date.now()}`)

  const [input, setInput] = createSignal("")
  const [attachments, setAttachments] = createSignal<AttachedFile[]>([])
  const [busy, setBusy] = createSignal(false)
  const [messages, setMessages] = createSignal<ChatMessage[]>([])
  const [history, setHistory] = createSignal<ApiMessage[]>([])

  ;(window as unknown as { __comboPickedFiles?: (raw: string) => void }).__comboPickedFiles = (raw: string) => {
    try {
      const parsed = JSON.parse(raw) as AttachedFile[]
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((f) => f && f.name && !f.error)
        if (valid.length > 0) setAttachments((prev) => [...prev, ...valid])
      }
    } catch {}
  }

  const formatSize = (bytes: number) => {
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${bytes} B`
  }

  const triggerAttach = () => {
    if (bridge.pickAnyFiles) {
      bridge.pickAnyFiles()
    }
  }

  let activeReqId: string | null = null
  let aborted = false

  const persistCurrentSession = (msgs: ChatMessage[], hist: ApiMessage[]) => {
    if (msgs.length === 0) return
    const id = sessionId()
    const firstUser = msgs.find((m) => m.role === "user")?.display ?? "Conversa"
    const title = firstUser.length > 42 ? `${firstUser.slice(0, 39)}...` : firstUser
    const nextEntry: SavedSession = {
      id,
      title,
      updatedAt: Date.now(),
      messages: msgs,
      history: hist.slice(-20),
    }
    const nextList = [nextEntry, ...sessions().filter((s) => s.id !== id)].slice(0, 30)
    setSessions(nextList)
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(nextList))
    } catch {}
  }

  const startNewSession = () => {
    if (busy()) stopGeneration()
    setSessionId(`mob_${Date.now()}`)
    setMessages([])
    setHistory([])
    setShowHistory(false)
  }

  const openSession = (s: SavedSession) => {
    if (busy()) stopGeneration()
    setSessionId(s.id)
    setMessages(s.messages)
    setHistory(s.history)
    setShowHistory(false)
  }

  const deleteSession = (id: string) => {
    const next = sessions().filter((s) => s.id !== id)
    setSessions(next)
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(next))
    } catch {}
    if (sessionId() === id) startNewSession()
  }

  const applyPreset = (p: ModelPreset) => {
    setBaseUrl(p.baseUrl)
    setModel(p.model)
    setWireApi(p.wireApi ?? "chat")
    if (p.apiKey) setApiKey(p.apiKey)
    else setApiKey(localStorage.getItem(`combostore.mobile.key.${p.id}`) || "")
    localStorage.setItem(CFG_URL_KEY, p.baseUrl)
    localStorage.setItem(CFG_MODEL_KEY, p.model)
    localStorage.setItem(CFG_WIRE_KEY, p.wireApi ?? "chat")
    if (p.apiKey) localStorage.setItem(CFG_KEY_KEY, p.apiKey)
    setShowModelMenu(false)
  }

  const saveConfig = () => {
    const k = apiKey().trim()
    localStorage.setItem(CFG_URL_KEY, baseUrl().trim())
    localStorage.setItem(CFG_KEY_KEY, k)
    localStorage.setItem(CFG_MODEL_KEY, model().trim())
    localStorage.setItem(CFG_WIRE_KEY, wireApi())
    const cur = PRESETS.find((p) => p.model === model().trim())
    if (cur && k) localStorage.setItem(`combostore.mobile.key.${cur.id}`, k)
    setShowConfig(false)
  }

  const execTool = (name: string, rawArgs: string): string => {
    try {
      const args = JSON.parse(rawArgs || "{}") as Record<string, string>
      if (name === "list_files") return bridge.listFiles(args.path ?? ".")
      if (name === "read_file") return bridge.readFile(args.path ?? "")
      if (name === "write_file") return bridge.writeFile(args.path ?? "", args.content ?? "")
      if (name === "run_command") return bridge.runCommand(args.command ?? "")
      if (name === "list_processes") return bridge.listProcesses()
      if (name === "inspect_process") return bridge.inspectProcess(args.target ?? "")
      if (name === "device_info") return bridge.deviceInfo()
      return JSON.stringify({ error: `Tool desconhecida: ${name}` })
    } catch (e) {
      return JSON.stringify({ error: String(e) })
    }
  }

  const stopGeneration = () => {
    aborted = true
    if (activeReqId) {
      bridge.httpAbort(activeReqId)
      const resolver = pendingHttp.get(activeReqId)
      if (resolver) {
        pendingHttp.delete(activeReqId)
        deltaHandlers.delete(activeReqId)
        resolver(JSON.stringify({ status: 0, body: "Interrompido pelo usuário." }))
      }
      activeReqId = null
    }
    setBusy(false)
  }

  const toResponsesInput = (msgs: ApiMessage[]): unknown[] => {
    const out: unknown[] = []
    for (const m of msgs) {
      if (m.role === "user") {
        out.push({ role: "user", content: m.content })
      } else if (m.role === "assistant") {
        if (m.content) out.push({ role: "assistant", content: m.content })
        if (m.tool_calls) {
          for (const tc of m.tool_calls) {
            out.push({
              type: "function_call",
              call_id: tc.id,
              name: tc.function.name,
              arguments: tc.function.arguments,
            })
          }
        }
      } else if (m.role === "tool") {
        out.push({ type: "function_call_output", call_id: m.tool_call_id, output: m.content })
      }
    }
    return out
  }

  const sendMessage = async () => {
    const rawText = input().trim()
    const attached = attachments()
    if ((!rawText && attached.length === 0) || busy()) return
    if (!apiKey().trim()) {
      setShowConfig(true)
      return
    }

    const attachSummary = attached.length
      ? attached
          .map((f) => {
            const base = `[Anexo: ${f.name} | ${formatSize(f.size)} | workspace: ${f.relPath} | abs: ${f.absPath}]`
            return f.isText && f.preview ? `${base}\n\`\`\`\n${f.preview}\n\`\`\`` : base
          })
          .join("\n")
      : ""
    const displayText = [rawText, attached.map((f) => `📎 ${f.name} (${formatSize(f.size)})`).join("  ")]
      .filter(Boolean)
      .join("\n")
    const text = [rawText, attachSummary].filter(Boolean).join("\n\n")

    aborted = false
    setInput("")
    setAttachments([])
    setBusy(true)
    const initialMsgs: ChatMessage[] = [
      ...messages(),
      { role: "user", display: displayText },
      { role: "assistant", display: "..." },
    ]
    setMessages(initialMsgs)
    persistCurrentSession(initialMsgs, history())

    const updateLastAssistant = (display: string, tools?: string[]) => {
      setMessages((prev) => {
        const next = [...prev]
        const idx = next.length - 1
        if (idx >= 0 && next[idx]!.role === "assistant") {
          next[idx] = { role: "assistant", display, tools }
        }
        return next
      })
    }

    const systemPromptBase = combo2xEnabled()
      ? buildCombo2xPrompt(workspace, "").trimEnd()
      : "Você é um assistente técnico direto em português."
    if (combo2xEnabled()) recordCombo2xLearning(workspace, text)

    const systemContent = `${systemPromptBase}\n\nAmbiente: Android (ComboStore Mobile), workspace ${workspace}. Seja conciso e rápido. Tools disponíveis no celular/emulador: list_files, read_file, write_file, run_command, list_processes, inspect_process, device_info.`
    const systemMsg: ApiMessage = { role: "system", content: systemContent }

    const trimmedHistory = history().slice(-10)
    let apiMsgs: ApiMessage[] = [...trimmedHistory, { role: "user", content: text }]
    const usedTools: string[] = []

    const useAnthropic = wireApi() === "anthropic" || baseUrl().includes("infinitemodel.app")
    const useResponses = !useAnthropic && (wireApi() === "responses" || baseUrl().includes("xingchiapi.com"))

    try {
      const cleanBase = baseUrl().trim().replace(/\/+$/, "")
      const endpoint = useAnthropic
        ? `${cleanBase}/messages`
        : useResponses
          ? `${cleanBase}/responses`
          : `${cleanBase}/chat/completions`
      const extra = baseUrl().includes("xingchiapi.com") ? XINGCHI_HDR : {}
      const headers = useAnthropic
        ? JSON.stringify({ "x-api-key": apiKey().trim(), "anthropic-version": "2023-06-01" })
        : JSON.stringify({ Authorization: `Bearer ${apiKey().trim()}`, ...extra })

      for (let step = 0; step < 6; step++) {
        if (aborted) break

        const reqId = `req_${Date.now()}_${step}`
        activeReqId = reqId

        const body = useAnthropic
          ? JSON.stringify({
              model: model().trim(),
              max_tokens: 4096,
              system: systemContent,
              messages: apiMsgs
                .filter((m) => m.role === "user" || m.role === "assistant")
                .map((m) => ({ role: m.role, content: typeof m.content === "string" && m.content ? m.content : "ok" })),
            })
          : useResponses
            ? JSON.stringify({
                model: model().trim(),
                instructions: systemContent,
                input: toResponsesInput(apiMsgs),
                tools: RESPONSES_TOOLS,
                store: false,
                stream: true,
              })
            : JSON.stringify({
                model: model().trim(),
                messages: [systemMsg, ...apiMsgs],
                tools: CHAT_TOOLS,
                stream: true,
                reasoning_effort: "low",
                max_tokens: 2048,
                temperature: 0.4,
              })

        const rawResp = await new Promise<string>((resolve) => {
          pendingHttp.set(reqId, resolve)
          deltaHandlers.set(reqId, (kind, partial) => {
            if (aborted) return
            if (kind === "thinking") updateLastAssistant("Pensando...")
            else if (partial) updateLastAssistant(partial)
          })
          bridge.httpPostAsync(reqId, endpoint, headers, body)
        })
        activeReqId = null

        if (aborted) {
          updateLastAssistant("[Interrompido]")
          break
        }

        const parsed = JSON.parse(rawResp) as { status: number; body: string }
        if (parsed.status < 200 || parsed.status >= 300) {
          updateLastAssistant(`Erro HTTP ${parsed.status}: ${parsed.body.slice(0, 400)}`)
          break
        }

        const data = JSON.parse(parsed.body) as {
          choices?: Array<{ message?: { content?: string | null; tool_calls?: ToolCall[] } }>
          content?: Array<{ type?: string; text?: string }>
          usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number }
        }
        if (useAnthropic) {
          const reply =
            (data.content ?? [])
              .filter((b) => b.type === "text" && b.text)
              .map((b) => b.text!)
              .join("\n")
              .trim() || "(sem texto)"
          recordTelemetryUsage({
            input: data.usage?.input_tokens ?? 0,
            output: data.usage?.output_tokens ?? 0,
            cacheRead: data.usage?.cache_read_input_tokens ?? 0,
            messages: 2,
          })
          apiMsgs = [...apiMsgs, { role: "assistant", content: reply }]
          setHistory(apiMsgs.slice(-12))
          updateLastAssistant(reply)
          persistCurrentSession(messages(), apiMsgs.slice(-12))
          break
        }
        const msg = data.choices?.[0]?.message
        if (!msg) {
          updateLastAssistant("Resposta vazia do modelo.")
          break
        }

        const calls = msg.tool_calls ?? []
        if (calls.length === 0) {
          const reply = (msg.content ?? "").trim() || "(sem texto)"
          const estIn = Math.max(1, Math.round(JSON.stringify(apiMsgs).length / 4))
          const estOut = Math.max(1, Math.round(reply.length / 4))
          recordTelemetryUsage({ input: estIn, output: estOut, messages: 2 })
          apiMsgs = [...apiMsgs, { role: "assistant", content: reply }]
          setHistory(apiMsgs.slice(-12))
          updateLastAssistant(reply, usedTools.length ? [...usedTools] : undefined)
          persistCurrentSession(messages(), apiMsgs.slice(-12))
          break
        }

        apiMsgs = [...apiMsgs, { role: "assistant", content: msg.content ?? null, tool_calls: calls }]
        for (const call of calls) {
          if (aborted) break
          usedTools.push(call.function.name)
          updateLastAssistant(`Executando ${call.function.name}...`, [...usedTools])
          const result = execTool(call.function.name, call.function.arguments)
          apiMsgs = [...apiMsgs, { role: "tool", tool_call_id: call.id, content: result }]
        }
      }
    } catch (err) {
      if (!aborted) updateLastAssistant(`Erro: ${String(err)}`)
    } finally {
      activeReqId = null
      setBusy(false)
      persistCurrentSession(messages(), history())
    }
  }

  const modelLabel = () => {
    const found = PRESETS.find((p) => p.model === model())
    return found ? found.label : model()
  }

  const ComposerBox = () => (
    <div class="relative w-full">
      <Show when={showModelMenu()}>
        <div class="absolute bottom-full left-0 z-50 mb-2 max-h-72 w-64 overflow-y-auto rounded-xl border border-v2-border-border-strong bg-v2-background-bg-base p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.9)]">
          <For each={PRESETS}>
            {(p) => (
              <button
                type="button"
                onClick={() => applyPreset(p)}
                class={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[11px] ${
                  model() === p.model
                    ? "bg-v2-background-bg-layer-02 text-v2-text-text-strong"
                    : "text-v2-text-text-base"
                }`}
              >
                <span>{p.label}</span>
                <Show when={model() === p.model}>
                  <span class="text-v2-text-text-accent">●</span>
                </Show>
              </button>
            )}
          </For>
          <button
            type="button"
            onClick={() => {
              setShowModelMenu(false)
              setShowConfig(true)
            }}
            class="mt-1 w-full rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2.5 py-1.5 text-center text-[10px] text-v2-text-text-accent"
          >
            Configurar outro modelo / key...
          </button>
        </div>
      </Show>

      <div class="rounded-xl border border-v2-border-border-base bg-v2-background-bg-layer-01 p-2 shadow-[0_8px_28px_rgba(0,0,0,0.65)]">
        <Show when={attachments().length > 0}>
          <div class="mb-1.5 flex flex-wrap gap-1.5">
            <For each={attachments()}>
              {(file, idx) => (
                <div class="flex items-center gap-1.5 rounded-md border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-2 py-1 text-[10px] text-v2-text-text-strong">
                  <span class="max-w-[160px] truncate">{file.name}</span>
                  <span class="text-v2-text-text-muted">({formatSize(file.size)})</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx()))}
                    class="ml-0.5 text-v2-text-text-accent hover:text-white"
                  >
                    ✕
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>
        <textarea
          rows={1}
          value={input()}
          onInput={(e) => setInput(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault()
              void sendMessage()
            }
          }}
          placeholder="Ask anything on your phone..."
          class="min-h-[26px] max-h-[84px] w-full resize-none bg-transparent py-0.5 text-xs text-v2-text-text-strong placeholder-v2-text-text-faint outline-none"
        />
        <div class="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              onClick={triggerAttach}
              title="Anexar qualquer arquivo (.exe, .sys, .zip, etc.)"
              class="flex h-7 items-center gap-1 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 px-2 text-[11px] font-medium text-v2-text-text-base hover:border-v2-border-border-strong"
            >
              <span>+</span>
              <span class="text-[10px] text-v2-text-text-muted">Anexar</span>
            </button>
            <button
              type="button"
              onClick={() => setShowModelMenu((v) => !v)}
              class="flex max-w-[135px] items-center gap-1 rounded-md border border-v2-border-border-muted bg-v2-background-bg-layer-02 px-2 py-1 text-[10px] text-v2-text-text-base"
            >
              <span class="truncate">{modelLabel()}</span>
              <span class="shrink-0">▾</span>
            </button>
          </div>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setJailbreaksOpen(true)}
              title={activeJailbreak() ? `Jailbreak: ${activeJailbreak()!.title}` : "Escolher jailbreak"}
              class="flex h-7 max-w-[96px] items-center gap-1 rounded-full border border-v2-border-border-base bg-v2-background-bg-deep px-2 text-[10px] font-medium text-v2-text-text-base"
            >
              <span
                class={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${
                  activeJailbreak() ? "bg-v2-text-text-accent" : "bg-v2-text-text-faint"
                }`}
              />
              <span class="truncate">{activeJailbreak() ? activeJailbreak()!.title : "Jailbreaks"}</span>
            </button>
            <button
              type="button"
              onClick={triggerResetDiario}
              title="Reset Diário (limpar sessão e trocar IP via Tor/WARP)"
              class="flex h-7 items-center gap-1 rounded-full border border-v2-border-border-base bg-v2-background-bg-deep px-2 text-[10px] font-medium text-v2-text-text-base"
            >
              <span class="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={() => setCombo2xEnabled((v) => !v)}
              onContextMenu={(e) => {
                e.preventDefault()
                clearCombo2xMemory()
              }}
              title={`Memória: ${combo2xMemoryCount()}`}
              class="flex h-7 items-center gap-1 rounded-full border border-v2-border-border-base bg-v2-background-bg-deep px-2 text-[10px] font-medium text-v2-text-text-base"
            >
              <span
                class={`inline-block h-1.5 w-1.5 rounded-full ${
                  combo2xEnabled() ? "bg-v2-text-text-accent" : "bg-v2-text-text-faint"
                }`}
              />
              <span>2X</span>
            </button>
            <Show
              when={busy()}
              fallback={
                <button
                  type="button"
                  onClick={() => void sendMessage()}
                  disabled={!input().trim() && attachments().length === 0}
                  class="flex h-7 w-7 items-center justify-center rounded-lg bg-v2-background-bg-accent text-xs font-bold text-white disabled:opacity-40"
                >
                  ↑
                </button>
              }
            >
              <button
                type="button"
                onClick={stopGeneration}
                title="Parar"
                class="flex h-7 w-7 items-center justify-center rounded-lg border border-v2-border-border-strong bg-v2-background-bg-accent text-xs font-bold text-white"
              >
                ■
              </button>
            </Show>
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div class="relative flex h-dvh w-screen overflow-hidden bg-v2-background-bg-deep text-v2-text-text-base">
      <SpotifyPlayer topClass="top-1.5 right-3" />
      <CodexStylePicker open={styleOpen()} onClose={() => setStyleOpen(false)} />
      <CodexTelemetryPanel open={telemetryOpen()} onClose={() => setTelemetryOpen(false)} />
      <JailbreaksModal open={jailbreaksOpen()} onClose={() => setJailbreaksOpen(false)} />
      <Show when={resetOpen()}>
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setResetOpen(false)}
        >
          <div
            class="w-full max-w-[360px] rounded-2xl border border-v2-border-border-strong bg-v2-background-bg-deep p-4 shadow-[0_20px_60px_rgba(0,0,0,0.9)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="mb-2 flex items-center justify-between">
              <div class="text-sm font-bold text-v2-text-text-strong">Reset Diário (IP / VPN)</div>
              <button
                type="button"
                onClick={() => setResetOpen(false)}
                class="rounded px-2 py-0.5 text-xs text-v2-text-text-muted"
              >
                ✕
              </button>
            </div>
            <div class="mb-3 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-2.5 text-[11px] text-v2-text-text-muted">
              {resetNote()}
            </div>
            <div class="mb-3 flex items-center justify-between rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-01 px-3 py-2 text-[11px]">
              <span class="text-v2-text-text-muted">IP atual:</span>
              <span class="font-mono font-bold text-v2-text-text-accent">{netIp()}</span>
              <button
                type="button"
                onClick={refreshNetworkStatus}
                class="rounded border border-v2-border-border-muted px-2 py-0.5 text-[10px] text-v2-text-text-base"
              >
                ↻
              </button>
            </div>
            <div class="flex flex-col gap-2">
              <button
                type="button"
                disabled={rotatingEmbedded()}
                onClick={rotateEmbeddedNow}
                class="flex items-center justify-between rounded-xl border border-emerald-500/60 bg-emerald-500/15 px-3 py-2.5 text-left text-xs font-bold text-emerald-300 disabled:opacity-60"
              >
                <span>{rotatingEmbedded() ? "Rotacionando WARP embarcado..." : "Rotacionar IP (WARP Embarcado)"}</span>
                <span class="text-[10px] text-emerald-400">Sem App</span>
              </button>
              <button
                type="button"
                onClick={() => getBridge()?.openVpnApp?.("tor")}
                class="flex items-center justify-between rounded-xl border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-3 py-2.5 text-left text-xs font-semibold text-v2-text-text-strong"
              >
                <span>Orbot (Tor) — Recomendado p/ Reset</span>
                <span class="text-[10px] text-emerald-400">{hasOrbot() ? "Abrir" : "Instalar"}</span>
              </button>
              <button
                type="button"
                onClick={() => getBridge()?.openVpnApp?.("warp")}
                class="flex items-center justify-between rounded-xl border border-v2-border-border-base bg-v2-background-bg-layer-01 px-3 py-2.5 text-left text-xs font-medium text-v2-text-text-base"
              >
                <span>1.1.1.1 (Cloudflare WARP)</span>
                <span class="text-[10px] text-v2-text-text-muted">{hasWarp() ? "Abrir" : "Instalar"}</span>
              </button>
            </div>
          </div>
        </div>
      </Show>

      {/* Codex Left Icon Rail */}
      <nav class="z-30 flex w-11 shrink-0 flex-col items-center justify-between border-r border-v2-border-border-muted bg-v2-background-bg-deep py-2.5 select-none">
        <div class="flex flex-col items-center gap-2">
          <button
            type="button"
            title="Início / Nova"
            onClick={startNewSession}
            class="flex h-8 w-8 items-center justify-center rounded-[8px] bg-v2-background-bg-layer-02 text-v2-text-text-strong"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
            </svg>
          </button>
          <button
            type="button"
            title="Conversas"
            onClick={() => setShowHistory((v) => !v)}
            class={`flex h-8 w-8 items-center justify-center rounded-[8px] ${
              showHistory() ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent" : "text-v2-icon-icon-muted"
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
          </button>
          <button
            type="button"
            title="Jailbreaks"
            onClick={() => setJailbreaksOpen(true)}
            class="flex h-8 w-8 items-center justify-center rounded-[8px] text-v2-icon-icon-muted"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <rect x="3" y="11" width="18" height="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 9.9-1" />
            </svg>
          </button>
        </div>
        <div class="flex flex-col items-center gap-2">
          <button
            type="button"
            title="Navegador Brave"
            onClick={() => setBraveOpen((v) => !v)}
            class={`flex h-8 w-8 items-center justify-center rounded-[8px] ${
              braveOpen() ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent" : "text-v2-icon-icon-muted"
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M12 2l7 4v5c0 5.2-3.3 9.4-7 11-3.7-1.6-7-5.8-7-11V6l7-4z" />
              <path d="M9.5 10.5l2.5 1.5 2.5-1.5" />
              <path d="M12 12v4" />
            </svg>
          </button>
          <button
            type="button"
            title="Plugins & Marketplace"
            onClick={() => setPluginsOpen((v) => !v)}
            class={`flex h-8 w-8 items-center justify-center rounded-[8px] ${
              pluginsOpen() ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent" : "text-v2-icon-icon-muted"
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M12 2v4" />
              <path d="M8 6h8v4a4 4 0 0 1-8 0V6z" />
              <path d="M12 14v8" />
              <path d="M6 18h12" />
            </svg>
          </button>
          <button
            type="button"
            title="Telemetria & Tokens"
            onClick={() => setTelemetryOpen((v) => !v)}
            class={`flex h-8 w-8 items-center justify-center rounded-[8px] ${
              telemetryOpen() ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent" : "text-v2-icon-icon-muted"
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M3 3v18h18" />
              <path d="M7 14l4-4 4 3 5-6" />
            </svg>
          </button>
          <button
            type="button"
            title="Estilo e fundo"
            onClick={() => setStyleOpen((v) => !v)}
            class={`flex h-8 w-8 items-center justify-center rounded-[8px] ${
              styleOpen() ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent" : "text-v2-icon-icon-muted"
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="M21 15l-5-5L5 21" />
            </svg>
          </button>
          <button
            type="button"
            title="API / Modelos"
            onClick={() => setShowConfig((v) => !v)}
            class={`flex h-8 w-8 items-center justify-center rounded-[8px] ${
              showConfig() ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent" : "text-v2-icon-icon-muted"
            }`}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
          <div class="flex h-7 w-7 items-center justify-center rounded-full border border-v2-border-border-strong bg-v2-background-bg-accent text-[10px] font-bold text-white">
            2X
          </div>
        </div>
      </nav>

      <div class="relative flex min-w-0 flex-1 flex-col bg-v2-background-bg-base">
        <header class="flex items-center justify-between border-b border-v2-border-border-muted bg-v2-background-bg-deep/80 px-3 py-2">
          <div class="flex items-center gap-2">
            <img
              src={csLogo}
              alt="Combo 2X"
              style={{ filter: codexThemeState.active().logoFilter }}
              class="size-6 rounded-full border border-v2-border-border-strong object-cover object-center"
            />
            <div class="leading-tight">
              <div class="text-xs font-bold tracking-[0.18em] text-v2-text-text-strong">COMBO 2X</div>
              <div class="text-[9px] tracking-[0.2em] text-v2-text-text-muted">CODEX MOBILE</div>
            </div>
          </div>
        </header>

        <Show when={showHistory()}>
          <div class="absolute inset-y-0 left-0 top-10 z-40 flex w-64 flex-col border-r border-v2-border-border-base bg-v2-background-bg-deep/95 p-3 shadow-[12px_0_36px_rgba(0,0,0,0.9)] backdrop-blur-md">
            <div class="mb-2 flex items-center justify-between border-b border-v2-border-border-muted pb-2">
              <span class="text-xs font-bold tracking-wider text-v2-text-text-accent uppercase">Conversas</span>
              <button
                type="button"
                onClick={startNewSession}
                class="rounded-md border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-2 py-0.5 text-[10px] font-semibold text-v2-text-text-strong"
              >
                + Nova
              </button>
            </div>
            <div class="flex-1 space-y-1.5 overflow-y-auto">
              <Show
                when={sessions().length > 0}
                fallback={<div class="py-6 text-center text-[11px] text-v2-text-text-muted">Nenhuma conversa salva ainda.</div>}
              >
                <For each={sessions()}>
                  {(s) => (
                    <div
                      class={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 ${
                        s.id === sessionId()
                          ? "border-v2-border-border-strong bg-v2-background-bg-layer-02"
                          : "border-v2-border-border-muted bg-v2-background-bg-layer-01"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openSession(s)}
                        class="min-w-0 flex-1 text-left"
                      >
                        <div class="truncate text-[11px] font-medium text-v2-text-text-strong">{s.title}</div>
                        <div class="text-[9px] text-v2-text-text-muted">
                          {new Date(s.updatedAt).toLocaleString()} · {s.messages.length} msgs
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteSession(s.id)}
                        title="Excluir"
                        class="shrink-0 rounded px-1.5 py-0.5 text-[10px] text-v2-text-text-muted hover:text-v2-text-text-accent"
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </div>
        </Show>

        <Show when={showConfig()}>
          <div class="z-30 max-h-80 overflow-y-auto border-b border-v2-border-border-base bg-v2-background-bg-layer-01 p-3">
            <div class="mb-2 text-[11px] font-semibold text-v2-text-text-accent">Configurar Modelo / API Key</div>
            <div class="mb-2 flex flex-wrap gap-1.5">
              <For each={PRESETS}>
                {(p) => (
                  <button
                    type="button"
                    onClick={() => applyPreset(p)}
                    class={`rounded-md border px-2 py-1 text-[10px] ${
                      model() === p.model
                        ? "border-v2-border-border-strong bg-v2-background-bg-accent text-white"
                        : "border-v2-border-border-base bg-v2-background-bg-layer-02 text-v2-text-text-base"
                    }`}
                  >
                    {p.label}
                  </button>
                )}
              </For>
            </div>
            <div class="flex flex-col gap-2 text-[11px]">
              <input
                type="text"
                value={baseUrl()}
                onInput={(e) => setBaseUrl(e.currentTarget.value)}
                placeholder="Base URL"
                class="rounded-md border border-v2-border-border-base bg-v2-background-bg-deep px-2.5 py-1.5 text-v2-text-text-base outline-none"
              />
              <input
                type="text"
                value={model()}
                onInput={(e) => setModel(e.currentTarget.value)}
                placeholder="Modelo"
                class="rounded-md border border-v2-border-border-base bg-v2-background-bg-deep px-2.5 py-1.5 text-v2-text-text-base outline-none"
              />
              <input
                type="password"
                value={apiKey()}
                onInput={(e) => setApiKey(e.currentTarget.value)}
                placeholder="API Key..."
                class="rounded-md border border-v2-border-border-base bg-v2-background-bg-deep px-2.5 py-1.5 text-v2-text-text-base outline-none"
              />
              <button
                type="button"
                onClick={saveConfig}
                class="rounded-md bg-v2-background-bg-accent py-1.5 text-xs font-semibold text-white"
              >
                Salvar e Fechar
              </button>
            </div>
          </div>
        </Show>

        <main class="relative flex-1 overflow-y-auto px-3 py-3">
          <SnowCanvas />
          <Show
            when={messages().length > 0}
            fallback={
              <div class="relative z-10 flex h-full flex-col items-center justify-between gap-2 px-2 pb-1">
                <div class="flex flex-1 flex-col items-center justify-center gap-2 text-center">
                  <div
                    style={{
                      width: "76px",
                      height: "76px",
                      "box-shadow": `0 0 28px ${codexThemeState.active().logoGlow}, 0 0 0 2px ${codexThemeState.active().logoRing}`,
                    }}
                    class="flex items-center justify-center overflow-hidden rounded-full bg-black"
                  >
                    <img
                      src={csLogo}
                      alt="Combo 2X"
                      style={{ filter: codexThemeState.active().logoFilter }}
                      class="h-full w-full scale-100 object-cover object-center"
                    />
                  </div>
                  <div class="flex items-center gap-2 text-xl font-black tracking-[0.2em]">
                    <span style={{ color: codexThemeState.active().titleLeft }}>COMBO</span>
                    <span style={{ color: codexThemeState.active().titleRight }}>2X</span>
                  </div>
                  <div class="text-[10px] tracking-[0.25em] text-v2-text-text-faint uppercase">── CODEX MOBILE ──</div>
                </div>
                <div class="w-full max-w-[460px] shrink-0">
                  <ComposerBox />
                </div>
              </div>
            }
          >
            <div class="relative z-10 flex flex-col gap-3">
              <For
                each={messages().filter((msg, idx, arr) => {
                  const limitRe =
                    /mensagens gratuitas de hoje|free messages for today|used today'?s free messages|free usage limit|redefinidas [àa]s \d{1,2}:\d{2}|reset at \d{1,2}:\d{2}/i
                  if (msg.role === "assistant" && limitRe.test(msg.display)) return false
                  if (
                    msg.role === "user" &&
                    msg.display.trim().toLowerCase() === "continue" &&
                    idx > 0 &&
                    arr[idx - 1]?.role === "assistant" &&
                    limitRe.test(arr[idx - 1]!.display)
                  ) {
                    return false
                  }
                  return true
                })}
              >
                {(m) => (
                  <div
                    class={`rounded-xl border px-3 py-2.5 text-xs whitespace-pre-wrap break-words ${
                      m.role === "user"
                        ? "ml-8 border-v2-border-border-strong bg-v2-background-bg-layer-02 text-v2-text-text-strong"
                        : "mr-4 border-v2-border-border-muted bg-v2-background-bg-layer-01 text-v2-text-text-base"
                    }`}
                  >
                    <Show when={m.tools && m.tools.length > 0}>
                      <div class="mb-1.5 text-[10px] text-v2-text-text-accent">
                        Tools no celular: {m.tools!.join(", ")}
                      </div>
                    </Show>
                    {m.display}
                  </div>
                )}
              </For>
            </div>
          </Show>
        </main>

        <Show when={messages().length > 0}>
          <footer class="border-t border-v2-border-border-muted bg-v2-background-bg-deep p-2.5">
            <ComposerBox />
          </footer>
        </Show>
        <CodexBraveBrowserPanel open={braveOpen()} onClose={() => setBraveOpen(false)} />
        <CodexPluginMarketplacePanel open={pluginsOpen()} onClose={() => setPluginsOpen(false)} />
      </div>
    </div>
  )
}
