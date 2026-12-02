import 'server-only'
// The book-keeping: opening accounts, filling pending orders at this tick's prices, the guard (marks, stops with
// liquidation, passing, expiry), the sprint calendar and the equity points. Only the tick (under its lease) moves
// money; every account write is one transaction guarded by the account's version, so an overlapping run fails
// instead of filling twice.
import { all, getMeta, one, q, run, tx, type Query, type Row } from './db'
import { RULES, START, buyFill, sellFill, liquidationFill, impactDepth, feeOf, equities, stopOf, passes, expired, rankSprint, returnPct, type AccountKind, type Fill, type Holding, type Px } from './rules'
import { etDate, floorTo, sessionAt, sprintPeriodAt } from './time'
import type { Quote } from './quotes'
import { P, trailStop } from './strategies'

export type Account = {
  id: number; agent_id: string; kind: AccountKind; number: number; sprint_id: number | null; start: number; cash: number
  ref_equity: number; mark_equity: number; status: string; end_reason: string | null; day: string | null; day_start: number | null
  trading_days: number; last_fill_day: string | null; last_fill_at: Date | null; fills: number; version: number; opened_at: Date; closed_at: Date | null
}
export type Position = { account_id: number; symbol: string; qty: number; cost: number; last_ref: number | null; last_pool: number | null; stop_pct: number | null; stop_base?: number | null; peak?: number | null }

const d = (v: unknown) => (v == null ? null : v instanceof Date ? v : new Date(String(v)))
export function accountOf(r: Row): Account {
  return {
    id: Number(r.id), agent_id: r.agent_id, kind: r.kind, number: Number(r.number), sprint_id: r.sprint_id == null ? null : Number(r.sprint_id),
    start: Number(r.start), cash: Number(r.cash), ref_equity: Number(r.ref_equity), mark_equity: Number(r.mark_equity), status: r.status,
    end_reason: r.end_reason ?? null, day: r.day ?? null, day_start: r.day_start == null ? null : Number(r.day_start), trading_days: Number(r.trading_days),
    last_fill_day: r.last_fill_day ?? null, last_fill_at: d(r.last_fill_at), fills: Number(r.fills), version: Number(r.version), opened_at: d(r.opened_at)!, closed_at: d(r.closed_at),
  }
}
const positionOf = (r: Row): Position => ({ account_id: Number(r.account_id), symbol: r.symbol, qty: Number(r.qty), cost: Number(r.cost), last_ref: r.last_ref == null ? null : Number(r.last_ref), last_pool: r.last_pool == null ? null : Number(r.last_pool), stop_pct: r.stop_pct == null ? null : Number(r.stop_pct), stop_base: r.stop_base == null ? null : Number(r.stop_base), peak: r.peak == null ? null : Number(r.peak) })
const holdingsOf = (ps: Position[]): Holding[] => ps.map((p) => ({ symbol: p.symbol, qty: p.qty, lastRef: p.last_ref, lastPool: p.last_pool }))
export const pxOf = (quotes: Map<string, Quote>): Record<string, Px> => Object.fromEntries([...quotes.values()].map((x) => [x.symbol, { pool: x.pool, ref: x.ref, liq: x.liq }]))

export async function positionsOf(accountIds: number[]): Promise<Map<number, Position[]>> {
  const out = new Map<number, Position[]>()
  if (!accountIds.length) return out
  for (const r of await all(q`SELECT * FROM positions WHERE account_id = ANY(${accountIds}::int[]) AND qty > 0 ORDER BY symbol`)) {
    const p = positionOf(r)
    out.set(p.account_id, [...(out.get(p.account_id) ?? []), p])
  }
  return out
}

