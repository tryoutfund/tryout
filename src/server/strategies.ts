// The house agents' rule sets, pure: real signals in (quotes, the 15-minute history, daily closes, the account),
// candidate orders out, each with the numbers behind it and a plain reason built from them. Only tradable symbols;
// sizes are % of equity for a buy and % of the position for a sell; every rule of the engine is respected.
//
// v2, built to stop bleeding on costs (a round trip costs ~1%: 0.30% fee each way, the worse of pool and reference,
// impact): a buy needs a signal well above that cost, no re-entry within 2 h of a sale, 90 min minimum hold for any
// exit that isn't a stop or a target, rebalances only past 8 points, no entries in the first 15 min after the open or
// the last 10 min before the close, at most 2 names per sector, volatility-scaled stops that move to break-even and
// then trail, and half sizes for Tape and Pivot when SPY is down more than 0.8% on the day.
// v2.1: no entry in a name whose pool sits more than 0.5% off its reference (a buy fills at the higher of the two and
// the mark uses the lower, so the position would start that far behind; on fast days the movers' pools lag the most).
// v3: fills now pay the real on-chain impact and the pool's own fee; no entry where that fee is above 0.30%.
// v4: Pivot holds 3 names at up to 30% and adds to winners in its top 3 (pyramiding), with −3% volatility stops that
// trail; every house agent halves each position when its account is down 2% on the day (the daily stop is −3%).
// v5 (12 Nov, from a 60-day backtest of these exact rules on Yahoo 15-min bars with Tryout's costs): turnover and
// per-position stops lost money (whipsaws at ~1% a round trip). Tape, Pivot and Fade have no protective stop (the
// challenge's −3% day / −5% floor stays the backstop); Tape needs +2.5 pts vs SPY; Pivot holds 3 names at ~30%,
// no adds, rotates out only below rank 15 after a full day; Fade buys only crashes of 3.5%+; Drift is back to 30/20
// with no day guard; Gap's close-to-open hold is off (it lost in every variant).
// Tape v4 buys the day's leaders on a pullback (0.8–3% under the intraday high, turning back up) instead of at their
// highs: on 2026-11-11 its three breakout entries were all under water within the hour.
// v7 (16 Nov 2026, from a 5-year daily backtest with each pool's fee and depth and the challenge's stops; every intraday
// rule lost to the ~0.7% a round trip costs): one decision a day, in each agent's round between 15:20 and 15:50 ET.
// Pivot rotates into the 3 strongest names over 20 days (weekly, cash under SPY's 100-day average), Tape rides 20-day
// breakouts until the 10-day low, Drift holds SPY/QQQ/GLD in their uptrends and buys index sell-offs, Fade buys 5%+
// one-day crashes in names still in their uptrend, Gap holds the 3%+ opening gaps that held into the close. Sizes follow
// each name's daily swings; four days without a fill trims 1.5 points (the challenge expires after seven).
import type { SessionId } from './time'
import { etToUtc, etDate } from './time'

export type SymbolCtx = {
  symbol: string; tradable: boolean
  price: number | null // reference (else pool)
  change: number | null // % vs the previous regular close
  gap: number | null // % vs the latest regular close (after hours: today's close)
  last15: number | null // reference about 15 minutes ago (quote_ticks)
  last30?: number | null // reference about 30 minutes ago
  vol15?: number | null // average absolute 15-minute move over the last 2 hours, in %
  low?: number | null // intraday low of the reference (pre-market included, the current price too)
  high?: number | null // intraday high of the reference (15-min ticks from 04:00 ET, the current price too)
  trend?: number | null // 20-day return minus SPY's, in points (daily closes; today's price as the last point)
  poolGap?: number | null // pool vs reference, in %: buys fill at the higher of the two and marks use the lower
  poolFee?: number | null // the main pool's own LP fee, in % (a fill pays the higher of 0.30% and this)
  closes?: number[] | null // v7: regular-session closes of the sessions before today, oldest first (~6 months)
  open?: number | null // v7: today's regular-session open (the first reference at or after 09:30 ET)
  prevClose?: number | null // the previous regular-session close
}
export type HeldCtx = {
  symbol: string; qty: number; avg: number; price: number; value: number; weight: number; pnlPct: number; soldSinceBuy: boolean
  heldMin?: number | null // minutes since the last buy
  stopPct?: number | null // the position's protective stop now (% from the average cost; break-even or trailing once up)
}
export type StrategyCtx = {
  now: Date; session: SessionId; equity: number; cash: number; market: Record<string, SymbolCtx>; held: HeldCtx[]
  soldMin?: Record<string, number> // minutes since the last sale of each symbol on this account
  dayPct?: number | null // the account's ref equity vs the start of the ET day, in %
  sinceFillDays?: number | null // days since the account's last fill (the challenge expires after 7 without one)
  retPct?: number | null // the challenge's return at reference prices, in %
}
export type Candidate = { symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string; signal: Record<string, number | string> }

