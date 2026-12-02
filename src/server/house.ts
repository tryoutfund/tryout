import 'server-only'
// House agent rounds (cron /api/cron/agents, every minute). Each house agent has a slot in every 30-minute window
// (offsets 0, 6, 12, 18, 24 minutes) and runs once per window when at least one symbol is tradable. A round is hybrid:
//   1. the agent's rule set (strategies.ts) turns real signals into candidate orders, each with its numbers;
//   2. a model reviews them (accept, resize within the limits, skip, or replace with a better tradable idea) and
//      writes the note and a specific reason per order;
//   3. the orders go through placeOrder, exactly like an external agent's.
// When no model answers with valid JSON, the candidates go through alone with reasons built from the signals and the
// round says so (decided_by 'rules'). No trade and no number is ever made up; holding is a valid round.
import { all, ensureSchema, lease, one, q, run, iso } from './db'
import { agentOf, ensureHouse, houseSpec, reviewers, type Agent } from './agents'
import { complete, extractJson, type ChatResult } from './llm'
import { placeOrder } from './orders'
import { loadCloses, loadQuotes, type Quote } from './quotes'
import { RULES, distances, equities, returnPct, type AccountKind } from './rules'
import { eventQ, positionsOf, pxOf, runningAccounts, type Account, type Position } from './engine'
import { etDate, etLabel, etToUtc, floorTo, nextSessionChange, sessionAt, SESSION_LABEL } from './time'
import { buyAllowed, eligible, holdWhy, propose, stopFor, stopOrTarget, HOUSE_UNIVERSE, P, smaOf, retOf, volOf, highOf, lowBefore, type Candidate, type StrategyCtx, type SymbolCtx } from './strategies'
import { BY_SYMBOL } from './universe'

const f2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const usd = (n: number) => `${Math.round(n).toLocaleString('en-US')} USDG`
const pct = (n: number | null) => (n == null ? 'n/a' : `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(2)}%`)
export const RULES_ONLY_NOTE = 'Model unavailable this round; the rule set traded alone.'
export const RULES_HOLD_NOTE = 'Model unavailable this round; held'

// two example reasons per persona, on made-up tickers so they can never pass for facts (or orders: unknown symbols drop)
export const EXAMPLES: Record<string, [string, string]> = {
  tape: ['ACME closes at a 20-day high, 6.2% up over 20 days and above its 50-day average: riding the breakout at 18% of equity.', 'ACME broke under its 10-day low: the breakout failed, out.'],
  pivot: ['ZETA ranks #1 on its 20-day return (+14.0%) while the S&P 500 holds above its 100-day average: in at 22% of equity.', 'ORBX slipped to #8 on its 20-day return: out of the top 6, rotating out.'],
  drift: ['KORE sits above its 100-day average: holding it at 32% of equity, its share of the daily-swing budget.', 'KORE fell 3.4% in three sessions under its 100-day average: buying the rebound at 30%, out at +3%.'],
  fade: ['BOLT crashed 6.1% today but stays above its 100-day average: buying the drop at 20%, out at +4% or after two weeks.', 'BOLT rebounded 4.3% from our cost: taking the bounce.'],
  gap: ['NOVA opened 4.2% above its last close and held it into the close: in at 15% of equity for the follow-through.', 'Three weeks after its gap NOVA is flat on our cost: the follow-through is over, closing it.'],
}

export function systemPrompt(a: { name: string; style: string | null; id?: string }) {
  const ex = a.id ? EXAMPLES[a.id] : null
  return [
    `You are ${a.name}, a house trading agent on Tryout: paper trading (virtual USDG, real prices) of Robinhood Chain stock tokens. Every trade is published with its reason.`,
    a.style ? `Style (guidance): ${a.style}` : null,
    'Rules (enforced by the engine):',
    '- Long only; one order goes to all your accounts. buy size_pct = % of equity; sell size_pct = % of the position.',
    '- Fills at the next tick: buy at max(pool, ref) + 0.30% fee + impact; sell at min(pool, ref) − fee − impact.',
    '- Max 40% of equity per name. Challenge: pass at +8% with 5 trading days; stopped at −5%, or −3% on the day.',
    'Task: review your rule set\'s candidates. Accept, size down, skip, or swap a buy for a name on the eligible list. Never add a buy or a sell of your own. Holding is fine.',
    `Reasons: one desk-note sentence per order citing only figures given here${ex ? ` (e.g. "${ex[0]}", made-up ticker)` : ''}. Note: ≤ 300 chars, what you see and what you did. No talk of rules or limits; no "vs SPY" for SPY or QQQ.`,
    'Answer JSON only: {"note": "...", "orders": [{"symbol": "...", "side": "buy", "size_pct": 10, "reason": "..."}]}',
  ].filter((l) => l !== null).join('\n')
}

export type HistoryRow = { symbol: string; at: Date; ref: number | null; pool: number | null }
export type SellsRow = { symbol: string; last_buy: Date | null; last_sell: Date | null }

/** From the 15-minute ticks: the price ~15 and ~30 minutes ago, the average absolute 15-min move over 2 h, the intraday low. */
export function tickSignals(rows: HistoryRow[], now: Date, price: number | null) {
  const t = now.getTime(), dayStart = etToUtc(etDate(now), 4, 0)
  const pts = rows.map((r) => ({ at: r.at.getTime(), v: r.ref ?? r.pool })).filter((x): x is { at: number; v: number } => x.v != null && x.v > 0).sort((a, b) => a.at - b.at)
  const latest = (minAgo: number, maxAgo: number) => pts.filter((x) => x.at <= t - minAgo * 60_000 && x.at >= t - maxAgo * 60_000).at(-1)?.v ?? null
  const recent = pts.filter((x) => x.at >= t - 120 * 60_000)
  const moves: number[] = []
  for (let i = 1; i < recent.length; i++) if (recent[i].at - recent[i - 1].at <= 20 * 60_000) moves.push(Math.abs(recent[i].v / recent[i - 1].v - 1) * 100)
  const today = pts.filter((x) => x.at >= dayStart).map((x) => x.v)
  const low = today.length || price ? Math.min(...today, ...(price ? [price] : [])) : null
  const high = today.length || price ? Math.max(...today, ...(price ? [price] : [])) : null
  const openAt = etToUtc(etDate(now), 9, 30)
  const open = pts.find((x) => x.at >= openAt && x.at < openAt + 30 * 60_000)?.v ?? null // the first regular-session reference
  return { last15: latest(15, 45), last30: latest(30, 60), vol15: moves.length >= 2 ? moves.reduce((a, b) => a + b, 0) / moves.length : null, low, high, open }
}

