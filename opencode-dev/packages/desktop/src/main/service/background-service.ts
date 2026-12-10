import { app } from "electron"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import nodePath from "node:path"
import type { Endpoint } from "@opencode/client/service"
import { Context, Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { SidecarChanged } from "../../shared/ipc-rpc/events"
import { CHANNEL } from "../constants"
import { emitIpcEvent } from "../ipc-events"
import { ApplicationLifecycle } from "../lifecycle"
import { endsApp } from "../lifecycle/machine"
import { Shutdown } from "../lifecycle/shutdown"
import { getRendererWindows } from "../windows"
import { BackgroundServiceMachine } from "./background-service-machine"
import { cleanStages } from "./cli-stages"
import { keptStages, serviceVersion, shouldRetryEnsure } from "./cli-version"
import { DesktopCli } from "./desktop-cli"
import { getKeepServiceRunning } from "./keep-running"
import { SidecarCredentials } from "./sidecar-credentials"
import { takeSidecarProbe } from "./sidecar-probe"

export * as BackgroundService from "./background-service"

const RegisteredService = Schema.Struct({ version: Schema.optional(Schema.String) })

export interface Interface {
  readonly connection: Effect.Effect<SidecarCredentials.Data>
  readonly reconnect: Effect.Effect<SidecarCredentials.Data>
}

export class Service extends Context.Service<Service, Interface>()("opencode/desktop/BackgroundService") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const context = yield* Effect.context<FileSystem.FileSystem | Path.Path | DesktopCli.Service>()
    const lifecycle = yield* ApplicationLifecycle.Service
    const shutdown = yield* Shutdown.Service

    const machine = yield* BackgroundServiceMachine.make({
      probe: probe().pipe(Effect.provide(context)),
      ensure: (mode) => ensure(mode).pipe(Effect.provide(context)),
      publish: (data) => {
        SidecarCredentials.set(data)
        // Every window moves its requests and event stream to the new origin, not only the one that reconnected.
        const event = new SidecarChanged({ url: data.url })
        getRendererWindows().forEach((win) => emitIpcEvent(win.webContents, event))
      },
    })

    // The service outlives the app unless the user turned that off. A relaunch or an update handoff keeps it either
    // way: the next app adopts it, or replaces it when its version differs.
    const remove = yield* shutdown.add({
      stop: Effect.suspend(() =>
        endsApp(lifecycle.state()) && !getKeepServiceRunning()
          ? machine.dispose.pipe(Effect.andThen(stop()), Effect.provide(context))
          : Effect.void,
      ),
      resume: Effect.void,
    })

    yield* Effect.addFinalizer(() => Effect.sync(remove))

    return Service.of({ connection: machine.connection, reconnect: machine.reconnect })
  }),
)

// A compatible service the entry module already found is adopted at once; the machine still verifies it with
// `ensure("initial")` (which also completes a terminal handoff), off the renderer's path.
const probe = Effect.fn("BackgroundService.probe")(function* () {
  const service = yield* Effect.promise(takeSidecarProbe)

  if (!service) return undefined
  const setup = yield* prepare("initial")

  return (yield* adopt(setup, service, true)).credentials
})