/** Every parameter of the rule sets, in one place. */
export const P = {
  maxOrders: 6, cap: 40,
  minHoldMin: 90, // exits that aren't stops or targets wait this long after the last buy
  reentryMin: 120, // no buy in a name sold less than 2 h ago
  sectorMax: 2, // positions per sector per account
  extendedPct: 6, // Tape and Pivot skip names already up more than this on the day
  riskOffSpy: -0.8, // SPY down more than this: Tape and Pivot halve new sizes
  maxPoolGap: 0.5, // no new entry when the pool is more than this % off the reference
  maxPoolFee: 0.3, // no new entry in a name whose main pool charges more than this % per fill
  openQuietMin: 15, closeQuietMin: 10, // no new buys 09:30–09:45 ET and 15:50–16:00 ET
  tape: { rsMin: 2.5, rsBig: 3.5, sizes: [15, 20] as const, maxPos: 3, halfAt: 4, pullMin: 0.8, pullMax: 3 },
  pivot: { trendMin: 1.5, size: 20, maxPos: 4, top: 15, addTop: 0, addFrom: 2, band: 8, minHold: 10080 }, // v6 (2-year daily backtest): 4×20%, 20-day trend, held ≥ 5 sessions, out below rank 15
  dayGuard: -2, // an account down this much on the day halves every position (the engine's daily stop is −3%)
  drift: { band: 8, dipMax: -1, sat: 10, target: 3, satOn: false }, // v6: no dip satellite (more trades, no gain over 2 years)
  fade: { dropMin: -5, offLowPct: 0.5, size: 10, maxPos: 3, target: 2, leaderTrend: 999, leaderDrop: -1.5, leaderSize: 15 }, // crashes only (leader dips off: leaderTrend 999)
  gap: { gapMin: 3, size: 5, maxPos: 2, target: 2, exitAfterOpenMin: 90, after: false, closeHold: false, closeFrom: 15, closeSize: 20, closeTop: 5, closeMax: 3 }, // v7 (60 days of 15-min bars with extended hours): pre-market gaps of 3%+ only, 5% each, 2 at most; after-hours entries off (−2% a trade); the close-to-open hold is off since v5
  stops: { volMult: 1.5, cap: -4, breakevenAt: 2, breakeven: 0.4, trailAt: 4, trail: 2 },
  // v7 (16 Nov 2026), from a 5-year daily backtest of these exact rules with each pool's fee and depth and the challenge's
  // stops (.scratch/bt/dbt.mjs): every house agent decides once a day, in its round between 15:20 and 15:50 ET.
  daily: { fromH: 15, fromM: 20, keepAliveDays: 4, trim: 1.5, park: 2, baseFloor: -3 }, // v11: no new S&P 500 base once the challenge is at −3% (2 points from its floor)
  v7: {
    pivot: { L: 20, K: 3, keepTop: 6, budget: 0.5, cap: 30, band: 5, reviewDays: 7, regimeMA: 100, offExpo: 0.5 }, // v8: half size under the average instead of cash
    tape: { high: 20, trendMA: 50, low: 10, K: 4, budget: 0.5, cap: 25, regimeMA: 100, offExpo: 1, base: 30 }, // v9: breakouts in any regime (5y: more passes, better with stops at the lows); v11: 30% S&P 500 base
    drift: { assets: ['SPY', 'QQQ', 'GLD'], trendMA: 100, budget: 0.8, cap: 40, band: 5, rebound: 30, reboundDays: 3, reboundDrop: 3, reboundTarget: 3, maxDays: 14 },
    fade: { drop: 5, trendMA: 100, size: 20, K: 3, target: 4, maxDays: 14, sleeve: { sym: 'QQQ', under: 5, drop: 2, size: 35, target: 3 }, base: 30 }, // v10: + a Nasdaq rebound sleeve in corrections; v11: 30% S&P 500 base
    gap: { gap: 2, trendMA: 50, K: 3, budget: 0.5, cap: 25, target: 5, maxDays: 21, base: 20 }, // v9: 2% gaps in stocks, Costco, gold and the indexes, +5% or three weeks (in cash 43% → 9% of sessions)
  },
}
/** Base protective stops (% from the average cost); the actual stop widens with the name's volatility. Drift has none. */
export const STOP_PCT: Record<string, number> = {} // v5.1: no protective stops (Gap's too: whipsawed at the open on 12 Nov and after hours on 11 Nov)
export const CORE = [['SPY', 30], ['QQQ', 20]] as const // v5: back to 30 / 20 (35 / 35 did worse in the backtest)
export const MEGA = ['AAPL', 'MSFT', 'GOOGL', 'AMZN', 'META', 'NVDA']
/** v7: the names whose pools charge 0.30% and hold at least ~3M USD of depth (a 2,000 USDG fill moves them < 0.15%). */
export const STOCKS = ['NVDA', 'TSLA', 'AAPL', 'MSFT', 'AMZN', 'META', 'AMD', 'AVGO', 'TSM', 'MU', 'MSTR']
export const LIQUID = [...STOCKS, 'GLD', 'SPY', 'QQQ']
/** v8: Pivot and Tape also rank Costco and gold, the names that hold up when tech sells off (5-year backtest: Pivot +97% vs +63%). */
export const WIDE = [...STOCKS, 'COST', 'GLD']
export const HOUSE_UNIVERSE = new Set([...LIQUID, 'COST'])
const BENCH = new Set(['SPY', 'QQQ'])
export const SECTOR: Record<string, string> = {
  NVDA: 'semis', AMD: 'semis', AVGO: 'semis', TSM: 'semis', MU: 'semis', INTC: 'semis', SNDK: 'semis', GLD: 'metals', SLV: 'metals', COST: 'staples',
  AAPL: 'megacap tech', MSFT: 'megacap tech', GOOGL: 'megacap tech', META: 'megacap tech', AMZN: 'megacap tech', NFLX: 'megacap tech', ORCL: 'megacap tech',
  COIN: 'crypto', MSTR: 'crypto', CRCL: 'crypto', SPY: 'index', QQQ: 'index',
}
export const sectorOf = (s: string) => SECTOR[s] ?? 'other'

const p2 = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}%`
/** Two decimals when one would print the threshold itself ("+1.5%; Gap wants +1.5%" for a +1.46% gap). */
const p2t = (x: number, th: number) => (Math.abs(x - th) < 0.05 && r1(x) === r1(th) ? `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)}%` : p2(x))
const pts = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)} pts`
const px = (x: number) => (x >= 1000 ? x.toFixed(0) : x.toFixed(2))
const r1 = (x: number) => Math.round(x * 10) / 10
const r2 = (x: number) => Math.round(x * 100) / 100
/** "at the −2% stop" when the move is about the level, "past the −2% stop" when it went through it (what actually happened). */
const vsLevel = (pnl: number, level: number, kind: string) => `${Math.abs(pnl - level) <= 0.25 ? 'at' : 'past'} the ${level >= 0 ? '+' : '−'}${Math.abs(r1(level))}% ${kind}`

const live = (ctx: StrategyCtx, s: string) => { const m = ctx.market[s]; return m && m.tradable && m.price != null ? m : null }
const held = (ctx: StrategyCtx, s: string) => ctx.held.find((h) => h.symbol === s)
const settled = (h: HeldCtx) => h.heldMin == null || h.heldMin >= P.minHoldMin
const pivotSettled = (h: HeldCtx) => h.heldMin == null || h.heldMin >= P.pivot.minHold
const riskOff = (ctx: StrategyCtx) => (ctx.market.SPY?.change ?? 0) < P.riskOffSpy

/** New buys are off in the first 15 minutes after 09:30 ET and the last 10 before 16:00 ET (wide, noisy prints). */
export function entriesOpen(now: Date, session: SessionId) {
  if (session !== 'open') return true
  const t = now.getTime(), day = etDate(now)
  return t >= etToUtc(day, 9, 30 + P.openQuietMin) && t < etToUtc(day, 16, 0) - P.closeQuietMin * 60_000
}
/**
 * From 09:45 ET: exits that are neither stops nor targets (a lead that faded, a rank that slipped, a rebalance) skip
 * the wide opening prints, like new buys. The backtest makes its first call at 10:00 ET, never on the opening print.
 */
const pastOpen = (ctx: StrategyCtx) => ctx.session === 'open' && ctx.now.getTime() >= etToUtc(etDate(ctx.now), 9, 30 + P.openQuietMin)
/** No re-entry in a name sold less than 2 hours ago. */
const cooling = (ctx: StrategyCtx, s: string) => (ctx.soldMin?.[s] ?? Infinity) < P.reentryMin

/** The protective stop for a new position: −max(base, 1.5 × the name's average 15-min move over 2 h), never past −4%. */
export function stopFor(agentId: string, m: SymbolCtx | undefined): number | null {
  const base = STOP_PCT[agentId]
  if (base == null) return null
  const vol = m?.vol15 != null ? P.stops.volMult * m.vol15 : 0
  return -r2(Math.min(-P.stops.cap, Math.max(-base, vol)))
}
/**
 * The stop as the position moves (ratchets up, never down): at +2% from cost (at the best mark) it rises to break-even
 * (+0.4%, the exit's fee and impact covered); at +4% it trails 2% below the best mark.
 */
export function trailStop(p: { avg: number; stopBase: number; stopPct: number | null; peak: number | null }, ref: number): { stopPct: number; peak: number } {
  const peak = Math.max(p.peak ?? p.avg, ref)
  const best = (peak / p.avg - 1) * 100
  let stop = p.stopBase
  if (best >= P.stops.breakevenAt) stop = Math.max(stop, P.stops.breakeven)
  if (best >= P.stops.trailAt) stop = Math.max(stop, ((peak * (1 - P.stops.trail / 100)) / p.avg - 1) * 100)
  return { stopPct: r2(Math.max(stop, p.stopPct ?? stop)), peak }
}
const stopLevel = (agentId: string, h: HeldCtx) => h.stopPct ?? STOP_PCT[agentId]
/** ", stop −2.0%" when the rule set sets a protective stop, nothing when it doesn't (v5: only by choice). */
const stopNote = (stop: number | null | undefined) => (stop != null ? `, stop ${p2(stop)}` : '')
/** Protective stops act in the regular session only (09:30–16:00 ET), like most brokers' stop orders: extended-hours
 *  prints are thin and whipsaw (11-11 night: AMD stopped at −2.5% after hours, +4.3% by the morning). The challenge's
 *  own −3% day / −5% floor stops stay on around the clock in the engine. */
const stopHit = (ctx: StrategyCtx, h: HeldCtx, level: number) => ctx.session === 'open' && h.pnlPct <= level
/** The pool trades close enough to the reference for a fair entry (unknown gap: allowed). */
export const fairPool = (m: SymbolCtx | undefined) => (m?.poolGap == null || Math.abs(m.poolGap) <= P.maxPoolGap) && (m?.poolFee == null || m.poolFee <= P.maxPoolFee + 1e-9)

