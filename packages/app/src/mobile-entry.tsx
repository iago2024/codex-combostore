import "@/index.css"
import { render } from "solid-js/web"
import { MobileApp } from "@/mobile/MobileApp"

const root = document.getElementById("root")

if (root instanceof HTMLElement && root.dataset.opencodeMounted === undefined) {
  root.dataset.opencodeMounted = ""
  render(() => <MobileApp />, root)
}
