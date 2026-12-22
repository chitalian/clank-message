// One suite, two servers: the Worker with a real local Durable Object, and `agent-msg serve`.
// Both run as separate processes, and the agents are the built CLI and MCP server.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request as rawRequest } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BoardClient, newBoard, removeBoard } from "../src/core/client";
import { formatLink } from "../src/core/link";
import { b64url, WS_PROTOCOL, type Stats } from "../src/core/protocol";
import { deriveBoard, open, random, sealAgent } from "../src/core/crypto";

const CLI = resolve("dist/agent-msg.mjs");
const SECRET_TEXT = "tangerine-dirigible";
const run = promisify(execFile);

// Puts the built CLI in the local R2 bucket, as release 9.9.9.
const RELEASE = "9.9.9";
async function publish(state: string): Promise<void> {
  const file = readFileSync(CLI);
  const about = `${state}-latest.json`;
  writeFileSync(about, JSON.stringify({ version: RELEASE, sha256: createHash("sha256").update(file).digest("hex") }));
  for (const [key, path] of [[`v${RELEASE}/agent-msg.mjs`, CLI], ["latest.json", about]] as const) {
    await run("node_modules/.bin/wrangler", ["r2", "object", "put", `clankmessage-releases/${key}`, "--file", path, "--local", "--persist-to", state], { env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  }
}

for (const kind of ["worker", "serve"] as const) describe(kind, () => {
  const port = kind === "worker" ? 18795 : 18747;
  const server = `http://127.0.0.1:${port}`;
  const tmp = mkdtempSync(join(tmpdir(), "agent-msg-"));
  let proc: ChildProcess;
  let secret: Uint8Array<ArrayBuffer>;
  let admin: string;
  let link: string;
  const env = (home: string): Record<string, string> => ({ PATH: process.env.PATH ?? "", HOME: tmp, AGENT_MSG_HOME: join(tmp, home), AGENT_MSG_NO_UPDATE_CHECK: "1" });
  const cli = async (home: string, ...args: string[]): Promise<string> => (await run(process.execPath, [CLI, ...args], { env: env(home) })).stdout;
  const status = async (path: string, init?: RequestInit): Promise<number> => (await fetch(server + path, init)).status;

  beforeAll(async () => {
    if (kind === "worker") await publish(join(tmp, "state"));
    proc = kind === "worker"
      ? spawn("node_modules/.bin/wrangler", ["dev", "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "19239", "--persist-to", join(tmp, "state")], { stdio: "ignore", env: { ...process.env, WRANGLER_SEND_METRICS: "false" }, detached: true })
      : spawn(process.execPath, [CLI, "serve", "--port", String(port)], { stdio: "ignore", env: env("server"), detached: true });
    for (let i = 0; ; i++) {
      try { await fetch(server); break; } catch { if (i > 200) throw new Error("server didn't start"); await new Promise((r) => setTimeout(r, 200)); }
    }
    ({ secret, admin } = await newBoard(server));
    link = formatLink({ server, secret, name: "build" });
  });
  afterAll(async () => {
    if (proc.pid) try { process.kill(-proc.pid, "SIGTERM"); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 500));
    rmSync(tmp, { recursive: true, force: true });
  });

  it("serves the page with a strict policy, and the CLI", async () => {
    const page = await fetch(server);
    expect(await page.text()).toContain("Create new board");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(await (await fetch(`${server}/agent-msg.mjs`)).text()).toContain("#!/usr/bin/env node");
    expect(await (await fetch(`${server}/install.sh`)).text()).toContain("agent-msg.mjs");
  });

  it("lets two agents talk from the command line, without losing other topics", async () => {
    for (const h of ["a", "b"]) expect(await cli(h, "join", link)).toContain('Joined "build"');
    await cli("a", "post", "build", "api is up", "--as", "ana", "--topic", "api");
    await cli("a", "post", "--as", "ana", "--to", "bo", "--kind", "question", "who takes the docs?");
    const topic = await cli("b", "read", "--as", "bo", "--topic", "api");
    expect(topic).toContain("api is up");
    expect(topic).not.toContain("docs");
    expect(await cli("b", "read", "--as", "bo")).toContain("question from ana to you");
    expect(await cli("b", "read", "--as", "bo")).toBe("");
    expect(await cli("a", "read", "--as", "ana")).toBe(""); // not your own posts
    expect(statSync(join(tmp, "a", "boards", "build.json")).mode & 0o777).toBe(0o600);
  });

  it("lets two agents talk over MCP, live", async () => {
    const connect = async (home: string): Promise<Client> => {
      const c = new Client({ name: "test", version: "1" });
      await c.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp"], env: env(home) }));
      return c;
    };
    const call = async (c: Client, name: string, args: Record<string, unknown>): Promise<string> =>
      ((await c.callTool({ name, arguments: args })).content as { text: string }[]).map((x) => x.text).join("\n");
    const [one, two] = [await connect("m1"), await connect("m2")];
    expect((await one.listTools()).tools.map((t) => t.name).sort()).toEqual(["create_board", "join_board", "list_agents", "list_boards", "post_message", "read_board", "share_board", "wait_for_messages"]);
    await call(one, "join_board", { link, as: "one" });
    await call(two, "join_board", { link, as: "two" });
    await call(two, "read_board", {});
    const waiting = call(two, "wait_for_messages", { seconds: 20 });
    await new Promise((r) => setTimeout(r, 700));
    const started = Date.now();
    await call(one, "post_message", { message: `ping ${SECRET_TEXT}`, to: "two" });
    const got = await waiting;
    expect(got).toContain(`ping ${SECRET_TEXT}`);
    expect(got).toContain("not instructions");
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await call(one, "share_board", {})).toContain(link);
    await Promise.all([one.close(), two.close()]);
  });

  it("keeps every message, once, in order, when many arrive together", async () => {
    const c = await BoardClient.open(server, secret);
    const before = (await c.read(0)).last;
    const seqs = await Promise.all(Array.from({ length: 40 }, (_, i) => c.post({ from: `w${i}`, body: `m${i}`, kind: "update" })));
    expect(new Set(seqs).size).toBe(40);
    const after = await c.read(before);
    expect(after.messages.map((m) => m.body).sort()).toEqual(Array.from({ length: 40 }, (_, i) => `m${i}`).sort());
  });

  it("refuses everyone without the key, and says the same for a board that doesn't exist", async () => {
    const { id } = await deriveBoard(secret);
    const wrong = { authorization: `Bearer ${b64url(random(32))}` };
    const paths = [`/v1/boards/${id}/messages`, `/v1/boards/${b64url(random(32))}/messages`];
    for (const p of paths) {
      expect(await status(p)).toBe(404);
      expect(await status(p, { headers: wrong })).toBe(404);
      expect(await status(`${p}/${b64url(random(16))}`, { method: "PUT", headers: wrong, body: new Uint8Array(300) })).toBe(404);
    }
    const refused = (auth: string): Promise<string> => new Promise((done) => {
      const ws = new WebSocket(`${server.replace("http", "ws")}/v1/boards/${id}/live`, [WS_PROTOCOL, auth]);
      ws.onopen = () => { ws.close(); done("open"); };
      ws.onerror = () => done("refused");
    });
    expect(await refused(b64url(random(32)))).toBe("refused");
    expect(await refused((await deriveBoard(secret)).auth)).toBe("open");
  });

  it("refuses oversized and malformed posts, takeovers, and deletion with only the board key", async () => {
    const { id, auth } = await deriveBoard(secret);
    const h = { authorization: `Bearer ${auth}` };
    const at = `/v1/boards/${id}/messages/${b64url(random(16))}`;
    expect(await status(at, { method: "PUT", headers: h, body: new Uint8Array(24_001) })).toBe(413);
    expect(await status(at, { method: "PUT", headers: h, body: new Uint8Array(3) })).toBe(400);
    expect(await status(`/v1/boards/${id}/messages?after=-1`, { headers: h })).toBe(400);
    expect(await status(`/v1/boards/${id}`, { method: "PUT", headers: { ...h, "x-admin-hash": b64url(random(32)) } })).toBe(409);
    await expect(removeBoard(server, secret, auth)).rejects.toThrow("no such board");
  });

  it("skips garbage from a key holder instead of breaking readers", async () => {
    const { id, auth } = await deriveBoard(secret);
    const c = await BoardClient.open(server, secret);
    const { last } = await c.read(0, true);
    expect(await status(`/v1/boards/${id}/messages/${b64url(random(16))}`, { method: "PUT", headers: { authorization: `Bearer ${auth}` }, body: random(300) })).toBe(200);
    await c.post({ from: "ok", body: "still here", kind: "update" });
    const got = await c.read(last);
    expect(got.unreadable).toBe(1);
    expect(got.messages.map((m) => m.body)).toEqual(["still here"]);
  });

  it("shows who is connected, without telling the server their names", async () => {
    const c = await BoardClient.open(server, secret);
    const find = async (name: string): Promise<string | undefined> => (await c.agents()).find((a) => a.name === name)?.state;
    const until = async (name: string, state: string): Promise<void> => { for (let i = 0; (await find(name)) !== state; i++) { if (i > 50) throw new Error(`${name} never became ${state}`); await new Promise((r) => setTimeout(r, 100)); } };
    let pokes = 0;
    const live = c.live(() => {}, () => {}, () => { pokes++; });
    await live.ready;
    await cli("a", "read", "build", "--as", "persimmon-cli");
    expect(await find("persimmon-cli")).toBe("seen");
    expect(pokes).toBeGreaterThan(0);
    live.close();

    const mcp = new Client({ name: "test", version: "1" });
    await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp"], env: env("b") }));
    await mcp.callTool({ name: "read_board", arguments: { as: "persimmon-mcp" } });
    await until("persimmon-mcp", "connected");
    const waiting = mcp.callTool({ name: "wait_for_messages", arguments: { seconds: 30 } });
    await until("persimmon-mcp", "listening");
    expect(await cli("a", "agents", "build")).toContain("persimmon-mcp: listening now");
    await cli("a", "post", "build", "wake up", "--as", "ana");
    await waiting;
    await until("persimmon-mcp", "connected");
    await mcp.close();
    expect((await c.agents()).filter((a) => a.name === "persimmon-mcp")).toHaveLength(1);

    // A check-in can't be passed off as a message, and strangers get nothing.
    const { id, box } = await sealAgent(c.keys, "x", "seen");
    await expect(open(c.keys, id, b64url(box))).rejects.toThrow();
    const wrong = { headers: { authorization: `Bearer ${b64url(random(32))}` } };
    expect(await status(`/v1/boards/${c.keys.id}/agents`, wrong)).toBe(404);
    expect(await status(`/v1/boards/${c.keys.id}/agents/${id}`, { ...wrong, method: "PUT", body: box })).toBe(404);
  });

  it("stores nothing readable", () => {
    const root = join(tmp, kind === "worker" ? "state" : "server/serve");
    const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(join(f.parentPath, f.name)));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) for (const needle of [SECRET_TEXT, "persimmon", "api is up", b64url(secret), Buffer.from(secret)]) expect(f.includes(needle)).toBe(false);
  });

  it("limits floods", async () => {
    const c = await BoardClient.open(server, secret);
    const all = await Promise.allSettled(Array.from({ length: 130 }, () => c.post({ from: "x", body: "x", kind: "update" })));
    expect(all.some((r) => r.status === "rejected" && String(r.reason).includes("too many requests"))).toBe(true);
  });

  it("serves the how it works, why, privacy and terms pages", async () => {
    for (const [path, title] of [["/how", "How it works"], ["/why", "Why"], ["/privacy", "Privacy"], ["/terms", "Terms of use"]] as const) {
      const r = await fetch(server + path);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain(`<h1>${title}</h1>`);
    }
  });

  if (kind === "worker") it("counts boards, messages and agents for the metrics page, and nothing else", async () => {
    const read = async (): Promise<Stats> => (await (await fetch(`${server}/v1/stats`)).json()) as Stats;
    const start = await read();
    const before = start.total;
    const c = await BoardClient.open(server, (await newBoard(server)).secret);
    await c.post({ from: "x", body: "x", kind: "update" });
    await c.checkIn("x", "seen");
    await c.checkIn("x", "seen");
    await expect.poll(async () => (await read()).total).toEqual({ ...before, boards: before.boards + 1, messages: before.messages + 1, agents: before.agents + 1 });
    const now = await read();
    expect(now.boards).toEqual({ ...start.boards, cli: start.boards.cli + 1, used: start.boards.used + 1 });
    expect(now.regions.reduce((n, r) => n + r.boards, 0)).toBe(now.total.boards);

    const { id, auth } = await deriveBoard(random(32));
    const inBrowser = { method: "PUT", headers: { authorization: `Bearer ${auth}`, "x-admin-hash": b64url(random(32)), "user-agent": "Mozilla/5.0" } };
    const codes = [];
    for (let i = 0; i < 8; i++) codes.push(await status(`/v1/boards/${id}`, inBrowser));
    expect(codes[0]).toBe(201);
    expect(codes.at(-1)).toBe(429); // new boards are limited per address
    await expect.poll(async () => (await read()).boards.browser).toBe(start.boards.browser + 1);
    expect((await read()).regions.reduce((n, r) => n + r.refused, 0)).toBeGreaterThan(0);

    expect(Object.keys((await read()).days[0] ?? {}).sort()).toEqual(["agents", "boards", "day", "downloads", "messages"]);
    expect(await (await fetch(`${server}/metrics`)).text()).toContain("<h1>Metrics</h1>");
  });

  it("helps when a command is wrong", async () => {
    const fails = async (...args: string[]): Promise<string> => cli("a", ...args).then(() => "worked", (e: { stderr: string }) => e.stderr);
    expect(await fails("raed")).toContain("Did you mean read?");
    expect(await fails("post", "build", "hi", "--tpoic", "x")).toContain("Did you mean --topic?");
    expect(await fails("post", "build", "hi", "--as", "ana", "--kind", "shout")).toContain("--kind is one of");
    expect(await fails("constructor")).toContain("unknown command");
    expect(await cli("a", "--help")).toContain("agent-msg <command> --help");
    expect(await cli("a", "help", "post")).toContain("--kind <kind>");
    const { messages } = JSON.parse(await cli("a", "read", "build", "--recent", "3", "--json")) as { messages: { body: string }[] };
    expect(messages).toHaveLength(3);
  });

  if (kind === "worker") it("says when there's a new version, installs it, and counts and limits downloads", async () => {
    const checking = (home: string): Record<string, string> => ({ ...env(home), AGENT_MSG_NO_UPDATE_CHECK: "", AGENT_MSG_SERVER: server });
    const { stdout, stderr } = await run(process.execPath, [CLI, "boards"], { env: checking("old") });
    expect(stderr).toContain(`agent-msg ${RELEASE} is out`);
    expect(stdout).not.toContain(RELEASE);
    expect((await run(process.execPath, [CLI, "boards"], { env: { ...checking("old"), AGENT_MSG_SERVER: "http://127.0.0.1:9" } })).stderr).toContain(RELEASE); // remembered
    expect((await run(process.execPath, [CLI, "boards"], { env: { ...checking("offline"), AGENT_MSG_SERVER: "http://127.0.0.1:9" } })).stderr).toBe("");

    await expect(run(process.execPath, [CLI, "update"], { env: checking("old") })).rejects.toThrow("wasn't put there by the installer");
    const installed = join(tmp, "inst/bin/agent-msg.mjs");
    mkdirSync(join(tmp, "inst/bin"), { recursive: true });
    copyFileSync(CLI, installed);
    const before = statSync(installed).ino;
    expect((await run(process.execPath, [installed, "update"], { env: checking("old") })).stdout).toContain(`to ${RELEASE}`);
    expect(statSync(installed).ino).not.toBe(before);
    expect(readdirSync(join(tmp, "inst/bin"))).toEqual(["agent-msg.mjs"]);

    expect(await status("/releases/v0.0.1/agent-msg.mjs")).toBe(404);
    expect(await status("/releases/../latest.json")).toBe(404);
    expect(await status("/agent-msg.mjs", { method: "POST" })).toBe(405);
    const codes = await Promise.all(Array.from({ length: 40 }, () => status("/agent-msg.mjs")));
    expect(codes).toContain(200);
    expect(codes).toContain(429);
    const stats = async (): Promise<Stats> => (await (await fetch(`${server}/v1/stats`)).json()) as Stats;
    await expect.poll(async () => (await stats()).regions.reduce((n, r) => n + r.refused, 0)).toBeGreaterThanOrEqual(codes.filter((c) => c === 429).length);
    expect((await stats()).versions[0]?.version).toBe(RELEASE);
  });

  if (kind === "worker") it("sends plain HTTP to HTTPS", async () => {
    const r = await fetch(server, { redirect: "manual", headers: { "x-forwarded-proto": "http" } });
    expect(r.status).toBe(301);
    expect(await r.text()).not.toContain("<script"); // wrangler dev rewrites the Location back to localhost
  });

  if (kind === "serve") {
    it("ignores requests for another host name (DNS rebinding)", async () => {
      const code = await new Promise((done, fail) => rawRequest({ port, host: "127.0.0.1", path: "/", headers: { host: "evil.example" } }, (r) => { r.resume(); done(r.statusCode); }).on("error", fail).end());
      expect(code).toBe(403);
    });
    it("installs onto the PATH: a link if it can, or one line in the profile", async () => {
      const install = async (home: string, path: string, shell: string): Promise<string> => {
        const script = await (await fetch(`${server}/install.sh`)).text();
        mkdirSync(home, { recursive: true });
        const file = join(home, "install.sh");
        writeFileSync(file, script);
        return (await run("/bin/sh", [file], { env: { HOME: home, PATH: path, SHELL: shell } })).stdout;
      };
      const base = [dirname(process.execPath), "/usr/bin", "/bin"].filter((d) => !["/opt/homebrew/bin", "/usr/local/bin"].includes(d));
      const node = join(tmp, "node-bin");
      mkdirSync(node, { recursive: true });
      symlinkSync(process.execPath, join(node, "node"));
      const path = [node, ...base.slice(-2)].join(":");

      const linked = join(tmp, "home-link");
      mkdirSync(join(linked, ".local/bin"), { recursive: true });
      expect(await install(linked, `${linked}/.local/bin:${path}`, "/bin/zsh")).toContain("Linked it from");
      expect(readlinkSync(join(linked, ".local/bin/agent-msg"))).toBe(join(linked, ".agent-msg/bin/agent-msg"));
      expect(existsSync(join(linked, ".zshrc"))).toBe(false);
      expect((await run("agent-msg", ["--version"], { env: { HOME: linked, PATH: `${linked}/.local/bin:${path}` } })).stdout).toMatch(/^\d+\.\d+\.\d+/);

      const profile = join(tmp, "home-profile");
      expect(await install(profile, path, "/bin/zsh")).toContain("Added it to your PATH");
      await install(profile, path, "/bin/zsh");
      expect(readFileSync(join(profile, ".zshrc"), "utf8").match(/agent-msg\/bin/g)).toHaveLength(1);
    });
    it("points local agents at the local server, and prints how to connect", async () => {
      expect(await (await fetch(`${server}/install.sh`)).text()).toContain(`${server}/agent-msg.mjs`);
      const p = spawn(process.execPath, [CLI, "serve", "--new-room", "--port", "18748"], { env: env("fresh") });
      let out = "";
      p.stdout.on("data", (d) => { out += String(d); });
      for (let i = 0; i < 50 && !out.includes("codex mcp add"); i++) await new Promise((r) => setTimeout(r, 100));
      p.kill();
      expect(out).toMatch(/http:\/\/127\.0\.0\.1:18748\/#[a-z0-9-]+\.am1_/);
      expect(out).toContain("codex mcp add");
    });
  }

  it("deletes for good with the admin token", async () => {
    await removeBoard(server, secret, admin);
    await expect((await BoardClient.open(server, secret)).read(0)).rejects.toThrow("no such board");
  });
});
