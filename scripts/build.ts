// Builds the website with Vite, then the single-file CLI (MCP server and local server included, with the
// site packed inside). The Worker serves dist/public; the CLI is dist/agent-msg.mjs, and goes to R2.
import { build } from "esbuild";
import { chmod, readdir, readFile, rm } from "node:fs/promises";
import { extname, join } from "node:path";
import { build as buildSite } from "vite";

const OUT = "dist/public";
const CLI = "dist/agent-msg.mjs";
const { version } = JSON.parse(await readFile("package.json", "utf8")) as { version: string };
await rm("dist", { recursive: true, force: true });
await buildSite({ configFile: "vite.config.ts", logLevel: "warn" });

// What `agent-msg serve` can serve. Metrics are only for the hosted site.
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".sh": "text/plain; charset=utf-8",
};
const site: Record<string, { type: string; text: string }> = {};
for (const file of await readdir(OUT, { recursive: true })) {
  const type = TYPES[extname(file)];
  if (!type || /(^|\/)metrics\b/.test(file)) continue;
  site[file === "index.html" ? "/" : `/${file.replace(/\.html$/, "")}`] = { type, text: await readFile(join(OUT, file), "utf8") };
}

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
