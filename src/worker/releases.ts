// Downloads of the command line tool. The files are in R2; scripts/publish.ts puts them there:
//   latest.json              { version, sha256 }
//   v1.2.3/agent-msg.mjs
import { reply } from "../core/api";
import { isVersion, parseJson, type Release } from "../core/protocol";
import type { Env } from "./index";
import { counter, countryOf } from "./stats";

const PINNED = /^\/releases\/v([^/]+)\/agent-msg\.mjs$/;

async function latest(env: Env): Promise<Release | null> {
  const file = await env.RELEASES.get("latest.json");
  return file ? (parseJson(await file.text()) as Release) : null;
}

/** Answers a download request, or returns null if the address isn't one. */
export async function download(req: Request, env: Env, ctx: ExecutionContext, ip: string): Promise<Response | null> {
  const { pathname } = new URL(req.url);
  const pinned = PINNED.exec(pathname)?.[1];
  const wantsLatest = pathname === "/releases/latest.json";
  if (!wantsLatest && !pinned && pathname !== "/agent-msg.mjs") return null;
  if (req.method !== "GET" && req.method !== "HEAD") return reply(405);

  const release = pinned ? null : await latest(env);
  if (wantsLatest) return release ? Response.json(release, { headers: { "cache-control": "public, max-age=300", "x-content-type-options": "nosniff" } }) : reply(404);
  const version = pinned ?? release?.version;
  if (!version || !isVersion(version)) return reply(404);

  // Counted by day, version and country. The IP address is only used for the limit, never stored.
  const count = (event: "download" | "download refused"): void => {
    if (req.method === "GET") ctx.waitUntil(counter(env).record(event, version, countryOf(req)).catch(() => {}));
  };
  const file = await env.RELEASES.get(`v${version}/agent-msg.mjs`);
  if (!file) return reply(404);
  if (!(await env.DOWNLOAD_LIMITER.limit({ key: ip })).success) {
    count("download refused");
    return reply(429, "Too many downloads from this address. Wait a minute and try again.\n");
  }
  count("download");
  return new Response(req.method === "HEAD" ? null : file.body, {
    headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store, no-transform", "x-content-type-options": "nosniff", etag: file.httpEtag, "x-agent-msg-version": version },
  });
}
