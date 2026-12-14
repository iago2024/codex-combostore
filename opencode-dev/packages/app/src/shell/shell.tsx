import { Title } from "@solidjs/meta"
import { useNavigate } from "@solidjs/router"
import { createEffect, createMemo, createSignal, Show, Suspense, type ParentProps } from "solid-js"
import { initCodexThemeSync } from "./codex-themes"
import { CodexStylePicker } from "./style-picker"
import { CodexTelemetryPanel, registerTelemetrySource } from "./telemetry-panel"
import { CodexBraveBrowserPanel } from "./brave-browser-panel"
import { CodexPluginMarketplacePanel } from "./plugin-marketplace-panel"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection } from "@/runtime/server/registry"
import { SnowCanvas } from "@/new-session/snow"
import { createStore } from "solid-js/store"
import { createMediaQuery } from "@solid-primitives/media"
import { ResizeHandle } from "@opencode/ui/resize-handle"
import { useDialog } from "@opencode/ui/context/dialog"
import { prefersReducedMotion } from "@opencode/ui/motion"
import { Titlebar } from "@/shell/titlebar/titlebar"
import { usePlatform } from "@/runtime/platform/platform"
import { ToastRegion } from "@/shell/notifications/toast"
import { createTipToasts } from "@/tips/model"
import { useDeepLinks } from "@/shell/deep-links/deep-links"
import { UploadToastHost } from "@/composer/attachments/uploads"
import { useSettingsSurface } from "@/settings/surface"
import { useSettings } from "@/settings/model"
import { PluginServerCover } from "@/runtime/plugin/server-shell"
import { PluginSlot } from "@/runtime/plugin/render"
import { COMMAND_SEARCH_ID, useCommand } from "@/shell/commands/command"
import { useLanguage } from "@/runtime/i18n/language"
import {
  CollapsedSidebarToggle,
  collapsedSidebarToggleEnd,
  measureSidebarToggles,
  paintCollapsedSlots,
} from "@/shell/sidebar-toggle"
import { createPanelMotion, guardClosingFocus, panelOpacity, setPanelResizing } from "@/shell/panel-motion"
import { createSidebarPeek } from "@/shell/sidebar-peek"
import { windowDragEnabled } from "@/session/header/drag-area"

type SidebarPose = { closed: number; peek: number | undefined }

export const sidebarToggleCommand = { id: "sidebar.toggle", keybind: "mod+shift+b" }

export default function Layout(props: ParentProps) {
  const platform = usePlatform()

  if (platform.settingsWindow) return <SettingsWindowShell>{props.children}</SettingsWindowShell>

  return <MainShell>{props.children}</MainShell>
}

const settingsMacTitlebarHeight = 42

const settingsWindowsTitlebarHeight = 44

const settingsWindowsControlsBaseWidth = 138

const settingsMinTitlebarZoom = 0.25