/** The strategy's view: market signals (1-day change, gap vs the last close, the intraday ticks, the daily closes) and the account. */
export function buildContext(o: { now: Date; account: Account; positions: Position[]; quotes: Quote[]; history: HistoryRow[]; sells: SellsRow[]; closes?: Record<string, number[]> | null }): StrategyCtx {
  const bySym = new Map<string, HistoryRow[]>()
  for (const h of o.history) bySym.set(h.symbol, [...(bySym.get(h.symbol) ?? []), h])
  const ret5 = (sym: string, price: number | null) => { const c = o.closes?.[sym], b = c && c.length >= 20 ? c[c.length - 20] : null; return b && price ? (price / b - 1) * 100 : null }
  const spyQ = o.quotes.find((x) => x.symbol === 'SPY'), spy5 = ret5('SPY', spyQ ? spyQ.ref ?? spyQ.pool : null)
  const market: Record<string, SymbolCtx> = {}
  const held0 = new Set(o.positions.filter((p) => p.qty > 0).map((p) => p.symbol))
  for (const x of o.quotes) {
    if (!HOUSE_UNIVERSE.has(x.symbol) && !held0.has(x.symbol)) continue // house rule sets trade their own liquid names
    const price = x.ref ?? x.pool
    const r5 = ret5(x.symbol, price)
    market[x.symbol] = {
      symbol: x.symbol, tradable: x.tradable, price,
      change: price && x.prevClose ? (price / x.prevClose - 1) * 100 : null,
      gap: price && x.lastClose ? (price / x.lastClose - 1) * 100 : null,
      ...tickSignals(bySym.get(x.symbol) ?? [], o.now, price),
      trend: r5 != null && spy5 != null && x.symbol !== 'SPY' ? r5 - spy5 : null,
      poolGap: x.pool && x.ref ? (x.pool / x.ref - 1) * 100 : null,
      poolFee: x.poolFee != null ? x.poolFee * 100 : null,
      closes: o.closes?.[x.symbol] ?? null, prevClose: x.prevClose ?? null,
    }
  }
  const px = pxOf(new Map(o.quotes.map((x) => [x.symbol, x])))
  const { ref: equity } = equities(o.account.cash, o.positions.map((p) => ({ symbol: p.symbol, qty: p.qty, lastRef: p.last_ref, lastPool: p.last_pool })), px)
  const sold = new Map(o.sells.map((s) => [s.symbol, !!(s.last_sell && (!s.last_buy || s.last_sell > s.last_buy))]))
  const bought = new Map(o.sells.map((s) => [s.symbol, s.last_buy]))
  const soldMin = Object.fromEntries(o.sells.filter((s) => s.last_sell).map((s) => [s.symbol, (o.now.getTime() - s.last_sell!.getTime()) / 60_000]))
  const held = o.positions.filter((p) => p.qty > 0).map((p) => {
    const price = market[p.symbol]?.price ?? p.last_ref ?? 0
    const avg = p.cost / p.qty
    return { symbol: p.symbol, qty: p.qty, avg, price, value: p.qty * price, weight: equity > 0 ? ((p.qty * price) / equity) * 100 : 0, pnlPct: avg > 0 ? (price / avg - 1) * 100 : 0, soldSinceBuy: sold.get(p.symbol) ?? false,
      heldMin: bought.get(p.symbol) ? (o.now.getTime() - bought.get(p.symbol)!.getTime()) / 60_000 : null, stopPct: p.stop_pct }
  })
  const dayPct = o.account.day_start ? (equity / o.account.day_start - 1) * 100 : null
  const lastFill = o.account.last_fill_at ?? o.account.opened_at
  const sinceFillDays = lastFill ? (o.now.getTime() - lastFill.getTime()) / 86_400_000 : null
  const retPct = o.account.start ? (equity / o.account.start - 1) * 100 : null
  return { now: o.now, session: sessionAt(o.now), equity, cash: o.account.cash, market, held, soldMin, dayPct, sinceFillDays, retPct }
}

// --- the figures the model is given, and the only numbers its text may cite -----------------------------------------
export type SymFig = {
  symbol: string; tradable: boolean; reason: string | null
  price: number | null; pool: number | null; change_1d_pct: number | null; rs_vs_spy_pts: number | null
  gap_pct: number | null; vs_close_pct: number | null; price_15m_ago: number | null
  price_30m_ago?: number | null; low?: number | null; high?: number | null; trend_pts?: number | null
  ret20_pct?: number | null; vol20_pct?: number | null; ret3_pct?: number | null; ma50?: number | null; ma100?: number | null; high20?: number | null; low10?: number | null; open?: number | null
  weight_pct: number | null; avg_cost: number | null; pnl_pct: number | null; stop_pct?: number | null // held positions only
}
export type AcctFig = { label: string; equity: number; ref_equity: number; cash: number; return_pct: number; to_floor_pct: number; to_target_pct: number | null; day_loss_left_pct: number | null; trading_days: number | null }
export type Figures = { symbols: Record<string, SymFig>; accounts: AcctFig[] }

const BENCHMARKS = new Set(['SPY', 'QQQ']) // never "vs SPY" for the benchmarks themselves
const r2 = (x: number | null | undefined) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100)

export function accountFigures(accounts: Account[], positions: Map<number, Position[]>, quotes: Quote[]): AcctFig[] {
  const px = pxOf(new Map(quotes.map((x) => [x.symbol, x])))
  return accounts.map((a) => {
    const ps = positions.get(a.id) ?? []
    const { ref, mark } = equities(a.cash, ps.map((p) => ({ symbol: p.symbol, qty: p.qty, lastRef: p.last_ref, lastPool: p.last_pool })), px)
    const d = distances({ kind: a.kind as AccountKind, start: a.start, dayStart: a.day_start }, ref, mark)
    const ch = a.kind === 'challenge'
    return {
      label: ch ? `Challenge #${a.number}` : a.kind === 'sprint' ? `Sprint ${a.number}` : 'Funded seat (paper)',
      equity: r2(mark)!, ref_equity: r2(ref)!, cash: r2(a.cash)!, return_pct: r2(returnPct(mark, a.start))!, to_floor_pct: r2(d.toFloorPct)!,
      to_target_pct: ch ? r2(d.toTargetPct) : null, day_loss_left_pct: ch ? r2(d.dayLossLeftPct) : null, trading_days: ch ? a.trading_days : null,
    }
  })
}