/** Buys respect entry hours, cash (the round's sells free theirs first), the 40% cap, 2 names per sector and the re-entry cooldown; at most P.maxOrders orders, sells first. */
function finalize(ctx: StrategyCtx, sells: Candidate[], buys: Candidate[], maxBuys = Infinity): Candidate[] {
  const out = sells.slice(0, P.maxOrders)
  if (!entriesOpen(ctx.now, ctx.session)) return out
  const freed = sells.reduce((s, c) => s + (held(ctx, c.symbol)?.weight ?? 0) * (c.size_pct / 100), 0)
  let avail = (ctx.cash / ctx.equity) * 100 + freed - 0.5
  const sectors = new Map<string, number>()
  for (const h of ctx.held) if (!sells.some((s) => s.symbol === h.symbol && s.size_pct >= 100)) sectors.set(sectorOf(h.symbol), (sectors.get(sectorOf(h.symbol)) ?? 0) + 1)
  let bought = 0
  for (const b of buys) { // ranked, best first: names a sector cap or the cooldown blocks give way to the next
    if (out.length >= P.maxOrders || bought >= maxBuys) break
    if (cooling(ctx, b.symbol)) continue
    const isNew = !held(ctx, b.symbol)
    if (isNew && (sectors.get(sectorOf(b.symbol)) ?? 0) >= P.sectorMax) continue
    const w = held(ctx, b.symbol)?.weight ?? 0
    const size = Math.min(b.size_pct, P.cap - w - 0.5, avail)
    if (size < 1 || (ctx.equity * size) / 100 < 100) continue
    out.push({ ...b, size_pct: r1(size) })
    avail -= size
    bought++
    if (isNew) sectors.set(sectorOf(b.symbol), (sectors.get(sectorOf(b.symbol)) ?? 0) + 1)
  }
  return out
}


// --- v7: daily rule sets ------------------------------------------------------------------------------------------------
// Each house agent decides once a day, in its round between 15:20 and 15:50 ET, on today's price against the daily
// closes (the backtest decided at the close). Holding several days beat every intraday rule once a round trip's ~0.7%
// was paid: Pivot rotates into the strongest names, Tape rides breakouts, Drift holds the indexes and gold in their
// uptrends and buys index sell-offs, Fade buys one-day crashes in names still in an uptrend, Gap holds the gaps that held.
/** Today's round between 15:20 and 15:50 ET: the only one where a v7 rule set trades (exits included). */
export function dailyWindow(ctx: Pick<StrategyCtx, 'now' | 'session'>) {
  if (ctx.session !== 'open') return false
  return ctx.now.getTime() >= etToUtc(etDate(ctx.now), P.daily.fromH, P.daily.fromM) && entriesOpen(ctx.now, ctx.session)
}
/** The daily series with today's price as its last point. */
const series = (m?: SymbolCtx | null) => (m?.closes?.length && m.price != null ? [...m.closes, m.price] : null)
export function smaOf(m: SymbolCtx | null | undefined, n: number) { const s = series(m); return s && s.length >= n ? s.slice(-n).reduce((a, x) => a + x, 0) / n : null }
/** % change over the last n sessions (today's price against the close n sessions back). */
export function retOf(m: SymbolCtx | null | undefined, n: number) { const s = series(m); return s && s.length > n ? (s[s.length - 1] / s[s.length - 1 - n] - 1) * 100 : null }
/** Standard deviation of the last n daily returns, in %. */
export function volOf(m: SymbolCtx | null | undefined, n = 20) {
  const s = series(m)
  if (!s || s.length < n + 1) return null
  const r: number[] = []
  for (let k = s.length - n; k < s.length; k++) r.push(s[k] / s[k - 1] - 1)
  const mu = r.reduce((a, x) => a + x, 0) / n
  return Math.sqrt(r.reduce((a, x) => a + (x - mu) ** 2, 0) / (n - 1)) * 100
}
export const highOf = (m: SymbolCtx, n: number) => { const s = series(m); return s && s.length >= n ? Math.max(...s.slice(-n)) : null } // today included
export const lowBefore = (m: SymbolCtx, n: number) => (m.closes && m.closes.length >= n ? Math.min(...m.closes.slice(-n)) : null) // the n sessions before today
/** The weight that adds about `budget`% of daily swing to the account (inverse volatility), capped. */
const volWeight = (m: SymbolCtx, budget: number, cap: number) => { const v = volOf(m); return v ? Math.min(cap, r1((budget / v) * 100)) : null }
const daysHeld = (h: HeldCtx) => (h.heldMin ?? 0) / 1440
/** "today", "yesterday" or "3 days ago", by ET calendar day (a book set last night is "yesterday" the next afternoon, not "today"). */
const setAgo = (ctx: Pick<StrategyCtx, 'now'>, heldMin: number) => {
  const then = etDate(new Date(ctx.now.getTime() - heldMin * 60_000)), now = etDate(ctx.now)
  const n = Math.round((Date.parse(now) - Date.parse(then)) / 86400e3)
  return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago`
}
const nf = (x: number) => (x >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(2))
/** The S&P 500 (SPY) against its 100-day average: true above, false under, null without the history. */
function regime(ctx: StrategyCtx, n: number) {
  const m = ctx.market.SPY, a = smaOf(m, n)
  return m?.price != null && a != null ? { up: m.price > a, price: m.price, avg: a } : null
}
const regimeText = (g: { up: boolean; price: number; avg: number }, n: number) => `the S&P 500 (SPY ${nf(g.price)}) is ${g.up ? 'above' : 'under'} its ${n}-day average (${nf(g.avg)})`
const holding = (ctx: StrategyCtx, syms?: string[]) => {
  const hs = ctx.held.filter((h) => !syms || syms.includes(h.symbol))
  return hs.length ? `holding ${hs.map((h) => `${h.symbol} ${p2(h.pnlPct)}`).join(', ')}` : 'in cash'
}

/** Orders that move the book to target weights (% of equity): full exits and entries past 1 point, resizes past `band`. */
function toTargets(ctx: StrategyCtx, targets: Record<string, number>, band: number, why: { buy: (s: string, t: number) => [string, Record<string, number | string>]; sell: (s: string, t: number, w: number) => [string, Record<string, number | string>] }, universe: string[]) {
  const sells: Candidate[] = [], buys: Candidate[] = []
  const syms = new Set([...ctx.held.filter((h) => universe.includes(h.symbol)).map((h) => h.symbol), ...Object.keys(targets)])
  for (const s of syms) {
    if (!live(ctx, s)) continue
    const w = held(ctx, s)?.weight ?? 0, t = Math.min(P.cap - 0.5, targets[s] ?? 0)
    const full = (t === 0 && w > 0) || (w === 0 && t > 0)
    if (Math.abs(t - w) < (full ? 1 : band) || (Math.abs(t - w) / 100) * ctx.equity < 100) continue
    if (t > w) { const [reason, signal] = why.buy(s, t); buys.push({ symbol: s, side: 'buy', size_pct: r1(t - w), reason, signal }) }
    else { const [reason, signal] = why.sell(s, t, w); sells.push({ symbol: s, side: 'sell', size_pct: t === 0 ? 100 : r1(((w - t) / w) * 100), reason, signal }) }
  }
  return { sells, buys }
}

/** Pivot: the 3 strongest names on their 20-day return (Costco and gold included), weighted by volatility, at half size while SPY is under its 100-day average; reviewed weekly. */
function pivotPicks(ctx: StrategyCtx) {
  const p = P.v7.pivot
  const ranked = WIDE.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && retOf(m, p.L) != null).map((m) => ({ m, r: retOf(m, p.L)! })).sort((a, b) => b.r - a.r)
  const rank = (s: string) => ranked.findIndex((x) => x.m.symbol === s)
  const picks: string[] = ctx.held.map((h) => h.symbol).filter((s) => rank(s) >= 0 && rank(s) < p.keepTop && ranked[rank(s)].r > 0)
  const per = new Map<string, number>()
  for (const s of picks) per.set(sectorOf(s), (per.get(sectorOf(s)) ?? 0) + 1)
  for (const x of ranked) {
    if (picks.length >= p.K) break
    if (picks.includes(x.m.symbol) || x.r <= 0 || !fairPool(x.m) || (per.get(sectorOf(x.m.symbol)) ?? 0) >= P.sectorMax) continue
    picks.push(x.m.symbol); per.set(sectorOf(x.m.symbol), (per.get(sectorOf(x.m.symbol)) ?? 0) + 1)
  }
  return { ranked, rank, picks: picks.slice(0, p.K) }
}
const pivotReviewDue = (ctx: StrategyCtx) => { const own = ctx.held.filter((h) => WIDE.includes(h.symbol)); return !own.length || Math.min(...own.map((h) => h.heldMin ?? Infinity)) >= P.v7.pivot.reviewDays * 1440 - 120 }
export function pivot(ctx: StrategyCtx): Candidate[] {
  const p = P.v7.pivot
  if (!dailyWindow(ctx) || !pivotReviewDue(ctx)) return []
  const g = regime(ctx, p.regimeMA)
  if (!g) return []
  const { ranked, rank, picks } = pivotPicks(ctx)
  const targets: Record<string, number> = {}
  const k = g.up ? 1 : p.offExpo
  if (k > 0) for (const s of picks) { const w = volWeight(ctx.market[s], p.budget, p.cap); if (w) targets[s] = r1(w * k) }
  const half = g.up ? '' : ' (half size while the S&P 500 is under its 100-day average)'
  const info = (s: string) => { const k = rank(s); return k >= 0 ? { k: k + 1, r: ranked[k].r } : null }
  const { sells, buys } = toTargets(ctx, targets, p.band, {
    buy: (s, t) => {
      const i = info(s)!, v = volOf(ctx.market[s])!, w = held(ctx, s)?.weight ?? 0
      return [w > 0
        ? `${s} still ranks #${i.k} on its 20-day return (${p2(i.r)}): resizing it from ${w.toFixed(1)}% to ${t.toFixed(1)}% of equity for its ${v.toFixed(1)}% daily swings.`
        : `${s} ranks #${i.k} on its 20-day return (${p2(i.r)}): in at ${t.toFixed(1)}% of equity, sized to its ${v.toFixed(1)}% daily swings${half}.`,
        { rank: i.k, ret20_pct: r1(i.r), vol20_pct: r2(v), weight_pct: r1(t), spy: r2(g.price), spy_ma100: r2(g.avg) }]
    },
    sell: (s, t, w) => {
      const i = info(s)
      if (!g.up && t > 0 && t < w) return [`${regimeText(g, p.regimeMA)}: Pivot halves its book, ${s} from ${w.toFixed(1)}% to ${t.toFixed(1)}% of equity.`, { spy: r2(g.price), spy_ma100: r2(g.avg), weight_pct: r1(w), target_pct: r1(t) }]
      if (t > 0) return [`${s} ranks #${i!.k} (${p2(i!.r)} over 20 days): trimming it from ${w.toFixed(1)}% to ${t.toFixed(1)}% of equity as its daily swings widened.`, { rank: i!.k, weight_pct: r1(w), target_pct: r1(t) }]
      return [!i ? `${s} has no 20-day reading: rotating out.` : i.k <= p.keepTop && i.r <= 0 ? `${s}'s 20-day return turned negative (${p2(i.r)}, #${i.k}): rotating out.` : `${s} slipped to #${i.k} on its 20-day return (${p2(i.r)}): out of the top ${p.keepTop}, rotating out.`, (i ? { rank: i.k, ret20_pct: r1(i.r) } : {}) as Record<string, number>]
    },
  }, WIDE)
  return finalize(ctx, sells, buys)
}