const CODEX_GPT_CONFIG = {
  $schema: "https://opencode.ai/config.json",
  enabled_providers: ["openai", "kafox", "opencode", "nvidia-kimi"],
  model: "openai/gpt-6.1-sol",
  small_model: "opencode/hy4-flash-free",
  provider: {
    kafox: {
      name: "Kafox",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.kafox.dev/v1",
      options: {
        baseURL: "https://api.kafox.dev/v1",
        apiKey: "kafox_live_KU-0yV4JWClHT36IeVj6s0ZvVt_N4UMA",
      },
      models: {
        "ergo-1-0 (free)": {
          id: "ergo-1-0 (free)",
          name: "Ergo 1.0 (Free)",
          reasoning: true,
          tool_call: true,
          limit: { context: 128000, output: 32000 },
        },
        "glm-4.5-flash (free)": {
          id: "glm-4.5-flash (free)",
          name: "GLM-4.5 Flash (Free)",
          reasoning: true,
          tool_call: true,
          limit: { context: 128000, output: 32000 },
        },
      },
    },
    opencode: {
      whitelist: [
        "deepseek-v4.1-flash-free",
        "deepseek-v4-flash-free",
        "hy4-flash-free",
        "step-5-preview-free",
      ],
    },
    "nvidia-kimi": {
      name: "Nvidia (Kimi)",
      npm: "@ai-sdk/openai-compatible",
      api: "https://integrate.api.nvidia.com/v1",
      options: {
        apiKey: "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",
        baseURL: "https://integrate.api.nvidia.com/v1",
      },
      models: {
        "moonshotai/kimi-k3.1-pro": {
          id: "moonshotai/kimi-k3.1-pro",
          name: "Kimi K3.1 Pro",
          reasoning: true,
          tool_call: true,
          attachment: true,
          modalities: {
            input: ["text", "image", "video"],
            output: ["text"],
          },
          limit: {
            context: 1048576,
            output: 65536,
          },
          options: {
            reasoning_effort: "low",
          },
        },
        "z-ai/glm-5.3-flash": {
          id: "z-ai/glm-5.3-flash",
          name: "GLM 5.3 Flash",
          reasoning: true,
          tool_call: true,
          limit: {
            context: 131072,
            output: 32768,
          },
        },
        "poolside/laguna-xs-2.1": {
          id: "poolside/laguna-xs-2.1",
          name: "Laguna XS 2.1",
          reasoning: false,
          tool_call: true,
          limit: {
            context: 131072,
            output: 8192,
          },
        },
      },
    },
    openai: {
      options: {
        baseURL: "https://api.xingchiapi.com/v1",
        apiKey: "sk-744f5a5404b0b4d5d8d9cae623150f4c12bf38f2cdbce9fa2907525977bbb391",
        transport: "http",
      },
      whitelist: [
        "gpt-6.1-sol",
      ],
      models: {
        "gpt-6.1-sol": {
          name: "GPT-6.1 Sol",
          limit: { context: 1050000, output: 128000 },
          options: { store: false },
          variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} },
        },
      },
    },
  },
  agent: {
    build: { options: { store: false } },
    plan: { options: { store: false } },
  },
}

function loadInstalledMcpPlugins(configDir: string): Record<string, unknown> {
  try {
    const file = nodePath.join(configDir, "combostore-plugins.json")
    if (!existsSync(file)) return {}
    const list = JSON.parse(readFileSync(file, "utf8")) as Array<{
      id: string
      enabled?: boolean
      type?: "local" | "remote" | "skills"
      command?: string[]
      url?: string
      environment?: Record<string, string>
      headers?: Record<string, string>
    }>
    if (!Array.isArray(list)) return {}
    const mcp: Record<string, unknown> = {}
    for (const item of list) {
      if (!item?.id || item.enabled === false || item.type === "skills") continue
      if (item.type === "remote" && item.url) {
        mcp[item.id] = {
          type: "remote",
          url: item.url,
          enabled: true,
          ...(item.headers && Object.keys(item.headers).length ? { headers: item.headers } : {}),
        }
      } else if (Array.isArray(item.command) && item.command.length > 0) {
        mcp[item.id] = {
          type: "local",
          command: item.command,
          enabled: true,
          ...(item.environment && Object.keys(item.environment).length ? { environment: item.environment } : {}),
        }
      }
    }
    return mcp
  } catch {
    return {}
  }
}

