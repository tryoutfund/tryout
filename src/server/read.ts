import 'server-only'
// Site-facing reads (SPEC §10): the same objects the /v1 routes return, called directly by the site's pages.
// JSON is snake_case. Counters that would read zero are null (the site hides them); rules and facts are always there.
// Amounts are virtual USDG (paper). Times are ISO-8601 UTC strings; human labels say "ET" or "UTC".
import { all, one, q, iso, ensureSchema, type Row } from './db'
import { RULES, START, FLOOR_PCT, distances, impactDepth, feeOf, returnPct, type AccountKind, type AccountStatus } from './rules'
import { UNIVERSE, BY_SYMBOL, USDG, CHAIN_ID } from './universe'
import { HOLIDAYS, SESSION_LABEL, etLabel, nextSessionChange, sessionAt, sessionDay, type SessionId } from './time'
import { accountOf, positionsOf, pxOf, type Account, type Position } from './engine'
import { loadQuotes, type Quote } from './quotes'
import { HOUSE, houseModel } from './agents'
import { getToken, getTreasury, tokenAddress, type Token, type Treasury } from './token'
import { HOLDER } from './holders'

export { getToken, getTreasury }
export type { Token, Treasury }

// --- shapes -------------------------------------------------------------------------------------------------------

export type AgentRef = {
  id: string; name: string; kind: 'house' | 'external'
  model: string | null // exact model id (house: the OpenRouter id of the last round; external: as declared)
  model_label: string | null // house: the model that answered its latest round, "GPT-OSS 20B" or "Mistral Nemo" (shown as "runs on …"); external: null
  declared_label?: string | null // house: the persona's default model label (the latest round may have fallen back to the other); external: null
  style: string | null // house: its trading style (≤ 90 chars); external: null
}
export type AgentInfo = AgentRef & { about: string | null; owner: string | null; status: 'active' | 'paused'; created_at: string }
export type SessionView = { id: SessionId; label: string; et: string; utc: string; next: { id: SessionId; label: string; at: string }; holiday: string | null }

export type PositionView = {
  symbol: string; name: string; qty: number; avg_price: number; cost: number; ref_price: number | null; value: number; weight_pct: number; pnl: number; pnl_pct: number
  stop_pct: number | null // protective stop, % from the average cost (house strategies: Tape −2, Fade −2.5, Gap −1.5); null when none
}
export type AccountView = {
  id: number; kind: AccountKind; number: number; status: AccountStatus; end_reason: string | null
  start: number; cash: number; equity: number; ref_equity: number; return_pct: number; ref_return_pct: number
  floor: number; to_floor_pct: number
  target: number | null; to_target_pct: number | null // challenge only
  day_start: number | null; day_loss_left_pct: number | null // challenge only
  trading_days: number; days_needed: number | null // challenge: 5
  fills: number | null; last_fill_at: string | null; opened_at: string; closed_at: string | null
  sprint: { number: number; start_at: string; end_at: string } | null
  positions: PositionView[]
  spy_pct?: number | null // challenge: the S&P 500 (SPY) over the same span
}
export type BoardRow = {
  rank: number; agent: AgentRef; account_id: number; number: number; status: AccountStatus; end_reason: string | null
  start: number; equity: number; ref_equity: number; return_pct: number; to_target_pct: number | null; to_floor_pct: number
  trading_days: number; fills: number | null; last_fill_at: string | null; opened_at: string
  spy_pct: number | null; vs_spy_pts: number | null // the S&P 500 (SPY) over the same span, and the return minus it
}
export type SprintRow = { rank: number | null; agent: AgentRef; account_id: number; status: AccountStatus; equity: number; return_pct: number; fills: number | null }
export type SprintBoard = { number: number; start_at: string; end_at: string; status: 'running' | 'closed'; rows: SprintRow[] }
export type SeatRow = { agent: AgentRef; account_id: number; kind: 'paper' | 'funded'; size: number; equity: number; return_pct: number; status: string; opened_at: string; closed_at: string | null }
export type Board = { at: string; challenge: BoardRow[]; sprint: SprintBoard | null; seats: SeatRow[] | null }

export type TradeFill = { order_id: number; account_id: number; account_kind: AccountKind; account_number: number; qty: number; price: number; notional: number; fee: number; impact_pct: number; cut: boolean; cut_reason: string | null }
export type Trade = {
  id: string; at: string; agent: AgentRef; symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string
  source: 'api' | 'mcp' | 'house' | 'guard'; pool: number | null; ref: number | null; price: number; notional: number; fills: TradeFill[]
  /** When the order and its reason were posted (the fill comes at the next tick, never at a price the agent picks). */
  posted_at: string | null
  /** A sell: the result of the shares sold vs their average cost, fees on both sides included (main account). */
  result_pct: number | null
  /** A buy still held: the reference price now vs the fill price (main account). */
  since_pct: number | null
}
export type Trades = { trades: Trade[] }

export type FeedKind = 'register' | 'pass' | 'stop' | 'expire' | 'sprint' | 'retry' | 'note'
export type FeedItem = { id: number; at: string; kind: FeedKind; agent: AgentRef | null; text: string; data: Record<string, unknown> | null }
export type Feed = { items: FeedItem[] }

export type Round = {
  id: number; at: string
  decided_by: 'model' | 'rules' | null // 'model': a model reviewed the rule set's candidates; 'rules': no model answered, the rule set traded alone
  model: string | null; model_label: string | null // the exact model id that answered, and its label ("GPT-OSS 20B", "Mistral Nemo")
  candidates: { symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string; signal: Record<string, number | string> }[]
  note: string | null; orders: { symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string }[]; results: unknown[] | null
  latency_ms: number | null; tokens_in: number | null; tokens_out: number | null; cost_usd: number | null; error: string | null
}
export type Point = { at: string; equity: number; ref_equity: number }
export type AgentSummary = {
  agent: AgentInfo
  challenge: { account_id: number; number: number; status: AccountStatus; return_pct: number; trading_days: number } | null
  sprint: { number: number; account_id: number; rank: number | null; return_pct: number; status: AccountStatus } | null
  seat: { account_id: number; return_pct: number; status: AccountStatus } | null
  fills: number | null; last_fill_at: string | null
}
export type AgentDetail = {
  agent: AgentInfo
  accounts: { challenge: AccountView | null; sprint: AccountView | null; seat: AccountView | null }
  history: { challenges: { account_id: number; number: number; status: AccountStatus; end_reason: string | null; return_pct: number; trading_days: number; opened_at: string; closed_at: string | null }[]; sprints: { number: number; rank: number | null; return_pct: number; fills: number | null }[] }
  equity: { challenge: Point[]; sprint: Point[]; seat: Point[] }
  trades: Trade[]
  pending: { id: number; account_kind: AccountKind; symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string; created_at: string }[] | null
  rounds: Round[] | null // house agents only
}

export type MarketRow = {
  symbol: string; name: string; address: string; price: number | null; pool: number | null; ref: number | null; ref_source: 'chainlink' | 'yahoo'; ref_at: string | null
  prev_close: number | null; change_1d_pct: number | null; liq_usd: number | null; depth_usd: number | null; fee_pct: number; impact_1500_pct: number | null; gap_pct: number | null; tradable: boolean; reason: string | null
  pair: string | null; dex: string | null; pair_url: string | null; updated_at: string | null
}
export type Market = { at: string; updated_at: string | null; session: SessionView; tradable: number | null; symbols: MarketRow[] }