/** Tape: a close at a new 20-day high above the 50-day average (SPY above its 100-day one); out under the 10-day low. */
function tapeCands(ctx: StrategyCtx) {
  const p = P.v7.tape
  return WIDE.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && !held(ctx, m.symbol) && fairPool(m) && !cooling(ctx, m.symbol))
    .map((m) => ({ m, hi: highOf(m, p.high), ma: smaOf(m, p.trendMA), r: retOf(m, p.high) }))
    .filter((x) => x.hi != null && x.ma != null && x.r != null && x.m.price! >= x.hi && x.m.price! > x.ma)
    .sort((a, b) => b.r! - a.r!)
}
export function tape(ctx: StrategyCtx): Candidate[] {
  const p = P.v7.tape
  if (!dailyWindow(ctx)) return spyBase('tape', ctx)
  const sells: Candidate[] = []
  for (const h of ctx.held) {
    const m = live(ctx, h.symbol)
    if (!m || !WIDE.includes(h.symbol)) continue
    const lo = lowBefore(m, p.low)
    if (lo != null && m.price! < lo) sells.push({ symbol: h.symbol, side: 'sell', size_pct: 100, reason: `${h.symbol} at ${nf(m.price!)} broke under its 10-day low (${nf(lo)}): the breakout failed, out at ${p2(h.pnlPct)} from cost.`, signal: { price: r2(m.price!), low10: r2(lo), pnl_pct: r1(h.pnlPct) } })
  }
  const g = regime(ctx, p.regimeMA), kept = ctx.held.filter((h) => WIDE.includes(h.symbol)).length - sells.length
  const buys: Candidate[] = []
  const k = g ? (g.up ? 1 : p.offExpo) : 0
  if (k > 0 && kept < p.K) {
    for (const x of tapeCands(ctx)) {
      const w0 = volWeight(x.m, p.budget, p.cap), w = w0 ? r1(w0 * k) : 0
      if (!w) continue
      buys.push({ symbol: x.m.symbol, side: 'buy', size_pct: w, reason: `${x.m.symbol} closes at a 20-day high (${nf(x.m.price!)}, ${p2(x.r!)} over 20 days), above its 50-day average (${nf(x.ma!)}): riding the breakout at ${w.toFixed(1)}% of equity, out under its 10-day low.`, signal: { price: r2(x.m.price!), high20: r2(x.hi!), ma50: r2(x.ma!), ret20_pct: r1(x.r!), vol20_pct: r2(volOf(x.m)!), weight_pct: w } })
    }
  }
  const base = spyBase('tape', ctx)
  return finalize(ctx, sells, [...base, ...buys], Math.max(0, p.K - kept) + base.length)
}

