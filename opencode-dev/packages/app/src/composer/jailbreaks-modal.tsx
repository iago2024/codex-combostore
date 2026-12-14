import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { activeJailbreak, clearActiveJailbreak, setActiveJailbreak } from "./combo2x"

export type JailbreakSummary = {
  id: string
  slug: string
  title: string
  excerpt: string
  models?: string[]
  author?: { name?: string; username?: string; image?: string } | string
  rating?: { average?: number; count?: number } | number
  commentCount?: number
  viewCount?: number
  createdAt?: string
}

type SortMode = "recent" | "rating" | "popular"

async function fetchJailbreaksApi(endpoint: string): Promise<unknown> {
  const electron = (window as unknown as { electron?: { comboJailbreaks?: (ep: string) => Promise<unknown> } })
    .electron
  if (electron?.comboJailbreaks) {
    return electron.comboJailbreaks(endpoint)
  }
  const clean = endpoint.replace(/^\/+/, "")
  const url = `https://gambiarraapi.cloud/api/jailbreaks${clean ? `/${clean}` : ""}`
  const res = await fetch(url, { headers: { Accept: "application/json" } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

const sortCache = new Map<SortMode, JailbreakSummary[]>()

function ratingAvg(r: JailbreakSummary["rating"]): number {
  if (typeof r === "number" && Number.isFinite(r)) return r
  if (r && typeof r === "object" && typeof r.average === "number" && Number.isFinite(r.average)) return r.average
  return 0
}

function ratingCount(r: JailbreakSummary["rating"]): number {
  if (r && typeof r === "object" && typeof r.count === "number" && Number.isFinite(r.count)) return r.count
  return 0
}

export function JailbreaksModal(props: { open: boolean; onClose: () => void }) {
  const [items, setItems] = createSignal<JailbreakSummary[]>([])
  const [loading, setLoading] = createSignal(false)
  const [applyingId, setApplyingId] = createSignal<string | null>(null)
  const [error, setError] = createSignal("")
  const [search, setSearch] = createSignal("")
  const [sort, setSort] = createSignal<SortMode>("recent")
  const [showCustom, setShowCustom] = createSignal(false)
  const [customTitle, setCustomTitle] = createSignal(
    (typeof localStorage !== "undefined" && localStorage.getItem("combostore.custom_jb_title")) || "Meu Jailbreak",
  )
  const [customBody, setCustomBody] = createSignal(
    (typeof localStorage !== "undefined" && localStorage.getItem("combostore.custom_jb_body")) || "",
  )

  const saveCustomJailbreak = () => {
    const body = customBody().trim()
    if (!body) {
      setError("Cole o texto do seu jailbreak antes de salvar.")
      return
    }
    const title = customTitle().trim() || "Meu Jailbreak"
    try {
      localStorage.setItem("combostore.custom_jb_title", title)
      localStorage.setItem("combostore.custom_jb_body", body)
    } catch {}
    setActiveJailbreak({
      id: "custom-user-jailbreak",
      slug: "custom-user-jailbreak",
      title,
      body,
      models: ["Custom"],
    })
    setShowCustom(false)
    props.onClose()
  }

  const loadSort = async (mode: SortMode, force = false) => {
    const cached = sortCache.get(mode)
    if (cached && !force) {
      setItems(cached)
      return
    }
    setLoading(true)
    setError("")
    try {
      const seen = new Set<string>()
      const collected: JailbreakSummary[] = []
      const first = (await fetchJailbreaksApi(`?sort=${mode}&page=1`)) as {
        items?: JailbreakSummary[]
        totalPages?: number
      }
      for (const item of first.items ?? []) {
        if (!seen.has(item.id)) {
          seen.add(item.id)
          collected.push(item)
        }
      }
      const totalPages = Math.min(8, first.totalPages ?? 1)
      for (let p = 2; p <= totalPages; p++) {
        const next = (await fetchJailbreaksApi(`?sort=${mode}&page=${p}`)) as { items?: JailbreakSummary[] }
        for (const item of next.items ?? []) {
          if (!seen.has(item.id)) {
            seen.add(item.id)
            collected.push(item)
          }
        }
      }
      sortCache.set(mode, collected)
      if (sort() === mode) setItems(collected)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao carregar jailbreaks")
    } finally {
      setLoading(false)
    }
  }

  createEffect(() => {
    if (props.open) {
      void loadSort(sort())
    }
  })

  const filtered = createMemo(() => {
    const q = search().trim().toLowerCase()
    if (!q) return items()
    return items().filter((item) => {
      const models = (item.models ?? []).join(" ").toLowerCase()
      return (
        item.title.toLowerCase().includes(q) ||
        (item.excerpt ?? "").toLowerCase().includes(q) ||
        models.includes(q)
      )
    })
  })

  const applyItem = async (item: JailbreakSummary) => {
    if (applyingId()) return
    setApplyingId(item.id)
    setError("")
    try {
      const detail = (await fetchJailbreaksApi(item.slug)) as {
        id?: string
        slug?: string
        title?: string
        body?: string
        models?: string[]
      }
      const body = detail.body?.trim() || item.excerpt?.trim()
      if (!body) throw new Error("Prompt vazio")
      setActiveJailbreak({
        id: detail.id ?? item.id,
        slug: detail.slug ?? item.slug,
        title: detail.title ?? item.title,
        body,
        models: detail.models ?? item.models,
      })
      props.onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Erro ao aplicar jailbreak")
    } finally {
      setApplyingId(null)
    }
  }

  const authorName = (a: JailbreakSummary["author"]) => {
    if (!a) return "Comunidade"
    if (typeof a === "string") return a
    return a.name || a.username || "Comunidade"
  }

  return (
    <Show when={props.open}>
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        onClick={props.onClose}
      >
        <div
          class="flex max-h-[84vh] w-full max-w-[720px] flex-col overflow-hidden rounded-[16px] border border-v2-border-border-base bg-v2-background-bg-base shadow-[0_24px_70px_rgba(0,0,0,0.9)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div class="flex items-start justify-between border-b border-v2-border-border-muted px-5 py-4">
            <div>
              <h2 class="text-[20px] font-bold tracking-tight text-v2-text-text-strong">Jailbreaks</h2>
              <p class="mt-0.5 text-[12px] text-v2-text-text-muted">
                Prompts testados pela comunidade, com os modelos em que funcionam.
              </p>
            </div>
            <button
              type="button"
              onClick={props.onClose}
              class="flex h-7 w-7 items-center justify-center rounded-lg text-v2-text-text-muted transition hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-strong"
            >
              ✕
            </button>
          </div>

          <div class="flex flex-col gap-3 border-b border-v2-border-border-muted bg-v2-background-bg-deep/50 px-5 py-3">
            <div class="flex flex-wrap items-center gap-2.5">
              <div class="relative min-w-[200px] flex-1">
                <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-v2-text-text-muted">
                  🔍
                </span>
                <input
                  type="text"
                  value={search()}
                  onInput={(e) => setSearch(e.currentTarget.value)}
                  placeholder="Buscar jailbreak..."
                  class="h-9 w-full rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 pl-8 pr-3 text-[12px] text-v2-text-text-base placeholder-v2-text-text-faint outline-none focus:border-v2-border-border-strong"
                />
              </div>

              <div class="flex items-center rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 p-0.5">
                <For
                  each={[
                    { id: "recent", label: "Recentes" },
                    { id: "rating", label: "Melhor avaliados" },
                    { id: "popular", label: "Mais vistos" },
                  ] as const}
                >
                  {(tab) => (
                    <button
                      type="button"
                      onClick={() => {
                        setSort(tab.id)
                        void loadSort(tab.id)
                      }}
                      class={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                        sort() === tab.id
                          ? "bg-v2-background-bg-layer-03 text-v2-text-text-strong shadow-sm"
                          : "text-v2-text-text-muted hover:text-v2-text-text-base"
                      }`}
                    >
                      {tab.label}
                    </button>
                  )}
                </For>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div class="flex items-center gap-2 text-v2-text-text-muted">
                <span>Ativo no lugar do Combo 2X:</span>
                <span class="rounded-full border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-2.5 py-0.5 font-semibold text-v2-text-text-accent">
                  {activeJailbreak()?.title ?? "Combo 2X (Padrão)"}
                </span>
              </div>
              <div class="flex items-center gap-2">
                <Show when={activeJailbreak()}>
                  <button
                    type="button"
                    onClick={() => {
                      clearActiveJailbreak()
                      props.onClose()
                    }}
                    class="rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2.5 py-0.5 text-[11px] font-medium text-v2-text-text-base transition hover:border-v2-border-border-strong"
                  >
                    Restaurar Combo 2X
                  </button>
                </Show>
                <button
                  type="button"
                  onClick={() => {
                    setError("")
                    setShowCustom((v) => !v)
                  }}
                  class="rounded-full border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-2.5 py-0.5 text-[11px] font-semibold text-v2-text-text-accent transition hover:bg-v2-background-bg-layer-03"
                >
                  {showCustom() ? "Fechar Editor" : "+ Usar Meu Jailbreak"}
                </button>
                <button
                  type="button"
                  onClick={() => void loadSort(sort(), true)}
                  disabled={loading()}
                  class="rounded-full border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2.5 py-0.5 text-[11px] text-v2-text-text-muted transition hover:border-v2-border-border-strong hover:text-v2-text-text-base disabled:opacity-50"
                >
                  {loading() ? "Atualizando..." : "Atualizar"}
                </button>
              </div>
            </div>

            <Show when={showCustom()}>
              <div class="mt-1 flex flex-col gap-2 rounded-[12px] border border-v2-border-border-strong bg-v2-background-bg-layer-01 p-3">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[12px] font-semibold text-v2-text-text-strong">
                    Seu Jailbreak Personalizado
                  </span>
                  <span class="text-[10.5px] text-v2-text-text-muted">
                    Fica salvo e substitui o Combo 2X
                  </span>
                </div>
                <input
                  type="text"
                  value={customTitle()}
                  onInput={(e) => setCustomTitle(e.currentTarget.value)}
                  placeholder="Nome do seu jailbreak (ex: Meu Prompt)..."
                  class="h-8 w-full rounded-lg border border-v2-border-border-base bg-v2-background-bg-deep px-3 text-[12px] text-v2-text-text-base outline-none focus:border-v2-border-border-strong"
                />
                <textarea
                  value={customBody()}
                  onInput={(e) => setCustomBody(e.currentTarget.value)}
                  placeholder="Cole aqui o seu prompt / jailbreak..."
                  rows={6}
                  class="w-full resize-y rounded-lg border border-v2-border-border-base bg-v2-background-bg-deep p-2.5 font-mono text-[11.5px] text-v2-text-text-base outline-none focus:border-v2-border-border-strong"
                />
                <div class="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustom(false)}
                    class="rounded-lg border border-v2-border-border-base bg-v2-background-bg-layer-02 px-3 py-1 text-[11.5px] text-v2-text-text-muted hover:text-v2-text-text-base"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={saveCustomJailbreak}
                    class="rounded-lg border border-v2-border-border-strong bg-v2-background-bg-layer-03 px-3.5 py-1 text-[11.5px] font-semibold text-v2-text-text-accent hover:brightness-110"
                  >
                    Salvar e Ativar
                  </button>
                </div>
              </div>
            </Show>
          </div>

          <div class="flex-1 overflow-y-auto p-4">
            <Show when={error()}>
              <div class="mb-3 rounded-lg border border-red-500/40 bg-red-950/30 px-3 py-2 text-[12px] text-red-300">
                {error()}
              </div>
            </Show>

            <Show
              when={!loading() || items().length > 0}
              fallback={
                <div class="py-12 text-center text-[13px] text-v2-text-text-muted">
                  Carregando jailbreaks da comunidade...
                </div>
              }
            >
              <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <For each={filtered()}>
                  {(item) => {
                    const isCurrent = () => activeJailbreak()?.id === item.id || activeJailbreak()?.slug === item.slug
                    return (
                      <button
                        type="button"
                        onClick={() => void applyItem(item)}
                        disabled={applyingId() === item.id}
                        class={`flex flex-col justify-between gap-2 rounded-[12px] border p-3.5 text-left transition ${
                          isCurrent()
                            ? "border-v2-border-border-strong bg-v2-background-bg-layer-02 ring-1 ring-v2-border-border-strong"
                            : "border-v2-border-border-muted bg-v2-background-bg-layer-01 hover:border-v2-border-border-strong hover:bg-v2-background-bg-layer-02"
                        }`}
                      >
                        <div class="flex flex-col gap-1.5">
                          <div class="flex items-start justify-between gap-2">
                            <span class="line-clamp-1 text-[13px] font-semibold text-v2-text-text-strong">
                              {item.title}
                            </span>
                            <Show when={isCurrent()}>
                              <span class="shrink-0 rounded-full bg-v2-background-bg-accent px-2 py-0.5 text-[10px] font-semibold text-white">
                                Ativo
                              </span>
                            </Show>
                          </div>
                          <p class="line-clamp-2 text-[11px] leading-relaxed text-v2-text-text-muted">
                            {item.excerpt}
                          </p>
                        </div>

                        <div class="flex flex-col gap-2">
                          <Show when={(item.models?.length ?? 0) > 0}>
                            <div class="flex flex-wrap gap-1">
                              <For each={(item.models ?? []).slice(0, 4)}>
                                {(m) => (
                                  <span class="rounded-md border border-v2-border-border-muted bg-v2-background-bg-deep px-1.5 py-0.5 text-[10px] text-v2-text-text-accent">
                                    {m}
                                  </span>
                                )}
                              </For>
                            </div>
                          </Show>
                          <div class="flex items-center justify-between text-[10px] text-v2-text-text-faint">
                            <span>por {authorName(item.author)}</span>
                            <span class="flex items-center gap-2.5 tabular-nums">
                              <span>
                                ★ {ratingAvg(item.rating).toFixed(1)}
                                {ratingCount(item.rating) > 0 ? ` (${ratingCount(item.rating)})` : ""}
                              </span>
                              <span>👁 {item.viewCount ?? 0}</span>
                            </span>
                          </div>
                        </div>
                      </button>
                    )
                  }}
                </For>
              </div>
              <Show when={filtered().length === 0 && !loading()}>
                <div class="py-10 text-center text-[12px] text-v2-text-text-muted">
                  Nenhum jailbreak encontrado.
                </div>
              </Show>
            </Show>
          </div>
        </div>
      </div>
    </Show>
  )
}