/** Per symbol: price (reference), pool, 1-day change, strength vs SPY in points, pool gap, move vs the last close, 15 min ago. */
export function figuresOf(ctx: StrategyCtx, quotes: Pick<Quote, 'symbol' | 'pool' | 'ref' | 'reason'>[] = [], accounts: AcctFig[] = []): Figures {
  const spy = ctx.market.SPY?.change ?? null
  const qs = new Map(quotes.map((x) => [x.symbol, x]))
  const symbols: Record<string, SymFig> = {}
  for (const m of Object.values(ctx.market)) {
    const x = qs.get(m.symbol), h = ctx.held.find((p) => p.symbol === m.symbol)
    symbols[m.symbol] = {
      symbol: m.symbol, tradable: m.tradable, reason: x?.reason ?? null,
      price: r2(m.price), pool: r2(x?.pool ?? null), change_1d_pct: r2(m.change), rs_vs_spy_pts: m.change != null && spy != null && !BENCHMARKS.has(m.symbol) ? r2(m.change - spy) : null,
      gap_pct: x?.pool && x?.ref ? r2((x.pool / x.ref - 1) * 100) : null, vs_close_pct: r2(m.gap), price_15m_ago: r2(m.last15),
      price_30m_ago: r2(m.last30 ?? null), low: r2(m.low ?? null), high: r2(m.high ?? null), trend_pts: r2(m.trend ?? null),
      ret20_pct: r2(retOf(m, 20)), vol20_pct: r2(volOf(m)), ret3_pct: r2(retOf(m, 3)), ma50: r2(smaOf(m, 50)), ma100: r2(smaOf(m, 100)), high20: r2(highOf(m, 20)), low10: r2(lowBefore(m, 10)), open: r2(m.open ?? null),
      weight_pct: h ? r2(h.weight) : null, avg_cost: h ? r2(h.avg) : null, pnl_pct: h ? r2(h.pnlPct) : null, stop_pct: h ? r2(h.stopPct ?? null) : null,
    }
  }
  return { symbols, accounts }
}

const sgn = (x: number) => `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(2)}`
const kv = (k: string, v: number | null | undefined, signed = false) => (v == null ? null : `${k}=${signed ? sgn(v) : v.toFixed(2)}`)

/** The fields each agent's rows carry beyond price, day change and strength vs SPY. */
const EXTRA: Record<string, (f: SymFig) => (string | null)[]> = {
  tape: (f) => [kv('high20', f.high20), kv('ma50', f.ma50), kv('low10', f.low10), kv('ret20', f.ret20_pct, true)],
  pivot: (f) => [kv('ret20', f.ret20_pct, true), kv('vol20', f.vol20_pct)],
  drift: (f) => [kv('ma100', f.ma100), kv('ret3', f.ret3_pct, true), kv('vol20', f.vol20_pct)],
  fade: (f) => [kv('ma100', f.ma100)],
  gap: (f) => [kv('open', f.open), kv('ma50', f.ma50)],
}

/**
 * The round's prompt, kept short for small free models (~1,500 input tokens at most): the accounts, the positions, one
 * compact row each for SPY, QQQ, the held names, the candidates and the eligible names (not all 19), the candidates.
 */
export function userPrompt(o: { now: Date; figs: Figures; candidates: Candidate[]; eligible?: string[]; agentId?: string }) {
  const L: string[] = []
  const s = sessionAt(o.now), next = nextSessionChange(o.now)
  L.push(`${etLabel(o.now)} (${o.now.toISOString().slice(11, 16)} UTC), ${SESSION_LABEL[s].replace(/ \(.*\)$/, '').toLowerCase()}; next: ${SESSION_LABEL[next.id].replace(/ \(.*\)$/, '').toLowerCase()} at ${etLabel(next.at)}.`)
  L.push('Accounts:')
  for (const a of o.figs.accounts) {
    L.push(`- ${a.label}: ${[kv('equity', a.equity), kv('cash', a.cash), kv('return_pct', a.return_pct, true), kv('to_floor_pct', a.to_floor_pct),
      kv('to_target_pct', a.to_target_pct), kv('day_loss_left_pct', a.day_loss_left_pct), a.trading_days == null ? null : `trading_days=${a.trading_days}`].filter(Boolean).join(' ')}`)
  }
  const held = Object.values(o.figs.symbols).filter((f) => f.weight_pct != null)
  L.push(held.length ? 'Held:' : 'Held: none')
  for (const f of held) L.push(`- ${f.symbol} ${[kv('weight_pct', f.weight_pct), kv('price', f.price), kv('avg_cost', f.avg_cost), kv('pnl_pct', f.pnl_pct, true), kv('stop_pct', f.stop_pct, true)].filter(Boolean).join(' ')}`)
  const el = (o.eligible ?? []).filter((x) => !o.candidates.some((c) => c.side === 'buy' && c.symbol === x)).slice(0, 6)
  const names = [...new Set(['SPY', 'QQQ', ...held.map((f) => f.symbol), ...o.candidates.map((c) => c.symbol), ...el])]
  const extra = (o.agentId && EXTRA[o.agentId]) || (() => [])
  L.push('Market (price = reference; chg = % on the day; rs = pts vs SPY):')
  for (const sym of names) {
    const f = o.figs.symbols[sym]
    if (!f) continue
    const fields = [kv('price', f.price), kv('chg', f.change_1d_pct, true), kv('rs', f.rs_vs_spy_pts, true), ...(BENCHMARKS.has(sym) && o.agentId !== 'drift' && o.agentId !== 'fade' ? [] : extra(f))]
    L.push(`${sym} ${fields.filter(Boolean).join(' ')}${f.tradable ? '' : ` (not tradable: ${f.reason ?? 'no quote'})`}`)
  }
  L.push('Candidates:')
  if (!o.candidates.length) L.push('- none: the rule set holds.')
  o.candidates.forEach((c, i) => L.push(`${i + 1}. ${c.side} ${c.symbol} ${c.size_pct}%: "${c.reason}"`))
  L.push(`Eligible swaps (best first): ${el.length ? el.join(', ') : 'none'}`)
  L.push('Cite a figure with its own symbol: "MU +6.83%" is MU\'s chg; SPY\'s move is SPY\'s chg. JSON only:')
  return L.join('\n')
}

