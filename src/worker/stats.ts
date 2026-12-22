// One object for the whole site: how many boards, messages, agents and downloads, by UTC day.
// Nothing in it says which board or who. It's shown at /metrics.
import { DurableObject } from "cloudflare:workers";
import type { Count, Region, Source, Stats } from "../core/protocol";
import type { Env } from "./index";

const DAYS = 30;
const FEW = 5; // a country with fewer boards and downloads than this is shown as "Other", so nobody can be picked out

/** What happened, and `detail`: a board's source, or a download's version. */
type Event = "board" | "board refused" | "board used" | "download" | "download refused";

const today = (): string => new Date().toISOString().slice(0, 10);
/** Where a request came from, as Cloudflare sees it. XX is unknown. */
export const countryOf = (req: Request): string => (req.cf?.country as string | undefined) ?? "XX";

export class Counter extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS days (day TEXT PRIMARY KEY, boards INTEGER NOT NULL DEFAULT 0, messages INTEGER NOT NULL DEFAULT 0, agents INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS events (day TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL, country TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, event, detail, country));`);
  }

  async add(what: Exclude<Count, "downloads">): Promise<void> {
    this.sql.exec(`INSERT INTO days (day, ${what}) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET ${what} = ${what} + 1`, today());
  }

  async record(event: Event, detail: string, country: string): Promise<void> {
    this.sql.exec("INSERT INTO events VALUES (?, ?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1", today(), event, detail, country);
  }

  private sum(event: Event, detail?: string): number {
    return this.sql.exec<{ n: number }>("SELECT COALESCE(SUM(n), 0) AS n FROM events WHERE event = ?1 AND (?2 IS NULL OR detail = ?2)", event, detail ?? null).one().n;
  }

  async read(): Promise<Stats> {
    const totals = this.sql.exec<Omit<Stats["total"], "downloads">>("SELECT COALESCE(SUM(boards), 0) AS boards, COALESCE(SUM(messages), 0) AS messages, COALESCE(SUM(agents), 0) AS agents FROM days").one();
    const days = this.sql.exec<Stats["days"][number]>(`SELECT day, SUM(boards) AS boards, SUM(messages) AS messages, SUM(agents) AS agents, SUM(downloads) AS downloads FROM (
        SELECT day, boards, messages, agents, 0 AS downloads FROM days
        UNION ALL SELECT day, 0, 0, 0, n FROM events WHERE event = 'download'
      ) GROUP BY day ORDER BY day DESC LIMIT ?`, DAYS).toArray().reverse();
    const regions = this.sql.exec<Region>(`SELECT CASE WHEN boards + downloads >= ? THEN country ELSE 'Other' END AS country, SUM(boards) AS boards, SUM(downloads) AS downloads, SUM(refused) AS refused FROM (
        SELECT country, SUM(IIF(event = 'board', n, 0)) AS boards, SUM(IIF(event = 'download', n, 0)) AS downloads, SUM(IIF(event LIKE '% refused', n, 0)) AS refused
        FROM events WHERE event != 'board used' GROUP BY country
      ) GROUP BY 1 ORDER BY boards + downloads DESC, country`, FEW).toArray();
    const versions = this.sql.exec<Stats["versions"][number]>("SELECT detail AS version, SUM(n) AS downloads FROM events WHERE event = 'download' GROUP BY detail ORDER BY MAX(day) DESC, detail DESC LIMIT 10").toArray();
    const source = (s: Source): number => this.sum("board", s);
    return { total: { ...totals, downloads: this.sum("download") }, days, regions, versions, boards: { used: this.sum("board used"), browser: source("browser"), cli: source("cli") } };
  }
}

/** The one counter there is. */
export const counter = (env: Env): DurableObjectStub<Counter> => env.COUNTER.get(env.COUNTER.idFromName("all"));
