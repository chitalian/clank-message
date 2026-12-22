// A link is https://<server>/#<board name>.<key>. Everything after # stays on the client.
import { ALIAS, b64url, unb64url, type Bytes } from "./protocol";

const FRAGMENT = /^(?:([a-z0-9-]{1,32})\.)?am1_([A-Za-z0-9_-]{43})$/;
export interface Link { server: string; secret: Bytes; name?: string }

export const keyText = (secret: Uint8Array): string => `am1_${b64url(secret)}`;

export function parseFragment(fragment: string): { secret: Bytes; name?: string } | null {
  const m = FRAGMENT.exec(fragment);
  if (!m?.[2]) return null;
  const secret = unb64url(m[2]);
  return m[1] && ALIAS.test(m[1]) ? { secret, name: m[1] } : { secret };
}

/** HTTPS everywhere, except a server on this machine. */
export function serverOrigin(raw: string): string {
  const u = new URL(raw);
  const local = u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname);
  if ((u.protocol !== "https:" && !local) || u.username || u.password) throw new Error("the server must be an https:// address");
  return u.origin;
}

export function parseLink(raw: string, fallbackServer?: string): Link {
  const text = raw.trim();
  const at = text.indexOf("#");
  const found = parseFragment(at === -1 ? text : text.slice(at + 1));
  if (!found) throw new Error("that isn't a board link (https://server/#name.am1_...)");
  const server = at === -1 ? fallbackServer : text.slice(0, at);
  if (!server) throw new Error("a bare key needs a server: use the whole link");
  return { server: serverOrigin(server), ...found };
}

/** The part after the #. It holds the key, so it stays on the client. */
export const formatFragment = (l: Omit<Link, "server">): string => `${l.name ? `${l.name}.` : ""}${keyText(l.secret)}`;
export const formatLink = (l: Link): string => `${l.server}/#${formatFragment(l)}`;