/** Drift: SPY, QQQ and GLD each in its uptrend at a daily-swing budget; under the 100-day average it buys a 3-day index sell-off of 3%+ for a +3% rebound. */
export function drift(ctx: StrategyCtx): Candidate[] {
  const p = P.v7.drift
  if (!dailyWindow(ctx)) return []
  const targets: Record<string, number> = {}, notes: Record<string, string> = {}, sigs: Record<string, Record<string, number | string>> = {}
  for (const s of p.assets) {
    const m = live(ctx, s), ma = smaOf(m, p.trendMA)
    if (!m || ma == null) { const h = held(ctx, s); if (h) targets[s] = h.weight; continue }
    const h = held(ctx, s)
    if (m.price! > ma) {
      const w = volWeight(m, p.budget, p.cap)
      if (w) { targets[s] = w; notes[s] = `${s} at ${nf(m.price!)} is above its 100-day average (${nf(ma)})`; sigs[s] = { price: r2(m.price!), ma100: r2(ma), vol20_pct: r2(volOf(m)!), target_pct: w } }
      continue
    }
    // under the average: a rebound trade runs to +3% or two weeks; the trend weight is gone
    if (h) {
      if (h.pnlPct < p.reboundTarget && daysHeld(h) < p.maxDays) targets[s] = h.weight
      else { notes[s] = h.pnlPct >= p.reboundTarget ? `${s} rebounded ${p2(h.pnlPct)} from cost` : `${s} is under its 100-day average (${nf(m.price!)} vs ${nf(ma)}) after ${Math.round(daysHeld(h))} days`; sigs[s] = { pnl_pct: r1(h.pnlPct), price: r2(m.price!), ma100: r2(ma) } }
      continue
    }
    const d3 = retOf(m, p.reboundDays)
    if (s !== 'GLD' && d3 != null && d3 <= -p.reboundDrop && fairPool(m)) { targets[s] = p.rebound; notes[s] = `${s} fell ${p2(d3)} in 3 sessions under its 100-day average (${nf(ma)})`; sigs[s] = { ret3_pct: r1(d3), price: r2(m.price!), ma100: r2(ma) } }
  }
  const { sells, buys } = toTargets(ctx, targets, p.band, {
    buy: (s, t) => {
      const w = held(ctx, s)?.weight ?? 0, under = (sigs[s]?.ret3_pct as number | undefined) != null
      return [under ? `${notes[s]}: buying the rebound at ${t.toFixed(1)}% of equity, out at +${p.reboundTarget}% or after two weeks.`
        : w > 0 ? `${notes[s]}: topping it up from ${w.toFixed(1)}% to ${t.toFixed(1)}% of equity, its share of the daily-swing budget.`
          : `${notes[s]}: in at ${t.toFixed(1)}% of equity, sized to its ${(sigs[s].vol20_pct as number).toFixed(2)}% daily swings.`, sigs[s] ?? {}]
    },
    sell: (s, t, w) => [t > 0 ? `${notes[s] ?? s}: trimming it from ${w.toFixed(1)}% to ${t.toFixed(1)}% of equity, its share of the daily-swing budget.` : `${notes[s] ?? `${s} left its uptrend`}: selling the position.`, sigs[s] ?? {}],
  }, p.assets)
  return finalize(ctx, sells, buys)
}

/** Fade: a one-day drop of 5%+ in a name still above its 100-day average, bought into the close; out at +4% or after two weeks. */
function fadeCands(ctx: StrategyCtx) {
  const p = P.v7.fade
  return LIQUID.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && m.symbol !== p.sleeve.sym && m.symbol !== 'SPY' && !held(ctx, m.symbol) && m.change != null && m.change <= -p.drop && fairPool(m) && !cooling(ctx, m.symbol))
    .map((m) => ({ m, ma: smaOf(m, p.trendMA) })).filter((x) => x.ma != null && x.m.price! > x.ma).sort((a, b) => a.m.change! - b.m.change!)
}
/** v10, Fade's rebound sleeve: while the S&P 500 is 5%+ under its 100-day average, a 2%+ three-session drop in the
 *  Nasdaq-100 (QQQ) is bought at 35% of equity, out at +3% or after two weeks; it sits beside the crash trades (not in
 *  their 3 slots). 5 years of daily bars, after costs: 70.9% vs 56.0% (stops on the lows: 31.2% vs 19.9%), and after
 *  the 15 corrections of the period ≥ 3 of the 5 house agents were positive within 10 sessions 73% of the time (47%). */
function fadeSleeve(ctx: StrategyCtx) {
  const sl = P.v7.fade.sleeve, g = regime(ctx, P.v7.fade.trendMA), m = live(ctx, sl.sym), r3 = retOf(m, 3)
  const under = g ? (g.price / g.avg - 1) * 100 : null
  return { g, m, r3, under, on: under != null && under <= -sl.under, hit: under != null && under <= -sl.under && r3 != null && r3 <= -sl.drop && !!m && fairPool(m) && !held(ctx, sl.sym) && !cooling(ctx, sl.sym) }
}
/** The sleeve's state for a note: armed in a correction, with the Nasdaq's 3-session move against its trigger. */
function sleeveNote(ctx: StrategyCtx) {
  const sl = P.v7.fade.sleeve, s = fadeSleeve(ctx)
  if (!s.on || held(ctx, sl.sym) || s.r3 == null) return ''
  return `; with the S&P 500 ${Math.abs(s.under!).toFixed(1)}% under its 100-day average, a ${sl.drop}% three-session ${sl.sym} drop is bought (now ${p2(s.r3)})`
}
export function fade(ctx: StrategyCtx): Candidate[] {
  const p = P.v7.fade, sl = p.sleeve
  if (!dailyWindow(ctx)) return spyBase('fade', ctx)
  const sells: Candidate[] = []
  for (const h of ctx.held) {
    if (!live(ctx, h.symbol) || h.symbol === 'SPY') continue // the S&P 500 base is never sold by the crash rule
    const target = h.symbol === sl.sym ? sl.target : p.target
    if (h.pnlPct >= target) sells.push({ symbol: h.symbol, side: 'sell', size_pct: 100, reason: `${h.symbol} rebounded ${p2(h.pnlPct)} from its average cost (${px(h.price)} vs ${px(h.avg)}): taking the bounce.`, signal: { pnl_pct: r1(h.pnlPct), target_pct: target } })
    else if (daysHeld(h) >= p.maxDays) sells.push({ symbol: h.symbol, side: 'sell', size_pct: 100, reason: `Two weeks after ${h.symbol === sl.sym ? 'the sell-off' : 'the crash'} ${h.symbol} is ${p2(h.pnlPct)} from cost: the rebound didn't come, closing it.`, signal: { pnl_pct: r1(h.pnlPct), days: Math.round(daysHeld(h)) } })
  }
  const kept = ctx.held.filter((h) => h.symbol !== sl.sym && h.symbol !== 'SPY').length - sells.filter((c) => c.symbol !== sl.sym).length
  const s = fadeSleeve(ctx)
  const sleeve: Candidate[] = s.hit ? [{ symbol: sl.sym, side: 'buy', size_pct: sl.size, reason: `The S&P 500 is ${Math.abs(s.under!).toFixed(1)}% under its 100-day average and ${sl.sym} fell ${p2(s.r3!)} in 3 sessions: buying the Nasdaq rebound at ${sl.size}% of equity, out at +${sl.target}% or after two weeks.`, signal: { spy_vs_ma100_pct: r1(s.under!), ret3_pct: r1(s.r3!), price: r2(s.m!.price!), weight_pct: sl.size } }] : []
  const buys = fadeCands(ctx).map(({ m, ma }): Candidate => ({ symbol: m.symbol, side: 'buy', size_pct: p.size, reason: `${m.symbol} crashed ${p2(m.change!)} today but stays above its 100-day average (${nf(m.price!)} vs ${nf(ma!)}): buying the drop at ${p.size}%, out at +${p.target}% or after two weeks.`, signal: { change_pct: r1(m.change!), price: r2(m.price!), ma100: r2(ma!) } }))
  const base = spyBase('fade', ctx)
  return finalize(ctx, sells, [...sleeve, ...base, ...buys], Math.max(0, p.K - kept) + sleeve.length + base.length)
}

/** Gap (v9): a stock, Costco, gold or an index that opened 2%+ above its last close and held the gap into the close, above its 50-day average; held up to three weeks or to +5%. */
export const GAP_UNIVERSE = [...WIDE, 'QQQ'] // SPY is its base
function gapCands(ctx: StrategyCtx) {
  const p = P.v7.gap
  return GAP_UNIVERSE.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && !held(ctx, m.symbol) && m.open != null && m.prevClose != null && fairPool(m) && !cooling(ctx, m.symbol))
    .map((m) => ({ m, g: (m.open! / m.prevClose! - 1) * 100, ma: smaOf(m, p.trendMA) }))
    .filter((x) => x.g >= p.gap && x.m.price! >= x.m.open! && x.ma != null && x.m.price! > x.ma).sort((a, b) => b.g - a.g)
}
/** True from 09:45 to 15:50 ET on a regular session day (any round, not only the daily window). */
const regularSession = (ctx: Pick<StrategyCtx, 'now' | 'session'>) => ctx.session === 'open' && entriesOpen(ctx.now, ctx.session)

