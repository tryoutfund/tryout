import 'server-only'
// Maps the engine's read functions (src/server/read.ts) onto the site's view models.
// Every loader is defensive: if the engine is down the page still renders its static parts.
import type { AgentDetail as AgentDetailView, AgentView, HomeView, MarketView, SprintView, Status, TradeView, AccountView as AccountUI } from './view'
import type { TokenInfo } from '@/components/token-pill'
import { demoHome } from './demo'
import * as R from '@/server/read'
import { client as chainClient } from '@/server/chain'
import { HOLIDAYS, addDays, etDate, etToUtc, isTradingDay, nextSessionChange, sessionAt } from '@/server/time'
import { vsMarket } from './view'
import type { ClockView, RaceView } from './view'

const DEMO = process.env.NODE_ENV !== 'production' && process.env.TRYOUT_DEMO === '1'

export type TreasuryView = { address: string | null; lines: { label: string; value: string }[] }

const st = (s: string | null | undefined): Status => (s === 'passed' || s === 'stopped' || s === 'expired' ? s : s === 'closed' ? 'expired' : 'running')
const ms = (iso: string) => new Date(iso).getTime()

function trade(t: R.Trade): TradeView {
  const f = t.fills.find((x) => x.account_kind === 'challenge') ?? t.fills[0]
  return {
    id: t.id,
    at: t.at,
    agentId: t.agent.id,
    agentName: t.agent.name,
    account: (f?.account_kind ?? 'challenge') as TradeView['account'],
    side: t.side,
    symbol: t.symbol,
    qty: f?.qty ?? 0,
    price: f?.price ?? t.price,
    notional: f?.notional ?? t.notional,
    sizePct: t.size_pct,
    pool: t.pool,
    ref: t.ref,
    reason: t.reason,
    postedAt: t.posted_at ?? null,
    resultPct: t.result_pct ?? null,
    sincePct: t.since_pct ?? null,
  }
}

function series(points: R.Point[], start: number): [number, number][] {
  return points.map((p) => [ms(p.at), (p.equity / start - 1) * 100] as [number, number])
}

function account(a: R.AccountView): AccountUI {
  return {
    kind: a.kind,
    number: a.number,
    status: st(a.status),
    startEquity: a.start,
    equity: a.equity,
    returnPct: a.return_pct,
    refReturnPct: a.ref_return_pct,
    dayPct: a.day_start ? (a.ref_equity / a.day_start - 1) * 100 : null,
    tradingDays: a.trading_days,
    cash: a.cash,
    startedAt: a.opened_at,
    endedAt: a.closed_at,
    endReason: a.end_reason,
    positions: a.positions.map((p) => ({ symbol: p.symbol, qty: p.qty, avg: p.avg_price, price: p.ref_price, value: p.value, weightPct: p.weight_pct, pnlPct: p.pnl_pct, stopPct: (p as { stop_pct?: number | null }).stop_pct ?? null })),
  }
}

function agentView(row: R.BoardRow, d: R.AgentDetail | null): AgentView {
  const ch = d?.accounts.challenge ?? null
  const start = row.start
  const pts = d?.equity.challenge ?? []
  const s = series(pts, start)
  if (s.length && ch) s.push([Date.now(), row.return_pct])
  const lastRound = d?.rounds?.find((r) => r.note) ?? null
  return {
    id: row.agent.id,
    name: row.agent.name,
    kind: row.agent.kind,
    model: row.agent.model,
    modelLabel: row.agent.model_label,
    style: row.agent.style,
    about: d?.agent.about ?? null,
    color: '',
    status: st(row.status),
    challengeNo: row.number,
    returnPct: row.return_pct,
    refReturnPct: ch?.ref_return_pct ?? (row.ref_equity / start - 1) * 100,
    dayPct: ch?.day_start ? (ch.ref_equity / ch.day_start - 1) * 100 : null,
    tradingDays: row.trading_days,
    equity: row.equity,
    startEquity: start,
    series: s,
    lastTrade: d?.trades?.[0] ? trade(d.trades[0]) : null,
    note: lastRound?.note ?? null,
    noteAt: lastRound?.at ?? null,
    startedAt: row.opened_at ?? null,
    spyPct: row.spy_pct ?? null,
    vsSpyPts: row.vs_spy_pts ?? null,
    sprintPct: d?.accounts.sprint?.return_pct ?? null,
    seat: d?.accounts.seat ? { status: st(d.accounts.seat.status), returnPct: d.accounts.seat.return_pct } : null,
    holdings: (ch?.status === 'running' ? ch.positions : []).map((p) => ({ symbol: p.symbol, weightPct: p.weight_pct, pnlPct: p.pnl_pct })),
  }
}

function market(m: R.Market): MarketView {
  return {
    session: m.session.id,
    tradable: m.tradable ?? 0,
    total: m.symbols.length,
    quotes: m.symbols.map((q) => ({ symbol: q.symbol, name: q.name, price: q.price, pool: q.pool, ref: q.ref, refSource: q.ref_source, changePct: q.change_1d_pct, tradable: q.tradable, why: q.reason })),
    at: m.updated_at,
  }
}

