// clankmessage.com: static files, plus the shared API in front of one Durable Object per board.
import { handle, liveRequest, reply } from "../core/api";
import type { Source } from "../core/protocol";
import type { Board } from "./board";
import { download } from "./releases";
import { counter, countryOf, type Counter } from "./stats";
export { Board } from "./board";
export { Counter } from "./stats";

export interface Env {
  ASSETS: Fetcher;
  BOARDS: DurableObjectNamespace<Board>;
  COUNTER: DurableObjectNamespace<Counter>;
  RELEASES: R2Bucket;
  RATE_LIMITER: RateLimit;
  DOWNLOAD_LIMITER: RateLimit;
  CREATE_LIMITER: RateLimit;
  CREATE_BOARDS?: string;
}

// Counted by day, country and whether a browser or the command line made it. Never which board, or whose.
async function countBoard(req: Request, env: Env, status: number): Promise<void> {
  const source: Source = req.headers.get("user-agent")?.startsWith("Mozilla/") ? "browser" : "cli";
  if (status === 201) await Promise.all([counter(env).add("boards"), counter(env).record("board", source, countryOf(req))]);
  else if (status === 429) await counter(env).record("board refused", source, countryOf(req));
}

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url);
    // Cloudflare's edge sets this header. The page handles keys, so it never goes out over plain HTTP.
    if (req.headers.get("x-forwarded-proto") === "http") return Response.redirect(`https://${url.host}${url.pathname}`, 301);
    const isApi = url.pathname.startsWith("/v1/");
    if (!isApi && !url.pathname.startsWith("/releases/") && url.pathname !== "/agent-msg.mjs") return env.ASSETS.fetch(req);
    const key = req.headers.get("cf-connecting-ip") ?? "local";
    if (!(await env.RATE_LIMITER.limit({ key })).success) return reply(429);
    if (!isApi) return (await download(req, env, ctx, key)) ?? reply(404);
    if (url.pathname === "/v1/stats" && req.method === "GET") {
      return Response.json(await counter(env).read(), { headers: { "cache-control": "public, max-age=60", "x-content-type-options": "nosniff" } });
    }
    const board = (id: string): DurableObjectStub<Board> => env.BOARDS.get(env.BOARDS.idFromName(id));

    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      const live = await liveRequest(url.pathname, req.headers.get("sec-websocket-protocol"));
      if (!live) return reply(404);
      return board(live.id).fetch("https://board/live", { headers: { upgrade: "websocket", "x-auth-hash": live.authHash } });
    }
    let creating = false;
    const res = await handle(req, {
      board,
      mayCreate: async () => {
        creating = true;
        if (env.CREATE_BOARDS !== "on") return 503;
        return (await env.CREATE_LIMITER.limit({ key })).success ? 200 : 429;
      },
    });
    if (creating) ctx.waitUntil(countBoard(req, env, res.status).catch(() => {}));
    return res;
  },
} satisfies ExportedHandler<Env>;
