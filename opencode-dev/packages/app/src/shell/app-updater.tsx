import { createSignal, onMount, Show } from "solid-js"

export const COMBOSTORE_VERSION = "2.4.6"
const VERSION_MANIFEST_URL =
  "https://raw.githubusercontent.com/iago2024/codex-combostore/main/release/version.json"

type RemoteVersionInfo = {
  version: string
  exeUrl?: string
  apkUrl?: string
  notes?: string
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0)
  const pb = b.replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0
    const vb = pb[i] ?? 0
    if (va > vb) return 1
    if (va < vb) return -1
  }
  return 0
}

type ElectronUpdaterApi = {
  comboUpdate?: (payload: { action: "check" | "install"; url?: string }) => Promise<unknown>
  onComboUpdateProgress?: (cb: (data: { pct: number; status: string; done?: boolean; error?: string }) => void) => () => void
}

type AndroidUpdaterApi = {
  installApkUpdate?: (url: string) => void
}

export function ComboUpdaterPill() {
  const [remote, setRemote] = createSignal<RemoteVersionInfo | null>(null)
  const [modalOpen, setModalOpen] = createSignal(false)
  const [checking, setChecking] = createSignal(false)
  const [updating, setUpdating] = createSignal(false)
  const [progress, setProgress] = createSignal(0)
  const [statusText, setStatusText] = createSignal("")

  const hasUpdate = () => {
    const r = remote()
    return !!r?.version && compareSemver(r.version, COMBOSTORE_VERSION) > 0
  }

  const checkUpdates = async (silent = true) => {
    if (checking()) return
    setChecking(true)
    try {
      const electron = (window as unknown as { electron?: ElectronUpdaterApi }).electron
      let data: RemoteVersionInfo | null = null
      if (electron?.comboUpdate) {
        const res = (await electron.comboUpdate({ action: "check" })) as RemoteVersionInfo | null
        if (res?.version) data = res
      } else {
        const res = await fetch(`${VERSION_MANIFEST_URL}?t=${Date.now()}`, { cache: "no-store" })
        if (res.ok) {
          const json = (await res.json()) as RemoteVersionInfo
          if (json?.version) data = json
        }
      }
      if (data) {
        setRemote(data)
        if (compareSemver(data.version, COMBOSTORE_VERSION) > 0) {
          setModalOpen(true)
        } else if (!silent) {
          setStatusText("Você já está na última versão.")
          setModalOpen(true)
        }
      }
    } catch {
      if (!silent) {
        setStatusText("Não foi possível verificar atualizações agora.")
        setModalOpen(true)
      }
    } finally {
      setChecking(false)
    }
  }

  onMount(() => {
    if (typeof window !== "undefined") {
      ;(
        window as unknown as {
          __comboApkUpdateProgress?: (pct: number, status: string, err?: string) => void
        }
      ).__comboApkUpdateProgress = (pct, status, err) => {
        setProgress(pct)
        setStatusText(err || status)
        if (err || pct >= 100) setUpdating(false)
      }
    }
    const electron = (window as unknown as { electron?: ElectronUpdaterApi }).electron
    electron?.onComboUpdateProgress?.((ev) => {
      setProgress(ev.pct ?? 0)
      setStatusText(ev.error || ev.status || "")
      if (ev.error || ev.done) setUpdating(false)
    })
    setTimeout(() => void checkUpdates(true), 2500)
  })

  const startUpdate = async () => {
    const r = remote()
    if (!r || updating()) return
    const android = (window as unknown as { ComboAndroid?: AndroidUpdaterApi }).ComboAndroid
    const electron = (window as unknown as { electron?: ElectronUpdaterApi }).electron

    if (android?.installApkUpdate) {
      if (!r.apkUrl) {
        setStatusText("Link do APK não encontrado no manifesto.")
        return
      }
      setUpdating(true)
      setProgress(5)
      setStatusText("Baixando APK atualizado...")
      android.installApkUpdate(r.apkUrl)
      return
    }

    if (electron?.comboUpdate) {
      if (!r.exeUrl) {
        setStatusText("Link do executável não encontrado no manifesto.")
        return
      }
      setUpdating(true)
      setProgress(5)
      setStatusText("Preparando download da atualização...")
      await electron.comboUpdate({ action: "install", url: r.exeUrl })
      return
    }

    const url = r.exeUrl || r.apkUrl
    if (url) window.open(url, "_blank")
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (hasUpdate()) setModalOpen(true)
          else void checkUpdates(false)
        }}
        title={
          hasUpdate()
            ? `Nova versão v${remote()?.version} disponível! Clique para atualizar.`
            : `ComboStore Codex v${COMBOSTORE_VERSION} (clique para checar atualização)`
        }
        style={{ "-webkit-app-region": "no-drag" }}
        class={`flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium transition ${
          hasUpdate()
            ? "animate-pulse border-emerald-400/70 bg-emerald-500/20 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.4)]"
            : "border-v2-border-border-base bg-v2-background-bg-layer-01/90 text-v2-text-text-muted hover:border-v2-border-border-strong hover:text-v2-text-text-base"
        }`}
      >
        <span
          class={`inline-block h-1.5 w-1.5 rounded-full ${
            hasUpdate() ? "bg-emerald-400" : "bg-v2-text-text-accent"
          }`}
        />
        <span>{hasUpdate() ? `Atualizar v${remote()?.version}` : `v${COMBOSTORE_VERSION}`}</span>
      </button>

      <Show when={modalOpen()}>
        <div
          class="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          style={{ "-webkit-app-region": "no-drag" }}
          onClick={() => !updating() && setModalOpen(false)}
        >
          <div
            class="w-full max-w-[380px] rounded-2xl border border-v2-border-border-strong bg-v2-background-bg-deep p-4 shadow-[0_24px_64px_rgba(0,0,0,0.9)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="mb-2 flex items-center justify-between">
              <div class="text-sm font-bold text-v2-text-text-strong">
                {hasUpdate()
                  ? `Nova versão v${remote()?.version} disponível`
                  : `ComboStore Codex v${COMBOSTORE_VERSION}`}
              </div>
              <Show when={!updating()}>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  class="rounded px-2 py-0.5 text-xs text-v2-text-text-muted hover:text-v2-text-text-strong"
                >
                  ✕
                </button>
              </Show>
            </div>

            <div class="mb-3 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-2.5 text-[11px] text-v2-text-text-muted">
              {hasUpdate()
                ? remote()?.notes || `Atualizar da v${COMBOSTORE_VERSION} para a v${remote()?.version}.`
                : statusText() || `Versão atual instalada: v${COMBOSTORE_VERSION}.`}
            </div>

            <Show when={updating() || progress() > 0 || statusText()}>
              <div class="mb-3">
                <Show when={updating() || progress() > 0}>
                  <div class="mb-1.5 h-2 w-full overflow-hidden rounded-full bg-v2-background-bg-layer-02">
                    <div
                      class="h-full bg-emerald-400 transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(0, progress()))}%` }}
                    />
                  </div>
                </Show>
                <div class="text-[11px] text-v2-text-text-accent">{statusText()}</div>
              </div>
            </Show>

            <div class="flex items-center justify-end gap-2">
              <Show when={!updating()}>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  class="rounded-lg border border-v2-border-border-base px-3 py-1.5 text-xs text-v2-text-text-muted hover:text-v2-text-text-base"
                >
                  {hasUpdate() ? "Depois" : "Fechar"}
                </button>
              </Show>
              <Show when={hasUpdate()}>
                <button
                  type="button"
                  disabled={updating()}
                  onClick={() => void startUpdate()}
                  class="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-black transition hover:bg-emerald-400 disabled:opacity-60"
                >
                  {updating() ? `Baixando ${progress()}%` : "Baixar e Atualizar"}
                </button>
              </Show>
            </div>
          </div>
        </div>
      </Show>
    </>
  )
}