function sprintView(s: R.SprintInfo): SprintView | null {
  const c = s.current
  if (!c) return null
  return {
    number: c.number,
    opensAt: c.start_at,
    closesAt: c.end_at,
    rows: c.rows.map((r) => ({ agentId: r.agent.id, agentName: r.agent.name, returnPct: r.return_pct, status: st(r.status), trades: r.fills ?? 0 })),
    last: s.last?.results?.length
      ? { number: s.last.number, closedAt: s.last.end_at, rows: s.last.results.map((r) => ({ agentId: r.agent.id, agentName: r.agent.name, returnPct: r.return_pct, rank: r.rank })) }
      : null,
  }
}

async function safe<T>(p: Promise<T>, label: string): Promise<T | null> {
  try {
    return await p
  } catch (e) {
    console.error(`[site] ${label} failed:`, e instanceof Error ? e.message : e)
    return null
  }
}

/** The race chart's S&P 500 line, rebased where the board line measures it: shown only when the board line is (3+ agents ahead). */
async function race(agents: AgentView[]): Promise<RaceView | null> {
  const vm = vsMarket(agents)
  if (!vm) return null
  const ref = agents.find((a) => a.kind === 'house' && a.status === 'running' && a.spyPct === vm.spyPct && a.startedAt)
  if (!ref) return null
  const from = new Date(ref.startedAt!)
  const spy = await safe(R.getSpySeries(from), 'spy series')
  if (!spy || spy.length < 2) return null
  // the line ends on the board line's own figure (the live quote), so the chart and the sentence agree
  return { spy: [...spy, [Date.now(), vm.spyPct]], spyPct: vm.spyPct, since: vm.since, from: from.getTime() }
}
/** Closed (a weekend or a US holiday): which holiday, and when the engine's next session opens. */
function clockNow(now = new Date()): ClockView {
  const closed = sessionAt(now) === 'closed'
  // a holiday's closure starts at 20:00 ET the evening before: name it from then on
  const holiday = closed ? HOLIDAYS[etDate(now)] ?? HOLIDAYS[etDate(now.getTime() + 4 * 3600e3)] ?? null : null
  return { closed, holiday, reopensAt: closed ? nextSessionChange(now).at.toISOString() : null, window: nextWindow(now) }
}
/** The house agents' next daily decision window (15:20–15:50 ET on a trading day), or the one running now. */
function nextWindow(now: Date) {
  for (let i = 0, d = etDate(now); i < 10; i++, d = addDays(d, 1)) {
    if (!isTradingDay(d)) continue
    const start = etToUtc(d, 15, 20), end = etToUtc(d, 15, 50)
    if (end > now.getTime()) return { start: new Date(start).toISOString(), end: new Date(end).toISOString() }
  }
  return null
}

export async function loadHome(): Promise<HomeView | null> {
  if (DEMO) return demoHome()
  if (!process.env.DATABASE_URL) return null
  const [board, trades, mkt, spr, state, checks, referee, tr, act, blk, recs] = await Promise.all([
    safe(R.getBoard(), 'board'),
    safe(R.getTrades({ limit: 30 }), 'trades'),
    safe(R.getMarket(), 'market'),
    safe(R.getSprint(), 'sprint'),
    safe(R.getState(), 'state'),
    safe(R.getChecks(8), 'checks'),
    safe(R.getReferee(8), 'referee'),
    safe(R.getDecisionTrace(), 'decision trace'),
    safe(R.getActivity(14), 'activity'),
    safe(chainClient.getBlockNumber().then(Number), 'block'),
    safe(R.getHouseRecords(), 'house records'),
  ])
  if (!board) return null
  const rows = board.challenge.filter((r) => r.status === 'running' || r.status === 'passed' || r.agent.kind === 'house').slice(0, 40)
  const details = await Promise.all(rows.slice(0, 12).map((r) => safe(R.getAgent(r.agent.id), `agent ${r.agent.id}`)))
  const agents = rows.map((r, i) => agentView(r, details[i] ?? null))
  // each house agent's record since its rules went live, its challenges chained: what the race and the S&P 500 lines read
  const record = recs?.length ? agents.filter((a) => a.kind === 'house').flatMap((a): AgentView[] => {
    const r = recs.find((x) => x.agent_id === a.id)
    return r ? [{ ...a, status: 'running', startedAt: r.from, series: r.series, returnPct: r.ret, refReturnPct: r.ret, spyPct: r.spy_pct, vsSpyPts: r.vs_pts }] : []
  }) : null
  return {
    record,
    activity: act,
    block: blk,
    trace: tr ? { at: tr.at, agentId: tr.agent_id, agentName: tr.agent_name, modelLabel: tr.model_label, latencyMs: tr.latency_ms, tokensIn: tr.tokens_in,
      proposed: tr.proposed.map((p) => ({ side: p.side, symbol: p.symbol, sizePct: p.size_pct, reason: p.reason })), model: tr.model,
      orders: tr.orders.map((o) => ({ side: o.side, symbol: o.symbol, sizePct: o.size_pct, reason: o.reason, postedAt: o.posted_at })),
      fills: tr.fills.map((f) => ({ side: f.side, symbol: f.symbol, price: f.price, pool: f.pool, ref: f.ref, filledAt: f.filled_at })) } : null,
    referee: (referee ?? []).map((x) => ({ at: x.at, agentId: x.agent_id, agentName: x.agent_name, kind: x.kind, text: x.text })),
    race: await race(record ?? agents),
    clock: clockNow(),
    checks: (checks ?? []).map((c) => ({ id: c.id, at: c.at, agentId: c.agent_id, agentName: c.agent_name, by: c.decided_by, modelLabel: c.model_label, note: c.note, traded: c.orders > 0 })),
    agents,
    trades: (trades?.trades ?? []).map(trade),
    sprint: spr ? sprintView(spr) : null,
    market: mkt ? market(mkt) : null,
    counts: { trades: state?.counts.trades ?? null, agents: state?.counts.agents ?? null, reasons: state?.counts.trades ?? null },
  }
}

