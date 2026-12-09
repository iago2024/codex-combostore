import { app, ipcMain } from "electron"
import { execFile } from "node:child_process"
import { createReadStream, existsSync, mkdirSync, rmSync, statSync } from "node:fs"
import http from "node:http"
import os from "node:os"
import path from "node:path"

type StreamEntry = {
  url?: string
  headers?: Record<string, string>
  filePath?: string
  contentType?: string
}

let registered = false
let server: http.Server | null = null
let serverPort = 0
const streams = new Map<string, StreamEntry>()
const cacheDir = path.join(os.tmpdir(), "combostore-music-cache")

function findYtDlp(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath ?? "", "yt-dlp.exe"),
    path.resolve(import.meta.dirname, "../../resources/yt-dlp.exe"),
  ]
  return candidates.find((p) => p && existsSync(p))
}

function cleanupOldStreams() {
  while (streams.size > 12) {
    const oldest = streams.keys().next().value
    if (!oldest) break
    const old = streams.get(oldest)
    streams.delete(oldest)
    if (old?.filePath && existsSync(old.filePath)) {
      try {
        rmSync(old.filePath, { force: true })
      } catch {}
    }
  }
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

    if (entry.filePath && existsSync(entry.filePath)) {
      try {
        const st = statSync(entry.filePath)
        const total = st.size
        const mime = entry.contentType || "audio/mp4"
        const rangeHeader = req.headers.range
        if (rangeHeader) {
          const m = rangeHeader.match(/bytes=(\d+)-(\d*)/)
          if (m) {
            const start = Number(m[1])
            const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1
            if (start >= 0 && start <= end && end < total) {
              res.writeHead(206, {
                "Content-Type": mime,
                "Accept-Ranges": "bytes",
                "Content-Range": `bytes ${start}-${end}/${total}`,
                "Content-Length": String(end - start + 1),
                "Access-Control-Allow-Origin": "*",
              })
              const rs = createReadStream(entry.filePath, { start, end })
              req.on("close", () => rs.destroy())
              rs.pipe(res)
              return
            }
          }
        }
        res.writeHead(200, {
          "Content-Type": mime,
          "Accept-Ranges": "bytes",
          "Content-Length": String(total),
          "Access-Control-Allow-Origin": "*",
        })
        const rs = createReadStream(entry.filePath)
        req.on("close", () => rs.destroy())
        rs.pipe(res)
        return
      } catch {
        if (!res.headersSent) res.writeHead(500)
        if (!res.writableEnded) res.end()
        return
      }
    }

    if (!entry.url) {
      res.writeHead(404)
      res.end("No stream")
      return
    }

    const ac = new AbortController()
    req.on("close", () => ac.abort())

    try {
      const hdrs: Record<string, string> = { ...(entry.headers ?? {}) }
      if (req.headers.range) hdrs.Range = req.headers.range
      const upstream = await fetch(entry.url, { headers: hdrs, signal: ac.signal })

      const outHeaders: Record<string, string> = {
        "Content-Type": upstream.headers.get("content-type") || entry.contentType || "audio/mp4",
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
          if (done || ac.signal.aborted) break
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

async function probeDirectStream(url: string, headers: Record<string, string>): Promise<boolean> {
  try {
    const ac = new AbortController()
    const t = setTimeout(() => ac.abort(), 5000)
    const res = await fetch(url, {
      headers: { ...headers, Range: "bytes=0-1023" },
      signal: ac.signal,
    })
    clearTimeout(t)
    try {
      await res.body?.cancel()
    } catch {}
    return res.status === 200 || res.status === 206
  } catch {
    return false
  }
}

function downloadWithYtDlp(bin: string, query: string, outTpl: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      bin,
      [
        "--no-warnings",
        "--no-playlist",
        "--no-check-certificates",
        "-f",
        "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio",
        "-o",
        outTpl,
        "--print",
        "after_move:filepath",
        `ytsearch1:${query}`,
      ],
      { windowsHide: true, timeout: 45000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null)
          return
        }
        const filePath = stdout.trim().split(/\r?\n/).pop()?.trim() ?? ""
        resolve(filePath && existsSync(filePath) ? filePath : null)
      },
    )
  })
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
    try {
      rmSync(cacheDir, { recursive: true, force: true })
    } catch {}
  })

  ipcMain.handle("combostore:music:stream", async (_event, rawQuery: string) => {
    const query = String(rawQuery ?? "").trim()
    const bin = findYtDlp()
    if (!query || !bin) return { streamUrl: null }

    try {
      const port = await ensureServer()
      const info = await new Promise<{
        url?: string
        http_headers?: Record<string, string>
        duration?: number
        ext?: string
      } | null>((resolve) => {
        execFile(
          bin,
          [
            "--no-warnings",
            "--no-playlist",
            "--no-check-certificates",
            "--force-ipv4",
            "-f",
            "bestaudio[ext=m4a][protocol^=http]/bestaudio[protocol^=http]/bestaudio",
            "-j",
            `ytsearch1:${query}`,
          ],
          { windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 },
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
      })

      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
      const mime = info?.ext === "webm" ? "audio/webm" : "audio/mp4"

      if (info?.url && (await probeDirectStream(info.url, info.http_headers ?? {}))) {
        streams.set(id, {
          url: info.url,
          headers: info.http_headers ?? {},
          contentType: mime,
        })
        cleanupOldStreams()
        return {
          streamUrl: `http://127.0.0.1:${port}/stream/${id}`,
          duration: info.duration ?? 0,
        }
      }

      // Direct googlevideo URL failed probe (403/IP mismatch/HLS): download via yt-dlp to local cache
      mkdirSync(cacheDir, { recursive: true })
      const outTpl = path.join(cacheDir, `${id}.%(ext)s`)
      const downloaded = await downloadWithYtDlp(bin, query, outTpl)
      if (!downloaded) return { streamUrl: null }

      const dlMime = downloaded.endsWith(".webm")
        ? "audio/webm"
        : downloaded.endsWith(".mp3")
          ? "audio/mpeg"
          : downloaded.endsWith(".ogg") || downloaded.endsWith(".opus")
            ? "audio/ogg"
            : "audio/mp4"
      streams.set(id, { filePath: downloaded, contentType: dlMime })
      cleanupOldStreams()

      return {
        streamUrl: `http://127.0.0.1:${port}/stream/${id}`,
        duration: info?.duration ?? 0,
      }
    } catch {
      return { streamUrl: null }
    }
  })
}