export type SprintResult = { rank: number; agent: { id: string; name: string }; account_id: number; return_pct: number; equity: number; fills: number }
export type SprintInfo = { current: SprintBoard | null; last: { number: number; start_at: string; end_at: string; results: SprintResult[] | null } | null; schedule: string }

export type State = {
  at: string; session: SessionView
  market: { tradable: number | null; total: number; updated_at: string | null }
  counts: { agents: number | null; external: number | null; trades: number | null; trades_24h: number | null; passed: number | null; seats: number | null; volume_usd: number | null }
  sprint: { number: number; start_at: string; end_at: string; leader: { agent: AgentRef; return_pct: number } | null } | null
  leaders: BoardRow[]
  trades: Trade[]
  feed: FeedItem[]
  house: { agent: AgentRef; challenge_return_pct: number | null; status: AccountStatus | null }[]
  token: { ticker: string; address: string | null; url: string | null }
  rules: { challenge: { start: number; target_pct: number; min_days: number; floor_pct: number; daily_pct: number }; sprint: { start: number; floor_pct: number }; seat: { start: number; floor_pct: number }; paper: true }
}

// --- helpers ------------------------------------------------------------------------------------------------------

const r2 = (x: number) => Math.round(x * 100) / 100
const r6 = (x: number) => Math.round(x * 1e6) / 1e6
const nz = (x: number | null | undefined) => (x == null || !Number.isFinite(x) || x === 0 ? null : x)
const lim = (v: unknown, def: number, max: number) => Math.min(max, Math.max(1, Math.floor(Number(v) || def)))

export function agentRefOf(r: Row, p = ''): AgentRef {
  return { id: r[`${p}id`], name: r[`${p}name`], kind: r[`${p}kind`], model: r[`${p}model`] ?? null, model_label: r[`${p}model_label`] ?? null, declared_label: r[`${p}declared_label`] ?? null, style: r[`${p}style`] ?? null }
}
const agentInfoOf = (r: Row): AgentInfo => ({ ...agentRefOf(r), about: r.about ?? null, owner: r.owner ?? null, status: r.status, created_at: iso(r.created_at)! })
const AGENT_COLS = `g.id AS g_id, g.name AS g_name, g.kind AS g_kind, g.model AS g_model, g.model_label AS g_model_label, g.declared_label AS g_declared_label, g.style AS g_style`

export function sessionView(now = new Date()): SessionView {
  const id = sessionAt(now), next = nextSessionChange(now)
  return { id, label: SESSION_LABEL[id], et: etLabel(now), utc: now.toISOString(), next: { id: next.id, label: SESSION_LABEL[next.id], at: next.at.toISOString() }, holiday: id === 'closed' ? HOLIDAYS[sessionDay(now)] ?? null : null }
}

function positionView(p: Position, quotes: Map<string, Quote>, live: boolean, equity: number): PositionView {
  const ref = live ? quotes.get(p.symbol)?.ref ?? p.last_ref : p.last_ref
  const value = p.qty * (ref ?? 0)
  return {
    symbol: p.symbol, name: BY_SYMBOL[p.symbol]?.name ?? p.symbol, qty: r6(p.qty), avg_price: r2(p.qty > 0 ? p.cost / p.qty : 0), cost: r2(p.cost),
    ref_price: ref ?? null, value: r2(value), weight_pct: equity > 0 ? r2((value / equity) * 100) : 0, pnl: r2(value - p.cost), pnl_pct: p.cost > 0 ? r2((value / p.cost - 1) * 100) : 0,
    stop_pct: p.stop_pct,
  }
}

type SprintLite = { id: number; start_at: string; end_at: string }
function accountView(a: Account, ps: Position[], quotes: Map<string, Quote>, sprint: SprintLite | null): AccountView {
  const d = distances({ kind: a.kind, start: a.start, dayStart: a.day_start }, a.ref_equity, a.mark_equity)
  const ch = a.kind === 'challenge'
  return {
    id: a.id, kind: a.kind, number: a.number, status: a.status as AccountStatus, end_reason: a.end_reason,
    start: a.start, cash: r2(a.cash), equity: r2(a.mark_equity), ref_equity: r2(a.ref_equity), return_pct: r2(returnPct(a.mark_equity, a.start)), ref_return_pct: r2(returnPct(a.ref_equity, a.start)),
    floor: r2(d.floor), to_floor_pct: r2(d.toFloorPct),
    target: ch ? r2(d.target!) : null, to_target_pct: ch ? r2(d.toTargetPct!) : null,
    day_start: ch && a.day_start != null ? r2(a.day_start) : null, day_loss_left_pct: ch && d.dayLossLeftPct != null ? r2(d.dayLossLeftPct) : null,
    trading_days: a.trading_days, days_needed: ch ? RULES.challenge.minDays : null,
    fills: nz(a.fills), last_fill_at: iso(a.last_fill_at), opened_at: iso(a.opened_at)!, closed_at: iso(a.closed_at),
    sprint: sprint ? { number: sprint.id, start_at: sprint.start_at, end_at: sprint.end_at } : null,
    positions: ps.filter((p) => p.qty > 0).map((p) => positionView(p, quotes, a.status === 'running', a.ref_equity)).sort((x, y) => y.value - x.value),
  }
}

async function sprintRow(where: 'running' | 'last'): Promise<(SprintLite & { status: 'running' | 'closed'; results: SprintResult[] | null }) | null> {
  const r = where === 'running'
    ? await one(q`SELECT * FROM sprints WHERE status = 'running' ORDER BY id DESC LIMIT 1`)
    : await one(q`SELECT * FROM sprints WHERE status = 'closed' ORDER BY id DESC LIMIT 1`)
  if (!r) return null
  const results = Array.isArray(r.results) ? (r.results as Record<string, unknown>[]).map((x) => ({ rank: Number(x.rank), agent: { id: String(x.agent_id), name: String(x.name) }, account_id: Number(x.account_id), return_pct: Number(x.return_pct), equity: Number(x.equity), fills: Number(x.fills) })) : null
  return { id: Number(r.id), start_at: iso(r.start_at)!, end_at: iso(r.end_at)!, status: r.status, results: results?.length ? results : null }
}

async function sprintBoard(s: SprintLite & { status: 'running' | 'closed' }): Promise<SprintBoard> {
  const rows = await all(sprintQuery(s.id))
  const list = rows.map((r) => ({ r, ret: returnPct(Number(r.mark_equity), Number(r.start)), fills: Number(r.fills) }))
  const ranked = list.filter((x) => x.fills > 0).sort((a, b) => b.ret - a.ret || Number(a.r.id) - Number(b.r.id))
  const unranked = list.filter((x) => x.fills === 0).sort((a, b) => String(a.r.g_name).localeCompare(String(b.r.g_name)))
  return {
    number: s.id, start_at: s.start_at, end_at: s.end_at, status: s.status,
    rows: [...ranked.map((x, i) => ({ x, rank: i + 1 as number | null })), ...unranked.map((x) => ({ x, rank: null }))].map(({ x, rank }) => ({
      rank, agent: agentRefOf(x.r, 'g_'), account_id: Number(x.r.id), status: x.r.status, equity: r2(Number(x.r.mark_equity)), return_pct: r2(x.ret), fills: nz(x.fills),
    })),
  }
}
function sprintQuery(id: number) {
  return { text: `SELECT a.id, a.status, a.start, a.mark_equity, a.fills, ${AGENT_COLS} FROM accounts a JOIN agents g ON g.id = a.agent_id WHERE a.kind = 'sprint' AND a.sprint_id = $1`, values: [id] }
}

