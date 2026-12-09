import { createSignal, For, Show } from "solid-js"
import { ComboUpdaterPill } from "./app-updater"

const STORAGE_KEY = "combostore.spotify.url"
const VOLUME_STORAGE_KEY = "combostore.spotify.volume"

type SearchTrack = {
  trackId: number
  trackName: string
  artistName: string
  artworkUrl60: string
  previewUrl?: string
}

function isSpotifyUrl(raw: string): boolean {
  return /open\.spotify\.com\/(?:intl-[a-z]+\/)?(track|album|playlist|artist|episode|show)\/[a-zA-Z0-9]+/.test(raw)
}

function toEmbedUrl(raw: string): string {
  const match = raw
    .trim()
    .match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(track|album|playlist|artist|episode|show)\/([a-zA-Z0-9]+)/)
  if (match) {
    return `https://open.spotify.com/embed/${match[1]}/${match[2]}?utm_source=generator&theme=0`
  }
  return "https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M?utm_source=generator&theme=0"
}

function loadInitialVolume(): number {
  if (typeof localStorage === "undefined") return 0.7
  const raw = Number(localStorage.getItem(VOLUME_STORAGE_KEY))
  if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw
  return 0.7
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0:00"
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${s.toString().padStart(2, "0")}`
}

// Persistent module-level player state so music keeps playing across route/view changes
const savedUrl = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null
const initialUrl = savedUrl && isSpotifyUrl(savedUrl) ? savedUrl : ""

const [open, setOpen] = createSignal(false)
const [query, setQuery] = createSignal("")
const [embedSrc, setEmbedSrc] = createSignal(initialUrl ? toEmbedUrl(initialUrl) : "")
const [results, setResults] = createSignal<SearchTrack[]>([])
const [searching, setSearching] = createSignal(false)
const [loadingTrackId, setLoadingTrackId] = createSignal<number | null>(null)
const [playingId, setPlayingId] = createSignal<number | null>(null)
const [paused, setPaused] = createSignal(false)
const [nowPlaying, setNowPlaying] = createSignal<SearchTrack | null>(null)
const [currentTime, setCurrentTime] = createSignal(0)
const [duration, setDuration] = createSignal(0)
const [searchError, setSearchError] = createSignal("")
const [volume, setVolume] = createSignal(loadInitialVolume())
const [muted, setMuted] = createSignal(false)

let sharedAudio: HTMLAudioElement | undefined
let androidMusicActive = false

type ElectronMusicApi = {
  comboMusicStream?: (q: string) => Promise<{ streamUrl: string | null; duration?: number }>
}

type ComboAndroidMusicApi = {
  musicStreamPlay?: (reqId: string, query: string, volume: number, muted: boolean) => void
  musicControl?: (action: string, volume: number, muted: boolean) => void
}

function musicApi(): ElectronMusicApi | undefined {
  return (window as unknown as { electron?: ElectronMusicApi }).electron
}

function androidMusicApi(): ComboAndroidMusicApi | undefined {
  return (window as unknown as { ComboAndroid?: ComboAndroidMusicApi }).ComboAndroid
}

if (typeof window !== "undefined") {
  ;(window as unknown as { __comboMobileAudioTick?: (raw: string) => void }).__comboMobileAudioTick = (raw) => {
    if (!androidMusicActive) return
    try {
      const data = JSON.parse(raw) as { t?: number; d?: number; p?: boolean; e?: boolean }
      if (typeof data.t === "number") setCurrentTime(data.t)
      if (typeof data.d === "number" && data.d > 0) setDuration(data.d)
      if (data.e) stopPlayback()
    } catch {}
  }
}

function applyAudioVolume() {
  if (sharedAudio) sharedAudio.volume = muted() ? 0 : volume()
  if (androidMusicActive) {
    androidMusicApi()?.musicControl?.("volume", volume(), muted())
  }
}

function stopPlayback() {
  if (sharedAudio) {
    sharedAudio.pause()
    sharedAudio.src = ""
  }
  if (androidMusicActive) {
    androidMusicActive = false
    androidMusicApi()?.musicControl?.("stop", volume(), muted())
  }
  setPlayingId(null)
  setPaused(false)
  setNowPlaying(null)
  setCurrentTime(0)
  setDuration(0)
}

function VolumeIcon(props: { muted: boolean; volume: number }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      <Show
        when={!props.muted && props.volume > 0}
        fallback={
          <>
            <line x1="23" y1="9" x2="17" y2="15" />
            <line x1="17" y1="9" x2="23" y2="15" />
          </>
        }
      >
        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
        <Show when={props.volume >= 0.5}>
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </Show>
      </Show>
    </svg>
  )
}

export function SpotifyPlayer(props?: { topClass?: string }) {
  const playTrack = async (track: SearchTrack) => {
    if (playingId() === track.trackId && androidMusicActive) {
      const nextPaused = !paused()
      setPaused(nextPaused)
      androidMusicApi()?.musicControl?.(nextPaused ? "pause" : "resume", volume(), muted())
      return
    }
    if (playingId() === track.trackId && sharedAudio) {
      if (sharedAudio.paused) {
        setPaused(false)
        void sharedAudio.play().catch(() => {})
      } else {
        setPaused(true)
        sharedAudio.pause()
      }
      return
    }

    stopPlayback()
    setSearchError("")
    setLoadingTrackId(track.trackId)

    try {
      const android = androidMusicApi()
      if (android?.musicStreamPlay) {
        const reqId = `aud_${Date.now()}`
        const res = await new Promise<{ ok?: boolean }>((resolve) => {
          const w = window as unknown as { __comboMusicPlayCb?: (id: string, raw: string) => void }
          const prev = w.__comboMusicPlayCb
          const timer = setTimeout(() => {
            w.__comboMusicPlayCb = prev
            resolve({ ok: false })
          }, 15000)
          w.__comboMusicPlayCb = (id, raw) => {
            if (id === reqId) {
              clearTimeout(timer)
              w.__comboMusicPlayCb = prev
              try {
                resolve(JSON.parse(raw))
              } catch {
                resolve({ ok: false })
              }
              return
            }
            prev?.(id, raw)
          }
          android.musicStreamPlay!(reqId, `${track.trackName} ${track.artistName} audio`, volume(), muted())
        })
        if (res?.ok) {
          androidMusicActive = true
          setNowPlaying(track)
          setPlayingId(track.trackId)
          setPaused(false)
          return
        }
      }
      let audioUrl = ""
      let expectedDuration = 0

      const api = musicApi()
      if (api?.comboMusicStream) {
        let res = await api.comboMusicStream(`${track.trackName} ${track.artistName} audio`)
        if (!res?.streamUrl) {
          res = await api.comboMusicStream(`${track.trackName} ${track.artistName}`)
        }
        if (res?.streamUrl) {
          audioUrl = res.streamUrl
          expectedDuration = res.duration ?? 0
        }
      }

      if (!audioUrl && track.previewUrl) {
        audioUrl = track.previewUrl
      }

      if (!audioUrl) {
        setSearchError("Áudio não disponível para esta faixa.")
        return
      }

      sharedAudio = new Audio(audioUrl)
      applyAudioVolume()
      if (expectedDuration > 0) setDuration(expectedDuration)
      sharedAudio.onloadedmetadata = () => {
        if (sharedAudio?.duration && Number.isFinite(sharedAudio.duration)) {
          setDuration(sharedAudio.duration)
        }
      }
      sharedAudio.ontimeupdate = () => setCurrentTime(sharedAudio?.currentTime ?? 0)
      sharedAudio.onended = () => stopPlayback()
      sharedAudio.onerror = () => {
        if (audioUrl !== track.previewUrl && track.previewUrl) {
          sharedAudio = new Audio(track.previewUrl)
          applyAudioVolume()
          sharedAudio.ontimeupdate = () => setCurrentTime(sharedAudio?.currentTime ?? 0)
          sharedAudio.onended = () => stopPlayback()
          void sharedAudio.play().catch(() => stopPlayback())
        } else {
          setSearchError("Falha ao reproduzir esta faixa.")
          stopPlayback()
        }
      }

      setNowPlaying(track)
      setPlayingId(track.trackId)
      setPaused(false)
      await sharedAudio.play()
    } catch {
      setSearchError("Falha ao iniciar reprodução.")
      stopPlayback()
    } finally {
      setLoadingTrackId(null)
    }
  }

  const updateVolume = (next: number) => {
    const clamped = Math.min(1, Math.max(0, next))
    setVolume(clamped)
    if (clamped > 0 && muted()) setMuted(false)
    if (typeof localStorage !== "undefined") localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped))
    applyAudioVolume()
  }

  const toggleMute = () => {
    setMuted((v) => !v)
    applyAudioVolume()
  }

  const openSpotifyLogin = () => {
    window.open(
      "https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F",
      "combostore-spotify-auth",
      "width=520,height=720",
    )
  }

  const openSpotifySearch = (term: string) => {
    const q = term.trim()
    const target = q ? `https://open.spotify.com/search/${encodeURIComponent(q)}` : "https://open.spotify.com/"
    window.open(target, "combostore-spotify-auth", "width=980,height=700")
  }

  const handleSubmit = async () => {
    const val = query().trim()
    if (!val) return
    setSearchError("")

    if (isSpotifyUrl(val)) {
      stopPlayback()
      setResults([])
      if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, val)
      setEmbedSrc(toEmbedUrl(val))
      return
    }

    setSearching(true)
    try {
      const res = await fetch(
        `https://itunes.apple.com/search?term=${encodeURIComponent(val)}&entity=song&limit=5`,
      )
      const data = (await res.json()) as { results?: SearchTrack[] }
      const list = (data.results ?? []).filter((t) => !!t.trackName)
      setResults(list)
      if (list.length === 0) setSearchError("Nenhuma música encontrada.")
    } catch {
      setSearchError("Erro ao buscar. Tente abrir direto no Spotify.")
    } finally {
      setSearching(false)
    }
  }

  return (
    <div class={`pointer-events-auto fixed ${props?.topClass ?? "top-11 right-4"} z-50 flex flex-col items-end gap-2`}>
      <div class="flex items-center gap-1.5">
        <ComboUpdaterPill />
        <Show when={playingId() !== null}>
          <button
            type="button"
            onClick={toggleMute}
            title={muted() ? "Ativar som" : "Silenciar"}
            class="flex h-6 w-6 items-center justify-center rounded-full border border-v2-border-border-base bg-v2-background-bg-base/95 text-v2-text-text-accent shadow-[0_4px_16px_rgba(0,0,0,0.6)] transition hover:border-v2-border-border-strong hover:text-v2-text-text-accent-hover"
          >
            <VolumeIcon muted={muted()} volume={volume()} />
          </button>
        </Show>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          class="flex items-center gap-1.5 rounded-full border border-v2-border-border-base bg-v2-background-bg-base/95 px-3 py-1 text-[11px] font-semibold text-v2-text-text-accent shadow-[0_4px_16px_rgba(0,0,0,0.6)] transition hover:border-v2-border-border-strong hover:text-v2-text-text-accent-hover"
        >
          <span class="text-v2-text-text-accent-hover">♫</span>
          <span>Spotify</span>
        </button>
      </div>

      <div
        class={
          open()
            ? "w-[340px] rounded-xl border border-v2-border-border-base bg-v2-background-bg-base/95 p-2.5 shadow-[0_12px_36px_rgba(0,0,0,0.85)] backdrop-blur-md"
            : "pointer-events-none h-px w-px overflow-hidden opacity-[0.001]"
        }
      >
        <div class="mb-2 flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold tracking-wider text-v2-text-text-muted uppercase">♫ Player</span>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              onClick={openSpotifyLogin}
              class="rounded-full border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-2.5 py-0.5 text-[10px] font-semibold text-v2-text-text-accent transition hover:bg-v2-background-bg-accent hover:text-white"
            >
              Entrar Spotify (Premium)
            </button>
          </div>
        </div>

        <div class="mb-2 flex items-center gap-2 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 px-2 py-1">
          <button
            type="button"
            onClick={toggleMute}
            title={muted() ? "Ativar som" : "Silenciar"}
            class="flex shrink-0 items-center justify-center text-v2-text-text-accent transition hover:text-v2-text-text-accent-hover"
          >
            <VolumeIcon muted={muted()} volume={volume()} />
          </button>
          <input
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={muted() ? 0 : volume()}
            onInput={(e) => updateVolume(Number(e.currentTarget.value))}
            aria-label="Volume"
            class="h-1 flex-1 cursor-pointer accent-v2-text-text-accent"
          />
          <span class="w-8 text-right text-[10px] tabular-nums text-v2-text-text-muted">
            {muted() ? "0%" : `${Math.round(volume() * 100)}%`}
          </span>
        </div>

        <div class="mb-2 flex items-center gap-1.5">
          <input
            type="text"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                void handleSubmit()
              }
            }}
            placeholder="Pesquisar música ou colar link Spotify..."
            class="min-w-0 flex-1 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2 py-1 text-[11px] text-v2-text-text-base placeholder-v2-text-text-faint outline-none focus:border-v2-border-border-strong"
          />
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={searching()}
            class="rounded-md border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-2.5 py-1 text-[11px] font-semibold text-v2-text-text-accent transition hover:bg-v2-background-bg-accent hover:text-white disabled:opacity-50"
          >
            {searching() ? "..." : "Ir"}
          </button>
        </div>

        <Show when={searchError()}>
          <div class="mb-2 text-[11px] text-v2-text-text-accent">{searchError()}</div>
        </Show>

        <Show when={nowPlaying()}>
          {(track) => (
            <div class="mb-2 flex items-center justify-between gap-2 rounded-lg border border-v2-border-border-strong bg-v2-background-bg-layer-02 px-2 py-1.5">
              <div class="min-w-0 flex-1">
                <div class="truncate text-[11px] font-semibold text-v2-text-text-strong">{track().trackName}</div>
                <div class="flex items-center justify-between text-[10px] text-v2-text-text-muted">
                  <span class="truncate">{track().artistName}</span>
                  <span class="ml-2 shrink-0 tabular-nums">
                    {formatTime(currentTime())} / {formatTime(duration())}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void playTrack(track())}
                class="shrink-0 rounded-md border border-v2-border-border-strong bg-v2-background-bg-layer-03 px-2 py-0.5 text-[10px] font-bold text-v2-text-text-strong hover:bg-v2-background-bg-accent hover:text-white"
              >
                {paused() ? "▶" : "⏸"}
              </button>
              <button
                type="button"
                onClick={stopPlayback}
                title="Parar"
                class="shrink-0 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-01 px-2 py-0.5 text-[10px] text-v2-text-text-muted hover:text-v2-text-text-accent"
              >
                ■
              </button>
            </div>
          )}
        </Show>

        <Show when={results().length > 0}>
          <div class="mb-2 flex max-h-[190px] flex-col gap-1 overflow-y-auto pr-0.5">
            <For each={results()}>
              {(track) => (
                <div class="flex items-center gap-2 rounded-lg border border-v2-border-border-muted bg-v2-background-bg-layer-01 p-1.5 hover:border-v2-border-border-strong">
                  <img src={track.artworkUrl60} alt="" class="h-8 w-8 shrink-0 rounded object-cover" />
                  <div class="min-w-0 flex-1">
                    <div class="truncate text-[11px] font-medium text-v2-text-text-base">{track.trackName}</div>
                    <div class="truncate text-[10px] text-v2-text-text-muted">{track.artistName}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void playTrack(track)}
                    disabled={loadingTrackId() === track.trackId}
                    class="shrink-0 rounded-md border border-v2-border-border-base bg-v2-background-bg-layer-02 px-2 py-1 text-[10px] font-bold text-v2-text-text-accent hover:bg-v2-background-bg-accent hover:text-white disabled:opacity-50"
                    title="Tocar música completa / Pausar"
                  >
                    {loadingTrackId() === track.trackId
                      ? "..."
                      : playingId() === track.trackId && !paused()
                        ? "⏸"
                        : "▶"}
                  </button>
                  <button
                    type="button"
                    onClick={() => openSpotifySearch(`${track.trackName} ${track.artistName}`)}
                    class="shrink-0 rounded-md border border-v2-border-border-base bg-v2-background-bg-base px-1.5 py-1 text-[10px] text-v2-text-text-muted hover:border-v2-border-border-strong hover:text-v2-text-text-accent"
                    title="Abrir no Spotify Web (Premium)"
                  >
                    ↗
                  </button>
                </div>
              )}
            </For>
          </div>
        </Show>

        <Show when={embedSrc()}>
          <iframe
            src={embedSrc()}
            width="100%"
            height="152"
            frameBorder="0"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            loading="lazy"
            class="rounded-lg"
          />
        </Show>
      </div>
    </div>
  )
}
