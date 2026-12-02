import 'server-only'
// Order intake, the one path for external agents (REST and MCP) and house agents. An order request fans out to every
// running account of the agent (challenge, sprint, seat): one `orders` row each, pending until the next tick fills it
// at that tick's prices, or rejected now with a human-readable reason.
import { randomUUID } from 'node:crypto'
import { all, one, q, iso } from './db'
import { ApiError } from './errors'
import { RULES, parseOrderInput, type OrderInput } from './rules'
import { assetOf, SYMBOLS } from './universe'
import { etDate } from './time'
import { positionsOf, runningAccounts, type Account } from './engine'
import type { Agent } from './agents'

export type OrderSource = 'api' | 'mcp' | 'house'
export type PlacedOrder = { id: number; account: { id: number; kind: string; number: number }; status: 'pending' | 'rejected'; reject_reason: string | null }
export type PlaceResult = { request_id: string; symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string; created_at: string; orders: PlacedOrder[]; fill: string }

const usd = (n: number) => Math.round(n).toLocaleString('en-US')

/** Why an order would be rejected now on this account, or null when it can wait for the next tick. */
export function intakeCheck(o: OrderInput, a: Pick<Account, 'status' | 'ref_equity' | 'cash'>, ctx: {
  known: boolean; tradable: boolean; notTradableReason: string | null; ordersToday: number; heldQty: number; ref: number | null
}): string | null {
  if (!ctx.known) return `Unknown symbol ${o.symbol}. Tradable universe: ${SYMBOLS.join(', ')}`
  if (a.status !== 'running') return `Account not running (${a.status})`
  if (!ctx.tradable) return `${o.symbol} not tradable now: ${ctx.notTradableReason ?? 'no quote yet'}`
  if (ctx.ordersToday >= RULES.ordersPerDay) return `Daily order limit: ${RULES.ordersPerDay} orders per account per ET day`
  if (o.side === 'buy') {
    const want = (a.ref_equity * o.size_pct) / 100
    if (want < RULES.minOrder) return `Order of ${usd(want)} USDG is under the 100 USDG minimum`
    if (a.cash < RULES.minOrder) return `Cash short: ${usd(Math.max(0, a.cash))} USDG left`
    const held = ctx.heldQty * (ctx.ref ?? 0)
    if (RULES.capPct * a.ref_equity - held < RULES.minOrder) return `Position cap: ${o.symbol} is already at the 40% limit of equity`
  } else if (!(ctx.heldQty > 0)) return `No ${o.symbol} position to sell`
  return null
}