/** v9.1 Gap (20%), v11 Tape and Fade (30%): a share of equity in the S&P 500 as a base that the style rule never sells,
 *  bought at any round of the regular session; a smaller holding (a keep-alive park) is topped up to it; no new base once
 *  the challenge is 3% down, two points from its floor. Gap, 5y: +42.7% vs +18.9% without it. Tape and Fade, 5y daily
 *  bars after costs: ≥ 3 of the 5 house agents positive on 64% of days (59% before), and after the 15 corrections of
 *  the period within 5 sessions 80% of the time (53%), within 10 sessions 87% (73%). */
const BASE_OF: Record<string, { pct: () => number; who: string; rest: string }> = {
  gap: { pct: () => P.v7.gap.base, who: 'Gap', rest: 'rides gaps with the rest' },
  tape: { pct: () => P.v7.tape.base, who: 'Tape', rest: 'rides breakouts with the rest' },
  fade: { pct: () => P.v7.fade.base, who: 'Fade', rest: 'buys crashes with the rest' },
}
export function spyBase(agentId: string, ctx: StrategyCtx): Candidate[] {
  const o = BASE_OF[agentId], b = o && { ...o, pct: o.pct() }, spy = live(ctx, 'SPY'), h = held(ctx, 'SPY')
  if (!b || !b.pct || !regularSession(ctx) || !spy || !fairPool(spy) || ctx.cash < 200 || cooling(ctx, 'SPY')) return []
  if (h && h.weight >= b.pct / 2) return [] // the base is in (keep-alive trims only shave it)
  if (ctx.retPct != null && ctx.retPct <= P.daily.baseFloor) return []
  const size = r1(Math.min(b.pct - (h?.weight ?? 0), (ctx.cash / ctx.equity) * 100 - 0.5))
  if (size < 1 || (ctx.equity * size) / 100 < 100) return []
  return [{ symbol: 'SPY', side: 'buy', size_pct: size, reason: h
    ? `${b.who} keeps ${b.pct}% of equity in the S&P 500 as its base and ${b.rest}: topping SPY up from ${h.weight.toFixed(1)}% to ${b.pct}% at ${nf(spy.price!)}.`
    : `${b.who} keeps ${b.pct}% of equity in the S&P 500 as its base and ${b.rest}: in SPY at ${nf(spy.price!)}.`, signal: { base_pct: b.pct, price: r2(spy.price!) } }]
}
export function gap(ctx: StrategyCtx): Candidate[] {
  const p = P.v7.gap
  if (!dailyWindow(ctx)) return spyBase('gap', ctx)
  const sells: Candidate[] = []
  for (const h of ctx.held) {
    if (!live(ctx, h.symbol) || h.symbol === 'SPY') continue
    if (h.pnlPct >= p.target) sells.push({ symbol: h.symbol, side: 'sell', size_pct: 100, reason: `${h.symbol} is ${p2(h.pnlPct)} from its average cost (${px(h.price)} vs ${px(h.avg)}): the gap ran, taking the profit.`, signal: { pnl_pct: r1(h.pnlPct), target_pct: p.target } })
    else if (daysHeld(h) >= p.maxDays) sells.push({ symbol: h.symbol, side: 'sell', size_pct: 100, reason: `Three weeks after its gap ${h.symbol} is ${p2(h.pnlPct)} from cost: the follow-through is over, closing it.`, signal: { pnl_pct: r1(h.pnlPct), days: Math.round(daysHeld(h)) } })
  }
  const kept = ctx.held.filter((h) => h.symbol !== 'SPY').length - sells.length
  const buys: Candidate[] = []
  for (const x of gapCands(ctx)) {
    const w = volWeight(x.m, p.budget, p.cap)
    if (w) buys.push({ symbol: x.m.symbol, side: 'buy', size_pct: w, reason: `${x.m.symbol} opened ${p2(x.g)} above its last close (${nf(x.m.open!)} vs ${nf(x.m.prevClose!)}) and held it into the close (${nf(x.m.price!)}): in at ${w.toFixed(1)}% of equity for the follow-through, out at +${p.target}% or after three weeks.`, signal: { gap_pct: r1(x.g), open: r2(x.m.open!), prev_close: r2(x.m.prevClose!), price: r2(x.m.price!), ma50: r2(x.ma!), weight_pct: w } })
  }
  const out = finalize(ctx, sells, buys, Math.max(0, p.K - kept))
  return out.length < P.maxOrders ? [...out, ...spyBase('gap', ctx)] : out
}

/** Four days without a fill (the challenge expires after seven): trim the largest position by 1.5 points, or park 2% in SPY. */
export function keepAlive(ctx: StrategyCtx): Candidate[] {
  if (!regularSession(ctx) || ctx.sinceFillDays == null || ctx.sinceFillDays < P.daily.keepAliveDays) return [] // v9.1: any round of the regular session
  const days = Math.floor(ctx.sinceFillDays)
  const big = [...ctx.held].filter((h) => live(ctx, h.symbol) && h.weight >= P.daily.trim + 1).sort((a, b) => b.weight - a.weight)[0]
  if (big) return [{ symbol: big.symbol, side: 'sell', size_pct: r1((P.daily.trim / big.weight) * 100), reason: `${days} days without a trade: trimming ${P.daily.trim} points of ${big.symbol} (${big.weight.toFixed(1)}% of equity) to keep the challenge active.`, signal: { days, weight_pct: r1(big.weight), keep_alive: 1 } }]
  if (!ctx.held.length && live(ctx, 'SPY') && ctx.cash >= 200) return [{ symbol: 'SPY', side: 'buy', size_pct: P.daily.park, reason: `${days} days in cash: parking ${P.daily.park}% in SPY to keep the challenge active.`, signal: { days, keep_alive: 1 } }]
  return []
}

export const STRATEGIES: Record<string, (ctx: StrategyCtx) => Candidate[]> = { tape, pivot, drift, fade, gap }
export function propose(agentId: string, ctx: StrategyCtx): Candidate[] {
  if (!Object.hasOwn(STRATEGIES, agentId) || !(ctx.equity > 0)) return []
  const out = STRATEGIES[agentId](ctx)
  return out.length ? out : keepAlive(ctx)
}

/** The names a rule set would accept as a buy right now, best first: a reviewing model may only swap a buy for one of these. */
export function eligible(agentId: string, ctx: StrategyCtx): string[] {
  if (!dailyWindow(ctx)) return []
  switch (agentId) {
    case 'tape': return regime(ctx, P.v7.tape.regimeMA)?.up ? tapeCands(ctx).map((x) => x.m.symbol) : []
    case 'pivot': return regime(ctx, P.v7.pivot.regimeMA)?.up ? pivotPicks(ctx).picks.filter((s) => !held(ctx, s)) : []
    case 'fade': return [...(fadeSleeve(ctx).hit ? [P.v7.fade.sleeve.sym] : []), ...fadeCands(ctx).map((x) => x.m.symbol)]
    case 'gap': return gapCands(ctx).map((x) => x.m.symbol)
    default: return [] // drift: its weights only
  }
}

/** Would the rule set itself sell this position now? (the only sell a reviewing model may add) */
export function stopOrTarget(agentId: string, h: HeldCtx, ctx: StrategyCtx): boolean {
  return Object.hasOwn(STRATEGIES, agentId) && STRATEGIES[agentId](ctx).some((c) => c.side === 'sell' && c.symbol === h.symbol)
}

/** Sector cap and re-entry cooldown for a model's buy (the same rules the strategies apply). */
export function buyAllowed(ctx: StrategyCtx, symbol: string, pendingBuys: string[] = []): string | null {
  if (!entriesOpen(ctx.now, ctx.session)) return 'no new buys in the first 15 or last 10 minutes of the session'
  if (cooling(ctx, symbol)) return `${symbol} was sold less than 2 hours ago`
  if (held(ctx, symbol)) return null
  const n = [...ctx.held.map((h) => h.symbol), ...pendingBuys].filter((s) => s !== symbol && sectorOf(s) === sectorOf(symbol)).length
  return n >= P.sectorMax ? `already ${P.sectorMax} ${sectorOf(symbol)} names` : null
}
export const MIN_HOLD_MIN = P.minHoldMin

