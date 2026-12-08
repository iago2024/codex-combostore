import { createMemo, For, Show } from "solid-js"
import { codexThemeState } from "./codex-themes"

interface TelemetryStats {
  sessions: number
  messages: number
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  cacheRead: number
  totalCost: number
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
    // Aggregate from mobile sessions if present, or cached usage snapshots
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
      messages: cur.messages ?? cur.messages + (delta.messages ?? 0),
      inputTokens: cur.inputTokens + (delta.input ?? 0),
      outputTokens: cur.outputTokens + (delta.output ?? 0),
      reasoningTokens: cur.reasoningTokens + (delta.reasoning ?? 0),
      cacheRead: cur.cacheRead + (delta.cacheRead ?? 0),
      totalCost: cur.totalCost + (delta.cost ?? 0),
    }
    localStorage.setItem("combo2x.telemetry.v1", JSON.stringify(next))
  } catch {}
}

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(Math.round(n))
}

export function CodexTelemetryPanel(props: { open: boolean; onClose: () => void }) {
  const theme = () => codexThemeState.active()
  const stats = createMemo(() => {
    void props.open
    return readLocalTelemetry()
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

  return (
    <Show when={props.open}>
      <div class="fixed inset-0 z-50" onClick={props.onClose}>
        <div
          class="absolute bottom-24 left-14 w-[340px] max-w-[calc(100vw-72px)] overflow-hidden rounded-[14px] border border-v2-border-border-strong bg-v2-background-bg-deep/95 shadow-[0_20px_60px_rgba(0,0,0,0.9)] backdrop-blur-md"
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