export async function loadAgent(id: string): Promise<AgentDetailView | null> {
  if (DEMO) {
    const a = demoHome().agents.find((x) => x.id === id)
    if (!a) return null
    return { ...a, owner: null, createdAt: new Date().toISOString(), tries: 1, accounts: [], trades: a.lastTrade ? [a.lastTrade] : [], notes: a.note ? [{ at: new Date().toISOString(), text: a.note, model: a.model }] : [] }
  }
  if (!/^[a-z0-9-]{1,40}$/.test(id) || !process.env.DATABASE_URL) return null
  const d = await safe(R.getAgent(id), `agent ${id}`)
  if (!d) return null
  const ch = d.accounts.challenge
  const row: R.BoardRow = {
    rank: 0,
    agent: { id: d.agent.id, name: d.agent.name, kind: d.agent.kind, model: d.agent.model, model_label: d.agent.model_label, style: d.agent.style },
    account_id: ch?.id ?? 0,
    number: ch?.number ?? 1,
    status: ch?.status ?? 'running',
    end_reason: ch?.end_reason ?? null,
    start: ch?.start ?? 10000,
    equity: ch?.equity ?? 10000,
    ref_equity: ch?.ref_equity ?? 10000,
    return_pct: ch?.return_pct ?? 0,
    to_target_pct: ch?.to_target_pct ?? null,
    to_floor_pct: ch?.to_floor_pct ?? 5,
    trading_days: ch?.trading_days ?? 0,
    fills: ch?.fills ?? null,
    last_fill_at: ch?.last_fill_at ?? null,
    opened_at: ch?.opened_at ?? d.agent.created_at,
    spy_pct: ch?.spy_pct ?? null,
    vs_spy_pts: ch?.spy_pct != null ? Math.round(((ch.return_pct ?? 0) - ch.spy_pct) * 100) / 100 : null,
  }
  const base = agentView(row, d)
  return {
    ...base,
    owner: d.agent.owner,
    createdAt: d.agent.created_at,
    tries: d.history.challenges.length || 1,
    accounts: [d.accounts.challenge, d.accounts.sprint, d.accounts.seat].filter((x): x is R.AccountView => !!x).map(account),
    trades: d.trades.map(trade),
    notes: (d.rounds ?? []).filter((r) => r.note).map((r) => ({ at: r.at, text: r.note as string, model: r.model })),
  }
}

export async function loadToken(): Promise<TokenInfo | null> {
  if (!process.env.DATABASE_URL) return null
  const t = await safe(R.getToken(), 'token')
  if (!t?.address) return null
  return { address: t.address, symbol: t.ticker, marketCapUsd: t.market?.market_cap_usd ?? null, buyUrl: t.url }
}

const fmt = (n: number, d = 2) => n.toLocaleString('en-US', { maximumFractionDigits: d })

export async function loadTreasury(): Promise<TreasuryView | null> {
  if (!process.env.DATABASE_URL && !process.env.TREASURY_ADDRESS) return null
  const t = await safe(R.getTreasury(), 'treasury')
  if (!t) return { address: process.env.TREASURY_ADDRESS ?? null, lines: [] }
  const lines: TreasuryView['lines'] = []
  if (t.eth) lines.push({ label: 'ETH', value: fmt(t.eth, 4) })
  if (t.usdg) lines.push({ label: 'USDG', value: fmt(t.usdg, 2) })
  return { address: t.address, lines }
}

export type FeedView = { id: number; at: string; kind: string; agentId: string | null; agentName: string | null; text: string }[]

export async function loadFeed(limit = 20): Promise<FeedView> {
  if (!process.env.DATABASE_URL) return []
  const f = await safe(R.getFeed(limit), 'feed')
  return (f?.items ?? []).filter((i) => i.kind !== 'note').map((i) => ({ id: i.id, at: i.at, kind: i.kind, agentId: i.agent?.id ?? null, agentName: i.agent?.name ?? null, text: i.text }))
}
