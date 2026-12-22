// Builds the web page, then the single-file CLI (MCP server and local server included, with the page
// packed inside). The Worker serves dist/public; the CLI is dist/agent-msg.mjs, and goes to R2.
import { build } from "esbuild";
import { chmod, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { PAGES, render } from "../src/pages/layout.ts";

const OUT = "dist/public";
const CLI = "dist/agent-msg.mjs";
const { version } = JSON.parse(await readFile("package.json", "utf8")) as { version: string };
await rm("dist", { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await cp("public", OUT, { recursive: true });
await Promise.all([
  ...PAGES.map(async (page) => writeFile(`${OUT}/${page.file}.html`, await render(page))),
  build({ entryPoints: { app: "src/web/main.ts", metrics: "src/web/metrics.ts" }, outdir: OUT, bundle: true, format: "esm", target: "es2023", minify: true }),
]);

// What `agent-msg serve` can serve. Metrics are only for the hosted site.
const HTML = "text/html; charset=utf-8";
const packed: [path: string, file: string, type: string][] = [
  ...PAGES.filter((p) => p.file !== "metrics").map((p): [string, string, string] => [p.file === "index" ? "/" : `/${p.file}`, `${p.file}.html`, HTML]),
  ["/app.js", "app.js", "text/javascript; charset=utf-8"],
  ["/style.css", "style.css", "text/css; charset=utf-8"],
  ["/icon.svg", "icon.svg", "image/svg+xml"],
  ["/install.sh", "install.sh", "text/plain; charset=utf-8"],
];
const site = Object.fromEntries(await Promise.all(packed.map(async ([path, file, type]) => [path, { type, text: await readFile(`${OUT}/${file}`, "utf8") }] as const)));

await build({
  entryPoints: ["src/cli/main.ts"], outfile: CLI, bundle: true, platform: "node", format: "esm", target: "node22",
  external: ["bufferutil", "utf-8-validate"],
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  plugins: [{ name: "site", setup(b) {
    b.onResolve({ filter: /^virtual:site$/ }, (a) => ({ path: a.path, namespace: "site" }));
    b.onLoad({ filter: /.*/, namespace: "site" }, () => ({ contents: `export const VERSION = ${JSON.stringify(version)}; export const SITE = ${JSON.stringify(site)};` }));
  } }],
});
await chmod(CLI, 0o755);