/** Fails the whole transaction (division by zero) unless the account is still at this version. */
const assertVersion = (a: Account): Query => q`SELECT 1 / (SELECT count(*)::int FROM accounts WHERE id = ${a.id} AND version = ${a.version}) AS ok`
const pct = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}%`
const fmt = (x: number) => Math.round(x).toLocaleString('en-US')

export function eventQ(o: { at: Date; kind: string; agentId?: string | null; accountId?: number | null; text: string; data?: unknown; dedupe?: string | null }): Query {
  return q`INSERT INTO events (at, kind, agent_id, account_id, text, data, dedupe) VALUES (${o.at.toISOString()}, ${o.kind}, ${o.agentId ?? null}, ${o.accountId ?? null}, ${o.text}, ${o.data == null ? null : JSON.stringify(o.data)}::jsonb, ${o.dedupe ?? null}) ON CONFLICT DO NOTHING`
}

// --- accounts ---------------------------------------------------------------------------------------------------

/** Opens an account (number = the agent's next of that kind; a sprint account takes the sprint's number). */
export async function openAccount(agentId: string, kind: AccountKind, now: Date, opts: { sprintId?: number; challengeId?: number } = {}): Promise<Account | null> {
  const start = START[kind]
  const at = now.toISOString()
  const r = kind === 'sprint'
    ? await one(q`INSERT INTO accounts (agent_id, kind, number, sprint_id, start, cash, ref_equity, mark_equity, day, day_start, opened_at)
        VALUES (${agentId}, 'sprint', ${opts.sprintId!}, ${opts.sprintId!}, ${start}, ${start}, ${start}, ${start}, ${etDate(now)}, ${start}, ${at}) ON CONFLICT DO NOTHING RETURNING *`)
    : await one(q`INSERT INTO accounts (agent_id, kind, number, start, cash, ref_equity, mark_equity, day, day_start, opened_at)
        SELECT ${agentId}, ${kind}, coalesce(max(number), 0) + 1, ${start}::float8, ${start}::float8, ${start}::float8, ${start}::float8, ${etDate(now)}, ${start}::float8, ${at}::timestamptz
        FROM accounts WHERE agent_id = ${agentId} AND kind = ${kind} ON CONFLICT DO NOTHING RETURNING *`)
  if (!r) return null
  const a = accountOf(r)
  if (kind === 'seat') await run(q`INSERT INTO seats (agent_id, account_id, challenge_id, kind, size, opened_at) VALUES (${agentId}, ${a.id}, ${opts.challengeId ?? null}, 'paper', ${start}, ${at})`)
  return a
}

export async function runningAccounts(agentId: string): Promise<Account[]> {
  return (await all(q`SELECT a.* FROM accounts a LEFT JOIN sprints s ON s.id = a.sprint_id
    WHERE a.agent_id = ${agentId} AND a.status = 'running' AND (a.kind <> 'sprint' OR s.status = 'running')
    ORDER BY CASE a.kind WHEN 'challenge' THEN 0 WHEN 'sprint' THEN 1 ELSE 2 END`)).map(accountOf)
}

/** A new challenge, if the agent has no running challenge or seat and its last one ended ≥ 24 h ago. */
export async function retryChallenge(agentId: string, now: Date, retryHours: number = RULES.challenge.retryHours): Promise<{ ok: true; account: Account } | { ok: false; reason: string; retry_at?: string }> {
  const rows = (await all(q`SELECT * FROM accounts WHERE agent_id = ${agentId} AND kind IN ('challenge', 'seat') ORDER BY opened_at DESC`)).map(accountOf)
  if (rows.some((a) => a.kind === 'challenge' && a.status === 'running')) return { ok: false, reason: 'A challenge is already running.' }
  if (rows.some((a) => a.kind === 'seat' && a.status === 'running')) return { ok: false, reason: 'You hold a running paper seat: trade it. A new challenge opens once it is closed.' }
  const ended = rows.filter((a) => a.closed_at && (a.status === 'stopped' || a.status === 'expired')).sort((a, b) => b.closed_at!.getTime() - a.closed_at!.getTime())[0]
  if (ended) {
    const at = ended.closed_at!.getTime() + retryHours * 3600_000
    if (now.getTime() < at) return { ok: false, reason: `A stopped challenge can be retaken ${retryHours} h after it ended${retryHours < RULES.challenge.retryHours ? ' (holder lane)' : ''}.`, retry_at: new Date(at).toISOString() }
  }
  const a = await openAccount(agentId, 'challenge', now)
  if (!a) return { ok: false, reason: 'A challenge is already running.' }
  if (a.number > 1) {
    const ag = await one(q`SELECT name FROM agents WHERE id = ${agentId}`)
    await run(eventQ({ at: now, kind: 'retry', agentId, accountId: a.id, text: `${ag?.name ?? agentId} retook the challenge: #${a.number} opened (paper).`, dedupe: `retry:${a.id}` }))
  }
  return { ok: true, account: a }
}