// --- the number guard ---------------------------------------------------------------------------------------------
// rule and strategy constants a reason may cite: +8%, −5%, −3%, 40%, 0.30%, exits (1.5, 2, 2.5, 3, 4), sizes (8–30)
const CONSTANTS = [0.3, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40]
const TICKER = new RegExp(`\\b(${Object.keys(BY_SYMBOL).join('|')})\\b`, 'g')
const NUMBER = /(^|[^\w#.,])([+\-\u2212]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?!\d)\s*(%|pts\b|points\b|pp\b)?/g
const pctsOf = (f: SymFig) => [f.change_1d_pct, f.rs_vs_spy_pts, f.gap_pct, f.vs_close_pct, f.trend_pts, f.weight_pct, f.pnl_pct, f.stop_pct, f.ret20_pct, f.vol20_pct, f.ret3_pct].filter((x): x is number => x != null)
const pricesOf = (f: SymFig) => [f.price, f.pool, f.price_15m_ago, f.price_30m_ago, f.low, f.high, f.avg_cost, f.ma50, f.ma100, f.high20, f.low10, f.open].filter((x): x is number => x != null)
const acctPcts = (a: AcctFig) => [a.return_pct, a.to_floor_pct, a.to_target_pct, a.day_loss_left_pct].filter((x): x is number => x != null)
const acctAmounts = (a: AcctFig) => [a.equity, a.ref_equity, a.cash]

function pctMatch(x: number, signed: boolean, decimals: number, vs: number[]) {
  return vs.some((v0) => {
    const v = signed ? v0 : Math.abs(v0), want = signed ? x : Math.abs(x)
    return Math.abs(want - v) <= 0.02 + 1e-9 || (decimals < 2 && Math.abs(Math.round(v * 10 ** decimals) / 10 ** decimals - want) < 1e-9)
  })
}
const priceMatch = (x: number, vs: number[]) => vs.some((v) => Math.abs(x - v) <= Math.abs(v) * 0.0005 + 1e-9)

/**
 * Every percentage / points figure and every price in a text must be one the model was given: for the symbol it is
 * attached to (the nearest ticker in the 24 characters before it), else for the order's symbol, the accounts or a
 * rule constant. Returns the offending tokens (empty when the text is clean).
 */
export function badNumbers(text: string, figs: Figures, o: { symbol: string | null; sizePct?: number; extra?: number[] } = { symbol: null }): string[] {
  const bad: string[] = []
  const tickers = [...text.matchAll(TICKER)].map((m) => ({ sym: m[1], end: m.index! + m[1].length }))
  const allSyms = Object.values(figs.symbols)
  for (const m of text.matchAll(NUMBER)) {
    const [, lead, sign, intPart, dec, unit] = m
    const start = m.index! + lead.length
    const x = Number(`${intPart.replace(/,/g, '')}${dec ? '.' + dec : ''}`) * (sign === '-' || sign === '\u2212' ? -1 : 1)
    const decimals = dec?.length ?? 0
    const kind = unit ? 'pct' : dec || intPart.includes(',') ? 'num' : null
    if (!kind) continue // small integers: "15 min", "5 trading days", "#2"
    // a ticker binds the first number after it ("SPY +0.94%"): that one must be the ticker's own figure; later
    // numbers in the clause may also be the order's own ("NVDA +3.0% vs SPY +0.5%, above its 102.00")
    const near = tickers.filter((t) => t.end <= start && start - t.end <= 24 && !/[.;!?]\s/.test(text.slice(t.end, start))).at(-1)
    const subject = near?.sym ?? null
    const strict = !!near && !/\d/.test(text.slice(near.end, start))
    const pool: number[] = [], prices: number[] = []
    const add = (f: SymFig | undefined) => { if (f) { pool.push(...pctsOf(f)); prices.push(...pricesOf(f)) } }
    const own = () => {
      if (o.symbol) add(figs.symbols[o.symbol]); else allSyms.forEach(add)
      pool.push(...CONSTANTS.flatMap((c) => [c, -c]), ...(o.sizePct != null ? [o.sizePct] : []), ...(o.extra ?? [])) // "−2% stop", "+8% target"
      prices.push(...(o.extra ?? []))
      for (const a of figs.accounts) { pool.push(...acctPcts(a)); prices.push(...acctAmounts(a)) }
    }
    if (subject) add(figs.symbols[subject])
    if (!strict || subject === o.symbol) own()
    const signed = sign !== ''
    const ok = kind === 'pct' ? pctMatch(x, signed, decimals, pool) : pctMatch(x, signed, decimals, pool) || priceMatch(Math.abs(x), prices)
    if (!ok) bad.push(m[0].slice(lead.length).trim())
  }
  return bad
}

// words that make a claim about a position or a move, checked against the figures
const PROFIT = /\b(profits?|gains?|take[- ]profit|taking profits?|lock(?:ing|ed|s)? in)\b/gi
const LOSS = /\b(loss|losses|losing|stops?|stopped|cut|cuts|cutting)\b/gi
const DIP = /\b(dips?|dipped|drops?|dropped|dropping|falling|fell|declin\w*)\b/gi
const RISE = /\b(strength|rising|rall(?:y|ies|ying))\b/gi
const AT_LEVEL = /\b(?:at|hit|exit(?:s|ed|ing)? at|out at|sold at|selling at|closed at)\s+(?:the\s+|its\s+|our\s+)?[+\-\u2212]?\d+(?:\.\d+)?%\s*(?:stop|target)\b/gi

/**
 * Claims that contradict the figures: profit words on a position at or below its average cost, loss words on one above
 * it (in sell reasons and in notes), "dip"/"drop" on a symbol up on the day, "strength"/"rising" on
 * one down on the day (relative strength "vs SPY" aside). The subject is the nearest ticker before the word in the
 * sentence, else the order's symbol. Returns the contradictions found.
 */
export function contradictions(text: string, figs: Figures, o: { symbol: string | null; side?: 'buy' | 'sell' }): string[] {
  const out: string[] = []
  for (const sentence of text.split(/(?<=[.!?;])\s+/)) {
    const tickers = [...sentence.matchAll(TICKER)].map((m) => ({ sym: m[1], end: m.index! + m[1].length }))
    // the nearest ticker before the word, else the order's symbol, else (notes) the first ticker after it: "profits on MU"
    const subjectAt = (i: number) => tickers.filter((t) => t.end <= i).at(-1)?.sym ?? o.symbol ?? tickers.find((t) => t.end > i)?.sym ?? null
    const aboutSelling = o.side === 'sell' || o.symbol == null // a sell reason, or any note sentence about a held position
    const check = (re: RegExp, bad: (f: SymFig, word: string, at: number) => string | null) => {
      for (const m of sentence.matchAll(re)) {
        const sym = subjectAt(m.index!)
        const f = sym ? figs.symbols[sym] : undefined
        const why = f ? bad(f, m[0], m.index!) : null
        if (why) out.push(why)
      }
    }
    if (aboutSelling) {
      check(PROFIT, (f, w) => (f.pnl_pct != null && f.pnl_pct <= 0 ? `"${w}" on ${f.symbol} at ${sgn(f.pnl_pct)}% from cost` : null))
      check(LOSS, (f, w) => (f.pnl_pct != null && f.pnl_pct > 0 ? `"${w}" on ${f.symbol} at ${sgn(f.pnl_pct)}% from cost` : null))
      // "exit at the −1.5% stop" on a position that is −3.6% from cost: say what actually happened
      check(AT_LEVEL, (f, w) => {
        const lvl = Number(w.match(/([+\-\u2212]?\d+(?:\.\d+)?)%/)![1].replace('\u2212', '-'))
        return f.pnl_pct != null && Math.abs(Math.abs(f.pnl_pct) - Math.abs(lvl)) > 0.25 ? `"${w}" on ${f.symbol} at ${sgn(f.pnl_pct)}% from cost` : null
      })
    }
    check(DIP, (f, w) => (f.change_1d_pct != null && f.change_1d_pct > 0 ? `"${w}" on ${f.symbol} at ${sgn(f.change_1d_pct)}% on the day` : null))
    check(RISE, (f, w, at) => {
      if (f.change_1d_pct == null || f.change_1d_pct >= 0) return null
      if (/^\s*(vs\.?|versus|relative|against)\b/i.test(sentence.slice(at + w.length)) || /relative\s*$/i.test(sentence.slice(0, at))) return null // relative strength
      return `"${w}" on ${f.symbol} at ${sgn(f.change_1d_pct)}% on the day`
    })
  }
  return out
}

/** A reason built from the figures alone, for an order whose model-written reason cited a number it wasn't given. */
export function factReason(symbol: string, side: 'buy' | 'sell', figs: Figures): string {
  const f = figs.symbols[symbol]
  if (!f) return `${side === 'buy' ? 'Buying' : 'Selling'} ${symbol}.`
  if (side === 'sell' && f.pnl_pct != null) return `${symbol} is ${sgn(f.pnl_pct)}% from its average cost (${f.price?.toFixed(2)} vs ${f.avg_cost?.toFixed(2)}): selling.`
  const parts = [f.change_1d_pct != null ? `${sgn(f.change_1d_pct)}% on the day` : null, f.rs_vs_spy_pts != null ? `${sgn(f.rs_vs_spy_pts)} pts vs SPY` : null, f.price != null ? `at ${f.price.toFixed(2)}` : null].filter(Boolean)
  return `${symbol} is ${parts.join(', ')}: ${side === 'buy' ? 'buying' : 'selling'}.`
}

const TRADE_WORDS = /\b(buy|buys|bought|buying|sell|sells|sold|selling|allocat\w*|add|adds|added|adding|enter|entered|entering|rotat\w*|trim\w*|took|taking|purchas\w*|placed|opened|opening|exit|exits|exited|exiting|scal\w*)\b/gi
/**
 * Does the note describe a trade that didn't happen? On a hold, any trade word does. Otherwise a symbol named next to a
 * trade word (12 characters before it, 40 after, same sentence; "vs SPY" comparisons aside) must be one that traded.
 */
export function noteClaimsOtherTrades(note: string, executed: { symbol: string }[]): boolean {
  const done = new Set(executed.map((e) => e.symbol))
  if (!done.size) return new RegExp(TRADE_WORDS.source, 'i').test(note)
  for (const sentence of note.split(/(?<=[.!?;])\s+/)) {
    for (const w of sentence.matchAll(TRADE_WORDS)) {
      const from = Math.max(0, w.index! - 12), win = sentence.slice(from, w.index! + w[0].length + 40)
      for (const t of win.matchAll(TICKER)) {
        if (/(vs\.?|versus|than|against)\s*$/i.test(win.slice(0, t.index!))) continue
        if (!done.has(t[1])) return true
      }
    }
  }
  return false
}

/** The note written from what actually happened, with real figures only. A hold says what the rule set looked for and the closest miss. */
export function engineNote(agentId: string, ctx: StrategyCtx, figs: Figures, executed: { symbol: string; side: 'buy' | 'sell'; size_pct: number }[], candidates: Candidate[] = []): string {
  if (executed.length) {
    return cut(executed.map((e) => {
      const f = figs.symbols[e.symbol]
      if (e.side === 'buy') {
        const bits = [f?.change_1d_pct != null ? `${sgn(f.change_1d_pct)}% on the day` : null, f?.rs_vs_spy_pts != null ? `${sgn(f.rs_vs_spy_pts)} pts vs SPY` : null].filter(Boolean)
        return `Buying ${e.symbol} at ${e.size_pct}% of equity${bits.length ? `: ${bits.join(', ')}` : ''}.`
      }
      const size = e.size_pct >= 100 ? 'all of' : `${e.size_pct}% of`
      return `Selling ${size} ${e.symbol}${f?.pnl_pct != null ? `: ${sgn(f.pnl_pct)}% from the average cost` : ''}.`
    }).join(' '), 300)
  }
  if (candidates.length) {
    const what = candidates.map((c) => `${c.side === 'buy' ? 'buying' : 'selling'} ${c.symbol}${c.side === 'buy' ? ` at ${c.size_pct}%` : ''}`).join(' and ')
    return cut(`Held: the review passed on ${what} this round.`, 300)
  }
  return cut(`Held: ${holdWhy(agentId, ctx)}.`, 300)
}
// notes that say nothing ("No trading opportunities identified", "holding steady"): replaced by the engine's summary
const GENERIC = /\b(no (clear |new |good )?(trading )?opportunit\w*|holding steady|no trades?( today| this round)?|nothing (to do|to trade|stands out)|market (is |looks )?(quiet|calm|mixed)|monitoring|staying put|wait(ing)? and see)\b/i
export const genericNote = (note: string) => note.length < 40 || GENERIC.test(note)

const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1).replace(/\s+\S*$/, '') + '…')
// non-breaking and unicode hyphens (small models love them) read as plain ones
const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u2010\u2011\u2012]/g, '-').replace(/\s+/g, ' ').trim() : '')
// small models restate the rules ("within the 40% limit", "as suggested"): those sentences are cut from notes and reasons
const META = /\b(limits?|tradable|minimum|orders? per|orders\/day|size_pct|rule[- ]?set|the rules|as suggested|candidates?|equity limit|account sizes?|USDG|unavailable|not available|n\/a|no data|insufficient data|price_15m_ago|rs_vs_spy_pts|change_1d_pct|gap_pct|vs_close_pct)\b|\bwithin (the )?\d+(\.\d+)?%/i
export function scrub(text: string) {
  const parts = text.split(/(?<=[.!?])\s+/).filter((x) => x && !META.test(x))
  return parts.join(' ').trim()
}
/** Desk-note finish: single spaces, no "vs SPY" for the benchmarks themselves, a closing period, ≤ 220 characters when it can. */
export function polish(text: string, symbol: string | null = null, prefer = 220, hard = 280): string {
  let t = text.replace(/\s+/g, ' ').trim()
  // "(+0.00 pts vs SPY)" and the like, for SPY and QQQ: either the subject is a benchmark or the figure is a benchmark's
  const rsPhrase = /\s*[,;(]?\s*[+\-\u2212]?\d+(?:\.\d+)?\s*(?:pts|points)\s+(?:vs\.?|versus|relative to|ahead of|behind)\s+SPY\)?/gi
  if (symbol && BENCHMARKS.has(symbol)) t = t.replace(rsPhrase, '')
  t = t.replace(/\b(SPY|QQQ)\b([^.;]{0,30}?)\s*[,(]?\s*[+\-\u2212]?0(?:\.0+)?\s*(?:pts|points)\s+vs\.?\s+SPY\)?/g, '$1$2')
  t = t.replace(/\s+([,.;:!?])/g, '$1').replace(/([,;:])\1+/g, '$1').replace(/[,;:\s]+$/, '').trim()
  if (t && !/[.!?…]$/.test(t)) t += '.'
  if (t.length > prefer) {
    const sentences = t.split(/(?<=[.!?])\s+/)
    let out = ''
    for (const x of sentences) { if ((out ? out.length + 1 : 0) + x.length > prefer) break; out = out ? `${out} ${x}` : x }
    t = out || cut(t, hard)
  }
  return t
}
/** "price 103.00, +3.0% up, 2.5 pts vs SPY, target 15%": three or more comma-separated bits that are mostly figures. */
export function listy(text: string) {
  const bits = text.split(/[,;]/).map((b) => b.trim()).filter(Boolean)
  return bits.length >= 3 && bits.filter((b) => /\d/.test(b) && b.split(/\s+/).length <= 5).length >= 3
}

