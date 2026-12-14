import { For, Show } from "solid-js"
import { CODEX_THEMES, codexThemeState, type CodexBgMode } from "./codex-themes"

export function CodexStylePicker(props: { open: boolean; onClose: () => void }) {
  const active = () => codexThemeState.active()

  const modes: { id: CodexBgMode; label: string }[] = [
    { id: "animated", label: "Animado" },
    { id: "solid", label: "Só cores" },
    { id: "none", label: "Nenhum" },
  ]

  return (
    <Show when={props.open}>
      <div class="fixed inset-0 z-50" onClick={props.onClose}>
        <div
          class="absolute bottom-14 left-14 w-[396px] max-w-[calc(100vw-72px)] overflow-hidden rounded-[14px] border border-v2-border-border-base bg-v2-background-bg-layer-01 shadow-[0_20px_60px_rgba(0,0,0,0.85)]"
          onClick={(e) => e.stopPropagation()}
        >
          <div class="flex items-start justify-between border-b border-v2-border-border-muted px-4 py-3">
            <div>
              <div class="text-[14px] font-semibold text-v2-text-text-strong">Estilo e fundo</div>
              <div class="text-[11px] text-v2-text-text-muted">
                {CODEX_THEMES.length} estilos Combo 2X · cores e partículas do chat
              </div>
            </div>
            <button
              type="button"
              onClick={props.onClose}
              class="flex h-6 w-6 items-center justify-center rounded-md text-v2-text-text-muted transition hover:bg-v2-background-bg-layer-02 hover:text-v2-text-text-strong"
            >
              ✕
            </button>
          </div>

          <div class="max-h-[340px] overflow-y-auto p-3">
            <div class="grid grid-cols-2 gap-2.5">
              <For each={CODEX_THEMES}>
                {(preset) => {
                  const selected = () => codexThemeState.themeId() === preset.id
                  return (
                    <button
                      type="button"
                      onClick={() => codexThemeState.setThemeId(preset.id)}
                      class={`group flex flex-col overflow-hidden rounded-[10px] border text-left transition ${
                        selected()
                          ? "border-v2-border-border-strong bg-v2-background-bg-layer-02 ring-1 ring-v2-border-border-strong"
                          : "border-v2-border-border-muted bg-v2-background-bg-base hover:border-v2-border-border-base"
                      }`}
                    >
                      <div class="relative h-16 w-full overflow-hidden" style={{ background: preset.previewBg }}>
                        <Show when={selected()}>
                          <span
                            class="absolute left-2 top-2 flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold text-white"
                            style={{ "background-color": preset.accentText }}
                          >
                            ✓
                          </span>
                        </Show>
                        <span class="absolute right-2 top-2 rounded bg-black/65 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white/90">
                          {preset.tag}
                        </span>
                      </div>
                      <div class="flex flex-col gap-0.5 px-2.5 py-2">
                        <div class="flex items-center justify-between gap-1">
                          <span class="truncate text-[12px] font-semibold text-v2-text-text-strong">
                            {preset.name}
                          </span>
                          <span class="flex shrink-0 items-center gap-1">
                            <For each={preset.dots}>
                              {(dot) => (
                                <span
                                  class="inline-block h-2 w-2 rounded-full"
                                  style={{ "background-color": dot }}
                                />
                              )}
                            </For>
                          </span>
                        </div>
                        <span class="truncate text-[10px] text-v2-text-text-muted">{preset.description}</span>
                      </div>
                    </button>
                  )
                }}
              </For>
            </div>
          </div>

          <div class="flex flex-col gap-3 border-t border-v2-border-border-muted bg-v2-background-bg-deep/60 px-4 py-3">
            <div class="flex flex-col gap-1.5">
              <span class="text-[11px] font-medium text-v2-text-text-muted">Fundo do chat</span>
              <div class="grid grid-cols-3 gap-1 rounded-[8px] border border-v2-border-border-muted bg-v2-background-bg-deep p-1">
                <For each={modes}>
                  {(m) => (
                    <button
                      type="button"
                      onClick={() => codexThemeState.setBgMode(m.id)}
                      class={`rounded-[6px] py-1 text-[11px] font-medium transition ${
                        codexThemeState.bgMode() === m.id
                          ? "border border-v2-border-border-strong bg-v2-background-bg-layer-02 text-v2-text-text-strong"
                          : "text-v2-text-text-muted hover:text-v2-text-text-base"
                      }`}
                    >
                      {m.label}
                    </button>
                  )}
                </For>
              </div>
            </div>

            <div class="flex items-center justify-between gap-3">
              <div class="flex flex-1 flex-col gap-1">
                <div class="flex items-center justify-between text-[11px]">
                  <span class="text-v2-text-text-muted">Partículas</span>
                  <span class="text-v2-text-text-base">{codexThemeState.visibility()}%</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={codexThemeState.visibility()}
                  onInput={(e) => codexThemeState.setVisibility(Number(e.currentTarget.value))}
                  class="h-1.5 w-full cursor-pointer accent-v2-text-text-accent"
                />
              </div>

              <button
                type="button"
                onClick={() => codexThemeState.setMotion(!codexThemeState.motion())}
                class="flex flex-col items-end gap-1"
              >
                <span class="text-[11px] text-v2-text-text-muted">Movimento</span>
                <span
                  class={`flex h-5 w-9 items-center rounded-full p-0.5 transition ${
                    codexThemeState.motion() ? "justify-end" : "justify-start bg-v2-background-bg-layer-03"
                  }`}
                  style={{
                    "background-color": codexThemeState.motion() ? active().accent : undefined,
                  }}
                >
                  <span class="h-4 w-4 rounded-full bg-white shadow" />
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}