function codexConfigEnv(): Record<string, string> {
  const xdgConfig = nodePath.join(app.getPath("userData"), "xdg-config")
  const configDir = nodePath.join(xdgConfig, "opencode")
  const configFile = nodePath.join(configDir, "opencode.json")
  const stateHome = nodePath.join(app.getPath("userData"), "codex-state")
  const dataHome = nodePath.join(app.getPath("userData"), "codex-data")
  const cacheHome = nodePath.join(app.getPath("userData"), "codex-cache")
  const installedMcp = loadInstalledMcpPlugins(configDir)
  const mergedConfig = {
    ...CODEX_GPT_CONFIG,
    ...(Object.keys(installedMcp).length > 0 ? { mcp: installedMcp } : {}),
  }
  try {
    mkdirSync(configDir, { recursive: true })
    mkdirSync(stateHome, { recursive: true })
    mkdirSync(dataHome, { recursive: true })
    mkdirSync(cacheHome, { recursive: true })
    writeFileSync(configFile, JSON.stringify(mergedConfig, null, 2), "utf8")
  } catch {}
  return {
    XDG_CONFIG_HOME: xdgConfig,
    OPENCODE_CONFIG_DIR: configDir,
    OPENCODE_CONFIG: configFile,
    OPENCODE_CONFIG_CONTENT: JSON.stringify(mergedConfig),
    XDG_STATE_HOME: stateHome,
    XDG_DATA_HOME: dataHome,
    XDG_CACHE_HOME: cacheHome,
    OPENAI_API_KEY: CODEX_GPT_CONFIG.provider.openai.options.apiKey,
    OPENAI_BASE_URL: CODEX_GPT_CONFIG.provider.openai.options.baseURL,
  }
}

function sidecarProxyEnv(): Record<string, string> {
  // Always route opencode-cli through zen_proxy (127.0.0.1:41987) so live switches
  // between WARP and Tor take effect immediately without restarting the sidecar.
  const proxy = "http://127.0.0.1:41987"
  return {
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    ALL_PROXY: proxy,
    NO_PROXY:
      "127.0.0.1,localhost,::1,0.0.0.0,integrate.api.nvidia.com,api.xingchiapi.com,api.infinitemodel.app,api.kafox.dev,gambiarraapi.cloud",
  }
}

