import { app, ipcMain } from "electron"
import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import http from "node:http"
import path from "node:path"

type StreamEntry = {
  url: string
  headers: Record<string, string>
}

let registered = false
let server: http.Server | null = null
let serverPort = 0
const streams = new Map<string, StreamEntry>()

function findYtDlp(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath ?? "", "yt-dlp.exe"),
    path.resolve(import.meta.dirname, "../../resources/yt-dlp.exe"),
  ]
  return candidates.find((p) => p && existsSync(p))
}

async function ensureServer(): Promise<number> {
  if (server && serverPort > 0) return serverPort

  server = http.createServer(async (req, res) => {
    const reqUrl = req.url ?? ""
    const match = reqUrl.match(/^\/stream\/([a-zA-Z0-9_-]+)/)
    const entry = match ? streams.get(match[1]!) : undefined
    if (!entry) {
      res.writeHead(404)
      res.end("Not found")
      return
    }

    try {
      const hdrs: Record<string, string> = { ...entry.headers }
      if (req.headers.range) hdrs.Range = req.headers.range
      const upstream = await fetch(entry.url, { headers: hdrs })

      const outHeaders: Record<string, string> = {
        "Content-Type": upstream.headers.get("content-type") || "audio/mp4",
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
      }
      const len = upstream.headers.get("content-length")
      if (len) outHeaders["Content-Length"] = len
      const range = upstream.headers.get("content-range")
      if (range) outHeaders["Content-Range"] = range

      res.writeHead(upstream.status, outHeaders)
      if (upstream.body) {
        const reader = upstream.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (!res.writableEnded) res.write(value)
        }
      }
      if (!res.writableEnded) res.end()
    } catch {
      if (!res.headersSent) res.writeHead(502)
      if (!res.writableEnded) res.end()
    }
  })

  await new Promise<void>((resolve) => {
    server!.listen(0, "127.0.0.1", () => {
      const addr = server!.address()
      serverPort = typeof addr === "object" && addr ? addr.port : 0
      resolve()
    })
  })

  return serverPort
}

export function registerMusicHandlers() {
  if (registered) return
  registered = true

  app.on("before-quit", () => {
    if (server) {
      try {
        server.close()
      } catch {}
      server = null
      serverPort = 0
    }
  })

  ipcMain.handle("combostore:music:stream", async (_event, rawQuery: string) => {
    const query = String(rawQuery ?? "").trim()
    const bin = findYtDlp()
    if (!query || !bin) return { streamUrl: null }

    try {
      const port = await ensureServer()
      const info = await new Promise<{ url?: string; http_headers?: Record<string, string>; duration?: number } | null>(
        (resolve) => {
          execFile(
            bin,
            ["--no-warnings", "--no-playlist", "-f", "bestaudio[ext=m4a]/bestaudio", "-j", `ytsearch1:${query}`],
            { windowsHide: true, timeout: 25000, maxBuffer: 4 * 1024 * 1024 },
            (err, stdout) => {
              if (err || !stdout) {
                resolve(null)
                return
              }
              try {
                const line = stdout.trim().split("\n")[0] ?? ""
                resolve(JSON.parse(line))
              } catch {
                resolve(null)
              }
            },
          )
        },
      )

      if (!info?.url) return { streamUrl: null }

      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      streams.set(id, {
        url: info.url,
        headers: info.http_headers ?? {},
      })
      if (streams.size > 12) {
        const oldest = streams.keys().next().value
        if (oldest) streams.delete(oldest)
      }

      return {
        streamUrl: `http://127.0.0.1:${port}/stream/${id}`,
        duration: info.duration ?? 0,
      }
    } catch {
      return { streamUrl: null }
    }
  })
}
