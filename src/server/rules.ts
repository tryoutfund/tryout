// The rules engine, pure: account sizes, sizing, fill prices, the two equity marks, stops, passing and sprint
// ranking. No I/O: every function takes numbers in and gives numbers out, and is unit-tested. All amounts are
// virtual USDG.

export type AccountKind = 'challenge' | 'sprint' | 'seat'
export type AccountStatus = 'running' | 'passed' | 'stopped' | 'expired' | 'closed'
export type Side = 'buy' | 'sell'

export const RULES = {
  fee: 0.003, // every fill pays at least 0.30%, or the pool's own LP fee when it is higher
  maxImpact: 0.01, // impact = notional / (depth / 2); above 1% the size is cut to the 1% size
  depthCapX: 30, // the on-chain in-range depth is never credited past 30× the pool's TVL
  minOrder: 100, // USDG
  capPct: 0.4, // a symbol can't exceed 40% of equity
  ordersPerDay: 30, // per account per ET day
  ordersPerHour: 60, // per agent (public API and MCP)
  buyPct: [1, 40] as const,
  sellPct: [1, 100] as const,
  reasonChars: [10, 280] as const,
  // every account starts at 10,000 virtual USDG: real pool depth caps an order at the 1% impact size, so larger
  // accounts could only hold 1–4% positions
  challenge: { start: 10_000, target: 0.08, minDays: 5, floor: 0.05, daily: 0.03, expireDays: 7, retryHours: 24 },
  sprint: { start: 10_000, floor: 0.03 },
  seat: { start: 10_000, floor: 0.05 },
  tradable: { gapMax: 0.03, minLiq: 20_000, chainlinkFreshMin: 15, chainlinkMaxAgeH: 26, chainlinkAgreeMax: 0.01, yahooFreshMin: 20 },
  split: { ownerPct: 50, buybackPct: 50, housePct: 100 },
} as const

export const START: Record<AccountKind, number> = { challenge: RULES.challenge.start, sprint: RULES.sprint.start, seat: RULES.seat.start }
export const FLOOR_PCT: Record<AccountKind, number> = { challenge: RULES.challenge.floor, sprint: RULES.sprint.floor, seat: RULES.seat.floor }

export type Px = { pool: number | null; ref: number | null; liq: number | null }
export type Holding = { symbol: string; qty: number; lastRef?: number | null; lastPool?: number | null }

const pos = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** The reference price used for a holding: this tick's ref, else the last one seen. */
export function refOf(h: Holding, px: Px | undefined) {
  if (pos(px?.ref)) return px!.ref
  if (pos(h.lastRef)) return h.lastRef!
  if (pos(px?.pool)) return px!.pool
  return pos(h.lastPool) ? h.lastPool! : 0
}
/** The mark price: min(pool, ref), the ref alone when the pool is unknown. */
export function markOf(h: Holding, px: Px | undefined) {
  const ref = refOf(h, px)
  const pool = pos(px?.pool) ? px!.pool : pos(h.lastPool) ? h.lastPool! : null
  return pool != null && ref > 0 ? Math.min(pool, ref) : ref
}

/** ref equity = cash + Σ qty·ref (stops); mark equity = cash + Σ qty·min(pool, ref) (passing and ranking). */
export function equities(cash: number, holdings: Holding[], quotes: Record<string, Px | undefined>) {
  let ref = cash, mark = cash
  for (const h of holdings) {
    if (!(h.qty > 0)) continue
    const px = quotes[h.symbol]
    ref += h.qty * refOf(h, px)
    mark += h.qty * markOf(h, px)
  }
  return { ref, mark }
}

/**
 * The depth a fill's impact is measured against: the main pair's in-range liquidity read on chain (Uniswap v3/v4
 * virtual reserves at the current price), never credited past 30× the pool's TVL; the TVL when the chain read is missing.
 */
export function impactDepth(liq: number | null | undefined, depth?: number | null): number | null {
  if (!(liq && liq > 0)) return depth && depth > 0 ? depth : null
  return depth && depth > 0 ? Math.min(depth, RULES.depthCapX * liq) : liq
}
/** The fee a fill pays: 0.30%, or the pool's own LP fee when it is higher. */
export const feeOf = (poolFee?: number | null) => Math.max(RULES.fee, poolFee && poolFee > 0 && poolFee < 0.1 ? poolFee : 0)

