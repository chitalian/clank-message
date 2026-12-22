// The website. `npm run dev` serves it with live reload and passes API requests to the Worker beside it.
import { basename, resolve } from "node:path";
import { defineConfig } from "vite";
import { PAGES, render } from "./src/web/layout.ts";

const root = resolve(import.meta.dirname, "src/web");
const worker = { target: "http://127.0.0.1:8796", ws: true };

export default defineConfig({
  root,
  appType: "mpa",
  publicDir: resolve(import.meta.dirname, "public"),
  plugins: [{
    name: "layout",
    transformIndexHtml: { order: "pre", handler: (body, { filename }) => render(basename(filename, ".html"), body) },
  }],
  build: {
    outDir: resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    target: "es2023",
    assetsInlineLimit: 0, // the security policy doesn't allow inline files
    modulePreload: { polyfill: false },
    rolldownOptions: { input: Object.keys(PAGES).map((name) => resolve(root, `${name}.html`)) },
  },
  server: { host: "127.0.0.1", port: 8795, strictPort: true, proxy: { "/v1": worker, "/releases": worker, "/agent-msg.mjs": worker } },
});