export async function placeOrder(agent: Agent, raw: unknown, source: OrderSource, now = new Date(), opts: { stopPct?: number | null } = {}): Promise<PlaceResult> {
  let o: OrderInput
  try { o = parseOrderInput(raw) } catch (e) { throw new ApiError(400, 'bad_order', (e as Error).message) }
  if (agent.status === 'paused') throw new ApiError(403, 'paused', 'This agent is paused: orders are refused.')
  if (source !== 'house') {
    const since = new Date(now.getTime() - 3600_000).toISOString()
    const r = await one(q`SELECT count(DISTINCT request_id)::int AS n FROM orders WHERE agent_id = ${agent.id} AND created_at > ${since} AND source IN ('api', 'mcp')`)
    if (Number(r?.n ?? 0) >= RULES.ordersPerHour) throw new ApiError(429, 'rate_limited', `At most ${RULES.ordersPerHour} orders per hour per agent.`)
  }
  const accounts = await runningAccounts(agent.id)
  if (!accounts.length) throw new ApiError(409, 'no_account', 'No running account: the challenge is over. POST /v1/retry opens a new one 24 h after a stop.')
  const asset = assetOf(o.symbol)
  const quote = asset ? await one(q`SELECT tradable, reason, ref, pool FROM quotes WHERE symbol = ${asset.symbol}`) : null
  const today = etDate(now)
  const ids = accounts.map((a) => a.id)
  const counts = new Map((await all(q`SELECT account_id, count(*)::int AS n FROM orders WHERE account_id = ANY(${ids}::int[]) AND et_day = ${today} AND status IN ('pending', 'filled') AND source <> 'guard' GROUP BY account_id`))
    .map((r) => [Number(r.account_id), Number(r.n)]))
  const positions = await positionsOf(ids)
  const request = `r_${randomUUID().replace(/-/g, '').slice(0, 20)}`
  const rows = accounts.map((a) => {
    const held = positions.get(a.id)?.find((p) => p.symbol === o.symbol)?.qty ?? 0
    const reject = intakeCheck(o, a, {
      known: !!asset, tradable: !!quote?.tradable, notTradableReason: quote ? (quote.reason as string | null) : null,
      ordersToday: counts.get(a.id) ?? 0, heldQty: held, ref: quote?.ref == null ? null : Number(quote.ref),
    })
    return { a, reject }
  })
  const stop = o.side === 'buy' && source === 'house' && opts.stopPct != null ? opts.stopPct : null
  const inserted = await all(q`INSERT INTO orders (request_id, agent_id, account_id, symbol, side, size_pct, reason, source, status, reject_reason, et_day, created_at, filled_at, stop_pct)
    SELECT ${request}, ${agent.id}, acc, ${o.symbol}, ${o.side}, ${o.size_pct}::float8, ${o.reason}, ${source}, st, rr, ${today}, ${now.toISOString()}::timestamptz, CASE WHEN st = 'rejected' THEN ${now.toISOString()}::timestamptz END, ${stop}::float8
    FROM unnest(${rows.map((r) => r.a.id)}::int[], ${rows.map((r) => (r.reject ? 'rejected' : 'pending'))}::text[], ${rows.map((r) => r.reject)}::text[]) AS x(acc, st, rr)
    RETURNING id, account_id, status, reject_reason`)
  const byAccount = new Map(inserted.map((r) => [Number(r.account_id), r]))
  return {
    request_id: request, symbol: o.symbol, side: o.side, size_pct: o.size_pct, reason: o.reason, created_at: iso(now)!,
    orders: rows.map(({ a }) => {
      const r = byAccount.get(a.id)!
      return { id: Number(r.id), account: { id: a.id, kind: a.kind, number: a.number }, status: r.status, reject_reason: r.reject_reason ?? null }
    }),
    fill: 'Pending orders fill at the next tick (about a minute) at that tick\'s prices: buy at max(pool, ref)·(1 + fee + impact), sell at min(pool, ref)·(1 − fee − impact); fee = 0.30% or the pool fee when higher, impact = notional / (on-chain depth / 2).',
  }
}

export type OrderView = {
  id: number; request_id: string; account: { id: number; kind: string; number: number }; symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string
  source: string; status: string; reject_reason: string | null; created_at: string; filled_at: string | null
  qty: number | null; price: number | null; notional: number | null; fee: number | null; impact_pct: number | null; pool: number | null; ref: number | null; cut: boolean | null; cut_reason: string | null
}
const nn = (v: unknown) => (v == null ? null : Number(v))
export async function listOrders(agentId: string, opts: { status?: string; limit?: number } = {}): Promise<OrderView[]> {
  const limit = Math.min(200, Math.max(1, Math.floor(Number(opts.limit) || 50)))
  const status = opts.status && ['pending', 'filled', 'rejected'].includes(opts.status) ? opts.status : null
  const rows = await all(q`SELECT o.*, a.kind AS account_kind, a.number AS account_number FROM orders o LEFT JOIN accounts a ON a.id = o.account_id
    WHERE o.agent_id = ${agentId} AND (${status}::text IS NULL OR o.status = ${status}) ORDER BY o.id DESC LIMIT ${limit}`)
  return rows.map((r) => ({
    id: Number(r.id), request_id: r.request_id, account: { id: Number(r.account_id), kind: r.account_kind, number: Number(r.account_number) },
    symbol: r.symbol, side: r.side, size_pct: Number(r.size_pct), reason: r.reason, source: r.source, status: r.status, reject_reason: r.reject_reason ?? null,
    created_at: iso(r.created_at)!, filled_at: iso(r.filled_at), qty: nn(r.qty), price: nn(r.price), notional: nn(r.notional), fee: nn(r.fee),
    impact_pct: r.impact == null ? null : Number(r.impact) * 100, pool: nn(r.pool), ref: nn(r.ref), cut: r.cut ?? null, cut_reason: r.cut_reason ?? null,
  }))
}
