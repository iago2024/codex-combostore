import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { codexThemeState } from "./codex-themes"

export interface TelemetryStats {
  sessions: number
  messages: number
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheRead: number
  totalCost: number
}

interface GptUsageInfo {
  balance?: number
  remaining?: number
  unit?: string
  isValid?: boolean
  error?: string
  usage?: {
    today?: { cost?: number; requests?: number; total_tokens?: number }
    total?: {
      cost?: number
      requests?: number
      input_tokens?: number
      output_tokens?: number
      cache_read_tokens?: number
      total_tokens?: number
    }
  }
}

interface ClaudeUsageInfo {
  hidden?: boolean
  error?: string
  plano?: { nome?: string; status?: string; expiraEm?: string }
  hoje?: { valorBrl?: number; requisicoes?: number }
  saldo?: { disponivelBrl?: number; concessaoBrl?: number; gastoNoCicloBrl?: number; permitido?: boolean }
}

let externalStatsReader: (() => TelemetryStats) | undefined
export function registerTelemetrySource(reader: () => TelemetryStats) {
  externalStatsReader = reader
}

function readLocalTelemetry(): TelemetryStats {
  let sessions = 0
  let messages = 0
  let inputTokens = 0
  let outputTokens = 0
  let reasoningTokens = 0
  let cacheRead = 0
  let totalCost = 0

  try {
    const mobileRaw = localStorage.getItem("combostore.mobile.sessions.v1")
    if (mobileRaw) {
      const list = JSON.parse(mobileRaw) as Array<{ messages?: unknown[] }>
      if (Array.isArray(list)) {
        sessions += list.length
        for (const s of list) {
          messages += Array.isArray(s.messages) ? s.messages.length : 0
        }
      }
    }
    const usageRaw = localStorage.getItem("combo2x.telemetry.v1")
    if (usageRaw) {
      const u = JSON.parse(usageRaw) as Partial<TelemetryStats>
      inputTokens = u.inputTokens ?? 0
      outputTokens = u.outputTokens ?? 0
      reasoningTokens = u.reasoningTokens ?? 0
      cacheRead = u.cacheRead ?? 0
      totalCost = u.totalCost ?? 0
      if (typeof u.sessions === "number") sessions = Math.max(sessions, u.sessions)
      if (typeof u.messages === "number") messages = Math.max(messages, u.messages)
    }
  } catch {}

  return { sessions, messages, inputTokens, outputTokens, reasoningTokens, cacheRead, totalCost }
}

export function recordTelemetryUsage(delta: {
  input?: number
  output?: number
  reasoning?: number
  cacheRead?: number
  cost?: number
  sessions?: number
  messages?: number
}) {
  try {
    const cur = readLocalTelemetry()
    const next: TelemetryStats = {
      sessions: delta.sessions ?? cur.sessions,
      messages: cur.messages + (delta.messages ?? 0),
      inputTokens: cur.inputTokens + (delta.input ?? 0),
      outputTokens: cur.outputTokens + (delta.output ?? 0),
      reasoningTokens: cur.reasoningTokens + (delta.reasoning ?? 0),
      cacheRead: cur.cacheRead + (delta.cacheRead ?? 0),
      totalCost: cur.totalCost + (delta.cost ?? 0),
    }
    localStorage.setItem("combo2x.telemetry.v1", JSON.stringify(next))
  } catch {}
}

type ComboAndroidHttp = {
  httpGetAsync?: (reqId: string, url: string, headersJson: string) => void
}

