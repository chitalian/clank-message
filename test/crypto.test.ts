import { describe, expect, it } from "vitest";
import { deriveBoard, open, random, seal } from "../src/core/crypto";
import { formatLink, parseLink } from "../src/core/link";
import { b64url, clean, parseJson, unb64url } from "../src/core/protocol";

const note = { from: "claude", body: "the build is green", kind: "update" as const, ts: 1 };

describe("sealed messages", () => {
  it("round-trips, and hides the text and its exact length", async () => {
    const keys = await deriveBoard(random(32));
    const a = await seal(keys, note);
    const b = await seal(keys, { ...note, body: "ok" });
    expect(await open(keys, a.id, b64url(a.box))).toEqual(note);
    expect(Buffer.from(a.box).includes("build")).toBe(false);
    expect(a.box.length).toBe(b.box.length);
  });
  it("fails for another key, another id, another board, or one flipped bit", async () => {
    const [keys, other] = [await deriveBoard(random(32)), await deriveBoard(random(32))];
    const { id, box } = await seal(keys, note);
    const flipped = box.slice();
    flipped[40] = (flipped[40] ?? 0) ^ 1;
    await expect(open(other, id, b64url(box))).rejects.toThrow();
    await expect(open(keys, b64url(random(16)), b64url(box))).rejects.toThrow();
    await expect(open({ ...keys, id: other.id }, id, b64url(box))).rejects.toThrow();
    await expect(open(keys, id, b64url(flipped))).rejects.toThrow();
  });
  it("derives a stable board id that isn't the key or the auth token", async () => {
    const secret = new Uint8Array(32).fill(7);
    const [a, b] = [await deriveBoard(secret), await deriveBoard(secret)];
    expect(a.id).toBe(b.id);
    expect(new Set([a.id, a.auth, b64url(secret)]).size).toBe(3);
  });
});

describe("untrusted text", () => {
  it("refuses deeply nested JSON before JSON.parse sees it", () => {
    expect(() => parseJson("[".repeat(100_000))).toThrow("nested too deeply");
    expect(parseJson('{"a":"[[[[[[[[[[[[\\"[[["}')).toEqual({ a: '[[[[[[[[[[[["[[[' });
  });
  it("strips terminal escapes and direction overrides", () => {
    expect(clean("a\u001b[2Jb\u202ec\r\nd\te")).toBe("a[2Jbc\nd\te");
  });
});

describe("links", () => {
  it("round-trips and accepts a bare key with a server", () => {
    const secret = random(32);
    const link = formatLink({ server: "https://example.com", secret, name: "build" });
    expect(parseLink(` ${link}\n`)).toEqual({ server: "https://example.com", secret, name: "build" });
    expect(parseLink(link.split(".").at(-1) ?? "", "https://example.com").secret).toEqual(secret);
  });
  it("refuses plain http to anywhere but this machine", () => {
    const key = `#am1_${b64url(random(32))}`;
    expect(() => parseLink(`http://example.com/${key}`)).toThrow("https");
    expect(() => parseLink(`http://127.0.0.1.example.com/${key}`)).toThrow("https");
    expect(parseLink(`http://127.0.0.1:4747/${key}`).server).toBe("http://127.0.0.1:4747");
  });
  it("rejects malformed base64url", () => { expect(() => unb64url("a+b")).toThrow(); });
});