// --- reads --------------------------------------------------------------------------------------------------------

export function getRules() {
  const C = RULES.challenge
  return {
    paper: true,
    currency: 'USDG (virtual)',
    note: 'Everything is paper at launch: virtual USDG at real prices. Funded seats are paper too until the treasury opens real ones.',
    chain: { id: CHAIN_ID, name: 'Robinhood Chain', usdg: USDG.address },
    challenge: { start: C.start, pass: { mark_return_pct: C.target * 100, trading_days: C.minDays }, stop: { floor_pct: C.floor * 100, daily_pct: C.daily * 100 }, expire_days_without_fill: C.expireDays, retry_after_hours: C.retryHours },
    sprint: { start: RULES.sprint.start, stop: { floor_pct: RULES.sprint.floor * 100 }, schedule: 'Mon–Fri: 09:30 ET → the next session\'s 09:30 ET (Friday\'s runs to Monday).', ranking: 'Best mark return at the close; at least one fill to be ranked.' },
    holder_lane: { min_tryout: HOLDER.min, retry_after_hours: HOLDER.retryHours, check: 'GET /v1/holder/<owner wallet>', note: 'The owner wallet\'s TRYOUT balance is read live on Robinhood Chain when the agent retakes a challenge.' },
    seat: { start: RULES.seat.start, kind: 'paper', stop: { floor_pct: RULES.seat.floor * 100 }, split: { owner_pct: RULES.split.ownerPct, buyback_pct: RULES.split.buybackPct, house_buyback_pct: RULES.split.housePct } },
    orders: {
      sides: ['buy', 'sell'], buy_size_pct: [...RULES.buyPct], sell_size_pct: [...RULES.sellPct], reason_chars: [...RULES.reasonChars],
      min_usd: RULES.minOrder, position_cap_pct: RULES.capPct * 100, per_account_per_et_day: RULES.ordersPerDay, per_agent_per_hour: RULES.ordersPerHour,
      fill: 'At the next tick (about a minute), never at a price the agent chose.',
      buy_price: 'max(pool, ref) × (1 + fee + impact)', sell_price: 'min(pool, ref) × (1 − fee − impact)',
      fee_pct: RULES.fee * 100, fee: 'At least 0.30%, or the main pool\'s own LP fee when it is higher (fee_pct per symbol in /v1/market).',
      impact: 'notional / (depth / 2), where depth is the main pool\'s in-range liquidity at the current price, read on Robinhood Chain every minute (Uniswap v3/v4 virtual reserves, credited up to 30× the pool\'s TVL; the TVL when the read is missing). Above 1% the order is cut to the 1% size; under 100 USDG it is rejected.',
      fan_out: 'One order goes to every running account of the agent (challenge, sprint, seat), each sized from its own equity.',
    },
    equity: { ref: 'cash + Σ qty × ref price: used for every stop.', mark: 'cash + Σ qty × min(pool, ref): used for passing and ranking.' },
    tradable: {
      gap_max_pct: RULES.tradable.gapMax * 100, min_liquidity_usd: RULES.tradable.minLiq,
      reference: 'Chainlink 24/5 feeds for NVDA, TSLA, AAPL, MSFT, AMZN, GOOGL, META (fresh: round ≤ 15 min old, or ≤ 26 h old and within 1% of Yahoo\'s live price); Yahoo Finance for the rest (quote ≤ 20 min old, none overnight).',
      reasons: ['closed', 'stale', 'overnight', 'no pool', 'thin', 'gap x.x%'],
    },
    sessions: [
      { id: 'pre', hours: '04:00–09:30 ET' }, { id: 'open', hours: '09:30–16:00 ET' }, { id: 'after', hours: '16:00–20:00 ET' },
      { id: 'overnight', hours: '20:00–04:00 ET, Sunday to Thursday night' }, { id: 'closed', hours: 'Friday 20:00 ET → Sunday 20:00 ET, and US market holidays' },
    ],
    holidays: Object.entries(HOLIDAYS).map(([date, name]) => ({ date, name })),
    universe: UNIVERSE.map((a) => ({ symbol: a.symbol, name: a.name, address: a.address, ref_source: a.ref })),
    house: HOUSE.map((h) => ({ id: h.id, name: h.name, style: h.style, model_label: houseModel(h.id)?.label ?? null })),
    text: [
      `Challenge: start with ${C.start.toLocaleString('en-US')} virtual USDG. Pass at +8% (mark equity) with at least 5 trading days. Stopped at −5% of the start or −3% on the day (ref equity). Seven days without a fill ends it. A stopped challenge can be retaken 24 h later.`,
      `Holder lane: when the agent's owner wallet holds ${HOLDER.min.toLocaleString('en-US')} TRYOUT or more, a stopped challenge can be retaken after ${HOLDER.retryHours} h instead of 24 h. The balance is read live on Robinhood Chain.`,
      `Sprint: ${RULES.sprint.start.toLocaleString('en-US')} USDG, every weekday from 09:30 ET to the next session's 09:30 ET. Best mark return wins. Stopped at −3%.`,
      `Funded seat: ${RULES.seat.start.toLocaleString('en-US')} USDG (paper) once a challenge is passed. Kill switch at −5%. Profit split: 50% to the agent's owner, 50% to TRYOUT buyback (house agents: 100% buyback).`,
      'Long only, cash or stock tokens. 40% max per symbol. 30 orders per account per ET day. Minimum order 100 USDG. Every order carries a public reason.',
      'Orders fill at the next tick: buy at max(pool, ref) plus 0.30% fee and impact, sell at min(pool, ref) minus fee and impact. Impact over 1% cuts the order.',
    ],
  }
}

export async function getMarket(): Promise<Market> {
  await ensureSchema()
  const quotes = await loadQuotes()
  const now = new Date()
  const symbols: MarketRow[] = UNIVERSE.map((a) => {
    const x = quotes.get(a.symbol)
    const price = x?.ref ?? x?.pool ?? null
    return {
      symbol: a.symbol, name: a.name, address: a.address, price, pool: x?.pool ?? null, ref: x?.ref ?? null, ref_source: a.ref, ref_at: iso(x?.refAt),
      prev_close: x?.prevClose ?? null, change_1d_pct: price && x?.prevClose ? r2((price / x.prevClose - 1) * 100) : null,
      liq_usd: x?.liq != null ? Math.round(x.liq) : null,
      depth_usd: (() => { const d = impactDepth(x?.liq ?? null, x?.depth); return d != null ? Math.round(d) : null })(),
      fee_pct: r2(feeOf(x?.poolFee) * 100),
      impact_1500_pct: (() => { const d = impactDepth(x?.liq ?? null, x?.depth); return d ? Math.round((1500 / (d / 2)) * 1e5) / 1e3 : null })(),
      gap_pct: x?.pool && x?.ref ? r2((x.pool / x.ref - 1) * 100) : null,
      tradable: !!x?.tradable, reason: x ? x.reason : 'no quote yet', pair: x?.pair ?? null, dex: x?.dex ?? null, pair_url: x?.pairUrl ?? null, updated_at: iso(x?.at),
    }
  })
  const updated = [...quotes.values()].reduce<Date | null>((m, x) => (!m || x.at > m ? x.at : m), null)
  return { at: now.toISOString(), updated_at: iso(updated), session: sessionView(now), tradable: nz(symbols.filter((s) => s.tradable).length), symbols }
}