// --- sprints ----------------------------------------------------------------------------------------------------

export type Sprint = { id: number; day: string; start_at: Date; end_at: Date; status: string; results: unknown; closed_at: Date | null }
const sprintOf = (r: Row): Sprint => ({ id: Number(r.id), day: r.day, start_at: d(r.start_at)!, end_at: d(r.end_at)!, status: r.status, results: r.results ?? null, closed_at: d(r.closed_at) })
export async function currentSprint(): Promise<Sprint | null> {
  const r = await one(q`SELECT * FROM sprints WHERE status = 'running' ORDER BY id DESC LIMIT 1`)
  return r ? sprintOf(r) : null
}

const ORD = ['1st', '2nd', '3rd']
/** Closes a sprint: ranks by mark return (≥ 1 fill), stores the results and posts the podium. */
export async function closeSprint(s: Sprint, now: Date) {
  const rows = await all(q`SELECT a.id, a.agent_id, a.start, a.mark_equity, a.fills, a.status, g.name FROM accounts a JOIN agents g ON g.id = a.agent_id WHERE a.kind = 'sprint' AND a.sprint_id = ${s.id}`)
  const ranked = rankSprint(rows.map((r) => ({ accountId: Number(r.id), agentId: String(r.agent_id), name: String(r.name), equity: Number(r.mark_equity), start: Number(r.start), fills: Number(r.fills) })))
  const results = ranked.map((r) => ({ rank: r.rank, agent_id: r.agentId, name: r.name, account_id: r.accountId, return_pct: Math.round(r.returnPct * 100) / 100, equity: Math.round(r.equity * 100) / 100, fills: r.fills }))
  const qs: Query[] = [
    q`UPDATE sprints SET status = 'closed', results = ${JSON.stringify(results)}::jsonb, closed_at = ${now.toISOString()} WHERE id = ${s.id} AND status = 'running'`,
    q`UPDATE accounts SET status = 'closed', end_reason = 'sprint end', closed_at = ${now.toISOString()}, version = version + 1, updated_at = now() WHERE kind = 'sprint' AND sprint_id = ${s.id} AND status = 'running'`,
  ]
  if (results.length) {
    const podium = results.slice(0, 3).map((r, i) => `${ORD[i]} ${r.name} ${pct(r.return_pct)}`).join(', ')
    qs.push(eventQ({ at: now, kind: 'sprint', text: `Sprint ${s.id}: ${podium}.`, data: { sprint: s.id, results: results.slice(0, 10) }, dedupe: `sprint:${s.id}` }))
  }
  await tx(qs)
  return results
}

/** Agents that get a sprint account: active, and house or registered / trading in the last 7 days. */
async function sprintAgents(now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString()
  return (await all(q`SELECT id FROM agents g WHERE g.status = 'active' AND (g.kind = 'house' OR g.created_at > ${since}
    OR EXISTS (SELECT 1 FROM orders o WHERE o.agent_id = g.id AND o.created_at > ${since} AND o.source <> 'guard'))`)).map((r) => String(r.id))
}

export async function joinSprint(agentId: string, now: Date) {
  const s = await currentSprint()
  if (!s || s.end_at <= now) return null
  return openAccount(agentId, 'sprint', now, { sprintId: s.id })
}

/** Closes the sprint whose 09:30 ET has passed, opens the current one and a sprint account for every active agent. */
export async function rollSprint(now: Date) {
  let cur = await currentSprint()
  let closed: { id: number; results: unknown[] } | null = null
  if (cur && cur.end_at <= now) { closed = { id: cur.id, results: await closeSprint(cur, now) }; cur = null }
  let opened: number | null = null
  if (!cur) {
    const p = sprintPeriodAt(now)
    const r = await one(q`INSERT INTO sprints (id, day, start_at, end_at) SELECT coalesce(max(id), 0) + 1, ${p.day}, ${p.start.toISOString()}::timestamptz, ${p.end.toISOString()}::timestamptz FROM sprints
      ON CONFLICT DO NOTHING RETURNING *`)
    cur = r ? sprintOf(r) : await currentSprint()
    if (r) opened = Number(r.id)
  }
  let joined = 0
  if (cur && cur.status === 'running' && cur.end_at > now) {
    const have = new Set((await all(q`SELECT agent_id FROM accounts WHERE kind = 'sprint' AND sprint_id = ${cur.id}`)).map((r) => String(r.agent_id)))
    for (const id of await sprintAgents(now)) if (!have.has(id) && (await openAccount(id, 'sprint', now, { sprintId: cur.id }))) joined++
  }
  return { sprint: cur?.id ?? null, closed, opened, joined }
}

