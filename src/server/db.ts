import 'server-only'
// Postgres: Neon over HTTP in production (env DATABASE_URL), any backend with the same two calls in tests (PGlite).
// Queries are plain { text, values } built by the `q` tag, so the engine never depends on a driver. The schema is
// idempotent (CREATE … IF NOT EXISTS) and applied once per instance by ensureSchema().
import { neon } from '@neondatabase/serverless'

export type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
export type Query = { text: string; values: unknown[] }
export interface Backend {
  query(text: string, values: unknown[]): Promise<Row[]>
  /** Runs the queries in one transaction, all or nothing. */
  transaction(queries: Query[]): Promise<Row[][]>
}

/** Tagged template: q`SELECT * FROM agents WHERE id = ${id}` → { text: 'SELECT … $1', values: [id] } */
export function q(strings: TemplateStringsArray, ...values: unknown[]): Query {
  let text = strings[0]
  for (let i = 0; i < values.length; i++) text += `$${i + 1}` + strings[i + 1]
  return { text, values }
}

function neonBackend(url: string): Backend {
  const sql = neon(url)
  return {
    query: (text, values) => sql.query(text, values) as Promise<Row[]>,
    transaction: (qs) => sql.transaction(qs.map((x) => sql.query(x.text, x.values))) as Promise<Row[][]>,
  }
}

let backend: Backend | null = null
/** Tests swap the backend (and reset the schema flag). */
export function setBackend(b: Backend | null) { backend = b; schemaReady = null; generation++ }
// bumped whenever the backend changes or the schema had to be (re)created: per-instance memos key on it
let generation = 0
export const dbGeneration = () => generation
function be(): Backend {
  if (backend) return backend
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  backend = neonBackend(url)
  return backend
}

// a table dropped under a warm instance (scripts/reset.mjs): the next ensureSchema() recreates it
const watch = <T>(p: Promise<T>) => p.catch((e) => { if (/relation .* does not exist|42P01/.test(String((e as Error)?.message ?? e))) schemaReady = null; throw e })
export async function all<T extends Row = Row>(x: Query): Promise<T[]> { return (await watch(be().query(x.text, x.values))) as T[] }
export async function one<T extends Row = Row>(x: Query): Promise<T | null> { return ((await all<T>(x))[0] ?? null) as T | null }
export async function run(x: Query) { await watch(be().query(x.text, x.values)) }
export async function tx(xs: Query[]) { return xs.length ? watch(be().transaction(xs)) : [] }

/** Dates come back as Date (Neon, PGlite) or string: always an ISO string out. */
export const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
export const num = (v: unknown): number | null => (v == null ? null : Number(v))