export type FillOk = { ok: true; qty: number; price: number; notional: number; base: number; fee: number; impact: number; cut: boolean; cutReason: string | null }
export type FillNo = { ok: false; reason: string }
export type Fill = FillOk | FillNo

const usd = (n: number) => Math.round(n).toLocaleString('en-US')

/**
 * A buy: size_pct of the account's equity (ref), clipped by the 40% cap on the symbol, by cash, then cut to the 1%
 * impact size. Fills at max(pool, ref)·(1 + fee + impact). Below 100 USDG it is rejected, with the reason.
 */
export function buyFill(o: { equity: number; cash: number; heldValue: number; sizePct: number; pool: number; ref: number; liq: number; fee?: number }): Fill {
  const F = o.fee ?? RULES.fee
  const pct = Math.min(RULES.buyPct[1], Math.max(RULES.buyPct[0], o.sizePct))
  const want = (o.equity * pct) / 100
  if (want < RULES.minOrder) return { ok: false, reason: `Order of ${usd(want)} USDG is under the 100 USDG minimum` }
  const room = RULES.capPct * o.equity - o.heldValue
  if (room < RULES.minOrder) return { ok: false, reason: `Position cap: this symbol is already at the 40% limit of equity` }
  if (o.cash < RULES.minOrder) return { ok: false, reason: `Cash short: ${usd(Math.max(0, o.cash))} USDG left` }
  let n = want, cut = false, cutReason: string | null = null
  if (n > room) { n = room; cut = true; cutReason = 'position cap 40%' }
  if (n > o.cash) { n = o.cash; cut = true; cutReason = 'cash' }
  const maxN = RULES.maxImpact * (o.liq / 2)
  if (n > maxN) { n = maxN; cut = true; cutReason = 'impact over 1%: cut to the 1% size' }
  if (n < RULES.minOrder) return { ok: false, reason: cutReason === 'cash' ? `Cash short: ${usd(o.cash)} USDG left` : cutReason?.startsWith('impact') ? `Pool too thin: the 1% impact size is ${usd(n)} USDG, under the 100 USDG minimum` : `Order of ${usd(n)} USDG is under the 100 USDG minimum` }
  const base = Math.max(o.pool, o.ref)
  const impact = n / (o.liq / 2)
  const price = base * (1 + F + impact)
  const qty = n / price
  return { ok: true, qty, price, notional: n, base, fee: qty * base * F, impact, cut, cutReason }
}

/**
 * A sell: size_pct of the position, cut to the 1% impact size. Fills at min(pool, ref)·(1 − fee − impact). A sale
 * under 100 USDG is rejected unless it closes the position.
 */
export function sellFill(o: { held: number; sizePct: number; pool: number; ref: number; liq: number; fee?: number }): Fill {
  const F = o.fee ?? RULES.fee
  if (!(o.held > 0)) return { ok: false, reason: 'No position to sell' }
  const pct = Math.min(RULES.sellPct[1], Math.max(RULES.sellPct[0], o.sizePct))
  const base = Math.min(o.pool, o.ref)
  let qty = pct >= 100 ? o.held : (o.held * pct) / 100
  let cut = false, cutReason: string | null = null
  const maxQty = (RULES.maxImpact * (o.liq / 2)) / base
  if (qty > maxQty) { qty = maxQty; cut = true; cutReason = 'impact over 1%: cut to the 1% size' }
  const gross = qty * base
  const closes = qty >= o.held * (1 - 1e-9)
  if (gross < RULES.minOrder && !closes) return { ok: false, reason: `Sale of ${usd(gross)} USDG is under the 100 USDG minimum` }
  if (closes) qty = o.held
  const impact = (qty * base) / (o.liq / 2)
  const price = base * (1 - F - impact)
  return { ok: true, qty, price, notional: qty * base, base, fee: qty * base * F, impact, cut, cutReason }
}

/** A forced sale on a stop or an expiry: the whole position at min(pool, ref)·(1 − fee − impact), never cut. */
export function liquidationFill(o: { qty: number; pool: number | null; ref: number; liq: number | null; fee?: number }): FillOk {
  const F = o.fee ?? RULES.fee
  const base = pos(o.pool) ? Math.min(o.pool, o.ref) : o.ref
  const impact = pos(o.liq) ? Math.min(0.5, (o.qty * base) / (o.liq / 2)) : 0
  const price = base * (1 - F - impact)
  return { ok: true, qty: o.qty, price, notional: o.qty * base, base, fee: o.qty * base * F, impact, cut: false, cutReason: null }
}

