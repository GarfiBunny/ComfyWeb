import { readFileSync } from "node:fs"
import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

const noticesFile = "THIRD_PARTY_LICENSES.md"

// Vite collects licenses from JS chunks, skipping packages imported only by CSS.
const cssLicenses: Plugin = {
  name: "comfy-web:css-licenses",
  apply: "build",
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      const notices = bundle[noticesFile]
      if (notices?.type !== "asset" || typeof notices.source !== "string") {
        this.error(`Missing Vite license report: ${noticesFile}`)
      }
      for (const name of ["tailwindcss", "tw-animate-css"]) {
        const dir = path.join(import.meta.dirname, "node_modules", name)
        const { version, license } = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))
        const heading = `## ${name} - ${version} (${license})`
        if (notices.source.includes(heading)) continue
        const text = readFileSync(path.join(dir, "LICENSE"), "utf8").trim()
        notices.source = `${notices.source.trimEnd()}\n\n${heading}\n\n${text}\n`
      }
    },
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cssLicenses],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    license: { fileName: noticesFile },
    // Keep the React runtime cached when interface translations change.
    rollupOptions: {
      output: { manualChunks: { react: ["react", "react-dom/client"] } },
    },
  },
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8189",
    },
  },
})
