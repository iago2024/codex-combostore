import { onCleanup, onMount } from "solid-js"
import { codexThemeState } from "@/shell/codex-themes"

export function SnowCanvas(props?: { class?: string }) {
  let canvas!: HTMLCanvasElement

  onMount(() => {
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    let raf = 0
    let w = 0
    let h = 0

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      w = Math.max(1, Math.floor(rect.width))
      h = Math.max(1, Math.floor(rect.height))
      canvas.width = w
      canvas.height = h
    }

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    const count = 72
    const flakes = Array.from({ length: count }, (_, i) => ({
      x: ((i * 73 + 19) % 997) / 997,
      y: ((i * 137 + 41) % 991) / 991,
      size: 2.0 + (i % 3) * 1.15,
      speed: 0.00015 + (i % 7) * 0.000038,
      drift: 0.00011 + (i % 5) * 0.00003,
      phase: (i * 1.37) % (Math.PI * 2),
      alpha: 0.28 + (i % 4) * 0.14,
      square: i % 2 === 0,
      colorIndex: i % 3,
    }))

    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(50, now - last)
      last = now
      ctx.clearRect(0, 0, w, h)

      const mode = codexThemeState.bgMode()
      if (mode !== "none") {
        const theme = codexThemeState.active()
        const scale = codexThemeState.visibility() / 100
        const moving = mode === "animated" && codexThemeState.motion()

        if (theme.effect === "aurora" || theme.effect === "cosmic") {
          const grad = ctx.createRadialGradient(w * 0.5, h * 0.34, 10, w * 0.5, h * 0.34, Math.max(w, h) * 0.55)
          grad.addColorStop(0, `rgba(${theme.particles[0]}, ${0.18 * scale})`)
          grad.addColorStop(0.5, `rgba(${theme.particles[1]}, ${0.07 * scale})`)
          grad.addColorStop(1, "rgba(0, 0, 0, 0)")
          ctx.fillStyle = grad
          ctx.fillRect(0, 0, w, h)
        }

        if (theme.effect === "grid") {
          ctx.strokeStyle = `rgba(${theme.particles[0]}, ${0.14 * scale})`
          ctx.lineWidth = 1
          const horizon = h * 0.58
          for (let i = 0; i <= 8; i++) {
            const y = horizon + ((h - horizon) * i * i) / 64
            ctx.beginPath()
            ctx.moveTo(0, y)
            ctx.lineTo(w, y)
            ctx.stroke()
          }
          for (let i = -8; i <= 8; i++) {
            ctx.beginPath()
            ctx.moveTo(w * 0.5 + i * 24, horizon)
            ctx.lineTo(w * 0.5 + i * 110, h)
            ctx.stroke()
          }
        }

        if (mode === "animated") {
          if (theme.effect === "matrix") {
            ctx.font = "12px monospace"
            const chars = "01アイウエオカキクケコサシスセソ"
            for (let i = 0; i < flakes.length; i++) {
              const f = flakes[i]
              if (moving) {
                f.y += f.speed * dt * 1.4
                if (f.y > 1.04) {
                  f.y = -0.04
                  f.x = ((i * 73 + Math.floor(now * 0.01)) % 997) / 997
                }
              }
              const px = f.x * w
              const py = f.y * h
              const rgb = theme.particles[f.colorIndex]
              ctx.fillStyle = `rgba(${rgb}, ${Math.min(1, f.alpha * scale * 1.25)})`
              const ch = chars[(i + Math.floor(now * 0.008)) % chars.length]
              ctx.fillText(ch, px, py)
            }
          } else {
            for (const f of flakes) {
              if (moving) {
                f.y += f.speed * dt
                f.x += Math.sin(now * 0.0007 + f.phase) * f.drift * (dt * 0.08)
                if (f.y > 1.02) {
                  f.y = -0.02
                  f.x = (f.x + 1) % 1
                }
              }
              const px = f.x * w
              const py = f.y * h
              const rgb = theme.particles[f.colorIndex]
              ctx.fillStyle = `rgba(${rgb}, ${Math.min(1, f.alpha * scale * 1.15)})`
              if (f.square) {
                ctx.fillRect(px, py, f.size, f.size)
              } else {
                ctx.beginPath()
                ctx.arc(px, py, f.size * 0.58, 0, Math.PI * 2)
                ctx.fill()
              }
            }
          }
        }
      }

      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    onCleanup(() => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    })
  })

  return <canvas ref={canvas} class={props?.class ?? "pointer-events-none absolute inset-0 z-0 h-full w-full"} />
}