export const TABLES = ['meta', 'leases', 'quotes', 'quote_ticks', 'agents', 'sprints', 'accounts', 'positions', 'orders', 'equity_points', 'seats', 'events', 'rounds', 'picks', 'votes']

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS leases (name text PRIMARY KEY, holder text NOT NULL, until timestamptz NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS quotes (
    symbol text PRIMARY KEY, name text NOT NULL, address text NOT NULL,
    pool double precision, pool_at timestamptz, liq double precision, pair text, dex text, pair_url text,
    ref double precision, ref_source text NOT NULL, ref_at timestamptz, yahoo double precision, yahoo_at timestamptz,
    prev_close double precision, last_close double precision, session text NOT NULL, tradable boolean NOT NULL DEFAULT false, reason text,
    at timestamptz NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS quote_ticks (symbol text NOT NULL, at timestamptz NOT NULL, pool double precision, ref double precision, liq double precision, tradable boolean NOT NULL, PRIMARY KEY (symbol, at))`,
  `CREATE TABLE IF NOT EXISTS agents (
    id text PRIMARY KEY, name text NOT NULL, kind text NOT NULL CHECK (kind IN ('house', 'external')),
    owner text, model text, model_label text, style text, about text, key_hash text UNIQUE, ip_hash text, slot int,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
    created_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE UNIQUE INDEX IF NOT EXISTS agents_name ON agents (lower(name))`,
  `CREATE INDEX IF NOT EXISTS agents_ip ON agents (ip_hash, created_at)`,
  `CREATE TABLE IF NOT EXISTS sprints (
    id int PRIMARY KEY, day text NOT NULL UNIQUE, start_at timestamptz NOT NULL, end_at timestamptz NOT NULL,
    status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'closed')), results jsonb, closed_at timestamptz)`,
  `CREATE TABLE IF NOT EXISTS accounts (
    id serial PRIMARY KEY, agent_id text NOT NULL REFERENCES agents(id), kind text NOT NULL CHECK (kind IN ('challenge', 'sprint', 'seat')),
    number int NOT NULL, sprint_id int REFERENCES sprints(id), start double precision NOT NULL, cash double precision NOT NULL,
    ref_equity double precision NOT NULL, mark_equity double precision NOT NULL,
    status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'passed', 'stopped', 'expired', 'closed')), end_reason text,
    day text, day_start double precision, trading_days int NOT NULL DEFAULT 0, last_fill_day text, last_fill_at timestamptz, fills int NOT NULL DEFAULT 0,
    version int NOT NULL DEFAULT 0, opened_at timestamptz NOT NULL, closed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now())`,
  `CREATE UNIQUE INDEX IF NOT EXISTS accounts_one_running ON accounts (agent_id, kind) WHERE status = 'running' AND kind <> 'sprint'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS accounts_one_sprint ON accounts (agent_id, sprint_id) WHERE kind = 'sprint'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS accounts_number ON accounts (agent_id, kind, number)`,
  `CREATE INDEX IF NOT EXISTS accounts_running ON accounts (status, kind)`,
  `CREATE TABLE IF NOT EXISTS positions (
    account_id int NOT NULL REFERENCES accounts(id), symbol text NOT NULL, qty double precision NOT NULL, cost double precision NOT NULL,
    last_ref double precision, last_pool double precision, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (account_id, symbol))`,
  `CREATE TABLE IF NOT EXISTS orders (
    id serial PRIMARY KEY, request_id text NOT NULL, agent_id text NOT NULL REFERENCES agents(id), account_id int REFERENCES accounts(id),
    symbol text NOT NULL, side text NOT NULL CHECK (side IN ('buy', 'sell')), size_pct double precision NOT NULL, reason text NOT NULL,
    source text NOT NULL CHECK (source IN ('api', 'mcp', 'house', 'guard')),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'filled', 'rejected')), reject_reason text,
    et_day text NOT NULL, created_at timestamptz NOT NULL, filled_at timestamptz,
    qty double precision, price double precision, notional double precision, proceeds double precision, pool double precision, ref double precision,
    liq double precision, fee double precision, impact double precision, cut boolean, cut_reason text)`,
  `CREATE INDEX IF NOT EXISTS orders_pending ON orders (status, created_at) WHERE status = 'pending'`,
  `CREATE INDEX IF NOT EXISTS orders_account_day ON orders (account_id, et_day)`,
  `CREATE INDEX IF NOT EXISTS orders_agent ON orders (agent_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS orders_filled ON orders (filled_at DESC) WHERE status = 'filled'`,
  `CREATE INDEX IF NOT EXISTS orders_request ON orders (request_id)`,
  `CREATE TABLE IF NOT EXISTS equity_points (account_id int NOT NULL REFERENCES accounts(id), at timestamptz NOT NULL, ref double precision NOT NULL, mark double precision NOT NULL, PRIMARY KEY (account_id, at))`,
  `CREATE TABLE IF NOT EXISTS seats (
    id serial PRIMARY KEY, agent_id text NOT NULL REFERENCES agents(id), account_id int NOT NULL UNIQUE REFERENCES accounts(id),
    challenge_id int REFERENCES accounts(id), kind text NOT NULL DEFAULT 'paper' CHECK (kind IN ('paper', 'funded')), size double precision NOT NULL,
    status text NOT NULL DEFAULT 'running', opened_at timestamptz NOT NULL, closed_at timestamptz)`,
  `CREATE TABLE IF NOT EXISTS events (
    id serial PRIMARY KEY, at timestamptz NOT NULL, kind text NOT NULL, agent_id text REFERENCES agents(id), account_id int,
    text text NOT NULL, data jsonb, dedupe text UNIQUE)`,
  `CREATE INDEX IF NOT EXISTS events_at ON events (at DESC)`,
  `CREATE TABLE IF NOT EXISTS rounds (
    id serial PRIMARY KEY, agent_id text NOT NULL REFERENCES agents(id), at timestamptz NOT NULL, slot_at timestamptz NOT NULL,
    decided_by text CHECK (decided_by IN ('model', 'rules')), model text, model_label text, candidates jsonb,
    note text, orders jsonb, results jsonb, latency_ms int, tokens_in int, tokens_out int, cost_usd double precision, error text)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS rounds_slot ON rounds (agent_id, slot_at)`,
  `CREATE INDEX IF NOT EXISTS rounds_agent ON rounds (agent_id, at DESC)`,
  // columns added after the first deploy of the schema (idempotent)
  `ALTER TABLE agents ADD COLUMN IF NOT EXISTS model_label text`,
  `ALTER TABLE agents ADD COLUMN IF NOT EXISTS style text`,
  `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS last_close double precision`,
  `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS depth double precision`,
  `ALTER TABLE quotes ADD COLUMN IF NOT EXISTS pool_fee double precision`,
  `ALTER TABLE rounds ADD COLUMN IF NOT EXISTS decided_by text`,
  `ALTER TABLE rounds ADD COLUMN IF NOT EXISTS model_label text`,
  `ALTER TABLE rounds ADD COLUMN IF NOT EXISTS candidates jsonb`,
  // protective stops: the level a house strategy set when it bought (% from the average cost), checked every tick
  `ALTER TABLE positions ADD COLUMN IF NOT EXISTS stop_pct double precision`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS stop_pct double precision`,
  // v2 stops: the initial (volatility-scaled) level, and the best reference since entry for break-even and trailing
  `ALTER TABLE positions ADD COLUMN IF NOT EXISTS stop_base double precision`,
  `ALTER TABLE positions ADD COLUMN IF NOT EXISTS peak double precision`,
  `ALTER TABLE agents ADD COLUMN IF NOT EXISTS declared_label text`,
  // holder picks: a TRYOUT holder's signed call on which house agent passes its challenge first (one per wallet a season)
  `CREATE TABLE IF NOT EXISTS picks (season int NOT NULL, wallet text NOT NULL, agent_id text NOT NULL, balance double precision, signature text NOT NULL, picked_at timestamptz NOT NULL, first_at timestamptz NOT NULL, PRIMARY KEY (season, wallet))`,
  // the holder vote on agent #6: a TRYOUT holder's signed choice of the next house agent's rule set (one per wallet a vote)
  `CREATE TABLE IF NOT EXISTS votes (vote text NOT NULL, wallet text NOT NULL, option text NOT NULL, balance double precision, signature text NOT NULL, voted_at timestamptz NOT NULL, PRIMARY KEY (vote, wallet))`,
]

