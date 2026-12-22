// What the command line prints. Plain text when it isn't a terminal, or when NO_COLOR is set.
const styled = (stream: NodeJS.WriteStream, code: number, s: string): string =>
  stream.isTTY && !process.env.NO_COLOR ? `\u001b[${code}m${s}\u001b[0m` : s;

export const bold = (s: string): string => styled(process.stdout, 1, s);
export const dim = (s: string): string => styled(process.stdout, 2, s);

/** The result, on stdout. */
export const say = (s: string): void => { process.stdout.write(`${s}\n`); };
/** Anything about the result, on stderr, so scripts can ignore it. */
export const note = (s: string): void => { process.stderr.write(`${styled(process.stderr, 2, s)}\n`); };
export const warn = (s: string): void => { process.stderr.write(`${styled(process.stderr, 1, s)}\n`); };

/** JSON, with the characters that could steer a terminal escaped. */
export const sayJson = (v: unknown): void =>
  say(JSON.stringify(v, null, 2).replace(/[\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (const [i, x] of [...a].entries()) {
    const next = [i + 1];
    for (const [j, y] of [...b].entries()) next.push(Math.min((next[j] ?? 0) + 1, (row[j + 1] ?? 0) + 1, (row[j] ?? 0) + (x === y ? 0 : 1)));
    row = next;
  }
  return row[b.length] ?? 0;
}
/** The nearest known word to a typo, if one is near. */
export const nearest = (typed: string, known: string[]): string | undefined =>
  known.map((word) => ({ word, off: distance(typed, word) })).filter((x) => x.off <= 2).sort((a, b) => a.off - b.off)[0]?.word;
