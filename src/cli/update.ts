// Is there a newer agent-msg, and installing it. The check asks clankmessage.com for the latest version
// number at most every six hours, and sends nothing about you or your boards.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { VERSION } from "virtual:site";
import { serverOrigin } from "../core/link";
import { isVersion, parseJson, type Release } from "../core/protocol";
import { DEFAULT_SERVER, dir, readText, writeText } from "./store";

const EVERY_MS = 6 * 60 * 60_000;
const CHECK_TIMEOUT_MS = 1500;
const DOWNLOAD_TIMEOUT_MS = 60_000;

const origin = (): string => serverOrigin(process.env.AGENT_MSG_SERVER ?? DEFAULT_SERVER);
const cachePath = (): string => join(dir("cache"), "latest.json");

function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x?.[i] !== y?.[i]) return (x?.[i] ?? 0) > (y?.[i] ?? 0);
  return false;
}

async function latest(timeout: number): Promise<Release> {
  const res = await fetch(`${origin()}/releases/latest.json`, { redirect: "error", signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`couldn't check for updates: the server answered ${res.status}`);
  const r = parseJson(await res.text()) as Partial<Release> | null;
  if (typeof r?.version !== "string" || !isVersion(r.version) || typeof r.sha256 !== "string") throw new Error("couldn't check for updates: the server sent something unexpected");
  return { version: r.version, sha256: r.sha256 };
}

function cached(): { at: number; version: string } {
  try {
    const c = parseJson(readText(cachePath()) ?? "null") as { at?: unknown; version?: unknown } | null;
    if (typeof c?.at === "number" && typeof c.version === "string" && isVersion(c.version)) return { at: c.at, version: c.version };
  } catch { /* unreadable: check again */ }
  return { at: 0, version: VERSION };
}

/** The newer version, if there is one. Never throws: this must not get in the way of a command. */
export async function newerVersion(): Promise<string | null> {
  if (process.env.AGENT_MSG_NO_UPDATE_CHECK) return null;
  try {
    let { at, version } = cached();
    if (Math.abs(Date.now() - at) > EVERY_MS) {
      version = await latest(CHECK_TIMEOUT_MS).then((r) => r.version, () => version);
      writeText(cachePath(), JSON.stringify({ at: Date.now(), version })); // after a failure too, so being offline costs nothing
    }
    return isNewer(version, VERSION) ? version : null;
  } catch { return null; }
}
export const updateNotice = (version: string): string => `agent-msg ${version} is out (you have ${VERSION}). To update: agent-msg update`;

/** Replaces the installed file with the latest release. Returns its version, or null if it's already the latest. */
export async function update(): Promise<string | null> {
  const release = await latest(DOWNLOAD_TIMEOUT_MS);
  if (!isNewer(release.version, VERSION)) return null;
  const target = realpathSync(process.argv[1] ?? "");
  if (basename(target) !== "agent-msg.mjs" || basename(dirname(target)) !== "bin") throw new Error(`this copy (${target}) wasn't put there by the installer, so update it the way you installed it`);

  const res = await fetch(`${origin()}/releases/v${release.version}/agent-msg.mjs`, { redirect: "error", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`couldn't download ${release.version}: the server answered ${res.status}`);
  const file = new Uint8Array(await res.arrayBuffer());
  if (createHash("sha256").update(file).digest("hex") !== release.sha256) throw new Error("the download doesn't match its checksum, so nothing was changed");

  const tmp = join(dirname(target), `.agent-msg.${process.pid}.mjs`);
  try {
    writeFileSync(tmp, file);
    chmodSync(tmp, 0o755);
    execFileSync(process.execPath, [tmp, "--version"], { stdio: "ignore" }); // it runs here, or nothing changes
    renameSync(tmp, target);
  } finally { rmSync(tmp, { force: true }); }
  return release.version;
}