function SettingsWindowShell(props: ParentProps) {
  const platform = usePlatform()
  const command = useCommand()
  const language = useLanguage()

  const mac = createMemo(() => platform.platform === "desktop" && platform.os === "macos")
  const windows = createMemo(() => platform.platform === "desktop" && platform.os === "windows")
  const customTitlebar = createMemo(() => windowDragEnabled(platform))
  const zoom = () => platform.webviewZoom?.() ?? 1
  const titlebarZoom = () => (windows() ? Math.max(zoom(), settingsMinTitlebarZoom) : zoom())
  const windowsControlsWidth = () => `${settingsWindowsControlsBaseWidth / Math.max(titlebarZoom(), 1)}px`

  createEffect(() => {
    if (!mac()) return
    void platform.setTrafficLightsPosition?.({ x: 14, y: 14 })
  })

  command.register("settings-window", () => [
    {
      id: "settings.window.close",
      title: language.t("desktop.menu.closeWindow"),
      category: language.t("command.category.settings"),
      keybind: "mod+w",
      hidden: true,
      onSelect: () => {
        if (platform.platform === "desktop") {
          void platform.runDesktopMenuAction?.("window.close")

          return
        }

        window.close()
      },
    },
  ])

  return (
    <div
      data-slot="settings-window-shell"
      class="relative bg-v2-background-bg-deep flex-1 min-h-0 min-w-0 flex flex-col select-none [&_input]:select-text [&_textarea]:select-text [&_[contenteditable]]:select-text"
      style={{
        "--shell-inline-inset": "8px",
        "--shell-top-inset": customTitlebar() ? "0px" : "8px",
        "--shell-bottom-inset": "8px",
      }}
    >
      <Title>{`${language.t("sidebar.settings")} · OpenCode`}</Title>
      <Show when={customTitlebar()}>
        <header
          data-slot="settings-window-titlebar"
          class="shrink-0 relative flex items-center bg-v2-background-bg-deep select-none"
          classList={{
            "justify-center px-24": mac(),
            "justify-start ps-3.5": windows(),
          }}
          style={{
            height: mac() ? `${settingsMacTitlebarHeight / zoom()}px` : undefined,
            "min-height": windows()
              ? `env(titlebar-area-height, ${settingsWindowsTitlebarHeight / Math.min(titlebarZoom(), 1)}px)`
              : undefined,
            width: windows() ? `env(titlebar-area-width, calc(100vw - ${windowsControlsWidth()}))` : undefined,
            "max-width": windows() ? `env(titlebar-area-width, calc(100vw - ${windowsControlsWidth()}))` : undefined,
            "margin-right": windows() ? "auto" : undefined,
          }}
          data-tauri-drag-region
        >
          <span class="pointer-events-none truncate text-[13px] font-medium leading-[var(--line-height-compact)] text-v2-text-text-muted">
            {language.t("sidebar.settings")}
          </span>
        </header>
      </Show>
      <main class="flex-1 min-h-0 min-w-0 overflow-x-hidden flex flex-col items-start contain-content">
        <PluginServerCover>
          <Suspense>{props.children}</Suspense>
        </PluginServerCover>
      </main>
      <ToastRegion />
    </div>
  )
}