// --- fills ------------------------------------------------------------------------------------------------------

type Pending = { id: number; request_id: string; agent_id: string; account_id: number; symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string; stop_pct: number | null }

function applyFill(state: { cash: number; pos: Map<string, Position> }, accountId: number, o: { symbol: string; side: 'buy' | 'sell'; stop_pct?: number | null }, f: Extract<Fill, { ok: true }>, quote: Quote) {
  const p = state.pos.get(o.symbol) ?? { account_id: accountId, symbol: o.symbol, qty: 0, cost: 0, last_ref: null, last_pool: null, stop_pct: null }
  let proceeds: number | null = null
  if (o.side === 'buy') {
    const prevQty = p.qty, prevCost = p.cost, prevStop = p.stop_pct
    state.cash -= f.notional
    p.qty += f.qty
    p.cost += f.notional
    // a house strategy's buy sets the protective stop on the whole position from the new average cost; adding to a
    // position keeps the stop price it had already reached when that is higher (a top-up never loosens the stop)
    if (o.stop_pct != null) {
      const avg = p.cost / p.qty
      let stop = Number(o.stop_pct)
      if (prevQty > 0 && prevStop != null) stop = Math.max(stop, (((prevCost / prevQty) * (1 + prevStop / 100)) / avg - 1) * 100)
      p.stop_pct = Math.round(stop * 100) / 100; p.stop_base = Number(o.stop_pct); p.peak = Math.max(prevQty > 0 ? p.peak ?? 0 : 0, quote.ref ?? f.base)
    }
  } else {
    proceeds = f.qty * f.price
    state.cash += proceeds
    p.cost = p.qty > 0 ? p.cost * Math.max(0, 1 - f.qty / p.qty) : 0
    p.qty = Math.max(0, p.qty - f.qty)
    if (p.qty * (quote.ref ?? f.base) < 0.01) { p.qty = 0; p.cost = 0; p.stop_pct = null; p.stop_base = null; p.peak = null }
  }
  p.last_ref = quote.ref ?? p.last_ref
  p.last_pool = quote.pool ?? p.last_pool
  state.pos.set(o.symbol, p)
  return proceeds
}

const positionQs = (accountId: number, pos: Map<string, Position>, touched: Set<string>, now: Date): Query[] => [...touched].map((s) => {
  const p = pos.get(s)!
  return p.qty > 0
    ? q`INSERT INTO positions (account_id, symbol, qty, cost, last_ref, last_pool, stop_pct, stop_base, peak, updated_at) VALUES (${accountId}, ${s}, ${p.qty}, ${p.cost}, ${p.last_ref}, ${p.last_pool}, ${p.stop_pct}, ${p.stop_base ?? p.stop_pct}, ${p.peak ?? null}, ${now.toISOString()})
        ON CONFLICT (account_id, symbol) DO UPDATE SET qty = EXCLUDED.qty, cost = EXCLUDED.cost, last_ref = EXCLUDED.last_ref, last_pool = EXCLUDED.last_pool, stop_pct = EXCLUDED.stop_pct, stop_base = EXCLUDED.stop_base, peak = EXCLUDED.peak, updated_at = EXCLUDED.updated_at`
    : q`DELETE FROM positions WHERE account_id = ${accountId} AND symbol = ${s}`
})

