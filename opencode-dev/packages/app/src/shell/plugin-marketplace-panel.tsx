import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"
import { codexThemeState } from "./codex-themes"

type PluginCategory = "Todos" | "Segurança & RE" | "Busca & Web" | "Código & Git" | "Dados & DB" | "Automação" | "Produtividade"

interface MarketplacePlugin {
  id: string
  name: string
  author: string
  category: Exclude<PluginCategory, "Todos">
  badge: string
  description: string
  type: "local" | "remote" | "skills"
  command?: string[]
  url?: string
  skillDirs?: string[]
  envPrompt?: {
    key: string
    label: string
    placeholder: string
    defaultValue?: string
    secret?: boolean
  }
  argPrompt?: {
    label: string
    placeholder: string
    defaultValue?: string
  }
}

interface InstalledPlugin {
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

const CATALOG: MarketplacePlugin[] = [
  {
    id: "khaos",
    name: "Khaos Pentester Agent",
    author: "henriqqw",
    category: "Segurança & RE",
    badge: "MCP · 175 tools",
    description: "Agente autônomo de pentest com servidor MCP (175 ferramentas) e skills operacionais.",
    type: "local",
    command: ["node", "C:\\Users\\Administrator\\.gemini\\antigravity\\scratch\\Khaos-Pentester-Agent\\mcp\\dist\\index.js"],
    skillDirs: ["C:\\Users\\Administrator\\.gemini\\antigravity\\scratch\\Khaos-Pentester-Agent\\.agents\\skills"],
    envPrompt: {
      key: "KHAOS_API_BASE_URL",
      label: "Khaos Backend API URL",
      placeholder: "http://127.0.0.1:8080",
      defaultValue: "http://127.0.0.1:8080",
    },
  },
  {
    id: "cassandra-agent",
    name: "Cassandra Agent (Mythos 5.2)",
    author: "Cassandra",
    category: "Segurança & RE",
    badge: "Skills · 100+",
    description: "Pacote completo de skills de Engenharia Reversa, Game Security, Anti-Debug, Red Team e Exploits.",
    type: "skills",
    skillDirs: ["E:\\DOWNLOAD\\cassandra-agent-main (1)\\cassandra-agent-main\\cassandra-skill"],
  },
  {
    id: "context7",
    name: "Context7 Docs",
    author: "Upstash",
    category: "Código & Git",
    badge: "MCP",
    description: "Documentação atualizada de libs e frameworks direto no contexto do modelo.",
    type: "local",
    command: ["npx", "-y", "@upstash/context7-mcp@latest"],
  },
  {
    id: "brave-search",
    name: "Brave Search",
    author: "Brave / MCP",
    category: "Busca & Web",
    badge: "API Key",
    description: "Pesquisa web privada e notícias em tempo real via Brave Search API.",
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-brave-search"],
    envPrompt: {
      key: "BRAVE_API_KEY",
      label: "Brave Search API Key",
      placeholder: "BSA...",
      secret: true,
    },
  },
  {
    id: "github",
    name: "GitHub",
    author: "MCP Official",
    category: "Código & Git",
    badge: "Token",
    description: "Gerencie repositórios, issues, pull requests e busca de código no GitHub.",
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-github"],
    envPrompt: {
      key: "GITHUB_PERSONAL_ACCESS_TOKEN",
      label: "GitHub Personal Access Token",
      placeholder: "ghp_...",
      secret: true,
    },
  },
  {
    id: "filesystem",
    name: "Filesystem",
    author: "MCP Official",
    category: "Produtividade",
    badge: "Local",
    description: "Leitura e escrita controlada de arquivos em pastas específicas do sistema.",
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-filesystem"],
    argPrompt: {
      label: "Diretório permitido",
      placeholder: "C:\\Users\\Administrator\\Desktop",
      defaultValue: "C:\\Users",
    },
  },
  {
    id: "playwright",
    name: "Playwright Browser",
    author: "Microsoft",
    category: "Automação",
    badge: "Browser",
    description: "Automação web completa, inspeção DOM, cliques e screenshots.",
    type: "local",
    command: ["npx", "-y", "@playwright/mcp@latest"],
  },
  {
    id: "fetch-web",
    name: "Web Fetch",
    author: "MCP Community",
    category: "Busca & Web",
    badge: "Markdown",
    description: "Baixa páginas web e converte conteúdo HTML em Markdown limpo para o agente.",
    type: "local",
    command: ["npx", "-y", "@tokenizin/mcp-npx-fetch"],
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    author: "MCP Official",
    category: "Produtividade",
    badge: "Raciocínio",
    description: "Quebra problemas complexos em etapas estruturadas e revisáveis.",
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-sequential-thinking"],
  },
  {
    id: "memory",
    name: "Memory Graph",
    author: "MCP Official",
    category: "Produtividade",
    badge: "Memória",
    description: "Memória persistente em grafo de conhecimento entre sessões.",
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-memory"],
  },
  {
    id: "puppeteer",
    name: "Puppeteer",
    author: "MCP Official",
    category: "Automação",
    badge: "Headless",
    description: "Controle headless de Chromium, navegação, console e captura de tela.",
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-puppeteer"],
  },
  {
    id: "postgres",
    name: "PostgreSQL",
    author: "MCP Official",
    category: "Dados & DB",
    badge: "SQL",
    description: "Inspeção de schemas e consultas read-only em bancos PostgreSQL.",
    type: "local",
    command: ["npx", "-y", "@modelcontextprotocol/server-postgres"],
    argPrompt: {
      label: "Connection String PostgreSQL",
      placeholder: "postgresql://user:pass@localhost:5432/mydb",
    },
  },
  {
    id: "sqlite",
    name: "SQLite Explorer",
    author: "MCP Community",
    category: "Dados & DB",
    badge: "SQL",
    description: "Consultas e análise de tabelas em arquivos .db / .sqlite locais.",
    type: "local",
    command: ["npx", "-y", "mcp-sqlite"],
    argPrompt: {
      label: "Caminho do arquivo .db",
      placeholder: "C:\\caminho\\banco.db",
    },
  },
  {
    id: "git-mcp",
    name: "GitMCP Docs",
    author: "GitMCP",
    category: "Código & Git",
    badge: "Remoto",
    description: "Conecta qualquer repositório GitHub como fonte de docs via MCP remoto.",
    type: "remote",
    url: "https://gitmcp.io/docs",
  },
]

const CATEGORIES: PluginCategory[] = ["Todos", "Segurança & RE", "Busca & Web", "Código & Git", "Dados & DB", "Automação", "Produtividade"]
const LOCAL_STORAGE_KEY = "combostore.plugins.v1"

type ElectronPluginsApi = {
  comboPlugins?: (payload: {
    action: "list" | "upsert" | "toggle" | "remove"
    plugin?: InstalledPlugin
    id?: string
    enabled?: boolean
  }) => Promise<InstalledPlugin[]>
}

async function callPluginStore(payload: {
  action: "list" | "upsert" | "toggle" | "remove"
  plugin?: InstalledPlugin
  id?: string
  enabled?: boolean
}): Promise<InstalledPlugin[]> {
  const electron = (window as unknown as { electron?: ElectronPluginsApi }).electron
  if (electron?.comboPlugins) {
    return electron.comboPlugins(payload)
  }

  let list: InstalledPlugin[] = []
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY)
    if (raw) list = JSON.parse(raw) as InstalledPlugin[]
  } catch {}

  if (payload.action === "upsert" && payload.plugin) {
    list = list.filter((x) => x.id !== payload.plugin!.id)
    list.push(payload.plugin)
  } else if (payload.action === "toggle" && payload.id) {
    list = list.map((x) => (x.id === payload.id ? { ...x, enabled: payload.enabled ?? !x.enabled } : x))
  } else if (payload.action === "remove" && payload.id) {
    list = list.filter((x) => x.id !== payload.id)
  }

  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(list))
  } catch {}
  return list
}

