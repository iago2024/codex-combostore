import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { codexThemeState } from "./codex-themes"

const BRAVE_HOME = "https://search.brave.com"

const QUICK_BOOKMARKS = [
  { label: "Brave Search", url: "https://search.brave.com" },
  { label: "GitHub", url: "https://github.com" },
  { label: "StackOverflow", url: "https://stackoverflow.com" },
  { label: "MDN", url: "https://developer.mozilla.org" },
  { label: "npm", url: "https://www.npmjs.com" },
  { label: "Brave AI", url: "https://search.brave.com/ask" },
]

interface ElectronWebviewElement extends HTMLElement {
  src: string
  loadURL: (url: string) => Promise<void>
  reload: () => void
  stop: () => void
  goBack: () => void
  goForward: () => void
  canGoBack: () => boolean
  canGoForward: () => boolean
  getURL: () => string
  getTitle: () => string
  insertCSS: (css: string) => Promise<string>
}

function normalizeTarget(raw: string): string {
  const input = raw.trim()
  if (!input) return BRAVE_HOME
  if (/^https?:\/\//i.test(input)) return input
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(input)) return `http://${input}`
  if (!input.includes(" ") && /\.[a-z]{2,}(\/|$|\?|#)/i.test(input)) return `https://${input}`
  return `https://search.brave.com/search?q=${encodeURIComponent(input)}`
}

export function CodexBraveBrowserPanel(props: { open: boolean; onClose: () => void }) {
  const active = () => codexThemeState.active()
  const isElectron = () => Boolean((window as unknown as { electron?: unknown }).electron)

  const [everOpened, setEverOpened] = createSignal(false)
  const [urlInput, setUrlInput] = createSignal(BRAVE_HOME)
  const [currentUrl, setCurrentUrl] = createSignal(BRAVE_HOME)
  const [pageTitle, setPageTitle] = createSignal("Brave Search")
  const [loading, setLoading] = createSignal(false)
  const [canBack, setCanBack] = createSignal(false)
  const [canForward, setCanForward] = createSignal(false)
  const [expanded, setExpanded] = createSignal(false)
  const [copied, setCopied] = createSignal(false)

  let containerRef: HTMLDivElement | undefined
  let webviewEl: ElectronWebviewElement | undefined

  createEffect(() => {
    if (props.open && !everOpened()) setEverOpened(true)
  })

  const injectThemeCss = () => {
    if (!webviewEl) return
    const t = active()
    const css = `
      :root { color-scheme: dark !important; }
      ::-webkit-scrollbar { width: 8px; height: 8px; }
      ::-webkit-scrollbar-track { background: ${t.bgDeep}; }
      ::-webkit-scrollbar-thumb { background: ${t.borderBase}; border-radius: 999px; }
      ::-webkit-scrollbar-thumb:hover { background: ${t.accent}; }
    `
    void webviewEl.insertCSS(css).catch(() => {})
  }

  createEffect(() => {
    // Re-apply theme scrollbar CSS whenever theme changes while webview is alive
    active()
    injectThemeCss()
  })

  createEffect(() => {
    if (!everOpened() || !isElectron() || !containerRef || webviewEl) return

    const wv = document.createElement("webview") as unknown as ElectronWebviewElement
    wv.setAttribute("src", BRAVE_HOME)
    wv.setAttribute("partition", "persist:brave-browser")
    wv.setAttribute("allowpopups", "true")
    wv.setAttribute(
      "useragent",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Brave/131",
    )
    wv.style.width = "100%"
    wv.style.height = "100%"
    wv.style.border = "none"
    wv.style.background = active().bgBase

    const syncNav = () => {
      try {
        const u = wv.getURL()
        if (u) {
          setCurrentUrl(u)
          setUrlInput(u)
        }
        setCanBack(wv.canGoBack())
        setCanForward(wv.canGoForward())
      } catch {}
    }

    const onStart = () => setLoading(true)
    const onStop = () => {
      setLoading(false)
      syncNav()
    }
    const onNav = (e: Event & { url?: string }) => {
      if (e.url) {
        setCurrentUrl(e.url)
        setUrlInput(e.url)
      }
      syncNav()
    }
    const onTitle = (e: Event & { title?: string }) => {
      if (e.title) setPageTitle(e.title)
    }
    const onDomReady = () => {
      injectThemeCss()
      syncNav()
    }

    wv.addEventListener("did-start-loading", onStart)
    wv.addEventListener("did-stop-loading", onStop)
    wv.addEventListener("did-navigate", onNav)
    wv.addEventListener("did-navigate-in-page", onNav)
    wv.addEventListener("page-title-updated", onTitle)
    wv.addEventListener("dom-ready", onDomReady)

    containerRef.innerHTML = ""
    containerRef.appendChild(wv)
    webviewEl = wv

    onCleanup(() => {
      wv.removeEventListener("did-start-loading", onStart)
      wv.removeEventListener("did-stop-loading", onStop)
      wv.removeEventListener("did-navigate", onNav)
      wv.removeEventListener("did-navigate-in-page", onNav)
      wv.removeEventListener("page-title-updated", onTitle)
      wv.removeEventListener("dom-ready", onDomReady)
    })
  })

  const navigateTo = (raw: string) => {
    const target = normalizeTarget(raw)
    setCurrentUrl(target)
    setUrlInput(target)
    if (webviewEl) {
      void webviewEl.loadURL(target).catch(() => {
        webviewEl!.src = target
      })
    }
  }

  const copyCurrentUrl = () => {
    void navigator.clipboard?.writeText(currentUrl())
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Show when={everOpened()}>
      <div
        class="fixed inset-0 z-50"
        style={{ display: props.open ? "block" : "none", "-webkit-app-region": "no-drag" }}
        onClick={props.onClose}
      >
        <div
          class="absolute bottom-3 left-14 top-12 flex flex-col overflow-hidden rounded-[14px] border transition-all duration-200"
          style={{
            width: expanded() ? "min(960px, calc(100vw - 76px))" : "min(540px, calc(100vw - 76px))",
            "background-color": active().bgBase,
            "border-color": active().borderStrong,
            "box-shadow": `0 22px 64px rgba(0,0,0,0.88), 0 0 28px ${active().composerGlow}`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Brave Header */}
          <div
            class="flex items-center justify-between border-b px-3.5 py-2.5"
            style={{
              "background-color": active().bgDeep,
              "border-color": active().borderMuted,
            }}
          >
            <div class="flex min-w-0 items-center gap-2.5">
              <div
                class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
                style={{
                  "background-color": active().layer2,
                  "border-color": active().borderStrong,
                  color: active().accentText,
                }}
              >
                {/* Brave Shield / Lion inspired icon */}
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 2l7 4v5c0 5.2-3.3 9.4-7 11-3.7-1.6-7-5.8-7-11V6l7-4z" />
                  <path d="M9.5 10.5l2.5 1.5 2.5-1.5" />
                  <path d="M12 12v4" />
                </svg>
              </div>
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <span class="text-[13px] font-semibold" style={{ color: active().textStrong }}>
                    Brave Browser
                  </span>
                  <span
                    class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
                    style={{
                      "background-color": active().layer2,
                      color: active().accentText,
                      border: `1px solid ${active().borderBase}`,
                    }}
                  >
                    {active().tag}
                  </span>
                  <Show when={loading()}>
                    <span class="text-[10px]" style={{ color: active().accentText }}>
                      Carregando...
                    </span>
                  </Show>
                </div>
                <div class="truncate text-[11px]" style={{ color: active().textMuted }}>
                  {pageTitle()}
                </div>
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-1">
              <button
                type="button"
                title={expanded() ? "Modo compacto" : "Expandir largura"}
                onClick={() => setExpanded((v) => !v)}
                class="flex h-7 w-7 items-center justify-center rounded-md transition hover:opacity-90"
                style={{
                  "background-color": active().layer1,
                  color: active().textBase,
                  border: `1px solid ${active().borderSubtle}`,
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <Show
                    when={expanded()}
                    fallback={<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />}
                  >
                    <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M10 14l-7 7" />
                  </Show>
                </svg>
              </button>
              <button
                type="button"
                title="Fechar navegador"
                onClick={props.onClose}
                class="flex h-7 w-7 items-center justify-center rounded-md text-[12px] transition hover:opacity-90"
                style={{
                  "background-color": active().layer1,
                  color: active().textMuted,
                  border: `1px solid ${active().borderSubtle}`,
                }}
              >
                ✕
              </button>
            </div>
          </div>

          {/* Navigation + URL Bar */}
          <form
            class="flex items-center gap-1.5 border-b px-3 py-2"
            style={{
              "background-color": active().layer1,
              "border-color": active().borderMuted,
            }}
            onSubmit={(e) => {
              e.preventDefault()
              navigateTo(urlInput())
            }}
          >
            <button
              type="button"
              title="Voltar"
              disabled={!canBack()}
              onClick={() => webviewEl?.goBack()}
              class="flex h-7 w-7 items-center justify-center rounded-md text-[12px] transition disabled:opacity-35"
              style={{ "background-color": active().layer2, color: active().textBase }}
            >
              ←
            </button>
            <button
              type="button"
              title="Avançar"
              disabled={!canForward()}
              onClick={() => webviewEl?.goForward()}
              class="flex h-7 w-7 items-center justify-center rounded-md text-[12px] transition disabled:opacity-35"
              style={{ "background-color": active().layer2, color: active().textBase }}
            >
              →
            </button>
            <button
              type="button"
              title={loading() ? "Parar" : "Recarregar"}
              onClick={() => (loading() ? webviewEl?.stop() : webviewEl?.reload())}
              class="flex h-7 w-7 items-center justify-center rounded-md text-[12px] transition"
              style={{ "background-color": active().layer2, color: active().textBase }}
            >
              {loading() ? "✕" : "↻"}
            </button>
            <button
              type="button"
              title="Página inicial (Brave Search)"
              onClick={() => navigateTo(BRAVE_HOME)}
              class="flex h-7 w-7 items-center justify-center rounded-md text-[12px] transition"
              style={{ "background-color": active().layer2, color: active().accentText }}
            >
              ⌂
            </button>

            <input
              type="text"
              value={urlInput()}
              onInput={(e) => setUrlInput(e.currentTarget.value)}
              placeholder="Pesquisar no Brave ou digitar URL..."
              class="h-7 min-w-0 flex-1 rounded-md border px-2.5 text-[12px] outline-none"
              style={{
                "background-color": active().bgDeep,
                "border-color": active().borderBase,
                color: active().textStrong,
              }}
            />

            <button
              type="button"
              title="Copiar URL"
              onClick={copyCurrentUrl}
              class="h-7 rounded-md border px-2 text-[11px] font-medium transition"
              style={{
                "background-color": active().layer2,
                "border-color": active().borderSubtle,
                color: copied() ? active().accentText : active().textBase,
              }}
            >
              {copied() ? "Copiado" : "Copiar"}
            </button>
            <button
              type="button"
              title="Abrir no navegador externo"
              onClick={() => window.open(currentUrl(), "_blank", "noopener,noreferrer")}
              class="h-7 rounded-md px-2 text-[11px] font-semibold text-white transition"
              style={{ "background-color": active().accent }}
            >
              Externo
            </button>
          </form>

          {/* Quick Bookmarks */}
          <div
            class="flex items-center gap-1.5 overflow-x-auto border-b px-3 py-1.5"
            style={{
              "background-color": active().bgDeep,
              "border-color": active().borderMuted,
            }}
          >
            <For each={QUICK_BOOKMARKS}>
              {(bm) => {
                const isCurrent = () => currentUrl().startsWith(bm.url)
                return (
                  <button
                    type="button"
                    onClick={() => navigateTo(bm.url)}
                    class="shrink-0 rounded-md border px-2 py-0.5 text-[11px] transition"
                    style={{
                      "background-color": isCurrent() ? active().layer3 : active().layer1,
                      "border-color": isCurrent() ? active().borderStrong : active().borderSubtle,
                      color: isCurrent() ? active().textStrong : active().textMuted,
                    }}
                  >
                    {bm.label}
                  </button>
                )
              }}
            </For>
          </div>

          {/* Browser Viewport */}
          <div class="relative min-h-0 flex-1" style={{ "background-color": active().bgBase }}>
            <Show
              when={isElectron()}
              fallback={
                <iframe
                  src={currentUrl()}
                  title="Brave Browser"
                  class="h-full w-full border-0"
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
                />
              }
            >
              <div ref={containerRef} class="h-full w-full" />
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}