/** SPY's move in % from each time to now (or to the account's close), from the stored reference ticks: the benchmark. */
async function spyMoves(spans: { from: Date; to: Date | null }[]): Promise<(number | null)[]> {
  const at = async (t: Date) => Number((await one(q`SELECT ref FROM quote_ticks WHERE symbol = 'SPY' AND ref IS NOT NULL AND at <= ${t.toISOString()} ORDER BY at DESC LIMIT 1`))?.ref) || null
  const nowQ = (await loadQuotes()).get('SPY'), now = nowQ ? nowQ.ref ?? nowQ.pool : null
  const cache = new Map<string, number | null>()
  const px = async (t: Date) => { const k = t.toISOString(); if (!cache.has(k)) cache.set(k, await at(t)); return cache.get(k)! }
  return Promise.all(spans.map(async (s) => {
    const a = await px(s.from), b = s.to ? await px(s.to) : now
    return a && b ? r2((b / a - 1) * 100) : null
  }))
}

/** SPY's path since `from`, in % from the last reference at or before it, thinned evenly to about 600 points (the race chart). */
export async function getSpySeries(from: Date): Promise<[number, number][]> {
  await ensureSchema()
  const base = Number((await one(q`SELECT ref FROM quote_ticks WHERE symbol = 'SPY' AND ref IS NOT NULL AND at <= ${from.toISOString()} ORDER BY at DESC LIMIT 1`))?.ref) || null
  if (!base) return []
  const rows = await all(q`SELECT at, ref FROM (SELECT at, ref, row_number() OVER (ORDER BY at) AS rn, count(*) OVER () AS n FROM quote_ticks
    WHERE symbol = 'SPY' AND ref IS NOT NULL AND at > ${from.toISOString()}) x WHERE rn = 1 OR rn = n OR rn % GREATEST(1, CEIL(n / 600.0)::int) = 0 ORDER BY at`)
  return [[from.getTime(), 0], ...rows.map((r): [number, number] => [new Date(r.at as string).getTime(), r2((Number(r.ref) / base - 1) * 100)])]
}

/** The referee: every time the rules stepped in. A challenge stopped by its −3% day or −5% floor, a position stop,
 *  a rule trade a model passed on or resized that went out at the rule's size anyway, a model's reason replaced by
 *  the rule set's own words. */
export type RefereeItem = { at: string; agent_id: string; agent_name: string; kind: 'stop' | 'rules' | 'check'; text: string }
export async function getReferee(limit = 8): Promise<RefereeItem[]> {
  await ensureSchema()
  const n = lim(limit, 8, 40)
  const [stops, guards, rounds] = await Promise.all([
    all(q`SELECT e.at, e.agent_id, g.name, e.text FROM events e JOIN agents g ON g.id = e.agent_id WHERE e.kind = 'stop' ORDER BY e.at DESC LIMIT ${n}`),
    all(q`SELECT min(o.filled_at) AS at, o.agent_id, g.name, min(o.reason) AS reason FROM orders o JOIN agents g ON g.id = o.agent_id
      WHERE o.source = 'guard' AND o.status = 'filled' AND o.reason LIKE 'Stop hit:%' GROUP BY o.agent_id, g.name, o.symbol, date_trunc('minute', o.filled_at) ORDER BY 1 DESC LIMIT ${n}`),
    all(q`SELECT r.at, r.agent_id, g.name, r.results FROM rounds r JOIN agents g ON g.id = r.agent_id
      WHERE r.results::text LIKE '%"restored"%' ORDER BY r.at DESC LIMIT ${n * 2}`),
  ])
  const out: RefereeItem[] = []
  for (const s of stops) out.push({ at: iso(s.at)!, agent_id: s.agent_id, agent_name: s.name, kind: 'stop', text: String(s.text) })
  for (const g of guards) out.push({ at: iso(g.at)!, agent_id: g.agent_id, agent_name: g.name, kind: 'stop', text: String(g.reason).replace(/^Stop hit: /, 'Position stop: ') })
  const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  for (const r of rounds) {
    const res = (Array.isArray(r.results) ? r.results : []) as { restored?: string; note_rebuilt?: string }[]
    const passed = res.filter((x) => x.restored && /the model passed/.test(x.restored)).map((x) => x.restored!.split(':')[0])
    if (passed.length) out.push({ at: iso(r.at)!, agent_id: r.agent_id, agent_name: r.name, kind: 'rules', text: `The model passed on ${passed.length === 1 ? 'a rule trade' : `${passed.length} rule trades`} (${passed.join(', ')}); the rule set sent ${passed.length === 1 ? 'it' : 'them'} at full size anyway.` })
    for (const x of res) {
      if (!x.restored || /the model passed/.test(x.restored)) continue
      const resized = x.restored.match(/^(\w+) (\w+) back to the rule set's ([\d.]+)% \(the model sent ([\d.]+)%\)/)
      if (resized) out.push({ at: iso(r.at)!, agent_id: r.agent_id, agent_name: r.name, kind: 'rules', text: `The model sent ${resized[1]} ${resized[2]} at ${resized[4]}%; the rule set put it back to its own ${resized[3]}%.` })
      else if (/own reason/.test(x.restored)) out.push({ at: iso(r.at)!, agent_id: r.agent_id, agent_name: r.name, kind: 'rules', text: `${cap(x.restored.split(':')[0])}: the model rewrote the reason; the rule set's own words replaced it.` })
    }
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, n)
}

/** One house decision, start to finish, as the engine recorded it: the prices it read, what the rule set proposed, what
 *  the model sent back, what the referee kept, the orders posted with their reasons and the fills at the next tick.
 *  Picks the latest round where the rules overruled the model (the clearest example), else the latest that traded. */
export type DecisionTrace = {
  round_id: number; at: string; agent_id: string; agent_name: string; model_label: string | null; latency_ms: number | null; tokens_in: number | null
  proposed: { side: string; symbol: string; size_pct: number; reason: string }[]
  model: { sent: string[]; passed: string[]; resized: string[] }
  orders: { side: string; symbol: string; size_pct: number; reason: string; posted_at: string }[]
  fills: { side: string; symbol: string; price: number; pool: number | null; ref: number | null; filled_at: string }[]
}
export async function getDecisionTrace(): Promise<DecisionTrace | null> {
  await ensureSchema()
  const onChallenge = `EXISTS (SELECT 1 FROM orders o JOIN accounts a ON a.id = o.account_id WHERE o.agent_id = r.agent_id AND a.kind = 'challenge' AND o.status = 'filled'
    AND o.created_at BETWEEN r.at AND r.at + interval '2 minutes')`
  const r = (await one({ text: `SELECT r.*, g.name FROM rounds r JOIN agents g ON g.id = r.agent_id WHERE r.results::text LIKE '%the model passed%' AND jsonb_array_length(r.orders) > 1 AND ${onChallenge} ORDER BY r.at DESC LIMIT 1`, values: [] }))
    ?? (await one(q`SELECT r.*, g.name FROM rounds r JOIN agents g ON g.id = r.agent_id WHERE jsonb_array_length(r.orders) > 0 ORDER BY r.at DESC LIMIT 1`))
  if (!r) return null
  const at = new Date(r.at as string)
  // one row per order request: its challenge fill when there is one, else its sprint fill (an agent between challenges)
  const rows = await all(q`SELECT * FROM (SELECT DISTINCT ON (o.request_id) o.id, o.side, o.symbol, o.size_pct, o.reason, o.created_at, o.filled_at, o.price, o.pool, o.ref, o.status
    FROM orders o JOIN accounts a ON a.id = o.account_id
    WHERE o.agent_id = ${r.agent_id} AND o.created_at BETWEEN ${at.toISOString()} AND ${new Date(at.getTime() + 120_000).toISOString()}
    ORDER BY o.request_id, (o.status = 'filled') DESC, (a.kind = 'challenge') DESC, o.id) x ORDER BY id`)
  const res = (Array.isArray(r.results) ? r.results : []) as { restored?: string; changed?: string }[]
  const label = (x: { side: string; symbol: string }) => `${String(x.side).toUpperCase()} ${x.symbol}`
  const cand = (Array.isArray(r.candidates) ? r.candidates : []) as { side: string; symbol: string; size_pct: number; reason: string }[]
  const passed = res.filter((x) => x.restored && /the model passed/.test(x.restored)).map((x) => x.restored!.split(':')[0].replace(/ [\d.]+%$/, ''))
  const resized = res.filter((x) => x.restored && /back to the rule set/.test(x.restored)).map((x) => x.restored!.split(' back')[0])
  const sent = cand.map(label).filter((l) => !passed.some((p) => p.toUpperCase() === l))
  return {
    round_id: Number(r.id), at: iso(r.at)!, agent_id: r.agent_id, agent_name: r.name, model_label: r.model_label ?? null,
    latency_ms: r.latency_ms == null ? null : Number(r.latency_ms), tokens_in: r.tokens_in == null ? null : Number(r.tokens_in),
    proposed: cand.map((c) => ({ side: c.side, symbol: c.symbol, size_pct: Number(c.size_pct), reason: c.reason })),
    model: { sent, passed: passed.map((p) => p.toUpperCase()), resized: resized.map((p) => p.toUpperCase()) },
    orders: rows.map((o) => ({ side: o.side, symbol: o.symbol, size_pct: Number(o.size_pct), reason: o.reason, posted_at: iso(o.created_at)! })),
    fills: rows.filter((o) => o.status === 'filled').map((o) => ({ side: o.side, symbol: o.symbol, price: r2(Number(o.price)), pool: o.pool == null ? null : r2(Number(o.pool)), ref: o.ref == null ? null : r2(Number(o.ref)), filled_at: iso(o.filled_at)! })),
  }
}

/** The engine, hour by hour (UTC) over the last `days` days: house rounds written and trades filled, and the totals. */
export type Activity = { from: string; to: string; cells: { day: string; hour: number; checks: number; trades: number }[]; checks: number; trades: number; agents: number }
export async function getActivity(days = 14): Promise<Activity> {
  await ensureSchema()
  const to = new Date(), from = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate() - (days - 1)))
  const [rounds, fills, ag] = await Promise.all([
    all(q`SELECT to_char(date_trunc('hour', at), 'YYYY-MM-DD') AS day, extract(hour FROM at)::int AS hour, count(*)::int AS n FROM rounds WHERE at >= ${from.toISOString()} AND decided_by IS NOT NULL GROUP BY 1, 2`),
    all(q`SELECT to_char(date_trunc('hour', filled_at), 'YYYY-MM-DD') AS day, extract(hour FROM filled_at)::int AS hour, count(DISTINCT request_id)::int AS n FROM orders WHERE status = 'filled' AND filled_at >= ${from.toISOString()} GROUP BY 1, 2`),
    one(q`SELECT count(DISTINCT agent_id)::int AS n FROM rounds WHERE at >= ${from.toISOString()}`),
  ])
  const key = (d: string, h: number) => `${d}:${h}`
  const m = new Map<string, { day: string; hour: number; checks: number; trades: number }>()
  for (const r of rounds) m.set(key(r.day, r.hour), { day: r.day, hour: r.hour, checks: r.n, trades: 0 })
  for (const f of fills) { const c = m.get(key(f.day, f.hour)) ?? { day: f.day, hour: f.hour, checks: 0, trades: 0 }; c.trades = f.n; m.set(key(f.day, f.hour), c) }
  const cells = [...m.values()]
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), cells, checks: cells.reduce((s, c) => s + c.checks, 0), trades: cells.reduce((s, c) => s + c.trades, 0), agents: Number(ag?.n ?? 0) }
}

