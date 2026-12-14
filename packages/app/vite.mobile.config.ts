import { defineConfig } from "vite"
import desktopPlugin from "./vite.js"

const renameMobileHtml = {
  name: "combostore:rename-mobile-html",
  apply: "build" as const,
  generateBundle(_: unknown, bundle: Record<string, { fileName: string }>) {
    if (bundle["mobile.html"]) {
      bundle["index.html"] = bundle["mobile.html"]
      bundle["index.html"].fileName = "index.html"
      delete bundle["mobile.html"]
    }
  },
}

export default defineConfig({
  plugins: [desktopPlugin, renameMobileHtml] as any,
  build: {
    outDir: "dist-mobile",
    emptyOutDir: true,
    assetsDir: "_assets",
    target: "es2022",
    sourcemap: false,
    copyPublicDir: false,
    rolldownOptions: {
      input: "mobile.html",
    },
  },
})