function CodexIconRail() {
  const navigate = useNavigate()
  const command = useCommand()
  const [styleOpen, setStyleOpen] = createSignal(false)
  const [telemetryOpen, setTelemetryOpen] = createSignal(false)
  const [braveOpen, setBraveOpen] = createSignal(false)
  const [pluginsOpen, setPluginsOpen] = createSignal(false)

  const togglePanel = (panel: "style" | "telemetry" | "brave" | "plugins") => {
    const nextStyle = panel === "style" ? !styleOpen() : false
    const nextTelemetry = panel === "telemetry" ? !telemetryOpen() : false
    const nextBrave = panel === "brave" ? !braveOpen() : false
    const nextPlugins = panel === "plugins" ? !pluginsOpen() : false
    setStyleOpen(nextStyle)
    setTelemetryOpen(nextTelemetry)
    setBraveOpen(nextBrave)
    setPluginsOpen(nextPlugins)
  }
  initCodexThemeSync()
  try {
    const global = useGlobal()
    registerTelemetrySource(() => {
      let sessions = 0
      let messages = 0
      let inputTokens = 0
      let outputTokens = 0
      let reasoningTokens = 0
      let cacheRead = 0
      let totalCost = 0
      for (const conn of global.servers.list()) {
        const ctx = global.serverCtx(ServerConnection.key(conn))
        if (!ctx) continue
        const list = ctx.data.session.list()
        sessions += list.length
        for (const s of list) {
          totalCost += ctx.data.session.cost(s.id) || 0
          const msgs = ctx.data.session.message.list(s.id)
          messages += msgs.length
          for (const m of msgs) {
            if (m.type === "assistant" && m.tokens) {
              inputTokens += m.tokens.input || 0
              outputTokens += m.tokens.output || 0
              reasoningTokens += m.tokens.reasoning || 0
              cacheRead += (m.tokens.cache?.read || 0) + (m.tokens.cache?.write || 0)
            }
          }
        }
      }
      return { sessions, messages, inputTokens, outputTokens, reasoningTokens, cacheRead, totalCost }
    })
  } catch {}

  const itemClass =
    "flex h-8 w-8 items-center justify-center rounded-[8px] text-v2-icon-icon-muted transition hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-base"

  return (
    <nav
      data-slot="codex-icon-rail"
      aria-label="Combo 2X Navigation"
      class="flex w-12 shrink-0 flex-col items-center justify-between border-r border-v2-border-border-muted bg-v2-background-bg-deep py-2.5 select-none"
    >
      <div class="flex flex-col items-center gap-1.5">
        <button
          type="button"
          title="Início"
          onClick={() => navigate("/new-session")}
          class="flex h-8 w-8 items-center justify-center rounded-[8px] bg-v2-background-bg-layer-02 text-v2-text-text-strong transition hover:bg-v2-background-bg-layer-03"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
          </svg>
        </button>
        <button type="button" title="New Chat" onClick={() => command.trigger("tab.new")} class={itemClass}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
        </button>
        <button type="button" title="Automations" onClick={() => navigate("/automations")} class={itemClass}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="4" />
            <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
          </svg>
        </button>
        <button type="button" title="Commands" onClick={() => command.trigger("command.palette")} class={itemClass}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="6" cy="12" r="1" />
            <circle cx="12" cy="12" r="1" />
            <circle cx="18" cy="12" r="1" />
          </svg>
        </button>
        <button type="button" title="Projects" onClick={() => command.trigger("project.select")} class={itemClass}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="6" cy="6" r="2.5" />
            <circle cx="18" cy="8" r="2.5" />
            <circle cx="6" cy="18" r="2.5" />
            <path d="M6 8.5v7" />
            <path d="M18 10.5c0 4-6 3-12 5" />
          </svg>
        </button>
        <button type="button" title="Settings" onClick={() => command.trigger("settings.open")} class={itemClass}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
          </svg>
        </button>
      </div>
      <div class="flex flex-col items-center gap-2">
        <button
          type="button"
          title="Navegador Brave"
          onClick={() => togglePanel("brave")}
          class={`flex h-8 w-8 items-center justify-center rounded-[8px] transition ${
            braveOpen()
              ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent"
              : "text-v2-icon-icon-muted hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-base"
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2l7 4v5c0 5.2-3.3 9.4-7 11-3.7-1.6-7-5.8-7-11V6l7-4z" />
            <path d="M9.5 10.5l2.5 1.5 2.5-1.5" />
            <path d="M12 12v4" />
          </svg>
        </button>
        <button
          type="button"
          title="Plugins & Marketplace"
          onClick={() => togglePanel("plugins")}
          class={`flex h-8 w-8 items-center justify-center rounded-[8px] transition ${
            pluginsOpen()
              ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent"
              : "text-v2-icon-icon-muted hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-base"
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2v4" />
            <path d="M8 6h8v4a4 4 0 0 1-8 0V6z" />
            <path d="M12 14v8" />
            <path d="M6 18h12" />
          </svg>
        </button>
        <button
          type="button"
          title="Telemetria & Tokens"
          onClick={() => togglePanel("telemetry")}
          class={`flex h-8 w-8 items-center justify-center rounded-[8px] transition ${
            telemetryOpen()
              ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent"
              : "text-v2-icon-icon-muted hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-base"
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 3v18h18" />
            <path d="M7 14l4-4 4 3 5-6" />
          </svg>
        </button>
        <button
          type="button"
          title="Estilo e fundo"
          onClick={() => togglePanel("style")}
          class={`flex h-8 w-8 items-center justify-center rounded-[8px] transition ${
            styleOpen()
              ? "bg-v2-background-bg-layer-02 text-v2-text-text-accent"
              : "text-v2-icon-icon-muted hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-base"
          }`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="M21 15l-5-5L5 21" />
          </svg>
        </button>
        <button type="button" title="Settings" onClick={() => command.trigger("settings.open")} class={itemClass}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="9" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </button>
        <div
          title="Combo 2X"
          class="flex h-7 w-7 items-center justify-center rounded-full border border-v2-border-border-strong bg-v2-background-bg-accent text-[10px] font-bold tracking-tight text-white shadow-sm"
        >
          2X
        </div>
      </div>
      <CodexBraveBrowserPanel open={braveOpen()} onClose={() => setBraveOpen(false)} />
      <CodexPluginMarketplacePanel open={pluginsOpen()} onClose={() => setPluginsOpen(false)} />
      <CodexStylePicker open={styleOpen()} onClose={() => setStyleOpen(false)} />
      <CodexTelemetryPanel open={telemetryOpen()} onClose={() => setTelemetryOpen(false)} />
    </nav>
  )
}

function MainShell(props: ParentProps) {
  const platform = usePlatform()
  const settings = useSettingsSurface()
  const preferences = useSettings()
  const command = useCommand()
  const language = useLanguage()
  const dialog = useDialog()
  const mobile = createMediaQuery("(max-width: 767px)")

  createTipToasts()

  useDeepLinks()

  const [state, setState] = createStore<{
    tabsWidth: number
    tabsMount: HTMLElement | undefined
    tabsAside: HTMLElement | undefined
    tabsPanel: HTMLElement | undefined
  }>({
    tabsWidth: 240,
    tabsMount: undefined,
    tabsAside: undefined,
    tabsPanel: undefined,
  })

  const verticalTabs = () => preferences.appearance.tabLayout() !== "horizontal" && !mobile()

  const organizedSidebar = () =>
    preferences.appearance.tabLayout() === "vertical" && preferences.general.sidebarOrganize() !== "list"

  const toggleSidebar = () => preferences.appearance.setSidebarOpen(!preferences.appearance.sidebarOpen())

  // How far closed the docked sidebar is, and how far in its peek has it, undefined while it isn't peeking.
  const sidebar: SidebarPose = {
    closed: preferences.appearance.sidebarOpen() ? 0 : 1,
    peek: undefined,
  }

  let peekSurface: HTMLDivElement | undefined
  let peekAction: HTMLElement | null | undefined

  // The docked sidebar and its peek are one sidebar, shown as far in as whichever has it further.
  const sidebarHidden = () => (sidebar.peek === undefined ? sidebar.closed : Math.min(sidebar.closed, 1 - sidebar.peek))

  // A peek slides the contents in its own box, where docking slides them by sizing the aside. Reduced motion fades
  // them in place instead.
  const paintSidebarContents = () => {
    const mount = state.tabsMount

    if (!mount) return
    const peeking = sidebar.peek !== undefined
    const hidden = sidebarHidden()
    const fade = peeking && prefersReducedMotion()
    const rtl = document.documentElement.dir === "rtl"
    const shift = peeking && !fade && hidden > 0 ? `translateX(${(rtl ? 100 : -100) * hidden}%)` : ""
    const opacity = fade ? (hidden === 0 ? "" : `${1 - hidden}`) : panelOpacity(hidden)
    mount.style.opacity = opacity
    mount.style.transform = shift

    if (peekSurface) {
      // Lifted while it floats, and settling as a dock lands. It fades with the contents, so its hairline and shadow,
      // which reach past its end edge, leave with them rather than lingering at the window's edge.
      peekSurface.style.opacity = peeking ? `${sidebar.closed * Number(opacity || 1)}` : ""
      peekSurface.style.transform = shift
    }

    // Step the header action past the floating toggle until a dock carries the toggle to the header's end.
    if (peeking && peekAction === undefined)
      peekAction = mount.querySelector<HTMLElement>('[data-slot="sidebar-header"][data-has-action] > :first-child')

    if (peekAction)
      peekAction.style.transform = peeking
        ? `translateX(calc(${(rtl ? -1 : 1) * sidebar.closed} * (${collapsedSidebarToggleEnd}px - var(--sidebar-inset-start))))`
        : ""

    if (!peeking) peekAction = undefined
  }

  const sidebarMotion = createPanelMotion({
    open: preferences.appearance.sidebarOpen,
    // The aside's real width moves main's edge with the sidebar's; its contents keep their width, pinned to that edge.
    paint: (closed) => {
      sidebar.closed = closed
      const aside = state.tabsAside

      if (aside) aside.style.width = `${state.tabsWidth * (1 - closed)}px`

      // Dims the contents, background included, as they leave and brightens them as they arrive.
      paintSidebarContents()
      paintCollapsedSlots(closed)
    },
    // The contents slide by their own width, which a peek widens past the docked sidebar's.
    measure: () => measureSidebarToggles((state.tabsMount?.offsetWidth ?? state.tabsWidth) * sidebarHidden()),
    // A dock from a peek already shows the sidebar, so reduced motion has nothing to fade in.
    element: () => (peek.handedOff() ? undefined : state.tabsPanel),
    distance: () => state.tabsWidth,
  })

  const peek = createSidebarPeek({
    enabled: verticalTabs,
    available: () => verticalTabs() && !preferences.appearance.sidebarOpen() && !sidebarMotion.present(),
    open: preferences.appearance.sidebarOpen,
    aside: () => state.tabsAside,
    panel: () => state.tabsPanel,
    paint: (shown) => {
      sidebar.peek = shown
      paintSidebarContents()
    },
    whenDocked: sidebarMotion.whenSettled,
  })

  guardClosingFocus({
    root: () => state.tabsAside,
    closing: () => !preferences.appearance.sidebarOpen() && sidebarMotion.present(),
    // The toggle that reopens the sidebar, outside it.
    target: () =>
      [...document.querySelectorAll<HTMLElement>('button[aria-controls="vertical-tabs-sidebar"]')].find(
        (button) => !state.tabsAside?.contains(button),
      ),
  })

  command.register("sidebar", () =>
    verticalTabs()
      ? [
          {
            ...sidebarToggleCommand,
            title: language.t("command.sidebar.toggle"),
            category: language.t("command.category.view"),
            onSelect: toggleSidebar,
          },
        ]
      : [],
  )
  // Every surface has a palette: routes with their own register under the same key, and the newest wins.
  command.register("palette", () => [
    {
      id: "command.palette",
      title: language.t("command.palette"),
      hidden: true,
      onSelect: async () => {
        const { DialogCommandPalette } = await import("@/shell/commands/dialog")
        void dialog.show(() => <DialogCommandPalette />)
      },
    },
  ])
  command.register("commands", () => [
    {
      id: COMMAND_SEARCH_ID,
      title: language.t("command.commands.search"),
      category: language.t("command.category.view"),
      onSelect: async () => {
        const { DialogCommandSearch } = await import("@/shell/commands/command-search")
        void dialog.show(() => <DialogCommandSearch />)
      },
    },
  ])
  const bottomTitlebar = () => mobile() && preferences.general.mobileTitlebarPosition() === "bottom"
  const dragInset = () => windowDragEnabled(platform) && !mobile()

  return (
    <div
      class="relative bg-v2-background-bg-deep flex-1 min-h-0 min-w-0 flex flex-col select-none [&_input]:select-text [&_textarea]:select-text [&_[contenteditable]]:select-text"
      style={{
        // Mobile panels only need clearance for their outer border.
        "--shell-inline-inset": mobile() ? "1px" : "8px",
        "--session-header-inset-end": verticalTabs() ? "10px" : "12px",
        "--sidebar-inset-start": "11px",
        "--sidebar-inset-end": "3px",
        "--sidebar-divider-bleed":
          preferences.appearance.tabLayout() === "inbox" || organizedSidebar() ? "var(--shell-inline-inset)" : "0px",
        // A bottom mobile titlebar leaves main's top edge to the safe area. Native Windows chrome supplies the gap;
        // retain outer-outline clearance.
        "--shell-top-inset": bottomTitlebar()
          ? "0px"
          : platform.platform === "desktop" && platform.os === "windows"
            ? "1px"
            : "8px",
        "--shell-bottom-inset": bottomTitlebar()
          ? "8px"
          : "max(0px, calc(8px - var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))))",
      }}
    >
      <Titlebar verticalTabs={verticalTabs() ? { mount: state.tabsMount } : undefined} />
      <div class="relative flex flex-1 min-h-0 min-w-0 flex-row">
        <Show when={!mobile()}>
          <CodexIconRail />
        </Show>
        {/* The empty inset above the panels moves the window, as the titlebar does. */}
        <Show when={dragInset()}>
          <div
            data-slot="shell-drag-inset"
            aria-hidden="true"
            class="absolute inset-x-0 top-0 h-[var(--shell-top-inset,8px)]"
            data-tauri-drag-region
          />
        </Show>
        <Show when={verticalTabs()}>
          <aside
            id="vertical-tabs-sidebar"
            data-slot="vertical-tabs-sidebar"
            data-focus-scope
            data-state={preferences.appearance.sidebarOpen() ? "open" : "closed"}
            data-peek={peek.shown() ? "" : undefined}
            style={{
              "--sidebar-peek-width": peek.shown()
                ? `calc(${state.tabsWidth}px + var(--shell-inline-inset, 8px))`
                : `${state.tabsWidth}px`,
            }}
            ref={(element) => setState("tabsAside", element)}
            class="relative z-10 h-full min-h-0 shrink-0"
          >
            {/* Skipped rather than display: none or inert, so neither direction restyles the sidebar's contents and
                  a reopen reuses their layout. */}
            <div
              ref={(element) => setState("tabsPanel", element)}
              data-slot="vertical-tabs-panel"
              data-floating-overlay={peek.shown() ? "" : undefined}
              class="absolute inset-0 overflow-clip [contain:layout_style_paint] [overflow-clip-margin:var(--sidebar-divider-bleed,0px)]"
              classList={{
                "z-20": organizedSidebar(),
                "[content-visibility:hidden]": !sidebarMotion.present() && !peek.shown(),
              }}
            >
              {/* Under a peek's contents, so they dim over the sidebar's own background, as when docking, rather than
                  showing the content beneath through them. */}
              <div
                ref={peekSurface}
                data-slot="vertical-tabs-peek-surface"
                aria-hidden="true"
                class="pointer-events-none absolute inset-y-0 end-0 bg-v2-background-bg-deep shadow-[var(--v2-elevation-floating)]"
                style={{ width: "var(--sidebar-peek-width)" }}
              />
              <div
                ref={(element) => setState("tabsMount", element)}
                data-slot="vertical-tabs-mount"
                class="absolute inset-y-0 end-0 contain-strict [overflow-clip-margin:var(--sidebar-divider-bleed,0px)] will-change-[opacity] flex min-h-0 flex-col bg-v2-background-bg-deep ps-[var(--sidebar-inset-start)] pe-[var(--sidebar-inset-end)] pb-[var(--shell-bottom-inset,8px)] pt-[var(--shell-top-inset,8px)]"
                style={{
                  width: "var(--sidebar-peek-width)",
                  "padding-bottom": "max(10px, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))",
                }}
              />
            </div>
            {/* Takes the pointer while the sidebar closes, without restyling its contents. */}
            <div
              class="absolute inset-0 z-20"
              classList={{ hidden: preferences.appearance.sidebarOpen() || !sidebarMotion.present() }}
            />
            <Show when={preferences.appearance.sidebarOpen()}>
              <ResizeHandle
                direction="horizontal"
                size={state.tabsWidth}
                min={136}
                max={640}
                onResize={(width) => setState("tabsWidth", width)}
                onDraggingChange={setPanelResizing}
              />
            </Show>
          </aside>
        </Show>
        {/* Size containment collapses percentage-height descendants in WebKit. */}
        <main
          class="flex-1 min-h-0 min-w-0 overflow-x-hidden flex flex-col items-start contain-content"
          style={{
            "padding-top": bottomTitlebar() ? "env(safe-area-inset-top, 0px)" : "0px",
            // A docked composer touch bar takes over the safe area.
            "padding-bottom":
              bottomTitlebar() || settings.active()
                ? "0px"
                : "var(--shell-safe-area-bottom, var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))",
            "--settings-bottom-inset": bottomTitlebar()
              ? "40px"
              : "var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))",
          }}
        >
          <PluginServerCover>
            <Suspense>{props.children}</Suspense>
          </PluginServerCover>
        </main>
        <CollapsedSidebarToggle />
      </div>
      {/* On touch devices the active composer moves its actions here: the bottom edge, or the top of the keyboard.
          Last in order, so it stays below a bottom titlebar (also order-last, but earlier in the DOM). */}
      <div data-slot="composer-touch-bar-mount" class="order-last shrink-0" />
      <PluginSlot at="window.bottom" input={{}} />
      <SnowCanvas class="pointer-events-none fixed inset-0 z-[15] h-full w-full" />
      <ToastRegion />
      <UploadToastHost />
    </div>
  )
}