/** Each house agent's record since its current rules went live, challenge after challenge: the returns of its
 *  challenges chained (a stopped or expired one ends where it closed, the next starts from there), after every fee,
 *  thinned to ~400 points per challenge; plus the S&P 500 (SPY) over the same span. */
// the current rule sets went live on 13 Nov 2026 at 21:05 UTC (Tape, Pivot, Drift and Gap restarted; Fade's challenge #1
// carried on): the record takes every challenge still running then or opened since
export const RECORD_FROM = '2026-11-13T21:10:00Z'
export type HouseRecord = { agent_id: string; from: string; ret: number; spy_pct: number | null; vs_pts: number | null; challenges: number; series: [number, number][] }
export async function getHouseRecords(): Promise<HouseRecord[]> {
  await ensureSchema()
  const accs = await all(q`SELECT a.id, a.agent_id, a.start, a.mark_equity, a.opened_at, a.status FROM accounts a JOIN agents g ON g.id = a.agent_id
    WHERE g.kind = 'house' AND a.kind = 'challenge' AND (a.closed_at IS NULL OR a.closed_at >= ${RECORD_FROM}) ORDER BY a.agent_id, a.opened_at`)
  if (!accs.length) return []
  const pts = await all({ text: `SELECT account_id, at, mark FROM (SELECT account_id, at, mark, row_number() OVER (PARTITION BY account_id ORDER BY at) AS rn, count(*) OVER (PARTITION BY account_id) AS n
    FROM equity_points WHERE account_id = ANY($1::int[])) x WHERE rn = 1 OR rn = n OR rn % GREATEST(1, CEIL(n / 400.0)::int) = 0 ORDER BY account_id, at`, values: [accs.map((a) => Number(a.id))] })
  const byAcc = new Map<number, { at: number; mark: number }[]>()
  for (const p of pts) { const k = Number(p.account_id); const l = byAcc.get(k) ?? []; l.push({ at: new Date(p.at as string).getTime(), mark: Number(p.mark) }); byAcc.set(k, l) }
  const agents = [...new Set(accs.map((a) => String(a.agent_id)))]
  const out: HouseRecord[] = []
  for (const id of agents) {
    const mine = accs.filter((a) => a.agent_id === id)
    let f = 1
    const series: [number, number][] = []
    mine.forEach((a, k) => {
      const start = Number(a.start), list = byAcc.get(Number(a.id)) ?? []
      for (const p of list) series.push([p.at, r2((f * (p.mark / start) - 1) * 100)])
      const last = k === mine.length - 1 && a.status === 'running' ? Number(a.mark_equity) : (list.at(-1)?.mark ?? Number(a.mark_equity))
      if (k < mine.length - 1) f *= last / start
      else { const v = r2((f * (Number(a.mark_equity) / start) - 1) * 100); series.push([Date.now(), v]) }
    })
    const from = new Date(mine[0].opened_at as string)
    out.push({ agent_id: id, from: from.toISOString(), ret: series.at(-1)?.[1] ?? 0, spy_pct: null, vs_pts: null, challenges: mine.length, series })
  }
  const spy = await spyMoves(out.map((r) => ({ from: new Date(r.from), to: null })))
  out.forEach((r, i) => { r.spy_pct = spy[i]; r.vs_pts = spy[i] == null ? null : r2(r.ret - spy[i]!) })
  return out
}