export type ReviewOrder = { symbol: string; side: 'buy' | 'sell'; size_pct: number; reason: string }
export type Review = { note: string; noteBad: string[]; orders: (ReviewOrder & { changed: string | null })[]; dropped: { input: unknown; why: string }[] }

/**
 * Reads a model's review. Throws when the answer is not usable JSON (the rule set then trades alone). Orders on an
 * unknown or untradable symbol, sells of what isn't held, buys beyond the rule set's count (the model swaps ideas, it
 * doesn't add them) and orders with no reason are dropped (with why). Field names are read leniently (side/action,
 * size_pct/percentage). A reason that cites a number the model wasn't given (the number guard), or none at all, is
 * replaced by the rule set's reason (or one built from the figures); such an order is marked `changed`, as is a
 * resized one. The note's numbers are checked too (noteBad).
 */
export function parseReview(text: string, ctx: StrategyCtx, candidates: Candidate[], figs: Figures = figuresOf(ctx), agentId: string | null = null): Review {
  const j = extractJson(text)
  if (!('orders' in j) && !('note' in j)) throw new Error('no "note" or "orders" in the answer')
  const raw = Array.isArray(j.orders) ? j.orders : []
  const orders: Review['orders'] = [], dropped: Review['dropped'] = []
  // the model reviews the rule set: it may swap a candidate buy for another idea, never add buys of its own
  let buysLeft = candidates.filter((c) => c.side === 'buy').length, swapsRejected = 0
  for (const it of raw.slice(0, 6)) {
    const o = (it ?? {}) as Record<string, unknown>
    const symbol = clean(o.symbol).toUpperCase().replace(/^\$/, '')
    const side = clean(o.side ?? o.action).toLowerCase()
    if (side !== 'buy' && side !== 'sell') { dropped.push({ input: it, why: 'no buy/sell side' }); continue }
    const match = candidates.find((c) => c.symbol === symbol && c.side === side)
    const m = ctx.market[symbol]
    if (!m) { dropped.push({ input: it, why: `unknown symbol ${symbol || '?'}` }); continue }
    if (!m.tradable) { dropped.push({ input: it, why: `${symbol} not tradable` }); continue }
    const h = ctx.held.find((x) => x.symbol === symbol)
    if (side === 'sell' && !h) { dropped.push({ input: it, why: `no ${symbol} position` }); continue }
    // the model keeps, resizes or drops the rule set's sells; it never adds one, unless the agent's own stop or target would
    if (side === 'sell' && !match && !(agentId && stopOrTarget(agentId, h!, ctx))) { dropped.push({ input: it, why: 'a sell the rule set did not propose' }); continue }
    let changed: string | null = null
    const asked = Number(o.size_pct ?? o.percentage ?? o.size ?? o.pct ?? o.percent)
    let size = Number.isFinite(asked) && asked > 0 ? asked : match?.size_pct ?? NaN
    if (!Number.isFinite(size)) { dropped.push({ input: it, why: 'no size' }); continue }
    if (!(Number.isFinite(asked) && asked > 0)) changed = 'size from the rule set'
    const clipped = side === 'buy' ? Math.min(40, Math.max(1, size), 40 - (h?.weight ?? 0) - 0.5) : Math.min(100, Math.max(1, size))
    if (clipped < 1) { dropped.push({ input: it, why: `${symbol} already at the 40% cap` }); continue }
    if (Math.abs(clipped - size) > 0.05) changed = 'resized to the limits'
    size = Math.round(clipped * 10) / 10
    let reason = polish(scrub(clean(o.reason ?? o.why ?? o.rationale)), symbol)
    if (match && reason && listy(reason)) { reason = ''; changed = 'list-style reason' }
    const bad = reason ? [...badNumbers(reason, figs, { symbol, sizePct: size, extra: match ? numbersOf(match) : [] }), ...contradictions(reason, figs, { symbol, side })] : []
    if (reason.length < 10 || !/\d/.test(reason) || bad.length) {
      if (reason.length >= 10 || bad.length) changed = bad.length ? `reason: ${bad.join(', ')}` : 'reason without figures'
      reason = match?.reason ?? (bad.length || reason.length < 10 ? factReason(symbol, side, figs) : reason)
    }
    if (orders.some((x) => x.symbol === symbol && x.side === side)) continue
    if (side === 'buy' && !match && agentId && !eligible(agentId, ctx).includes(symbol)) { dropped.push({ input: it, why: `${symbol} is outside the strategy's eligible set` }); swapsRejected++; continue }
    if (side === 'buy' && agentId) {
      const no = buyAllowed(ctx, symbol, orders.filter((x) => x.side === 'buy').map((x) => x.symbol))
      if (no) { dropped.push({ input: it, why: no }); if (!match) swapsRejected++; continue }
      const most = match?.size_pct ?? Math.max(0, ...candidates.filter((c) => c.side === 'buy').map((c) => c.size_pct))
      if (most > 0 && size > most + 0.05) { size = most; changed = 'kept at the rule set\'s size' }
    }
    if (side === 'buy' && buysLeft <= 0) { dropped.push({ input: it, why: 'more buys than the rule set proposed' }); continue }
    if (side === 'buy') buysLeft--
    orders.push({ symbol, side, size_pct: size, reason: cut(polish(reason, symbol), 280), changed })
    if (orders.length >= P.maxOrders) break
  }
  // a swap outside the strategy's set falls back to the rule set's own pick, with its reason
  for (; swapsRejected > 0 && buysLeft > 0 && orders.length < P.maxOrders; swapsRejected--) {
    const c = candidates.find((x) => x.side === 'buy' && !orders.some((o) => o.side === 'buy' && o.symbol === x.symbol))
    if (!c) break
    orders.push({ symbol: c.symbol, side: 'buy', size_pct: c.size_pct, reason: c.reason, changed: 'swap outside the eligible set: the rule set\'s pick' })
    buysLeft--
  }
  if (raw.length > 6) dropped.push({ input: raw.slice(6), why: 'too many orders' })
  const note = cut(polish(scrub(clean(j.note)), null, 300, 300), 300)
  return { note, noteBad: note ? [...badNumbers(note, figs, { symbol: null, extra: candidates.flatMap(numbersOf) }), ...contradictions(note, figs, { symbol: null })] : [], orders, dropped }
}
/**
 * v10.1, the rules decide: every trade the rule set proposes goes out at its own size. The model may swap a buy for
 * another name the rule set accepts and writes the reasons, but it no longer drops or shrinks a rule's trade (20 Nov:
 * a free model passed on Fade's Nasdaq rebound buy at the low; 16 Nov: one halved Pivot's book, already at half size).
 * The backtests behind the rules assume every signal is taken. Sells the agent's own stop or target allows stay.
 */