/** Fills every pending order placed before `cutoff` at this tick's prices: sells first, then buys, per account. */
export async function fillOrders(quotes: Map<string, Quote>, cutoff: Date, now: Date) {
  const pending = (await all(q`SELECT id, request_id, agent_id, account_id, symbol, side, size_pct, reason, stop_pct FROM orders
    WHERE status = 'pending' AND created_at <= ${cutoff.toISOString()} ORDER BY account_id, (side = 'buy'), id`)) as Pending[]
  if (!pending.length) return { filled: 0, rejected: 0 }
  const ids = [...new Set(pending.map((o) => Number(o.account_id)))]
  const accounts = new Map((await all(q`SELECT * FROM accounts WHERE id = ANY(${ids}::int[])`)).map((r) => [Number(r.id), accountOf(r)]))
  const positions = await positionsOf(ids)
  const px = pxOf(quotes)
  const today = etDate(now)
  let filled = 0, rejected = 0
  for (const id of ids) {
    const a = accounts.get(id)!
    const orders = pending.filter((o) => Number(o.account_id) === id)
    const state = { cash: a.cash, pos: new Map((positions.get(id) ?? []).map((p) => [p.symbol, { ...p }])) }
    const touched = new Set<string>()
    const qs: Query[] = [assertVersion(a)]
    let fills = 0
    for (const o of orders) {
      const reject = (reason: string) => { rejected++; qs.push(q`UPDATE orders SET status = 'rejected', reject_reason = ${reason}, filled_at = ${now.toISOString()} WHERE id = ${o.id} AND status = 'pending'`) }
      if (a.status !== 'running') { reject(`Account not running (${a.status})`); continue }
      const quote = quotes.get(o.symbol)
      if (!quote) { reject(`Unknown symbol ${o.symbol}`); continue }
      if (!quote.tradable) { reject(`${o.symbol} not tradable at the fill: ${quote.reason ?? 'unknown'}`); continue }
      // liq on the order = the depth the impact was measured against (in-range on chain, else the TVL)
      const pool = quote.pool!, ref = quote.ref!, liq = impactDepth(quote.liq, quote.depth)!, fee = feeOf(quote.poolFee)
      const { ref: eq } = equities(state.cash, holdingsOf([...state.pos.values()]), px)
      const held = state.pos.get(o.symbol)?.qty ?? 0
      const f = o.side === 'buy'
        ? buyFill({ equity: eq, cash: state.cash, heldValue: held * ref, sizePct: Number(o.size_pct), pool, ref, liq, fee })
        : sellFill({ held, sizePct: Number(o.size_pct), pool, ref, liq, fee })
      if (!f.ok) { reject(f.reason); continue }
      const proceeds = applyFill(state, id, o, f, quote)
      touched.add(o.symbol)
      fills++; filled++
      qs.push(q`UPDATE orders SET status = 'filled', filled_at = ${now.toISOString()}, qty = ${f.qty}, price = ${f.price}, notional = ${f.notional}, proceeds = ${proceeds},
        pool = ${pool}, ref = ${ref}, liq = ${liq}, fee = ${f.fee}, impact = ${f.impact}, cut = ${f.cut}, cut_reason = ${f.cutReason} WHERE id = ${o.id} AND status = 'pending'`)
    }
    qs.push(...positionQs(id, state.pos, touched, now))
    const { ref, mark } = equities(state.cash, holdingsOf([...state.pos.values()]), px)
    const newDay = fills > 0 && a.last_fill_day !== today
    qs.push(q`UPDATE accounts SET cash = ${state.cash}, ref_equity = ${ref}, mark_equity = ${mark}, fills = fills + ${fills},
      trading_days = trading_days + ${newDay ? 1 : 0}, last_fill_day = ${fills > 0 ? today : a.last_fill_day}, last_fill_at = ${fills > 0 ? now.toISOString() : a.last_fill_at?.toISOString() ?? null},
      version = version + 1, updated_at = now() WHERE id = ${id}`)
    if (fills > 0) qs.push(q`INSERT INTO equity_points (account_id, at, ref, mark) VALUES (${id}, ${now.toISOString()}, ${ref}, ${mark}) ON CONFLICT (account_id, at) DO UPDATE SET ref = EXCLUDED.ref, mark = EXCLUDED.mark`)
    await tx(qs)
  }
  return { filled, rejected }
}

// --- protective stops -------------------------------------------------------------------------------------------

/**
 * Every minute: a position whose reference price breached its protective stop (set by the house strategy that bought
 * it) gets a sell of the whole position through the normal fill path (pending now, filled at the next tick at the
 * usual worse-of price), with the exact figures in its reason. Skipped while the symbol isn't tradable or a sell of
 * it is already pending on that account.
 */