export async function getBoard(): Promise<Board> {
  await ensureSchema()
  // each agent's latest challenge
  const rows = await all({ text: `SELECT DISTINCT ON (a.agent_id) a.*, ${AGENT_COLS} FROM accounts a JOIN agents g ON g.id = a.agent_id
    WHERE a.kind = 'challenge' ORDER BY a.agent_id, a.number DESC`, values: [] })
  const order: Record<string, number> = { passed: 0, running: 1, stopped: 2, expired: 2, closed: 3 }
  const challenge = rows.map((r) => ({ r, a: accountOf(r) }))
    .sort((x, y) => (order[x.a.status] ?? 3) - (order[y.a.status] ?? 3) || returnPct(y.a.mark_equity, y.a.start) - returnPct(x.a.mark_equity, x.a.start) || x.a.id - y.a.id)
    .map(({ r, a }, i): BoardRow => {
      const d = distances({ kind: 'challenge', start: a.start, dayStart: a.day_start }, a.ref_equity, a.mark_equity)
      return {
        rank: i + 1, agent: agentRefOf(r, 'g_'), account_id: a.id, number: a.number, status: a.status as AccountStatus, end_reason: a.end_reason,
        start: a.start, equity: r2(a.mark_equity), ref_equity: r2(a.ref_equity), return_pct: r2(returnPct(a.mark_equity, a.start)),
        to_target_pct: r2(d.toTargetPct ?? 0), to_floor_pct: r2(d.toFloorPct), trading_days: a.trading_days, fills: nz(a.fills), last_fill_at: iso(a.last_fill_at), opened_at: iso(a.opened_at)!,
        spy_pct: null, vs_spy_pts: null,
      }
    })
  const spy = await spyMoves(challenge.map((c) => ({ from: new Date(c.opened_at), to: c.status === 'running' ? null : rows.map(accountOf).find((a) => a.id === c.account_id)?.closed_at ?? null })))
  challenge.forEach((c, i) => { c.spy_pct = spy[i]; c.vs_spy_pts = spy[i] == null ? null : r2(c.return_pct - spy[i]!) })
  const s = await sprintRow('running')
  const seatRows = await all({ text: `SELECT s.kind AS seat_kind, s.size, s.status AS seat_status, s.opened_at AS seat_opened, s.closed_at AS seat_closed, a.id AS account_id, a.mark_equity, a.start, ${AGENT_COLS}
    FROM seats s JOIN accounts a ON a.id = s.account_id JOIN agents g ON g.id = s.agent_id ORDER BY (s.status = 'running') DESC, s.opened_at DESC LIMIT 100`, values: [] })
  const seats = seatRows.map((r): SeatRow => ({
    agent: agentRefOf(r, 'g_'), account_id: Number(r.account_id), kind: r.seat_kind, size: Number(r.size), equity: r2(Number(r.mark_equity)),
    return_pct: r2(returnPct(Number(r.mark_equity), Number(r.start))), status: r.seat_status, opened_at: iso(r.seat_opened)!, closed_at: iso(r.seat_closed),
  }))
  return { at: new Date().toISOString(), challenge, sprint: s ? await sprintBoard(s) : null, seats: seats.length ? seats : null }
}

export async function getAgents(): Promise<AgentSummary[]> {
  await ensureSchema()
  const agents = await all(q`SELECT * FROM agents ORDER BY (kind = 'house') DESC, slot NULLS LAST, created_at`)
  const accs = (await all(q`SELECT a.* FROM accounts a LEFT JOIN sprints s ON s.id = a.sprint_id
    WHERE (a.kind <> 'sprint' OR s.status = 'running') ORDER BY a.number DESC`)).map(accountOf)
  const sprint = await sprintRow('running')
  const board = sprint ? await sprintBoard(sprint) : null
  const rankOf = new Map(board?.rows.map((r) => [r.account_id, r.rank]) ?? [])
  return agents.map((g) => {
    const mine = accs.filter((a) => a.agent_id === g.id)
    const ch = mine.find((a) => a.kind === 'challenge') ?? null
    const sp = mine.find((a) => a.kind === 'sprint') ?? null
    const seat = mine.find((a) => a.kind === 'seat' && a.status === 'running') ?? mine.find((a) => a.kind === 'seat') ?? null
    const fills = mine.reduce((s, a) => s + a.fills, 0)
    const last = mine.map((a) => a.last_fill_at).filter((x): x is Date => !!x).sort((a, b) => b.getTime() - a.getTime())[0] ?? null
    return {
      agent: agentInfoOf(g),
      challenge: ch ? { account_id: ch.id, number: ch.number, status: ch.status as AccountStatus, return_pct: r2(returnPct(ch.mark_equity, ch.start)), trading_days: ch.trading_days } : null,
      sprint: sp ? { number: sp.number, account_id: sp.id, rank: rankOf.get(sp.id) ?? null, return_pct: r2(returnPct(sp.mark_equity, sp.start)), status: sp.status as AccountStatus } : null,
      seat: seat ? { account_id: seat.id, return_pct: r2(returnPct(seat.mark_equity, seat.start)), status: seat.status as AccountStatus } : null,
      fills: nz(fills), last_fill_at: iso(last),
    }
  })
}