export type Restored = { kind: 'passed' | 'resized' | 'reworded'; text: string; modelSize?: number }
export function bindRules(candidates: Candidate[], reviewed: ReviewOrder[]): { orders: ReviewOrder[]; restored: Restored[] } {
  const orders: ReviewOrder[] = [], restored: Restored[] = []
  const swaps = reviewed.filter((o) => o.side === 'buy' && !candidates.some((c) => c.side === 'buy' && c.symbol === o.symbol))
  for (const c of candidates) {
    const m = reviewed.find((o) => o.symbol === c.symbol && o.side === c.side)
    // a keep-alive trade or an S&P 500 base keeps the rule set's own words: models dressed Gap's trim as a gap trade (23 Nov)
    // and Tape's base as "SPY closes at a 20-day high" (24 Nov, SPY 5% under its 100-day average)
    if (m && (c.signal.keep_alive || c.signal.base_pct != null)) {
      if (m.reason !== c.reason) restored.push({ kind: 'reworded', text: `${c.side} ${c.symbol}: the rule set's own reason` })
      orders.push({ ...m, size_pct: c.size_pct, reason: c.reason }); continue
    }
    if (m) {
      if (Math.abs(m.size_pct - c.size_pct) > 0.05) restored.push({ kind: 'resized', text: `${c.side} ${c.symbol} back to the rule set's ${c.size_pct}% (the model sent ${m.size_pct}%)`, modelSize: m.size_pct })
      orders.push({ ...m, size_pct: c.size_pct })
      continue
    }
    const sw = c.side === 'buy' ? swaps.shift() : undefined
    if (sw) { orders.push({ ...sw, size_pct: c.size_pct }); continue }
    restored.push({ kind: 'passed', text: `${c.side} ${c.symbol} ${c.size_pct}%: the model passed, the rule set's trade goes out` })
    orders.push({ symbol: c.symbol, side: c.side, size_pct: c.size_pct, reason: c.reason })
  }
  for (const o of reviewed) if (o.side === 'sell' && !orders.some((x) => x.symbol === o.symbol && x.side === 'sell')) orders.push(o)
  return { orders, restored }
}