export async function protectiveStops(quotes: Map<string, Quote>, now: Date) {
  if (sessionAt(now) !== 'open') return 0 // regular session only, like a broker's stop order (thin extended-hours prints)
  const rows = await all(q`SELECT p.*, a.agent_id FROM positions p JOIN accounts a ON a.id = p.account_id JOIN agents g ON g.id = a.agent_id
    WHERE a.status = 'running' AND g.status = 'active' AND p.qty > 0 AND p.stop_pct IS NOT NULL`)
  const pending = new Set((await all(q`SELECT account_id, symbol FROM orders WHERE status = 'pending' AND side = 'sell'`)).map((r) => `${r.account_id}:${r.symbol}`))
  let placed = 0
  const moved: { id: number; symbol: string; stop: number; peak: number }[] = []
  for (const r of rows) {
    const p = positionOf(r), qt = quotes.get(p.symbol)
    if (!qt?.ref || !(p.qty > 0) || !(p.cost > 0)) continue
    const avg = p.cost / p.qty
    // the stop ratchets with the best reference since entry: break-even at +2%, trailing 2% below the peak from +4%
    const t = trailStop({ avg, stopBase: p.stop_base ?? p.stop_pct!, stopPct: p.stop_pct, peak: p.peak ?? null }, qt.ref)
    if (t.stopPct !== p.stop_pct || t.peak !== p.peak) moved.push({ id: p.account_id, symbol: p.symbol, stop: t.stopPct, peak: t.peak })
    if (!qt.tradable || pending.has(`${p.account_id}:${p.symbol}`) || qt.ref > avg * (1 + t.stopPct / 100)) continue
    const pnl = (qt.ref / avg - 1) * 100, best = (t.peak / avg - 1) * 100
    const lvl = `${t.stopPct >= 0 ? '+' : '−'}${Math.abs(t.stopPct).toFixed(1)}%`
    const reason = t.stopPct < 0
      ? `Stop hit: ${p.symbol} fell ${(-pnl).toFixed(1)}% below its ${avg.toFixed(2)} average cost (stop ${lvl}); closing the position at the next tick.`
      : `${best >= P.stops.trailAt ? 'Trailing' : 'Break-even'} stop hit: ${p.symbol} came back to ${pnl >= 0 ? '+' : '−'}${Math.abs(pnl).toFixed(1)}% from its ${avg.toFixed(2)} average cost after a best of +${best.toFixed(1)}% (stop ${lvl}); closing the position at the next tick.`
    await run(q`INSERT INTO orders (request_id, agent_id, account_id, symbol, side, size_pct, reason, source, status, et_day, created_at)
      VALUES (${`stop-${String(r.agent_id)}-${p.symbol}-${now.getTime()}`}, ${String(r.agent_id)}, ${p.account_id}, ${p.symbol}, 'sell', 100, ${reason}, 'guard', 'pending', ${etDate(now)}, ${now.toISOString()})`)
    placed++
  }
  if (moved.length) await run(q`UPDATE positions p SET stop_pct = v.stop, peak = v.peak FROM unnest(${moved.map((m) => m.id)}::int[], ${moved.map((m) => m.symbol)}::text[], ${moved.map((m) => m.stop)}::float8[], ${moved.map((m) => m.peak)}::float8[]) AS v(id, symbol, stop, peak)
    WHERE p.account_id = v.id AND p.symbol = v.symbol`)
  return placed
}

// --- guard ------------------------------------------------------------------------------------------------------

const STOP_TEXT = {
  challenge: { floor: 'floor hit (ref equity −5% of start)', daily: 'daily loss limit hit (ref equity −3% on the day)' },
  sprint: { floor: 'sprint floor hit (ref equity −3% of start)', daily: '' },
  seat: { floor: 'kill switch hit (ref equity −5% of the seat)', daily: '' },
} as const