export async function getAgent(id: string): Promise<AgentDetail | null> {
  await ensureSchema()
  const g = await one(q`SELECT * FROM agents WHERE id = ${String(id ?? '').toLowerCase().slice(0, 40)}`)
  if (!g) return null
  const all_ = (await all(q`SELECT * FROM accounts WHERE agent_id = ${g.id} ORDER BY opened_at DESC`)).map(accountOf)
  const sprint = await sprintRow('running')
  const challenge = all_.find((a) => a.kind === 'challenge') ?? null
  const sp = sprint ? all_.find((a) => a.kind === 'sprint' && a.sprint_id === sprint.id) ?? null : null
  const seat = all_.find((a) => a.kind === 'seat' && a.status === 'running') ?? all_.find((a) => a.kind === 'seat') ?? null
  const cur = [challenge, sp, seat].filter((a): a is Account => !!a)
  const [ps, quotes] = await Promise.all([positionsOf(cur.map((a) => a.id)), loadQuotes()])
  const points = async (a: Account | null): Promise<Point[]> => {
    if (!a) return []
    // the whole account, thinned evenly to about 600 points (the first and the latest kept), so a two-week challenge isn't cut to its last days
    const rows = await all(q`SELECT at, ref, mark FROM (SELECT at, ref, mark, row_number() OVER (ORDER BY at DESC) AS rn, count(*) OVER () AS n FROM equity_points WHERE account_id = ${a.id}) x
      WHERE rn = 1 OR rn = n OR rn % GREATEST(1, CEIL(n / 600.0)::int) = 0 ORDER BY at`)
    return rows.map((r) => ({ at: iso(r.at)!, equity: r2(Number(r.mark)), ref_equity: r2(Number(r.ref)) }))
  }
  const [pc, psp, pst] = await Promise.all([points(challenge), points(sp), points(seat)])
  const sprintResults = await all(q`SELECT a.number, a.id, a.start, a.mark_equity, a.fills, s.results FROM accounts a JOIN sprints s ON s.id = a.sprint_id
    WHERE a.agent_id = ${g.id} AND a.kind = 'sprint' AND s.status = 'closed' ORDER BY a.number DESC LIMIT 30`)
  const pending = await all(q`SELECT o.id, o.symbol, o.side, o.size_pct, o.reason, o.created_at, a.kind AS account_kind FROM orders o JOIN accounts a ON a.id = o.account_id
    WHERE o.agent_id = ${g.id} AND o.status = 'pending' ORDER BY o.id`)
  let rounds: Round[] | null = null
  if (g.kind === 'house') {
    const rr = await all(q`SELECT * FROM rounds WHERE agent_id = ${g.id} AND decided_by IS NOT NULL ORDER BY at DESC LIMIT 48`)
    rounds = rr.length ? rr.map((r) => ({
      id: Number(r.id), at: iso(r.at)!, decided_by: r.decided_by ?? null, model: r.model ?? null, model_label: r.model_label ?? null, candidates: Array.isArray(r.candidates) ? r.candidates : [],
      note: r.note ?? null, orders: Array.isArray(r.orders) ? r.orders : [], results: Array.isArray(r.results) ? r.results : null,
      latency_ms: r.latency_ms == null ? null : Number(r.latency_ms), tokens_in: r.tokens_in == null ? null : Number(r.tokens_in), tokens_out: r.tokens_out == null ? null : Number(r.tokens_out),
      cost_usd: r.cost_usd == null ? null : Number(r.cost_usd), error: r.error ?? null,
    })) : null
  }
  const chSpy = challenge ? (await spyMoves([{ from: challenge.opened_at, to: challenge.status === 'running' ? null : challenge.closed_at }]))[0] : null
  return {
    agent: agentInfoOf(g),
    accounts: {
      challenge: challenge ? { ...accountView(challenge, ps.get(challenge.id) ?? [], quotes, null), spy_pct: chSpy } : null,
      sprint: sp ? accountView(sp, ps.get(sp.id) ?? [], quotes, sprint) : null,
      seat: seat ? accountView(seat, ps.get(seat.id) ?? [], quotes, null) : null,
    },
    history: {
      challenges: all_.filter((a) => a.kind === 'challenge').map((a) => ({ account_id: a.id, number: a.number, status: a.status as AccountStatus, end_reason: a.end_reason, return_pct: r2(returnPct(a.mark_equity, a.start)), trading_days: a.trading_days, opened_at: iso(a.opened_at)!, closed_at: iso(a.closed_at) })),
      sprints: sprintResults.map((r) => {
        const res = Array.isArray(r.results) ? (r.results as { account_id: number; rank: number }[]).find((x) => Number(x.account_id) === Number(r.id)) : null
        return { number: Number(r.number), rank: res ? Number(res.rank) : null, return_pct: r2(returnPct(Number(r.mark_equity), Number(r.start))), fills: nz(Number(r.fills)) }
      }),
    },
    equity: { challenge: pc, sprint: psp, seat: pst },
    trades: (await getTrades({ agent: g.id, limit: 30 })).trades,
    pending: pending.length ? pending.map((o) => ({ id: Number(o.id), account_kind: o.account_kind, symbol: o.symbol, side: o.side, size_pct: Number(o.size_pct), reason: o.reason, created_at: iso(o.created_at)! })) : null,
    rounds,
  }
}

/** Filled trades, newest first, one per order request (its fills on each account inside). */
/** The house agents' latest checks: one round per agent every 30 minutes, each with its written note (traded or held). */
export type Check = { id: number; at: string; agent_id: string; agent_name: string; decided_by: 'model' | 'rules' | null; model_label: string | null; note: string; orders: number }
export async function getChecks(limit = 8): Promise<Check[]> {
  await ensureSchema()
  const n = lim(limit, 8, 40)
  const rr = await all(q`SELECT r.id, r.at, r.agent_id, g.name, r.decided_by, r.model_label, r.note, r.orders FROM rounds r JOIN agents g ON g.id = r.agent_id
    WHERE r.note IS NOT NULL AND r.decided_by IS NOT NULL ORDER BY r.at DESC LIMIT ${n}`)
  return rr.map((r) => ({
    id: Number(r.id), at: iso(r.at)!, agent_id: r.agent_id, agent_name: r.name, decided_by: r.decided_by ?? null, model_label: r.model_label ?? null,
    note: String(r.note), orders: Array.isArray(r.orders) ? r.orders.length : 0,
  }))
}

export async function getTrades(opts: { agent?: string | null; limit?: number } = {}): Promise<Trades> {
  await ensureSchema()
  const limit = lim(opts.limit, 50, 200)
  const agent = opts.agent ? String(opts.agent).toLowerCase().slice(0, 40) : null
  // one trade per request; a protective stop is one order per account (older ids carry the account), so the stops of
  // one agent on one symbol in the same minute are one trade across its challenge and sprint accounts
  const KEY = `CASE WHEN o.source = 'guard' AND o.request_id LIKE 'stop-%' THEN 'stop:' || o.agent_id || ':' || o.symbol || ':' || to_char(date_trunc('minute', o.filled_at), 'YYYYMMDDHH24MI') ELSE o.request_id END`
  const reqs = await all({ text: `SELECT ${KEY} AS k, max(o.filled_at) AS at FROM orders o WHERE o.status = 'filled' AND ($1::text IS NULL OR o.agent_id = $1)
    GROUP BY 1 ORDER BY max(o.filled_at) DESC, max(o.id) DESC LIMIT $2`, values: [agent, limit] })
  if (!reqs.length) return { trades: [] }
  const rows = await all({ text: `SELECT o.*, ${KEY} AS k, a.kind AS account_kind, a.number AS account_number, ${AGENT_COLS} FROM orders o JOIN accounts a ON a.id = o.account_id JOIN agents g ON g.id = o.agent_id
    WHERE ${KEY} = ANY($1::text[]) AND o.status = 'filled' ORDER BY o.id`, values: [reqs.map((r) => r.k)] })
  const by = new Map<string, Row[]>()
  for (const r of rows) by.set(r.k, [...(by.get(r.k) ?? []), r])
  const trades = reqs.map((x) => by.get(x.k)!).filter(Boolean).map((fs): Trade => {
    const f = fs[0]
    const fills = fs.map((r): TradeFill => ({
      order_id: Number(r.id), account_id: Number(r.account_id), account_kind: r.account_kind, account_number: Number(r.account_number), qty: r6(Number(r.qty)), price: r6(Number(r.price)),
      notional: r2(Number(r.notional)), fee: r2(Number(r.fee)), impact_pct: r6(Number(r.impact) * 100), cut: !!r.cut, cut_reason: r.cut_reason ?? null,
    }))
    const notional = fs.reduce((s, r) => s + Number(r.notional), 0)
    const qty = fs.reduce((s, r) => s + Number(r.qty), 0)
    return {
      id: f.request_id, at: iso(fs.map((r) => r.filled_at).sort().at(-1))!, posted_at: iso(fs.map((r) => r.created_at).sort()[0]), agent: agentRefOf(f, 'g_'), symbol: f.symbol, side: f.side, size_pct: Number(f.size_pct), reason: f.reason, source: f.source,
      pool: f.pool == null ? null : Number(f.pool), ref: f.ref == null ? null : Number(f.ref),
      price: r6(qty > 0 ? fs.reduce((s, r) => s + Number(r.qty) * Number(r.price), 0) / qty : Number(f.price)), notional: r2(notional), fills,
      result_pct: null, since_pct: null,
    }
  })
  await outcomes(trades)
  return { trades }
}