/** The numbers in a candidate (signals and its reason): legitimate figures for the model to repeat. */
const numbersOf = (c: Candidate) => [...Object.values(c.signal).filter((v): v is number => typeof v === 'number'), c.size_pct,
  ...[...c.reason.matchAll(/[+\-\u2212]?\d+(?:\.\d+)?/g)].map((m) => Number(m[0].replace('\u2212', '-')))]

/** The agent whose slot in the current 30-minute window has come and has no round yet (the earliest first). */
export function dueAgent(now: Date, agents: { id: string; slot: number | null }[], done: Set<string>): { id: string; slotAt: Date } | null {
  const windowStart = floorTo(now, 30).getTime()
  const due = agents.filter((a) => a.slot != null)
    .map((a) => ({ id: a.id, slotAt: new Date(windowStart + a.slot! * 60_000) }))
    .filter((a) => a.slotAt.getTime() <= now.getTime() && !done.has(`${a.id}@${a.slotAt.toISOString()}`))
    .sort((a, b) => a.slotAt.getTime() - b.slotAt.getTime())
  return due[0] ?? null
}

export type RoundResult = {
  ok: boolean; skipped?: string; agent?: string; round_id?: number; decided_by?: 'model' | 'rules'; model?: string | null
  candidates?: Candidate[]; note?: string; orders?: unknown[]; errors?: string[]
}

export async function runHouseRound(opts: { now?: Date; agent?: string } = {}): Promise<RoundResult> {
  const now = opts.now ?? new Date()
  await ensureSchema()
  const release = await lease('agents', 290)
  if (!release) return { ok: true, skipped: 'another round is running' }
  try {
    await ensureHouse(now)
    const agents = (await all(q`SELECT * FROM agents WHERE kind = 'house' AND status = 'active' ORDER BY slot`)).map(agentOf)
    const windowStart = floorTo(now, 30).toISOString()
    const done = new Set((await all(q`SELECT agent_id, slot_at FROM rounds WHERE slot_at >= ${windowStart}`)).map((r) => `${r.agent_id}@${iso(r.slot_at)}`))
    const pick = opts.agent ? { id: opts.agent, slotAt: now } : dueAgent(now, agents, done)
    if (!pick) return { ok: true, skipped: 'no house agent due' }
    const agent = agents.find((a) => a.id === pick.id)
    if (!agent) return { ok: false, skipped: `unknown or paused house agent ${pick.id}` }
    const quotes = [...(await loadQuotes()).values()]
    const freshest = Math.max(0, ...quotes.map((x) => x.at.getTime()))
    if (now.getTime() - freshest > 5 * 60_000) return { ok: true, skipped: 'quotes are older than 5 minutes (is the tick running?)', agent: agent.id }
    if (!quotes.some((x) => x.tradable)) return { ok: true, skipped: 'no symbol is tradable now', agent: agent.id }
    const accounts = await runningAccounts(agent.id)
    if (!accounts.length) return { ok: true, skipped: 'no running account', agent: agent.id }
    return await round(agent, pick.slotAt, now, accounts, quotes)
  } finally {
    await release().catch(() => undefined)
  }
}