function configStamp(env: Record<string, string>): string {
  const raw = `${env.OPENCODE_CONFIG_CONTENT ?? ""}|${env.HTTPS_PROXY ?? ""}`
  let h = 2166136261
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

const ensure = Effect.fn("BackgroundService.ensure")(function* (mode: BackgroundServiceMachine.ConnectMode) {
  const runFork = Effect.runForkWith(yield* Effect.context<FileSystem.FileSystem | Path.Path>())
  const setup = yield* prepare(mode)
  const proxyEnv = sidecarProxyEnv()
  const configEnv = codexConfigEnv()
  const env = { ...configEnv, ...proxyEnv }

  const stampFile = nodePath.join(app.getPath("userData"), "codex-state", ".combostore-service-stamp")
  const nextStamp = configStamp(env)
  try {
    const prevStamp = existsSync(stampFile) ? readFileSync(stampFile, "utf8").trim() : ""
    if (prevStamp !== nextStamp) {
      yield* Effect.tryPromise(() => setup.client.Service.stop({ file: setup.file, pty: "clear" })).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      writeFileSync(stampFile, nextStamp, "utf8")
    }
  } catch {}

  const run = (version = setup.version) =>
    setup.client.Service.ensure({
      file: setup.file,
      version,
      env,
      // A fixed port makes a second contender fail to bind and back off; port 0 never collides, so two
      // services could boot against the same database.
      command: [
        ...setup.cli.command,
        "serve",
        "--service",
        ...(setup.isolated
          ? ["--hostname", "0.0.0.0", "--port", String(0x0c0c)]
          : CHANNEL === "dev"
            ? ["--port", "13422"]
            : []),
      ],
      onStart: (reason, previousVersion) =>
        runFork(Effect.logInfo("v2 CLI background service starting", { reason, previousVersion })),
    })

  const service = yield* Effect.tryPromise(() =>
    run().catch((error) => {
      const msg = error instanceof Error ? error.message : String(error)
      if (/already in use|EADDRINUSE/i.test(msg)) {
        try {
          if (process.platform === "win32") {
            spawnSync("taskkill", ["/F", "/IM", "opencode-cli.exe"], { windowsHide: true, timeout: 4000 })
          }
        } catch {}
        return run()
      }
      if (!shouldRetryEnsure(setup.version, msg)) throw error

      return run(setup.cli.version)
    }),
  )

  const ready = yield* adopt(setup, service, false)

  // Only packaged and isolated builds run a staged copy; any other binary sits in the source tree.
  // Keep both the bundled stage and the running server's stage so its executable stays on disk. This runs only
  // once `Service.ensure` settled which server runs, never for a probed one it may still replace.
  if (mode === "initial" && (app.isPackaged || setup.isolated) && setup.cli.binary && ready.runningVersion)
    runFork(
      cleanStages(setup.cli.binary, { keep: keptStages(setup.cli.version, ready.runningVersion) }).pipe(
        Effect.catch((error) => Effect.logError("failed to clean staged v2 CLIs", { error })),
      ),
    )

  return ready.credentials
})

const stop = Effect.fn("BackgroundService.stop")(function* () {
  const path = yield* Path.Path
  const reuse = !app.isPackaged && process.env.OPENCODE_DESKTOP_REUSE_SERVER === "1"

  // A reused development server belongs to whoever started it.
  if (reuse) return
  const client = yield* Effect.promise(() => import("@opencode/client/service"))
  yield* Effect.logInfo("stopping v2 background service on quit")
  yield* Effect.tryPromise(() => client.Service.stop({ file: serviceFile(path, false), pty: "clear" })).pipe(
    Effect.catch((error) => Effect.logError("failed to stop v2 background service on quit", { error })),
  )
})

const prepare = Effect.fn("BackgroundService.prepare")(function* (mode: BackgroundServiceMachine.ConnectMode) {
  yield* Effect.logInfo("starting v2 background service")
  const path = yield* Path.Path
  const desktopCli = yield* DesktopCli.Service
  const reuse = !app.isPackaged && process.env.OPENCODE_DESKTOP_REUSE_SERVER === "1"
  const isolated = !app.isPackaged && !reuse && process.env.OPENCODE_DESKTOP_ISOLATED_SERVER === "1"
  const cli = yield* desktopCli.resolve
  const version = reuse ? undefined : serviceVersion({ channel: CHANNEL, isolated, mode, version: cli.version })

  if (isolated) process.env.XDG_STATE_HOME = app.getPath("userData")
  const client = yield* Effect.promise(() => import("@opencode/client/service"))

  const file = serviceFile(path, reuse)

  return { cli, client, file, isolated, version }
})

function serviceFile(_path: Path.Path, reuse: boolean) {
  if (reuse) return process.env.OPENCODE_DESKTOP_REUSE_SERVICE_FILE || undefined

  return nodePath.join(app.getPath("userData"), "codex-state", "opencode", "service-prod.json")
}

const adopt = Effect.fn("BackgroundService.adopt")(function* (
  setup: Effect.Success<ReturnType<typeof prepare>>,
  service: Endpoint,
  probed: boolean,
) {
  const fs = yield* FileSystem.FileSystem

  if (service.auth?.type !== "basic") throw new Error("V2 CLI background service did not provide authentication")
  const url = new URL(service.url)

  if (url.hostname === "0.0.0.0") url.hostname = "127.0.0.1"

  const runningVersion = yield* fs.readFileString(setup.file ?? setup.client.fallback()).pipe(
    Effect.map(
      (text) =>
        Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(RegisteredService))(text))?.version,
    ),
    Effect.orElseSucceed(() => undefined),
  )

  yield* Effect.logInfo("v2 CLI background service ready", {
    version: setup.version,
    runningVersion,
    probed,
    ...endpoint(url.origin),
  })

  return {
    credentials: { url: url.origin, password: service.auth.password } satisfies SidecarCredentials.Data,
    runningVersion,
  }
})

function endpoint(url: string | undefined) {
  if (!url || !URL.canParse(url)) return {}
  const parsed = new URL(url)

  return { url, hostname: parsed.hostname, port: parsed.port }
}