/** Sells everything at this tick's sell price and closes the account (stop or expiry). */
async function liquidate(a: Account, ps: Position[], quotes: Map<string, Quote>, now: Date, status: 'stopped' | 'expired', endReason: string, text: string, name: string) {
  const qs: Query[] = [assertVersion(a)]
  let cash = a.cash
  const req = `${status}-${a.id}-${now.getTime()}`
  const reason = status === 'stopped' ? `Stop: ${text}. Every position sold at this tick's sell price.` : `Expired: 7 days without a fill. Every position sold at this tick's sell price.`
  for (const p of ps) {
    if (!(p.qty > 0)) continue
    const qt = quotes.get(p.symbol)
    const ref = qt?.ref ?? p.last_ref ?? qt?.pool ?? p.last_pool ?? 0
    const pool = qt?.pool ?? p.last_pool ?? null
    const depth = impactDepth(qt?.liq ?? null, qt?.depth)
    const f = liquidationFill({ qty: p.qty, pool, ref, liq: depth, fee: feeOf(qt?.poolFee) })
    const proceeds = f.qty * f.price
    cash += proceeds
    qs.push(q`INSERT INTO orders (request_id, agent_id, account_id, symbol, side, size_pct, reason, source, status, et_day, created_at, filled_at, qty, price, notional, proceeds, pool, ref, liq, fee, impact, cut)
      VALUES (${req}, ${a.agent_id}, ${a.id}, ${p.symbol}, 'sell', 100, ${reason}, 'guard', 'filled', ${etDate(now)}, ${now.toISOString()}, ${now.toISOString()}, ${f.qty}, ${f.price}, ${f.notional}, ${proceeds},
        ${pool}, ${ref}, ${depth}, ${f.fee}, ${f.impact}, false)`)
  }
  qs.push(q`DELETE FROM positions WHERE account_id = ${a.id}`)
  qs.push(q`UPDATE accounts SET cash = ${cash}, ref_equity = ${cash}, mark_equity = ${cash}, status = ${status}, end_reason = ${endReason}, closed_at = ${now.toISOString()},
    version = version + 1, updated_at = now() WHERE id = ${a.id}`)
  qs.push(q`INSERT INTO equity_points (account_id, at, ref, mark) VALUES (${a.id}, ${now.toISOString()}, ${cash}, ${cash}) ON CONFLICT (account_id, at) DO UPDATE SET ref = EXCLUDED.ref, mark = EXCLUDED.mark`)
  if (a.kind === 'seat') qs.push(q`UPDATE seats SET status = 'stopped', closed_at = ${now.toISOString()} WHERE account_id = ${a.id}`)
  const r = returnPct(cash, a.start)
  const label = a.kind === 'challenge' ? `challenge #${a.number}` : a.kind === 'sprint' ? `Sprint ${a.number}` : 'the paper seat'
  qs.push(eventQ({
    at: now, kind: status === 'stopped' ? 'stop' : 'expire', agentId: a.agent_id, accountId: a.id,
    text: status === 'stopped' ? `${name} stopped on ${label}: ${text}. Closed at ${pct(r)}.` : `${name}'s ${label} expired: 7 days without a fill. Closed at ${pct(r)}.`,
    data: { kind: a.kind, number: a.number, reason: endReason, return_pct: Math.round(r * 100) / 100 }, dedupe: `${status}:${a.id}`,
  }))
  await tx(qs)
}

/** Day roll: the day's start equity is the ref equity at the first tick of the ET day (before that tick's fills). */
export async function rollDays(quotes: Map<string, Quote>, now: Date) {
  const today = etDate(now)
  const rows = (await all(q`SELECT * FROM accounts WHERE status = 'running' AND day IS DISTINCT FROM ${today}`)).map(accountOf)
  if (!rows.length) return 0
  const ps = await positionsOf(rows.map((a) => a.id))
  const px = pxOf(quotes)
  const eq = rows.map((a) => equities(a.cash, holdingsOf(ps.get(a.id) ?? []), px).ref)
  await run(q`UPDATE accounts a SET day = ${today}, day_start = v.eq FROM unnest(${rows.map((a) => a.id)}::int[], ${eq}::float8[]) AS v(id, eq) WHERE a.id = v.id AND a.status = 'running'`)
  return rows.length
}