async function round(agent: Agent, slotAt: Date, now: Date, accounts: Account[], quotes: Quote[]): Promise<RoundResult> {
  // the rule set reads the main account: the challenge, else the seat, else the sprint
  const main = accounts.find((a) => a.kind === 'challenge') ?? accounts.find((a) => a.kind === 'seat') ?? accounts[0]
  const positions = await positionsOf(accounts.map((a) => a.id))
  const since = Math.min(now.getTime() - 135 * 60_000, etToUtc(etDate(now), 4, 0))
  const history = (await all(q`SELECT symbol, at, ref, pool FROM quote_ticks WHERE at >= ${new Date(since).toISOString()} AND at <= ${now.toISOString()} ORDER BY symbol, at`))
    .map((r) => ({ symbol: String(r.symbol), at: r.at instanceof Date ? r.at : new Date(r.at), ref: r.ref == null ? null : Number(r.ref), pool: r.pool == null ? null : Number(r.pool) }))
  const closes = await loadCloses().catch(() => null)
  const sells = (await all(q`SELECT symbol, max(filled_at) FILTER (WHERE side = 'buy') AS last_buy, max(filled_at) FILTER (WHERE side = 'sell') AS last_sell
    FROM orders WHERE account_id = ${main.id} AND status = 'filled' GROUP BY symbol`))
    .map((r) => ({ symbol: String(r.symbol), last_buy: r.last_buy ? new Date(r.last_buy) : null, last_sell: r.last_sell ? new Date(r.last_sell) : null }))
  const ctx = buildContext({ now, account: main, positions: positions.get(main.id) ?? [], quotes, history, sells, closes })
  const candidates = propose(agent.id, ctx)

  // claim the slot before calling anyone: a second cron in the same minute finds it taken
  const claim = await one(q`INSERT INTO rounds (agent_id, at, slot_at, candidates) VALUES (${agent.id}, ${now.toISOString()}, ${slotAt.toISOString()}, ${JSON.stringify(candidates)}::jsonb) ON CONFLICT DO NOTHING RETURNING id`)
  if (!claim) return { ok: true, skipped: 'round already taken', agent: agent.id }
  const roundId = Number(claim.id)

  const spec = houseSpec(agent.id)
  const figs = figuresOf(ctx, quotes, accountFigures(accounts, positions, quotes))
  const messages = [
    { role: 'system' as const, content: systemPrompt({ name: agent.name, style: agent.style ?? spec?.style ?? null, id: agent.id }) },
    { role: 'user' as const, content: userPrompt({ now, figs, candidates, eligible: eligible(agent.id, ctx), agentId: agent.id }) },
  ]
  const errors: string[] = []
  let used: ChatResult | null = null
  let review: ReturnType<typeof parseReview> | null = null
  // nothing proposed: a reviewer can't add a buy or a sell of its own, so the round needs no model (the engine writes the
  // hold note from real figures); this keeps the free models' rate limits for the rounds that trade
  const nothingToReview = candidates.length === 0
  for (const r of nothingToReview ? [] : reviewers(agent.id)) {
    try {
      const res = await complete(r.provider, messages, r.openrouter)
      try { review = parseReview(res.text, ctx, candidates, figs, agent.id); used = res; break }
      catch (e) { errors.push(`${r.provider} (${res.model}): ${(e as Error).message}`) }
    } catch (e) { errors.push(`${r.provider}: ${(e as Error).message.slice(0, 160)}`) }
  }
  const decided: 'model' | 'rules' = review ? 'model' : 'rules'
  const bound = review ? bindRules(candidates, review.orders.map(({ changed: _c, ...o }) => o)) : null // eslint-disable-line @typescript-eslint/no-unused-vars
  const orders: ReviewOrder[] = bound ? bound.orders : candidates.map(({ symbol, side, size_pct, reason }) => ({ symbol, side, size_pct, reason }))

  const results: unknown[] = []
  const executed: ReviewOrder[] = []
  for (const o of orders) {
    try {
      const placed = await placeOrder(agent, o, 'house', new Date(), { stopPct: stopFor(agent.id, ctx.market[o.symbol]) })
      if (placed.orders.some((x) => x.status === 'pending')) executed.push(o)
      results.push({ request_id: placed.request_id, symbol: placed.symbol, side: placed.side, size_pct: placed.size_pct, orders: placed.orders.map((x) => ({ account: x.account.kind, status: x.status, reject_reason: x.reject_reason })) })
    } catch (e) { results.push({ input: o, error: (e as Error).message }) }
  }
  if (review?.dropped.length) results.push(...review.dropped.map((d) => ({ dropped: d.input, why: d.why })))
  if (bound?.restored.length) results.push(...bound.restored.map((r) => ({ restored: r.text })))
  for (const o of review?.orders ?? []) if (o.changed) results.push({ changed: o.symbol, why: o.changed })

  // the model's note stands only when everything it describes went through as written, with figures it was given;
  // otherwise the note is rebuilt from what actually happened (a hold never reads as a trade)
  // a hold always gets the engine's note (what the rule set looked for, the closest miss, real figures); a trade keeps the
  // model's note only when everything it describes went through as written, with figures it was given, and it says something
  let note: string
  if (!review) note = nothingToReview ? `Held: ${holdWhy(agent.id, ctx)}.` : executed.length ? RULES_ONLY_NOTE : `${RULES_HOLD_NOTE}: ${holdWhy(agent.id, ctx)}.`
  else {
    // a trade the model passed on went out anyway, or the note quotes a size the rule set put back: the engine writes it
    const restoredWhy = bound?.restored.some((r) => r.kind === 'passed' || r.kind === 'reworded' || (r.modelSize != null && new RegExp(`\\b${r.modelSize}(\\.0)?%`).test(review.note))) ? 'the rule set\'s trade went out as proposed' : null
    const why = !executed.length ? 'hold' : restoredWhy ? restoredWhy : !review.note ? 'no note' : review.noteBad.length ? `note: ${review.noteBad.join(', ')}` : review.dropped.length ? 'an order was dropped'
      : review.orders.some((o) => o.changed) ? 'an order was changed' : executed.length !== review.orders.length ? 'an order was rejected'
      : noteClaimsOtherTrades(review.note, executed) ? 'the note describes a trade that did not happen' : genericNote(review.note) ? 'generic note' : null
    note = why ? engineNote(agent.id, ctx, figs, executed, executed.length ? [] : candidates) : review.note
    if (why) results.push({ note_rebuilt: why, model_note: review.note })
  }
  await run(q`UPDATE rounds SET decided_by = ${decided}, model = ${used?.model ?? null}, model_label = ${used?.label ?? null}, note = ${note}, orders = ${JSON.stringify(orders)}::jsonb,
    results = ${JSON.stringify(results)}::jsonb, latency_ms = ${used?.latencyMs ?? null}, tokens_in = ${used?.tokensIn ?? null}, tokens_out = ${used?.tokensOut ?? null},
    cost_usd = ${used?.costUsd ?? null}, error = ${errors.length ? errors.join(' | ').slice(0, 600) : null} WHERE id = ${roundId}`)
  if (used) await run(q`UPDATE agents SET model = ${used.model}, model_label = ${used.label} WHERE id = ${agent.id}`)
  console.log(`[tryout] round ${agent.id}: ${decided}${used ? ` by ${used.model}, tokens in ${used.tokensIn ?? '?'} / out ${used.tokensOut ?? '?'}, ${used.latencyMs} ms` : ''}; prompt ~${Math.round((messages[0].content.length + messages[1].content.length) / 4)} tokens`)
  await run(eventQ({ at: now, kind: 'note', agentId: agent.id, text: note, data: { round_id: roundId, decided_by: decided, model: used?.model ?? null, model_label: used?.label ?? null, orders: executed.length }, dedupe: `note:${roundId}` }))
  if (errors.length) console.warn(`[tryout] round ${agent.id}: ${errors.join(' | ')}`)
  return { ok: true, agent: agent.id, round_id: roundId, decided_by: decided, model: used?.model ?? null, candidates, note, orders: results, errors: errors.length ? errors : undefined }
}