async function fetchGptUsage(): Promise<GptUsageInfo> {
  const electron = (window as unknown as { electron?: { comboGptUsage?: () => Promise<GptUsageInfo> } }).electron
  if (electron?.comboGptUsage) {
    return electron.comboGptUsage()
  }

  let apiKey = ""
  try {
    const savedUrl = localStorage.getItem("combostore.mobile.baseUrl") || ""
    const savedKey = localStorage.getItem("combostore.mobile.apiKey") || ""
    if (savedUrl.includes("xingchiapi.com") && savedKey) apiKey = savedKey
    if (!apiKey) {
      apiKey = (window as unknown as { __comboMobileGptKey?: string }).__comboMobileGptKey || ""
    }
  } catch {}

  if (!apiKey) {
    return { error: "Saldo GPT disponível ao usar provider XingChi" }
  }

  const url = "https://api.xingchiapi.com/v1/usage"
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    Accept: "application/json",
    "User-Agent": "opencode/2.4.4",
  }

  const android = (window as unknown as { ComboAndroid?: ComboAndroidHttp }).ComboAndroid
  if (android?.httpGetAsync) {
    const w = window as unknown as Record<string, (id: string, raw: string) => void>
    return new Promise<GptUsageInfo>((resolve, reject) => {
      const reqId = `gpt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      const prev = w.__comboGetCb
      const timer = window.setTimeout(() => {
        w.__comboGetCb = prev
        reject(new Error("Timeout ao consultar saldo"))
      }, 15000)
      w.__comboGetCb = (id, raw) => {
        if (id !== reqId) {
          prev?.(id, raw)
          return
        }
        window.clearTimeout(timer)
        w.__comboGetCb = prev
        try {
          const parsed = JSON.parse(raw) as { status: number; body: string }
          if (parsed.status >= 200 && parsed.status < 300) {
            resolve(JSON.parse(parsed.body) as GptUsageInfo)
          } else {
            reject(new Error(`HTTP ${parsed.status}`))
          }
        } catch {
          reject(new Error("Resposta inválida"))
        }
      }
      android.httpGetAsync!(reqId, url, JSON.stringify(headers))
    })
  }

  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as GptUsageInfo
}

async function fetchClaudeUsage(): Promise<ClaudeUsageInfo> {
  const electron = (window as unknown as { electron?: { comboClaudeUsage?: () => Promise<ClaudeUsageInfo> } }).electron
  if (electron?.comboClaudeUsage) {
    return electron.comboClaudeUsage()
  }

  let apiKey = ""
  try {
    apiKey = (window as unknown as { __comboMobileClaudeKey?: string }).__comboMobileClaudeKey || ""
    if (!apiKey) {
      const savedUrl = localStorage.getItem("combostore.mobile.baseUrl") || ""
      const savedKey = localStorage.getItem("combostore.mobile.apiKey") || ""
      if (savedUrl.includes("infinitemodel.app") && savedKey) apiKey = savedKey
    }
  } catch {}

  if (!apiKey) return { hidden: true }

  const url = "https://api.infinitemodel.app/v1/usage"
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "x-api-key": apiKey,
    Accept: "application/json",
  }

  const android = (window as unknown as { ComboAndroid?: ComboAndroidHttp }).ComboAndroid
  if (android?.httpGetAsync) {
    const w = window as unknown as Record<string, (id: string, raw: string) => void>
    return new Promise<ClaudeUsageInfo>((resolve, reject) => {
      const reqId = `cld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      const prev = w.__comboGetCb
      const timer = window.setTimeout(() => {
        w.__comboGetCb = prev
        reject(new Error("Timeout ao consultar saldo Claude"))
      }, 15000)
      w.__comboGetCb = (id, raw) => {
        if (id !== reqId) {
          prev?.(id, raw)
          return
        }
        window.clearTimeout(timer)
        w.__comboGetCb = prev
        try {
          const parsed = JSON.parse(raw) as { status: number; body: string }
          if (parsed.status >= 200 && parsed.status < 300) {
            resolve(JSON.parse(parsed.body) as ClaudeUsageInfo)
          } else {
            reject(new Error(`HTTP ${parsed.status}`))
          }
        } catch {
          reject(new Error("Resposta inválida"))
        }
      }
      android.httpGetAsync!(reqId, url, JSON.stringify(headers))
    })
  }

  const res = await fetch(url, { headers })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as ClaudeUsageInfo
}

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(Math.round(n))
}

