import {
  Renderable,
  RGBA,
  type OptimizedBuffer,
  type RenderableOptions,
  type RenderContext,
} from "@opentui/core"
import { extend } from "@opentui/solid"

const FPS = 15
const SPACE = 32
const FLAKE_CHARS = [
  "■".codePointAt(0)!,
  "▪".codePointAt(0)!,
  "●".codePointAt(0)!,
  "✦".codePointAt(0)!,
]
const FLAKE_SHADES = [
  RGBA.fromInts(72, 66, 68),
  RGBA.fromInts(102, 94, 97),
  RGBA.fromInts(134, 124, 128),
]

type Flake = {
  x: number
  y: number
  speed: number
  drift: number
  phase: number
  charIdx: number
  shadeIdx: number
}

const put = (plane: Uint16Array, offset: number, color: RGBA) => {
  const source = color.buffer
  plane[offset] = source[0]!
  plane[offset + 1] = source[1]!
  plane[offset + 2] = source[2]!
  plane[offset + 3] = source[3]!
}

type Options = RenderableOptions<SnowBgRenderable> & {
  background?: RGBA
}

export class SnowBgRenderable extends Renderable {
  private _background = RGBA.fromInts(8, 2, 3)
  private flakes: Flake[] = []
  private elapsed = 0
  private lastSize = ""

  constructor(ctx: RenderContext, options: Options = {}) {
    super(ctx, { ...options, animationFps: FPS, buffered: true })
    if (options.background) this._background = options.background
  }

  set background(value: RGBA) {
    this._background = value
    this.requestRender()
  }

  private ensureFlakes(width: number, height: number) {
    const key = `${width}x${height}`
    if (key === this.lastSize && this.flakes.length > 0) return
    this.lastSize = key
    const count = Math.max(24, Math.min(110, Math.floor((width * height) / 48)))
    this.flakes = Array.from({ length: count }, (_, i) => ({
      x: ((i * 73 + 19) % 997) / 997 * width,
      y: ((i * 137 + 41) % 991) / 991 * height,
      speed: 0.75 + ((i * 29) % 10) * 0.14,
      drift: 0.25 + ((i * 17) % 7) * 0.08,
      phase: (i * 1.37) % (Math.PI * 2),
      charIdx: i % FLAKE_CHARS.length,
      shadeIdx: i % FLAKE_SHADES.length,
    }))
  }

  protected override onAnimationTick(deltaTime: number) {
    const dt = Math.min(0.1, deltaTime / 1000)
    this.elapsed += dt
    const w = this.width
    const h = this.height
    if (w > 0 && h > 0) {
      this.ensureFlakes(w, h)
      for (const f of this.flakes) {
        f.y += f.speed * dt
        f.x += Math.sin(this.elapsed * 1.2 + f.phase) * f.drift * dt * 3
        if (f.y >= h) {
          f.y -= h
          f.x = ((f.x % w) + w) % w
        }
        if (f.x < 0) f.x += w
        if (f.x >= w) f.x -= w
      }
    }
    this.requestRender()
  }

  protected override renderSelf(buffer: OptimizedBuffer) {
    const width = this.width
    const height = this.height
    if (!this.visible || this.isDestroyed || width <= 0 || height <= 0) return
    if (buffer !== this.frameBuffer) return
    this.ensureFlakes(width, height)

    buffer.withBuffers((cells) => {
      const stride = cells.width
      const rows = Math.min(height, cells.height)
      const cols = Math.min(width, stride)
      const { char, fg, bg, attributes } = cells
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const cell = y * stride + x
          const color = cell * 4
          char[cell] = SPACE
          put(fg, color, this._background)
          put(bg, color, this._background)
          attributes[cell] = 0
        }
      }
      for (const f of this.flakes) {
        const fx = Math.floor(f.x)
        const fy = Math.floor(f.y)
        if (fx < 0 || fx >= cols || fy < 0 || fy >= rows) continue
        const cell = fy * stride + fx
        const color = cell * 4
        char[cell] = FLAKE_CHARS[f.charIdx]!
        put(fg, color, FLAKE_SHADES[f.shadeIdx]!)
      }
    })
  }
}

declare module "@opentui/solid" {
  interface OpenTUIComponents {
    snow_bg: typeof SnowBgRenderable
  }
}

extend({ snow_bg: SnowBgRenderable })