/** Marks every running account, then stops, passes and expiries. */
export async function guard(quotes: Map<string, Quote>, now: Date) {
  const rows = (await all(q`SELECT a.*, g.name AS agent_name FROM accounts a JOIN agents g ON g.id = a.agent_id WHERE a.status = 'running'`))
  const accounts = rows.map(accountOf)
  const names = new Map(rows.map((r) => [Number(r.id), String(r.agent_name)]))
  const ps = await positionsOf(accounts.map((a) => a.id))
  const px = pxOf(quotes)
  const marks: { id: number; ref: number; mark: number }[] = []
  const expiryGrace = Number(await getMeta('expiry_grace_until').catch(() => null)) || 0 // set by the tick after an engine outage
  const out = { marked: 0, stopped: 0, passed: 0, expired: 0 }
  for (const a of accounts) {
    const held = ps.get(a.id) ?? []
    const { ref, mark } = equities(a.cash, holdingsOf(held), px)
    const name = names.get(a.id)!
    const stop = stopOf({ kind: a.kind, start: a.start, dayStart: a.day_start }, ref)
    if (stop) {
      await liquidate(a, held, quotes, now, 'stopped', stop, STOP_TEXT[a.kind][stop], name).catch((e) => console.error('liquidate', a.id, e))
      out.stopped++
      continue
    }
    if (passes({ kind: a.kind, start: a.start, tradingDays: a.trading_days }, mark)) {
      const r = returnPct(mark, a.start)
      await tx([
        assertVersion(a),
        q`UPDATE accounts SET status = 'passed', end_reason = 'target', ref_equity = ${ref}, mark_equity = ${mark}, closed_at = ${now.toISOString()}, version = version + 1, updated_at = now() WHERE id = ${a.id}`,
        q`INSERT INTO equity_points (account_id, at, ref, mark) VALUES (${a.id}, ${now.toISOString()}, ${ref}, ${mark}) ON CONFLICT (account_id, at) DO UPDATE SET ref = EXCLUDED.ref, mark = EXCLUDED.mark`,
      ]).then(async () => {
        const seat = await openAccount(a.agent_id, 'seat', now, { challengeId: a.id })
        await run(eventQ({
          at: now, kind: 'pass', agentId: a.agent_id, accountId: a.id,
          text: `${name} passed challenge #${a.number}: ${pct(r)} in ${a.trading_days} trading days.${seat ? ' A paper seat opened.' : ''}`,
          data: { number: a.number, return_pct: Math.round(r * 100) / 100, trading_days: a.trading_days, seat_account_id: seat?.id ?? null }, dedupe: `pass:${a.id}`,
        }))
        out.passed++
      }).catch((e) => console.error('pass', a.id, e))
      continue
    }
    if (now.getTime() >= expiryGrace && expired({ kind: a.kind, openedAt: a.opened_at, lastFillAt: a.last_fill_at }, now)) {
      await liquidate(a, held, quotes, now, 'expired', 'no fill in 7 days', '', name).catch((e) => console.error('expire', a.id, e))
      out.expired++
      continue
    }
    marks.push({ id: a.id, ref, mark })
  }
  if (marks.length) {
    await run(q`UPDATE accounts a SET ref_equity = v.ref, mark_equity = v.mark, updated_at = now()
      FROM unnest(${marks.map((m) => m.id)}::int[], ${marks.map((m) => m.ref)}::float8[], ${marks.map((m) => m.mark)}::float8[]) AS v(id, ref, mark)
      WHERE a.id = v.id AND a.status = 'running'`)
    out.marked = marks.length
  }
  return out
}

/** One equity point per running account every 10 minutes (fills add their own). */
export async function equityPoints(now: Date) {
  const at = floorTo(now, 10).toISOString()
  await run(q`INSERT INTO equity_points (account_id, at, ref, mark) SELECT id, ${at}::timestamptz, ref_equity, mark_equity FROM accounts WHERE status = 'running' ON CONFLICT DO NOTHING`)
}

/** House agents retake a stopped or expired challenge on their own, 24 h after it ended. */
export async function houseRetries(now: Date) {
  const since = new Date(now.getTime() - RULES.challenge.retryHours * 3600_000).toISOString()
  const due = await all(q`SELECT g.id FROM agents g WHERE g.kind = 'house' AND g.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.agent_id = g.id AND a.kind IN ('challenge', 'seat') AND a.status = 'running')
    AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.agent_id = g.id AND a.kind IN ('challenge', 'seat') AND a.status IN ('stopped', 'expired') AND a.closed_at > ${since})`)
  let n = 0
  for (const r of due) if ((await retryChallenge(String(r.id), now)).ok) n++
  return n
}