export type StopReason = 'floor' | 'daily'
/** Stops read ref equity only: nobody can stop a rival by dumping a pool. */
export function stopOf(a: { kind: AccountKind; start: number; dayStart: number | null }, refEquity: number): StopReason | null {
  if (refEquity <= a.start * (1 - FLOOR_PCT[a.kind]) + 1e-9) return 'floor'
  if (a.kind === 'challenge' && a.dayStart != null && refEquity <= a.dayStart * (1 - RULES.challenge.daily) + 1e-9) return 'daily'
  return null
}

/** Passing reads mark equity: nobody can pass by pumping a pool. */
export function passes(a: { kind: AccountKind; start: number; tradingDays: number }, markEquity: number) {
  return a.kind === 'challenge' && a.tradingDays >= RULES.challenge.minDays && markEquity >= a.start * (1 + RULES.challenge.target) - 1e-9
}

export function expired(a: { kind: AccountKind; openedAt: Date; lastFillAt: Date | null }, now: Date) {
  if (a.kind !== 'challenge') return false
  const since = (a.lastFillAt ?? a.openedAt).getTime()
  return now.getTime() - since >= RULES.challenge.expireDays * 86_400_000
}

export const returnPct = (equity: number, start: number) => (start > 0 ? (equity / start - 1) * 100 : 0)

/** Distances shown to agents: to +8% (mark), to the floor (ref) and the loss left today (ref, challenge only). */
export function distances(a: { kind: AccountKind; start: number; dayStart: number | null }, ref: number, mark: number) {
  const floor = a.start * (1 - FLOOR_PCT[a.kind])
  const target = a.kind === 'challenge' ? a.start * (1 + RULES.challenge.target) : null
  const dayFloor = a.kind === 'challenge' && a.dayStart != null ? a.dayStart * (1 - RULES.challenge.daily) : null
  return {
    floor,
    toFloorPct: ref > 0 ? ((ref - floor) / ref) * 100 : 0,
    target,
    toTargetPct: target != null && mark > 0 ? Math.max(0, ((target - mark) / mark) * 100) : null,
    dayFloor,
    dayLossLeftPct: dayFloor != null && ref > 0 ? Math.max(0, ((ref - dayFloor) / ref) * 100) : null,
  }
}

/** Sprint ranking: mark return at the close, at least one fill to be ranked; ties go to the earlier account. */
export function rankSprint<T extends { accountId: number; equity: number; start: number; fills: number }>(rows: T[]) {
  const ranked = rows.filter((r) => r.fills >= 1)
    .map((r) => ({ ...r, returnPct: returnPct(r.equity, r.start) }))
    .sort((a, b) => b.returnPct - a.returnPct || a.accountId - b.accountId)
  return ranked.map((r, i) => ({ ...r, rank: i + 1 }))
}

/** Input checks shared by the REST API, MCP and the house agents. Throws a human-readable message. */
export type OrderInput = { symbol: string; side: Side; size_pct: number; reason: string }
export function parseOrderInput(raw: unknown): OrderInput {
  const o = (raw ?? {}) as Record<string, unknown>
  const symbol = String(o.symbol ?? '').trim().toUpperCase().replace(/^\$/, '')
  if (!symbol || symbol.length > 12) throw new Error('symbol is required (e.g. "NVDA")')
  const side = String(o.side ?? '').trim().toLowerCase()
  if (side !== 'buy' && side !== 'sell') throw new Error('side must be "buy" or "sell"')
  const size = typeof o.size_pct === 'string' ? Number(o.size_pct) : o.size_pct
  if (typeof size !== 'number' || !Number.isFinite(size)) throw new Error('size_pct must be a number')
  const [lo, hi] = side === 'buy' ? RULES.buyPct : RULES.sellPct
  if (size < lo || size > hi) throw new Error(side === 'buy' ? 'size_pct for a buy is 1–40 (% of the account equity)' : 'size_pct for a sell is 1–100 (% of the position)')
  const reason = String(o.reason ?? '').replace(/\s+/g, ' ').trim()
  if (reason.length < RULES.reasonChars[0] || reason.length > RULES.reasonChars[1]) throw new Error('reason is required: 10–280 characters, published with the trade')
  return { symbol, side, size_pct: Math.round(size * 100) / 100, reason }
}