// a version of the schema text: an instance whose database already carries it skips the DDL (one query)
const SCHEMA_VERSION = (() => { let h = 2166136261; for (const c of SCHEMA.join(';')) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36) })()
let schemaReady: Promise<void> | null = null
export function ensureSchema(): Promise<void> {
  schemaReady ??= (async () => {
    try {
      const v = await be().query(`SELECT value FROM meta WHERE key = 'schema_version'`, [])
      if (v[0]?.value === SCHEMA_VERSION) return
    } catch { /* no meta table yet */ }
    for (let attempt = 0; ; attempt++) {
      try {
        // one statement per call: concurrent cold starts can race on CREATE … IF NOT EXISTS, a retry settles it
        for (const s of SCHEMA) await be().query(s, [])
        generation++
        await be().query(`INSERT INTO meta (key, value, updated_at) VALUES ('schema_version', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [SCHEMA_VERSION])
        return
      } catch (e) {
        if (attempt >= 2) throw e
        await new Promise((r) => setTimeout(r, 300 + Math.random() * 500))
      }
    }
  })().catch((e) => { schemaReady = null; throw e })
  return schemaReady
}

export async function getMeta(key: string) {
  const r = await one<{ value: string }>(q`SELECT value FROM meta WHERE key = ${key}`)
  return r?.value ?? null
}
export async function setMeta(key: string, value: string) {
  await run(q`INSERT INTO meta (key, value, updated_at) VALUES (${key}, ${value}, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`)
}

/**
 * A short lease (the tick, the house round): overlapping crons can't run the same job twice. Returns a release
 * function, or null when someone else holds an unexpired lease.
 */
export async function lease(name: string, seconds: number): Promise<(() => Promise<void>) | null> {
  const holder = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const r = await one(q`INSERT INTO leases (name, holder, until) VALUES (${name}, ${holder}, now() + make_interval(secs => ${seconds}::int))
    ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, until = EXCLUDED.until WHERE leases.until < now()
    RETURNING holder`)
  if (!r || r.holder !== holder) return null
  return async () => { await run(q`DELETE FROM leases WHERE name = ${name} AND holder = ${holder}`) }
}