export function CodexTelemetryPanel(props: { open: boolean; onClose: () => void }) {
  const theme = () => codexThemeState.active()
  const [tick, setTick] = createSignal(0)
  const [gptUsage, setGptUsage] = createSignal<GptUsageInfo | null>(null)
  const [gptLoading, setGptLoading] = createSignal(false)
  const [claudeUsage, setClaudeUsage] = createSignal<ClaudeUsageInfo | null>(null)

  const refreshGpt = async () => {
    setGptLoading(true)
    try {
      const [gpt, claude] = await Promise.all([
        fetchGptUsage().catch((err) => ({ error: err instanceof Error ? err.message : "Erro ao consultar saldo" })),
        fetchClaudeUsage().catch((err) => ({ error: err instanceof Error ? err.message : "Erro ao consultar Claude" })),
      ])
      setGptUsage(gpt)
      setClaudeUsage(claude)
    } finally {
      setGptLoading(false)
    }
  }

  createEffect(() => {
    if (!props.open) return
    void refreshGpt()
    const timer = window.setInterval(() => {
      setTick((t) => t + 1)
      void refreshGpt()
    }, 15000)
    onCleanup(() => window.clearInterval(timer))
  })

  const stats = createMemo<TelemetryStats>(() => {
    void props.open
    void tick()
    const local = readLocalTelemetry()
    const ext = externalStatsReader?.()
    if (!ext) return local
    return {
      sessions: ext.sessions + local.sessions,
      messages: ext.messages + local.messages,
      inputTokens: ext.inputTokens + local.inputTokens,
      outputTokens: ext.outputTokens + local.outputTokens,
      reasoningTokens: ext.reasoningTokens + local.reasoningTokens,
      cacheRead: ext.cacheRead + local.cacheRead,
      totalCost: ext.totalCost + local.totalCost,
    }
  })

  const totalTokens = () =>
    stats().inputTokens + stats().outputTokens + stats().reasoningTokens + stats().cacheRead

  const bars = createMemo(() => {
    const total = Math.max(1, totalTokens())
    return [
      { label: "INPUT", value: stats().inputTokens, pct: Math.min(100, (stats().inputTokens / total) * 100) },
      { label: "OUTPUT", value: stats().outputTokens, pct: Math.min(100, (stats().outputTokens / total) * 100) },
      { label: "REASONING", value: stats().reasoningTokens, pct: Math.min(100, (stats().reasoningTokens / total) * 100) },
      { label: "CACHE", value: stats().cacheRead, pct: Math.min(100, (stats().cacheRead / total) * 100) },
    ]
  })

  const gptRemaining = () => {
    const g = gptUsage()
    if (!g) return null
    if (typeof g.remaining === "number") return g.remaining
    if (typeof g.balance === "number") return g.balance
    return null
  }

  const gptDepleted = () => {
    const g = gptUsage()
    if (!g || g.error) return false
    const rem = gptRemaining()
    return g.isValid === false || (rem !== null && rem <= 0.01)
  }

  return (
    <Show when={props.open}>
      <div
        class="fixed inset-0 z-50"
        style={{ "-webkit-app-region": "no-drag" }}
        onClick={props.onClose}
      >
        <div
          class="absolute bottom-24 left-14 w-[352px] max-w-[calc(100vw-72px)] overflow-hidden rounded-[14px] border border-v2-border-border-strong bg-v2-background-bg-deep/95 shadow-[0_20px_60px_rgba(0,0,0,0.9)] backdrop-blur-md"
          style={{ "box-shadow": `0 0 28px ${theme().composerGlow}, 0 20px 60px rgba(0,0,0,0.9)` }}
          onClick={(e) => e.stopPropagation()}
        >
          <div class="flex items-center justify-between border-b border-v2-border-border-muted px-4 py-3">
            <div class="flex items-center gap-2">
              <span
                class="inline-block h-2 w-2 animate-pulse rounded-full"
                style={{
                  "background-color": theme().accentText,
                  "box-shadow": `0 0 8px ${theme().accentText}`,
                }}
              />
              <div>
                <div class="text-[12px] font-bold tracking-[0.18em] text-v2-text-text-strong uppercase">
                  UIX // TELEMETRIA
                </div>
                <div class="text-[10px] text-v2-text-text-muted">Consumo de tokens e sessão · {theme().name}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={props.onClose}
              class="flex h-6 w-6 items-center justify-center rounded-md text-v2-text-text-muted hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-strong"
            >
              ✕
            </button>
          </div>

          <div class="flex flex-col gap-3 p-4">
            <div class="rounded-[10px] border border-v2-border-border-strong bg-v2-background-bg-layer-01 p-3">
              <div class="flex items-center justify-between">
                <span class="text-[10px] font-semibold tracking-wider text-v2-text-text-muted uppercase">
                  Saldo GPT (Tempo Real)
                </span>
                <button
                  type="button"
                  onClick={() => void refreshGpt()}
                  class="rounded border border-v2-border-border-muted px-1.5 py-0.5 text-[10px] text-v2-text-text-muted hover:text-v2-text-text-strong"
                >
                  {gptLoading() ? "..." : "↻"}
                </button>
              </div>
              <Show
                when={!gptUsage()?.error && gptRemaining() !== null}
                fallback={
                  <div class="mt-1 text-[11px] text-v2-text-text-muted">
                    {gptUsage()?.error || (gptLoading() ? "Consultando saldo..." : "—")}
                  </div>
                }
              >
                <div class="mt-1 flex items-baseline justify-between">
                  <span
                    class="font-mono text-[20px] font-black"
                    style={{ color: gptDepleted() ? "#ff5c70" : theme().accentText }}
                  >
                    ${gptRemaining()!.toFixed(2)}
                  </span>
                  <span class="font-mono text-[10px] text-v2-text-text-muted">
                    Hoje: ${(gptUsage()?.usage?.today?.cost ?? 0).toFixed(2)}
                  </span>
                </div>
              </Show>
              <Show when={gptDepleted()}>
                <div class="mt-2 rounded-lg border border-red-500/40 bg-red-950/50 px-2.5 py-2 text-[11px] leading-snug font-medium text-red-200">
                  Os 300 de saldo reseta amanha use por enquanto os modelos ilimitados como Deepseek Hy4 kimi e step 5
                </div>
              </Show>
            </div>

            <Show when={claudeUsage() && !claudeUsage()?.hidden}>
              <div class="rounded-[10px] border border-v2-border-border-strong bg-v2-background-bg-layer-01 p-3">
                <div class="flex items-center justify-between">
                  <span class="text-[10px] font-semibold tracking-wider text-v2-text-text-muted uppercase">
                    Saldo Claude (Tempo Real)
                  </span>
                  <span class="font-mono text-[10px] text-v2-text-text-muted">
                    {claudeUsage()?.plano?.nome || "Passe"}
                  </span>
                </div>
                <Show
                  when={!claudeUsage()?.error && typeof claudeUsage()?.saldo?.disponivelBrl === "number"}
                  fallback={
                    <div class="mt-1 text-[11px] text-v2-text-text-muted">{claudeUsage()?.error || "—"}</div>
                  }
                >
                  <div class="mt-1 flex items-baseline justify-between">
                    <span
                      class="font-mono text-[20px] font-black"
                      style={{
                        color:
                          (claudeUsage()?.saldo?.disponivelBrl ?? 0) <= 0 || claudeUsage()?.saldo?.permitido === false
                            ? "#ff5c70"
                            : theme().accentText,
                      }}
                    >
                      R$ {claudeUsage()!.saldo!.disponivelBrl!.toFixed(2)}
                    </span>
                    <span class="font-mono text-[10px] text-v2-text-text-muted">
                      Hoje: R$ {(claudeUsage()?.hoje?.valorBrl ?? 0).toFixed(2)}
                    </span>
                  </div>
                </Show>
              </div>
            </Show>

            <div class="grid grid-cols-2 gap-2.5">
              <div class="rounded-[10px] border border-v2-border-border-base bg-v2-background-bg-layer-01 p-3">
                <div class="text-[10px] font-semibold tracking-wider text-v2-text-text-muted uppercase">Tokens Totais</div>
                <div class="mt-1 font-mono text-[20px] font-black text-v2-text-text-accent">
                  {fmtNum(totalTokens())}
                </div>
              </div>
              <div class="rounded-[10px] border border-v2-border-border-base bg-v2-background-bg-layer-01 p-3">
                <div class="text-[10px] font-semibold tracking-wider text-v2-text-text-muted uppercase">Custo Estimado</div>
                <div class="mt-1 font-mono text-[20px] font-black text-v2-text-text-strong">
                  ${stats().totalCost.toFixed(4)}
                </div>
              </div>
            </div>

            <div class="flex flex-col gap-2 rounded-[10px] border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-3">
              <For each={bars()}>
                {(bar) => (
                  <div class="flex flex-col gap-1">
                    <div class="flex items-center justify-between font-mono text-[10px]">
                      <span class="text-v2-text-text-muted">{bar.label}</span>
                      <span class="text-v2-text-text-strong">{fmtNum(bar.value)}</span>
                    </div>
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-v2-background-bg-deep">
                      <div
                        class="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${Math.max(bar.value > 0 ? 6 : 0, bar.pct)}%`,
                          "background-color": theme().accentText,
                          "box-shadow": `0 0 8px ${theme().accentText}`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </For>
            </div>

            <div class="flex items-center justify-between border-t border-v2-border-border-muted pt-2.5 font-mono text-[10px] text-v2-text-text-muted">
              <span>SESSÕES: {stats().sessions}</span>
              <span>MSGS: {stats().messages}</span>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem("combo2x.telemetry.v1")
                    setTick((t) => t + 1)
                  } catch {}
                  props.onClose()
                }}
                class="rounded border border-v2-border-border-base px-2 py-0.5 text-[10px] text-v2-text-text-base hover:border-v2-border-border-strong"
              >
                Zerar
              </button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}