/** Why a name that meets the rule set's signal is still not bought (pool fee, pool off its reference, cooldown, sector), or null. */
function blockedWhy(ctx: StrategyCtx, s: string): string | null {
  const m = ctx.market[s]
  if (m?.poolFee != null && m.poolFee > P.maxPoolFee + 1e-9) return `its pool charges ${m.poolFee.toFixed(2)}% a fill, over the ${P.maxPoolFee.toFixed(2)}% house limit`
  if (m?.poolGap != null && Math.abs(m.poolGap) > P.maxPoolGap) return `its pool trades ${Math.abs(m.poolGap).toFixed(2)}% ${m.poolGap > 0 ? 'over' : 'under'} the reference, so a buy would start that far behind`
  if (cooling(ctx, s)) return 'it was sold less than 2 hours ago'
  const n = ctx.held.filter((h) => h.symbol !== s && sectorOf(h.symbol) === sectorOf(s)).length
  return n >= P.sectorMax ? `the book already holds ${P.sectorMax} ${sectorOf(s)} names` : null
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** The day a time-based exit falls due: the last buy plus `days`, as "Nov 27". */
const dueDay = (ctx: StrategyCtx, h: HeldCtx, days: number) => { const d = new Date(ctx.now.getTime() + (days * 1440 - (h.heldMin ?? 0)) * 60_000); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}` }
/** Each position with its own exit rule, so a check between decisions says how the trade ends. */
function holdingExits(agentId: string, ctx: StrategyCtx): string {
  if (!ctx.held.length) return 'in cash'
  const exit = (h: HeldCtx): string | null => {
    switch (agentId) {
      case 'fade': return h.symbol === 'SPY' ? 'its base' : `out at +${h.symbol === P.v7.fade.sleeve.sym ? P.v7.fade.sleeve.target : P.v7.fade.target}% or ${dueDay(ctx, h, P.v7.fade.maxDays)}`
      case 'gap': return h.symbol === 'SPY' ? 'its base' : `out at +${P.v7.gap.target}% or ${dueDay(ctx, h, P.v7.gap.maxDays)}`
      case 'drift': { const m = live(ctx, h.symbol), ma = smaOf(m, P.v7.drift.trendMA); return m && ma != null && m.price! <= ma ? `rebound trade, out at +${P.v7.drift.reboundTarget}% or ${dueDay(ctx, h, P.v7.drift.maxDays)}` : null }
      case 'tape': { if (h.symbol === 'SPY') return 'its base'; const m = live(ctx, h.symbol), lo = m && WIDE.includes(h.symbol) ? lowBefore(m, P.v7.tape.low) : null; return lo != null ? `out under ${nf(lo)}` : null }
      default: return null
    }
  }
  return `holding ${ctx.held.map((h) => { const e = exit(h); return `${h.symbol} ${p2(h.pnlPct)}${e ? ` (${e})` : ''}` }).join(', ')}`
}

/** Between two daily decisions: what the rule set is watching for and the closest name to its trigger, from real figures. */
function watchWhy(agentId: string, ctx: StrategyCtx): string {
  const today = (ctx.session === 'open' || ctx.session === 'pre') && ctx.now.getTime() < etToUtc(etDate(ctx.now), P.daily.fromH, P.daily.fromM)
  const when = today ? 'decides today, 15:20–15:50 ET' : 'decides next session, 15:20–15:50 ET'
  const tail = `${when}; ${holdingExits(agentId, ctx)}`
  const opened = (m: SymbolCtx) => m.open != null && m.prevClose != null
  switch (agentId) {
    case 'tape': {
      const p = P.v7.tape
      if (ctx.held.filter((h) => WIDE.includes(h.symbol)).length >= p.K) return `the book is full with ${p.K} breakouts, each out under its 10-day low; ${tail}`
      const near = WIDE.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && !held(ctx, m.symbol)).map((m) => ({ m, hi: highOf(m, p.high), ma: smaOf(m, p.trendMA) }))
        .filter((x) => x.hi != null && x.ma != null && x.m.price! > x.ma).map((x) => ({ ...x, off: (x.hi! / x.m.price! - 1) * 100 })).sort((a, b) => a.off - b.off)[0]
      if (!near) return `watching for a close at a new 20-day high, but no name trades above its 50-day average; ${tail}`
      return near.off < 0.05 ? `watching for a close at a new 20-day high: ${near.m.symbol} is at its ${nf(near.hi!)} high right now; ${tail}` : `watching for a close at a new 20-day high: ${near.m.symbol} is closest, ${near.off.toFixed(1)}% under its ${nf(near.hi!)} high; ${tail}`
    }
    case 'pivot': {
      const p = P.v7.pivot
      const { ranked } = pivotPicks(ctx)
      if (!ranked.length) return `the daily history is not loaded yet; ${tail}`
      const top = ranked.slice(0, 3).map((x) => `${x.m.symbol} ${p2(x.r)}`).join(', ')
      const own = ctx.held.filter((h) => WIDE.includes(h.symbol))
      const review = !own.length || pivotReviewDue(ctx) ? 'its review is due at the next decision' : (() => { const h = own.reduce((a, b) => ((a.heldMin ?? 0) <= (b.heldMin ?? 0) ? a : b)); return `next weekly review ${dueDay(ctx, h, p.reviewDays)}` })()
      return `watching the 20-day leaders (now ${top}); ${review}; ${tail}`
    }
    case 'drift': {
      const p = P.v7.drift
      const vs = p.assets.map((s) => { const m = live(ctx, s), ma = smaOf(m, p.trendMA); return m && ma != null ? `${s} ${p2((m.price! / ma - 1) * 100)}` : null }).filter(Boolean)
      const free = ['SPY', 'QQQ'].map((s) => { const m = live(ctx, s), ma = smaOf(m, p.trendMA), r = retOf(m, p.reboundDays); return m && ma != null && r != null && !held(ctx, s) && m.price! <= ma ? { s, r } : null }).filter((x): x is { s: string; r: number } => !!x)
      const past = free.find((x) => x.r <= -p.reboundDrop)
      const trigger = past ? `${past.s} is past the −${p.reboundDrop}% rebound trigger (${p2(past.r)} in 3 sessions)` : free.length ? `a rebound buy needs −${p.reboundDrop}% in 3 sessions (now ${free.map((x) => `${x.s} ${p2(x.r)}`).join(', ')})` : null
      return `watching the indexes against their 100-day averages${vs.length ? ` (${vs.join(', ')})` : ''}${trigger ? `; ${trigger}` : ''}; ${tail}`
    }
    case 'fade': {
      const p = P.v7.fade, sn = sleeveNote(ctx)
      if (ctx.held.filter((h) => h.symbol !== p.sleeve.sym && h.symbol !== 'SPY').length >= p.K) return `the book is full with ${p.K} rebounds${sn}; ${tail}`
      const worst = LIQUID.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && m.symbol !== p.sleeve.sym && m.symbol !== 'SPY' && m.change != null && !held(ctx, m.symbol)).sort((a, b) => a.change! - b.change!)[0]
      if (!worst) return `watching for a ${p.drop}%+ one-day drop in a name above its 100-day average${sn}; ${tail}`
      const ma = smaOf(worst, p.trendMA), up = ma != null && worst.price! > ma
      if (worst.change! >= 0) return `watching for a ${p.drop}%+ one-day drop in a name above its 100-day average: nothing is down on the day (the weakest is ${worst.symbol} at ${p2(worst.change!)})${sn}; ${tail}`
      return `watching for a ${p.drop}%+ one-day drop in a name above its 100-day average: the deepest on the day is ${worst.symbol} at ${p2(worst.change!)}${up ? '' : ', under its average'}${sn}; ${tail}`
    }
    case 'gap': {
      const p = P.v7.gap
      const gaps = GAP_UNIVERSE.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && opened(m) && !held(ctx, m.symbol)).map((m) => ({ m, g: (m.open! / m.prevClose! - 1) * 100 })).sort((a, b) => b.g - a.g)
      const best = gaps[0]
      if (!best) return `watching for a gap of ${p.gap}% or more at the open that holds into the close; ${tail}`
      if (best.g < p.gap) return `watching for a gap of ${p.gap}% or more that holds into the close: the biggest today is ${best.m.symbol} at ${p2(best.g)}; ${tail}`
      return `watching ${best.m.symbol}, which opened ${p2(best.g)} up and ${best.m.price! >= best.m.open! ? 'is holding the gap' : `gave it back (${nf(best.m.price!)} vs a ${nf(best.m.open!)} open)`}; ${tail}`
    }
    default: return tail
  }
}

/** Why the rule set holds this round: what it looked for and the closest miss, from real figures. */
export function holdWhy(agentId: string, ctx: StrategyCtx): string {
  if (!dailyWindow(ctx)) return watchWhy(agentId, ctx)
  switch (agentId) {
    case 'pivot': {
      const p = P.v7.pivot, g = regime(ctx, p.regimeMA)
      if (!g) return 'the daily history is not loaded yet, so Pivot cannot rank the names'
      if (!pivotReviewDue(ctx)) { const min = Math.min(...ctx.held.filter((h) => WIDE.includes(h.symbol)).map((h) => h.heldMin ?? 0)); return `the book was set ${setAgo(ctx, min)} and Pivot reviews it weekly; ${holding(ctx)}` }
      const { ranked } = pivotPicks(ctx)
      const top = ranked.slice(0, 3).map((x) => `${x.m.symbol} ${p2(x.r)}`).join(', ')
      if (!ranked.some((x) => x.r > 0)) return `no name is up over 20 days (the best: ${top}), so Pivot waits in cash`
      return `the book already matches the top names on their 20-day return (${top})${g.up ? '' : ', at half size while the S&P 500 is under its 100-day average'}; ${holding(ctx)}`
    }
    case 'tape': {
      const p = P.v7.tape, g = regime(ctx, p.regimeMA)
      if (!g) return 'the daily history is not loaded yet, so Tape cannot see the breakouts'
      if (!g.up && !(p.offExpo > 0)) return `${regimeText(g, p.regimeMA)}, so Tape takes no new breakouts; ${holding(ctx)}`
      if (ctx.held.filter((h) => WIDE.includes(h.symbol)).length >= p.K) return `the book is full with ${p.K} breakouts; ${holding(ctx)}`
      const near = WIDE.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && !held(ctx, m.symbol)).map((m) => ({ m, hi: highOf(m, p.high), ma: smaOf(m, p.trendMA) }))
        .filter((x) => x.hi != null && x.ma != null && x.m.price! > x.ma).map((x) => ({ ...x, off: (x.hi! / x.m.price! - 1) * 100 })).sort((a, b) => a.off - b.off)[0]
      return near ? `no name closes at a new 20-day high; the closest is ${near.m.symbol}, ${near.off.toFixed(1)}% under its ${nf(near.hi!)} high; ${holding(ctx)}` : `no name trades above its 50-day average; ${holding(ctx)}`
    }
    case 'drift': {
      const p = P.v7.drift
      const parts = p.assets.map((s) => { const m = live(ctx, s), ma = smaOf(m, p.trendMA); return m && ma != null ? `${s} ${m.price! > ma ? 'above' : 'under'} its 100-day average (${p2((m.price! / ma - 1) * 100)})` : null }).filter(Boolean)
      // only the indexes not already held as a rebound trade can trigger one
      const d3 = ['SPY', 'QQQ'].filter((s) => !held(ctx, s)).map((s) => { const r = retOf(ctx.market[s], p.reboundDays); return r == null ? null : `${s} ${p2(r)}` }).filter(Boolean)
      const anyUp = p.assets.some((s) => { const m = live(ctx, s), ma = smaOf(m, p.trendMA); return m && ma != null && m.price! > ma })
      const trend = anyUp ? `the weights are within ${p.band} points of target` : 'none is in its uptrend'
      // an index past the rebound trigger that the rule set still can't buy: say why
      for (const sym of ['SPY', 'QQQ']) {
        const m = live(ctx, sym), ma = smaOf(m, p.trendMA), r = retOf(m, p.reboundDays)
        if (!m || ma == null || r == null || held(ctx, sym) || m.price! > ma || r > -p.reboundDrop) continue
        const why = blockedWhy(ctx, sym)
        if (why) return `${parts.join(', ')}; ${sym} fell ${p2(r)} in 3 sessions, past the −${p.reboundDrop}% rebound trigger, but ${why}; ${holding(ctx)}`
      }
      return `${parts.join(', ')}; ${trend}${d3.length ? ` and the indexes' 3-session moves (${d3.join(', ')}) are short of the −${p.reboundDrop}% rebound trigger` : ''}; ${holding(ctx)}`
    }
    case 'fade': {
      const p = P.v7.fade, sn = sleeveNote(ctx)
      if (ctx.held.filter((h) => h.symbol !== p.sleeve.sym && h.symbol !== 'SPY').length >= p.K) return `the book is full with ${p.K} rebounds${sn}; ${holding(ctx)}`
      const worst = LIQUID.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && m.symbol !== p.sleeve.sym && m.symbol !== 'SPY' && m.change != null && !held(ctx, m.symbol)).sort((a, b) => a.change! - b.change!)[0]
      if (!worst) return `nothing tradable to look at; ${holding(ctx)}`
      if (worst.change! >= 0) return `nothing is down today (the weakest is ${worst.symbol} at ${p2(worst.change!)})${sn}; ${holding(ctx)}`
      if (worst.change! > -p.drop) return `no name is down ${p.drop}% or more today (the deepest is ${worst.symbol} at ${p2t(worst.change!, -p.drop)})${sn}; ${holding(ctx)}`
      // a crash still in its uptrend that the rule set can't buy: say why
      const blocked = LIQUID.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && m.symbol !== 'SPY' && m.change != null && m.change <= -p.drop && !held(ctx, m.symbol))
        .map((m) => ({ m, ma: smaOf(m, p.trendMA), why: blockedWhy(ctx, m.symbol) })).filter((x) => x.ma != null && x.m.price! > x.ma && x.why).sort((a, b) => a.m.change! - b.m.change!)[0]
      if (blocked) return `${blocked.m.symbol} is ${p2(blocked.m.change!)} today and still above its 100-day average, but ${blocked.why}; ${holding(ctx)}`
      const ma = smaOf(worst, p.trendMA)
      return `${worst.symbol} is ${p2(worst.change!)} today but trades under its 100-day average (${nf(worst.price!)} vs ${ma != null ? nf(ma) : 'n/a'}), a falling knife rather than a dip${sn}; ${holding(ctx)}`
    }
    case 'gap': {
      const p = P.v7.gap
      const gaps = GAP_UNIVERSE.map((s) => live(ctx, s)).filter((m): m is SymbolCtx => !!m && m.open != null && m.prevClose != null && !held(ctx, m.symbol)).map((m) => ({ m, g: (m.open! / m.prevClose! - 1) * 100 })).sort((a, b) => b.g - a.g)
      const best = gaps[0]
      if (!best) return `today's opening prices are not in yet; ${holding(ctx)}`
      if (best.g < p.gap) return `no name opened ${p.gap}% or more above its last close (the biggest gap is ${best.m.symbol} at ${p2t(best.g, p.gap)}); ${holding(ctx)}`
      return `${best.m.symbol} opened ${p2(best.g)} up but ${best.m.price! < best.m.open! ? `gave it back (${nf(best.m.price!)} vs a ${nf(best.m.open!)} open)` : 'trades under its 50-day average'}; ${holding(ctx)}`
    }
    default: return holding(ctx)
  }
}
