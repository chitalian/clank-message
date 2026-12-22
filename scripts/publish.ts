// Copies a GitHub release of the command line tool to R2, where clankmessage.com serves it from.
// Usage: npm run publish:r2 -- v1.2.3
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const REPO = process.env.GH_REPO ?? "chitalian/agent-broadcast";
const BUCKET = "clankmessage-releases";
const run = (command: string, ...args: string[]): void => { execFileSync(command, args, { stdio: "inherit" }); };

const tag = process.argv[2] ?? "";
if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error("say which release, such as v1.2.3");

const dir = mkdtempSync(join(tmpdir(), "agent-msg-release-"));
const file = join(dir, "agent-msg.mjs");
run("gh", "release", "download", tag, "--repo", REPO, "--dir", dir);
run("gh", "attestation", "verify", file, "--repo", REPO); // built by this repo's workflow, or stop
const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
if (!readFileSync(join(dir, "SHA256SUMS"), "utf8").startsWith(`${sha256} `)) throw new Error("the file doesn't match SHA256SUMS");

const latest = join(dir, "latest.json");
writeFileSync(latest, `${JSON.stringify({ version: tag.slice(1), sha256 })}\n`);
const put = (key: string, path: string, type: string): void => run("npx", "wrangler", "r2", "object", "put", `${BUCKET}/${key}`, "--file", path, "--content-type", type, "--remote");
put(`${tag}/agent-msg.mjs`, file, "text/javascript");
put("latest.json", latest, "application/json"); // last, so nobody is told about a version that isn't there yet
console.log(`clankmessage.com now serves ${tag} (${sha256})`);