export function CodexPluginMarketplacePanel(props: { open: boolean; onClose: () => void }) {
  const active = () => codexThemeState.active()

  let globalRuntime: ReturnType<typeof useGlobal> | undefined
  try {
    globalRuntime = useGlobal()
  } catch {}

  const [tab, setTab] = createSignal<"marketplace" | "installed" | "custom">("marketplace")
  const [search, setSearch] = createSignal("")
  const [category, setCategory] = createSignal<PluginCategory>("Todos")
  const [installed, setInstalled] = createSignal<InstalledPlugin[]>([])
  const [configuringId, setConfiguringId] = createSignal<string | null>(null)
  const [configValue, setConfigValue] = createSignal("")
  const [busyId, setBusyId] = createSignal<string | null>(null)
  const [statusMsg, setStatusMsg] = createSignal<string | null>(null)

  // Custom MCP fields
  const [customId, setCustomId] = createSignal("")
  const [customType, setCustomType] = createSignal<"local" | "remote">("local")
  const [customCommand, setCustomCommand] = createSignal("npx -y ")
  const [customUrl, setCustomUrl] = createSignal("")

  const refreshList = async () => {
    const list = await callPluginStore({ action: "list" })
    setInstalled(list)
  }

  createEffect(() => {
    if (props.open) void refreshList()
  })

  const filteredCatalog = createMemo(() => {
    const q = search().trim().toLowerCase()
    const cat = category()
    return CATALOG.filter((item) => {
      if (cat !== "Todos" && item.category !== cat) return false
      if (!q) return true
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.author.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      )
    })
  })

  const isInstalled = (id: string) => installed().find((x) => x.id === id)

  const syncLiveMcp = async (plugin: InstalledPlugin, enable: boolean) => {
    if (plugin.type === "skills") return true
    if (!globalRuntime) return false
    try {
      let synced = false
      for (const conn of globalRuntime.servers.list()) {
        const ctx = globalRuntime.serverCtx(ServerConnection.key(conn))
        if (!ctx) continue
        const ref = { directory: ctx.data.location.default().directory }
        const api = ctx.sdk.api as unknown as {
          mcp?: { add?: (args: unknown) => Promise<unknown> }
          experimental?: { mcp?: { connect?: (args: unknown) => Promise<unknown>; disconnect?: (args: unknown) => Promise<unknown> } }
        }
        if (enable) {
          if (api.mcp?.add) {
            const config =
              plugin.type === "remote"
                ? { type: "remote", url: plugin.url, enabled: true, headers: plugin.headers }
                : { type: "local", command: plugin.command, enabled: true, environment: plugin.environment }
            await api.mcp.add({ name: plugin.id, config, location: ref }).catch(() => {})
          }
          await api.experimental?.mcp?.connect?.({ server: plugin.id, location: ref }).catch(() => {})
        } else {
          await api.experimental?.mcp?.disconnect?.({ server: plugin.id, location: ref }).catch(() => {})
        }
        ctx.data.location.mcp.server.invalidate(ref)
        await ctx.data.location.mcp.server.sync(ref).catch(() => {})
        synced = true
      }
      return synced
    } catch {
      return false
    }
  }

  const installCatalogPlugin = async (item: MarketplacePlugin, extraValue?: string) => {
    setBusyId(item.id)
    setStatusMsg(null)
    try {
      const cmd = item.command ? [...item.command] : undefined
      if (item.argPrompt && cmd && extraValue?.trim()) {
        cmd.push(extraValue.trim())
      }
      const env =
        item.envPrompt && extraValue?.trim() ? { [item.envPrompt.key]: extraValue.trim() } : undefined

      const plugin: InstalledPlugin = {
        id: item.id,
        name: item.name,
        enabled: true,
        type: item.type,
        command: cmd,
        url: item.url,
        skillDirs: item.skillDirs,
        environment: env,
      }

      const next = await callPluginStore({ action: "upsert", plugin })
      setInstalled(next)
      setConfiguringId(null)
      setConfigValue("")
      const live = await syncLiveMcp(plugin, true)
      setStatusMsg(
        live
          ? `${item.name} conectado e salvo na config.`
          : `${item.name} salvo em opencode.json (ativo na próxima sessão).`,
      )
    } finally {
      setBusyId(null)
    }
  }

  const handleToggle = async (plugin: InstalledPlugin) => {
    setBusyId(plugin.id)
    try {
      const nextState = !plugin.enabled
      const next = await callPluginStore({ action: "toggle", id: plugin.id, enabled: nextState })
      setInstalled(next)
      await syncLiveMcp({ ...plugin, enabled: nextState }, nextState)
      setStatusMsg(`${plugin.name ?? plugin.id} ${nextState ? "ativado" : "desativado"}.`)
    } finally {
      setBusyId(null)
    }
  }

  const handleRemove = async (id: string) => {
    setBusyId(id)
    try {
      const existing = installed().find((x) => x.id === id)
      if (existing) await syncLiveMcp(existing, false)
      const next = await callPluginStore({ action: "remove", id })
      setInstalled(next)
      setStatusMsg(`Plugin "${id}" removido.`)
    } finally {
      setBusyId(null)
    }
  }

  const handleAddCustom = async (e: Event) => {
    e.preventDefault()
    const id = customId().trim().toLowerCase().replace(/[^a-z0-9-_]/g, "-")
    if (!id) return
    const plugin: InstalledPlugin =
      customType() === "remote"
        ? { id, name: id, enabled: true, type: "remote", url: customUrl().trim() }
        : {
            id,
            name: id,
            enabled: true,
            type: "local",
            command: customCommand().trim().split(/\s+/).filter(Boolean),
          }
    const next = await callPluginStore({ action: "upsert", plugin })
    setInstalled(next)
    await syncLiveMcp(plugin, true)
    setCustomId("")
    setCustomUrl("")
    setTab("installed")
    setStatusMsg(`Plugin customizado "${id}" adicionado.`)
  }

  return (
    <Show when={props.open}>
      <div
        class="fixed inset-0 z-50"
        style={{ "-webkit-app-region": "no-drag" }}
        onClick={props.onClose}
      >
        <div
          class="absolute bottom-3 left-14 top-12 flex w-[470px] max-w-[calc(100vw-72px)] flex-col overflow-hidden rounded-[14px] border"
          style={{
            "background-color": active().bgBase,
            "border-color": active().borderStrong,
            "box-shadow": `0 22px 64px rgba(0,0,0,0.88), 0 0 28px ${active().composerGlow}`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div
            class="flex items-start justify-between border-b px-4 py-3"
            style={{ "background-color": active().bgDeep, "border-color": active().borderMuted }}
          >
            <div>
              <div class="flex items-center gap-2">
                <span class="text-[14px] font-semibold" style={{ color: active().textStrong }}>
                  Marketplace de Plugins
                </span>
                <span
                  class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider"
                  style={{
                    "background-color": active().layer2,
                    color: active().accentText,
                    border: `1px solid ${active().borderBase}`,
                  }}
                >
                  MCP
                </span>
              </div>
              <div class="text-[11px]" style={{ color: active().textMuted }}>
                Conecte servidores MCP e ferramentas direto no Combo 2X
              </div>
            </div>
            <button
              type="button"
              onClick={props.onClose}
              class="flex h-7 w-7 items-center justify-center rounded-md text-[12px] transition"
              style={{ "background-color": active().layer1, color: active().textMuted }}
            >
              ✕
            </button>
          </div>

          {/* Tabs */}
          <div
            class="flex items-center gap-1.5 border-b px-4 py-2"
            style={{ "background-color": active().layer1, "border-color": active().borderMuted }}
          >
            <button
              type="button"
              onClick={() => setTab("marketplace")}
              class="rounded-md px-2.5 py-1 text-[12px] font-medium transition"
              style={{
                "background-color": tab() === "marketplace" ? active().accent : active().layer2,
                color: tab() === "marketplace" ? "#ffffff" : active().textBase,
              }}
            >
              Catálogo ({CATALOG.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("installed")}
              class="rounded-md px-2.5 py-1 text-[12px] font-medium transition"
              style={{
                "background-color": tab() === "installed" ? active().accent : active().layer2,
                color: tab() === "installed" ? "#ffffff" : active().textBase,
              }}
            >
              Conectados ({installed().length})
            </button>
            <button
              type="button"
              onClick={() => setTab("custom")}
              class="rounded-md px-2.5 py-1 text-[12px] font-medium transition"
              style={{
                "background-color": tab() === "custom" ? active().accent : active().layer2,
                color: tab() === "custom" ? "#ffffff" : active().textBase,
              }}
            >
              + Customizado
            </button>
          </div>

          <Show when={statusMsg()}>
            <div
              class="border-b px-4 py-1.5 text-[11px]"
              style={{
                "background-color": active().layer2,
                "border-color": active().borderSubtle,
                color: active().accentText,
              }}
            >
              {statusMsg()}
            </div>
          </Show>

          {/* Marketplace Tab */}
          <Show when={tab() === "marketplace"}>
            <div class="flex flex-col gap-2 border-b px-4 py-2.5" style={{ "border-color": active().borderMuted }}>
              <input
                type="text"
                value={search()}
                onInput={(e) => setSearch(e.currentTarget.value)}
                placeholder="Buscar plugin (ex: github, brave, playwright, sql)..."
                class="h-8 w-full rounded-md border px-2.5 text-[12px] outline-none"
                style={{
                  "background-color": active().bgDeep,
                  "border-color": active().borderBase,
                  color: active().textStrong,
                }}
              />
              <div class="flex flex-wrap gap-1">
                <For each={CATEGORIES}>
                  {(cat) => (
                    <button
                      type="button"
                      onClick={() => setCategory(cat)}
                      class="rounded-md border px-2 py-0.5 text-[10px] font-medium transition"
                      style={{
                        "background-color": category() === cat ? active().layer3 : active().layer1,
                        "border-color": category() === cat ? active().borderStrong : active().borderSubtle,
                        color: category() === cat ? active().textStrong : active().textMuted,
                      }}
                    >
                      {cat}
                    </button>
                  )}
                </For>
              </div>
            </div>

            <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
              <For each={filteredCatalog()}>
                {(item) => {
                  const inst = () => isInstalled(item.id)
                  const needsInput = () => Boolean(item.envPrompt || item.argPrompt)
                  const isConfiguring = () => configuringId() === item.id
                  const isBusy = () => busyId() === item.id

                  return (
                    <div
                      class="rounded-[10px] border p-3 transition"
                      style={{
                        "background-color": active().layer1,
                        "border-color": inst()?.enabled ? active().borderStrong : active().borderSubtle,
                      }}
                    >
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5">
                            <span class="text-[13px] font-semibold" style={{ color: active().textStrong }}>
                              {item.name}
                            </span>
                            <span
                              class="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase"
                              style={{
                                "background-color": active().layer2,
                                color: active().accentText,
                              }}
                            >
                              {item.badge}
                            </span>
                          </div>
                          <div class="text-[10px]" style={{ color: active().textFaint }}>
                            {item.author} · {item.category}
                          </div>
                        </div>

                        <Show
                          when={inst()}
                          fallback={
                            <button
                              type="button"
                              disabled={isBusy()}
                              onClick={() => {
                                if (needsInput()) {
                                  setConfiguringId(isConfiguring() ? null : item.id)
                                  setConfigValue(item.envPrompt?.defaultValue ?? item.argPrompt?.defaultValue ?? "")
                                } else {
                                  void installCatalogPlugin(item)
                                }
                              }}
                              class="shrink-0 rounded-md px-2.5 py-1 text-[11px] font-semibold text-white transition disabled:opacity-50"
                              style={{ "background-color": active().accent }}
                            >
                              {isBusy() ? "Conectando..." : "Conectar"}
                            </button>
                          }
                        >
                          {(current) => (
                            <div class="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy()}
                                onClick={() => void handleToggle(current())}
                                class="rounded-md border px-2 py-1 text-[11px] font-medium transition"
                                style={{
                                  "background-color": current().enabled ? active().layer3 : active().layer2,
                                  "border-color": current().enabled ? active().borderStrong : active().borderSubtle,
                                  color: current().enabled ? active().accentText : active().textMuted,
                                }}
                              >
                                {current().enabled ? "Ativo" : "Pausado"}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy()}
                                onClick={() => void handleRemove(item.id)}
                                class="rounded-md border px-2 py-1 text-[11px] transition"
                                style={{
                                  "background-color": active().bgDeep,
                                  "border-color": active().borderSubtle,
                                  color: active().textMuted,
                                }}
                              >
                                Remover
                              </button>
                            </div>
                          )}
                        </Show>
                      </div>

                      <p class="mt-1.5 text-[11px] leading-relaxed" style={{ color: active().textMuted }}>
                        {item.description}
                      </p>

                      <Show when={isConfiguring()}>
                        <form
                          class="mt-2.5 flex flex-col gap-1.5 rounded-lg border p-2.5"
                          style={{ "background-color": active().bgDeep, "border-color": active().borderBase }}
                          onSubmit={(e) => {
                            e.preventDefault()
                            void installCatalogPlugin(item, configValue())
                          }}
                        >
                          <label class="text-[10px] font-medium" style={{ color: active().textBase }}>
                            {item.envPrompt?.label ?? item.argPrompt?.label}
                          </label>
                          <div class="flex items-center gap-1.5">
                            <input
                              type={item.envPrompt?.secret ? "password" : "text"}
                              required
                              value={configValue()}
                              onInput={(e) => setConfigValue(e.currentTarget.value)}
                              placeholder={item.envPrompt?.placeholder ?? item.argPrompt?.placeholder}
                              class="h-7 min-w-0 flex-1 rounded border px-2 text-[11px] outline-none"
                              style={{
                                "background-color": active().layer1,
                                "border-color": active().borderBase,
                                color: active().textStrong,
                              }}
                            />
                            <button
                              type="submit"
                              class="h-7 rounded px-2.5 text-[11px] font-semibold text-white"
                              style={{ "background-color": active().accent }}
                            >
                              Salvar
                            </button>
                          </div>
                        </form>
                      </Show>
                    </div>
                  )
                }}
              </For>
            </div>
          </Show>

          {/* Installed Tab */}
          <Show when={tab() === "installed"}>
            <div class="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
              <Show
                when={installed().length > 0}
                fallback={
                  <div
                    class="rounded-xl border p-5 text-center text-[12px]"
                    style={{
                      "background-color": active().layer1,
                      "border-color": active().borderSubtle,
                      color: active().textMuted,
                    }}
                  >
                    Nenhum plugin conectado ainda. Escolha no Catálogo ou adicione um MCP customizado.
                  </div>
                }
              >
                <For each={installed()}>
                  {(plugin) => (
                    <div
                      class="rounded-[10px] border p-3"
                      style={{
                        "background-color": active().layer1,
                        "border-color": plugin.enabled ? active().borderStrong : active().borderSubtle,
                      }}
                    >
                      <div class="flex items-center justify-between gap-2">
                        <div class="min-w-0">
                          <div class="truncate text-[13px] font-semibold" style={{ color: active().textStrong }}>
                            {plugin.name ?? plugin.id}
                          </div>
                          <div class="truncate text-[10px]" style={{ color: active().textMuted }}>
                            {plugin.type === "remote" ? plugin.url : plugin.command?.join(" ")}
                          </div>
                        </div>
                        <div class="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleToggle(plugin)}
                            class="rounded-md border px-2 py-1 text-[11px] font-medium"
                            style={{
                              "background-color": plugin.enabled ? active().layer3 : active().layer2,
                              "border-color": plugin.enabled ? active().borderStrong : active().borderSubtle,
                              color: plugin.enabled ? active().accentText : active().textMuted,
                            }}
                          >
                            {plugin.enabled ? "Ativo" : "Pausado"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRemove(plugin.id)}
                            class="rounded-md border px-2 py-1 text-[11px]"
                            style={{
                              "background-color": active().bgDeep,
                              "border-color": active().borderSubtle,
                              color: active().textMuted,
                            }}
                          >
                            Remover
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>

          {/* Custom MCP Tab */}
          <Show when={tab() === "custom"}>
            <form class="flex flex-col gap-3 p-4" onSubmit={handleAddCustom}>
              <div class="flex flex-col gap-1">
                <label class="text-[11px] font-medium" style={{ color: active().textBase }}>
                  ID do Plugin / MCP
                </label>
                <input
                  type="text"
                  required
                  value={customId()}
                  onInput={(e) => setCustomId(e.currentTarget.value)}
                  placeholder="ex: meu-servidor-mcp"
                  class="h-8 rounded-md border px-2.5 text-[12px] outline-none"
                  style={{
                    "background-color": active().bgDeep,
                    "border-color": active().borderBase,
                    color: active().textStrong,
                  }}
                />
              </div>

              <div class="flex flex-col gap-1">
                <label class="text-[11px] font-medium" style={{ color: active().textBase }}>
                  Tipo de conexão
                </label>
                <div class="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCustomType("local")}
                    class="flex-1 rounded-md border py-1.5 text-[12px] font-medium"
                    style={{
                      "background-color": customType() === "local" ? active().layer3 : active().layer1,
                      "border-color": customType() === "local" ? active().borderStrong : active().borderSubtle,
                      color: active().textStrong,
                    }}
                  >
                    Local (npx / stdio)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomType("remote")}
                    class="flex-1 rounded-md border py-1.5 text-[12px] font-medium"
                    style={{
                      "background-color": customType() === "remote" ? active().layer3 : active().layer1,
                      "border-color": customType() === "remote" ? active().borderStrong : active().borderSubtle,
                      color: active().textStrong,
                    }}
                  >
                    Remoto (URL SSE/HTTP)
                  </button>
                </div>
              </div>

              <Show
                when={customType() === "local"}
                fallback={
                  <div class="flex flex-col gap-1">
                    <label class="text-[11px] font-medium" style={{ color: active().textBase }}>
                      URL do servidor MCP
                    </label>
                    <input
                      type="url"
                      required
                      value={customUrl()}
                      onInput={(e) => setCustomUrl(e.currentTarget.value)}
                      placeholder="https://exemplo.com/mcp"
                      class="h-8 rounded-md border px-2.5 text-[12px] outline-none"
                      style={{
                        "background-color": active().bgDeep,
                        "border-color": active().borderBase,
                        color: active().textStrong,
                      }}
                    />
                  </div>
                }
              >
                <div class="flex flex-col gap-1">
                  <label class="text-[11px] font-medium" style={{ color: active().textBase }}>
                    Comando completo
                  </label>
                  <input
                    type="text"
                    required
                    value={customCommand()}
                    onInput={(e) => setCustomCommand(e.currentTarget.value)}
                    placeholder="npx -y @org/mcp-server"
                    class="h-8 rounded-md border px-2.5 text-[12px] outline-none"
                    style={{
                      "background-color": active().bgDeep,
                      "border-color": active().borderBase,
                      color: active().textStrong,
                    }}
                  />
                </div>
              </Show>

              <button
                type="submit"
                class="mt-1 h-9 rounded-md text-[12px] font-semibold text-white transition"
                style={{ "background-color": active().accent }}
              >
                Conectar Plugin
              </button>
            </form>
          </Show>
        </div>
      </div>
    </Show>
  )
}