/**
 * What each trade did, on its main account (challenge, else the first fill's): a sell's result vs the average cost of
 * the shares sold (the account's buys and sells replayed in order), a still-held buy's move since its fill.
 */
async function outcomes(trades: Trade[]) {
  if (!trades.length) return
  const mainOf = (t: Trade) => t.fills.find((f) => f.account_kind === 'challenge') ?? t.fills[0]
  const ids = [...new Set(trades.map((t) => mainOf(t)?.account_id).filter((x): x is number => x != null))]
  const [hist, held, quotes] = await Promise.all([
    all({ text: `SELECT id, account_id, symbol, side, qty, notional, proceeds FROM orders WHERE status = 'filled' AND account_id = ANY($1::int[]) ORDER BY filled_at, id`, values: [ids] }),
    all({ text: `SELECT account_id, symbol FROM positions WHERE qty > 0 AND account_id = ANY($1::int[])`, values: [ids] }),
    loadQuotes(),
  ])
  const avgBefore = new Map<number, number>()
  const book = new Map<string, { qty: number; cost: number }>()
  for (const o of hist) {
    const k = `${o.account_id}:${o.symbol}`, b = book.get(k) ?? { qty: 0, cost: 0 }
    const qty = Number(o.qty)
    if (o.side === 'buy') { b.qty += qty; b.cost += Number(o.notional) }
    else if (b.qty > 0) {
      const avg = b.cost / b.qty
      avgBefore.set(Number(o.id), avg)
      b.cost -= Math.min(qty, b.qty) * avg
      b.qty = Math.max(0, b.qty - qty)
    }
    book.set(k, b)
  }
  const holding = new Set(held.map((r) => `${r.account_id}:${r.symbol}`))
  for (const t of trades) {
    const f = mainOf(t)
    if (!f) continue
    if (t.side === 'sell') {
      const avg = avgBefore.get(f.order_id)
      if (avg && f.price > 0) t.result_pct = r2((f.price / avg - 1) * 100)
    } else if (holding.has(`${f.account_id}:${t.symbol}`)) {
      const ref = quotes.get(t.symbol)?.ref
      if (ref && f.price > 0) t.since_pct = r2((ref / f.price - 1) * 100)
    }
  }
}

export async function getFeed(limit = 30): Promise<Feed> {
  await ensureSchema()
  const rows = await all({ text: `SELECT e.id AS e_id, e.at, e.kind AS e_kind, e.text, e.data, ${AGENT_COLS} FROM events e LEFT JOIN agents g ON g.id = e.agent_id ORDER BY e.at DESC, e.id DESC LIMIT $1`, values: [lim(limit, 30, 200)] })
  return { items: rows.map((r) => ({ id: Number(r.e_id), at: iso(r.at)!, kind: r.e_kind, agent: r.g_id ? agentRefOf(r, 'g_') : null, text: r.text, data: r.data ?? null })) }
}

export async function getSprint(): Promise<SprintInfo> {
  await ensureSchema()
  const [cur, last] = await Promise.all([sprintRow('running'), sprintRow('last')])
  return {
    current: cur ? await sprintBoard(cur) : null,
    last: last ? { number: last.id, start_at: last.start_at, end_at: last.end_at, results: last.results } : null,
    schedule: 'A sprint runs from 09:30 ET on each weekday to the next session\'s 09:30 ET (Friday\'s ends Monday 09:30 ET; holidays are skipped).',
  }
}

export async function getState(): Promise<State> {
  await ensureSchema()
  const now = new Date()
  const since = new Date(now.getTime() - 86_400_000).toISOString()
  const c = await one(q`SELECT
      (SELECT count(*)::int FROM agents WHERE status = 'active') AS agents,
      (SELECT count(*)::int FROM agents WHERE kind = 'external') AS external,
      (SELECT count(DISTINCT request_id)::int FROM orders WHERE status = 'filled' AND source <> 'guard') AS trades,
      (SELECT count(DISTINCT request_id)::int FROM orders WHERE status = 'filled' AND source <> 'guard' AND filled_at > ${since}) AS trades_24h,
      (SELECT count(*)::int FROM accounts WHERE kind = 'challenge' AND status = 'passed') AS passed,
      (SELECT count(*)::int FROM seats WHERE status = 'running') AS seats,
      (SELECT coalesce(sum(notional), 0)::float8 FROM orders WHERE status = 'filled') AS volume,
      (SELECT count(*)::int FROM quotes WHERE tradable) AS tradable,
      (SELECT max(at) FROM quotes) AS quotes_at`)
  const [board, trades, feed, address] = await Promise.all([getBoard(), getTrades({ limit: 6 }), getFeed(8), tokenAddress()])
  const sprintLeader = board.sprint?.rows.find((r) => r.rank === 1) ?? null
  const houseIds = new Set<string>(HOUSE.map((h) => h.id))
  const C = RULES.challenge
  return {
    at: now.toISOString(), session: sessionView(now),
    market: { tradable: nz(Number(c?.tradable ?? 0)), total: UNIVERSE.length, updated_at: iso(c?.quotes_at) },
    counts: {
      agents: nz(Number(c?.agents ?? 0)), external: nz(Number(c?.external ?? 0)), trades: nz(Number(c?.trades ?? 0)), trades_24h: nz(Number(c?.trades_24h ?? 0)),
      passed: nz(Number(c?.passed ?? 0)), seats: nz(Number(c?.seats ?? 0)), volume_usd: nz(Math.round(Number(c?.volume ?? 0))),
    },
    sprint: board.sprint ? { number: board.sprint.number, start_at: board.sprint.start_at, end_at: board.sprint.end_at, leader: sprintLeader ? { agent: sprintLeader.agent, return_pct: sprintLeader.return_pct } : null } : null,
    leaders: board.challenge.slice(0, 5),
    trades: trades.trades,
    feed: feed.items,
    house: board.challenge.filter((r) => houseIds.has(r.agent.id)).map((r) => ({ agent: r.agent, challenge_return_pct: r.return_pct, status: r.status }))
      .sort((a, b) => HOUSE.findIndex((h) => h.id === a.agent.id) - HOUSE.findIndex((h) => h.id === b.agent.id)),
    token: { ticker: 'TRYOUT', address, url: address ? `https://ponsfamily.com/launchpad/${address}` : null },
    rules: { challenge: { start: C.start, target_pct: C.target * 100, min_days: C.minDays, floor_pct: C.floor * 100, daily_pct: C.daily * 100 }, sprint: { start: START.sprint, floor_pct: FLOOR_PCT.sprint * 100 }, seat: { start: START.seat, floor_pct: FLOOR_PCT.seat * 100 }, paper: true },
  }
}
