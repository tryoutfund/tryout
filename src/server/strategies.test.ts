import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tape, pivot, drift, fade, gap, propose, keepAlive, stopOrTarget, stopFor, trailStop, entriesOpen, dailyWindow, eligible, buyAllowed, holdWhy, smaOf, retOf, volOf, STOP_PCT, P, type StrategyCtx, type SymbolCtx, type HeldCtx } from './strategies'
import { etToUtc } from './time'

// v7 (16 Nov 2026): every house agent decides once a day, in its round between 15:20 and 15:50 ET, on today's price
// against the daily closes. These tests pin the rules from the 5-year daily backtest (.scratch/bt/dbt.mjs).
const AT = (h: number, m: number, day = '2026-11-16') => new Date(etToUtc(day, h, m))
const WINDOW = AT(15, 36) // Monday, inside the daily window
/** n closes around `level`, alternating ±w (a daily swing of about 2w), rising by `rise` in total. */
const hist = (n: number, level: number, w = 0.01, rise = 0) => Array.from({ length: n }, (_, i) => +((level - rise + (rise * i) / (n - 1)) * (i % 2 ? 1 + w : 1 - w)).toFixed(4))
const sym = (symbol: string, price: number, closes: number[] | null, o: Partial<SymbolCtx> = {}): SymbolCtx => {
  const prev = closes?.at(-1) ?? price
  return { symbol, tradable: true, price, change: (price / prev - 1) * 100, gap: (price / prev - 1) * 100, last15: price, closes, prevClose: prev, poolGap: 0, poolFee: 0.3, ...o }
}
const pos = (symbol: string, weight: number, pnlPct: number, o: Partial<HeldCtx> = {}): HeldCtx => ({ symbol, qty: weight * 10, avg: 100, price: 100 * (1 + pnlPct / 100), value: weight * 1000, weight, pnlPct, soldSinceBuy: false, heldMin: 3 * 1440, stopPct: null, ...o })
function ctx(market: SymbolCtx[], held: HeldCtx[] = [], o: Partial<StrategyCtx> = {}): StrategyCtx {
  const invested = held.reduce((s, h) => s + h.weight, 0)
  return { now: WINDOW, session: 'open', equity: 10_000, cash: 10_000 * (1 - invested / 100), market: Object.fromEntries(market.map((m) => [m.symbol, m])), held, soldMin: {}, sinceFillDays: 1, ...o }
}
/** SPY above its 100-day average (regime up) or under it. */
const spyUp = () => sym('SPY', 100.5, hist(120, 100, 0.001))
const spyDown = () => sym('SPY', 97, hist(120, 100, 0.001))
const show = (cs: { side: string; symbol: string; size_pct: number }[]) => cs.map((c) => [c.side, c.symbol, c.size_pct])
/** A rule set's own trades, with v11's S&P 500 base off (Tape and Fade); the base has its own test. */
function styleOnly<T>(f: () => T): T {
  const t = P.v7.tape.base, d = P.v7.fade.base
  P.v7.tape.base = 0; P.v7.fade.base = 0
  try { return f() } finally { P.v7.tape.base = t; P.v7.fade.base = d }
}

test('the daily window: one round between 15:20 and 15:50 ET, regular session only; entry hours unchanged', () => {
  assert.equal(dailyWindow({ now: AT(15, 19), session: 'open' }), false)
  assert.equal(dailyWindow({ now: AT(15, 20), session: 'open' }), true)
  assert.equal(dailyWindow({ now: AT(15, 49), session: 'open' }), true)
  assert.equal(dailyWindow({ now: AT(15, 50), session: 'open' }), false)
  assert.equal(dailyWindow({ now: AT(15, 30), session: 'after' }), false)
  assert.equal(entriesOpen(AT(9, 44), 'open'), false)
  assert.equal(entriesOpen(AT(9, 45), 'open'), true)
  // outside the window no rule set trades, and the note says when it will
  const m = [spyUp(), sym('NVDA', 110, hist(120, 100, 0.01, 10))]
  for (const id of ['pivot', 'drift']) assert.deepEqual(propose(id, ctx(m, [], { now: AT(11, 0) })), [], id)
  for (const id of ['tape', 'fade']) assert.deepEqual(show(propose(id, ctx(m, [], { now: AT(11, 0) }))), [['buy', 'SPY', 30]], id) // v11: their base
  // v9.1: Gap's 20% SPY base is bought at any round of the regular session, never before 09:45 ET
  assert.deepEqual(show(propose('gap', ctx(m, [], { now: AT(11, 0) }))), [['buy', 'SPY', 20]])
  assert.deepEqual(propose('gap', ctx(m, [], { now: AT(9, 40) })), [])
  assert.deepEqual(propose('gap', ctx(m, [pos('SPY', 20, 0.4)], { now: AT(11, 0) })), [])
  assert.match(holdWhy('pivot', ctx(m, [pos('NVDA', 20, 1.2)], { now: AT(11, 0) })), /^watching the 20-day leaders \(now NVDA \+\d+\.\d%\); next weekly review Nov 20; decides today, 15:20–15:50 ET; holding NVDA \+1\.2%$/)
  assert.match(holdWhy('tape', ctx(m, [], { now: AT(7, 0), session: 'pre' })), /^watching for a close at a new 20-day high: NVDA is at its 110\.00 high right now; decides today, 15:20–15:50 ET; in cash$/)
  assert.match(holdWhy('tape', ctx(m, [], { now: AT(17, 0), session: 'after' })), /; decides next session, 15:20–15:50 ET; in cash$/)
})

test('between decisions: each rule set says what it watches, the closest name and how its trades end', () => {
  const now = AT(11, 0)
  // Fade: the deepest drop of the day, and each position's exit (+4% or two weeks after the buy)
  const f = holdWhy('fade', ctx([spyUp(), sym('AMD', 90, hist(120, 100, 0.001))], [pos('MU', 10, -3, { heldMin: 4 * 1440 })], { now }))
  assert.match(f, /^watching for a 5%\+ one-day drop in a name above its 100-day average: the deepest on the day is AMD at −\d+\.\d%, under its average; decides today, 15:20–15:50 ET; holding MU −3\.0% \(out at \+4% or Nov 26\)$/)
  // Gap before the open: waiting for the opening gaps; its SPY base is labelled as such
  assert.equal(holdWhy('gap', ctx([spyUp()], [pos('SPY', 20, -1)], { now: AT(7, 0), session: 'pre' })),
    'watching for a gap of 2% or more at the open that holds into the close; decides today, 15:20–15:50 ET; holding SPY −1.0% (its base)')
  // Drift: an index under its average, not held, past the −3% three-session trigger
  const d = holdWhy('drift', ctx([sym('SPY', 95, [...hist(117, 100, 0.001), 100, 99, 98])], [], { now }))
  assert.match(d, /^watching the indexes against their 100-day averages \(SPY −\d\.\d%\); SPY is past the −3% rebound trigger \(−5\.0% in 3 sessions\); decides today, 15:20–15:50 ET; in cash$/)
  // in the window, an index already held as a rebound trade is not listed against the trigger
  const w = holdWhy('drift', ctx([sym('SPY', 95, [...hist(117, 100, 0.001), 100, 99, 98])], [pos('SPY', 30, -1, { heldMin: 1440 })]))
  assert.doesNotMatch(w, /3-session moves/)
})

test('daily figures: averages, returns and volatility use today\'s price as the last close', () => {
  const m = sym('X', 110, [100, 102, 104, 106, 108])
  assert.equal(smaOf(m, 3), (106 + 108 + 110) / 3)
  assert.equal(smaOf(m, 7), null)
  assert.ok(Math.abs(retOf(m, 5)! - 10) < 1e-9)
  const r = [102 / 100, 104 / 102, 106 / 104, 108 / 106, 110 / 108].map((x) => x - 1)
  const mu = r.reduce((a, x) => a + x, 0) / 5
  assert.ok(Math.abs(volOf(m, 5)! - Math.sqrt(r.reduce((a, x) => a + (x - mu) ** 2, 0) / 4) * 100) < 1e-9)
})

test('Pivot v8: the 3 strongest names over 20 days (Costco and gold included), sized to their swings, 2 per sector, half size under the 100-day average; reviewed weekly', () => {
  const m = [spyUp(), sym('NVDA', 120, hist(120, 100, 0.02, 10)), sym('AMD', 115, hist(120, 100, 0.02, 5)), sym('AVGO', 112, hist(120, 100, 0.02, 3)), sym('AAPL', 108, hist(120, 100, 0.01, 2)), sym('MSFT', 99, hist(120, 100, 0.01))]
  const out = pivot(ctx(m))
  assert.deepEqual(out.map((c) => [c.side, c.symbol]), [['buy', 'NVDA'], ['buy', 'AMD'], ['buy', 'AAPL']]) // AVGO: a third semis name
  const v = volOf(m[1])!
  assert.equal(out[0].size_pct, Math.round((0.5 / v) * 1000) / 10)
  assert.match(out[0].reason, /^NVDA ranks #1 on its 20-day return \(\+\d+\.\d%\): in at \d+\.\d% of equity, sized to its \d\.\d% daily swings\.$/)
  // reviewed weekly: a book bought 3 days ago is left alone
  assert.deepEqual(pivot(ctx(m, [pos('NVDA', 18, 2, { heldMin: 3 * 1440 })])), [])
  assert.match(holdWhy('pivot', ctx(m, [pos('NVDA', 18, 2, { heldMin: 3 * 1440 })])), /^the book was set 3 days ago and Pivot reviews it weekly; holding NVDA \+2\.0%$/)
  // under the 100-day average: the same names at half size, never all cash
  const down = [spyDown(), ...m.slice(1)]
  const half = pivot(ctx(down))
  assert.deepEqual(half.map((c) => c.symbol), ['NVDA', 'AMD', 'AAPL'])
  assert.equal(half[0].size_pct, Math.round(Math.round((0.5 / v) * 1000) / 10 * 0.5 * 10) / 10)
  assert.match(half[0].reason, /daily swings \(half size while the S&P 500 is under its 100-day average\)\.$/)
  // a full book on review day when the average breaks: halved, not sold
  const wa = out[2].size_pct // AAPL, the calmest pick: halving it moves more than the 5-point band
  const cut = pivot(ctx(down, [pos('AAPL', wa, 2, { heldMin: 8 * 1440 })]))
  const sell = cut.find((c) => c.side === 'sell')!
  assert.equal(sell.symbol, 'AAPL')
  assert.ok(Math.abs(sell.size_pct - 50) <= 0.5, String(sell.size_pct)) // half the position (rounding of the target)
  assert.match(cut.find((c) => c.side === 'sell')!.reason, /^the S&P 500 \(SPY 97\.00\) is under its 100-day average \(\d+\.\d\d\): Pivot halves its book, AAPL from \d+\.\d% to \d+\.\d% of equity\.$/)
  // Costco and gold rank with the rest
  const def = [spyDown(), sym('COST', 112, hist(120, 100, 0.008, 3)), sym('GLD', 106, hist(120, 100, 0.006, 2)), sym('MSFT', 97, hist(120, 100, 0.01))]
  assert.deepEqual(pivot(ctx(def)).map((c) => c.symbol), ['COST', 'GLD'])
  // a name that slipped out of the top 6 rotates out on review day
  const many = [spyUp(), ...['NVDA', 'AMD', 'AAPL', 'MSFT', 'AMZN', 'META', 'TSLA'].map((s, i) => sym(s, 120 - i * 2, hist(120, 100, 0.01, 0))), sym('MU', 95, hist(120, 100, 0.01))]
  const rot = pivot(ctx(many, [pos('MU', 18, -3, { heldMin: 8 * 1440 })]))
  assert.deepEqual(rot.filter((c) => c.side === 'sell').map((c) => c.symbol), ['MU'])
  assert.match(rot.find((c) => c.side === 'sell')!.reason, /^MU slipped to #8 on its 20-day return \(−\d\.\d%\): out of the top 6, rotating out\.$/)
})

test('Tape: a close at a new 20-day high above the 50-day average, while SPY is above its 100-day one; out under the 10-day low', () => styleOnly(() => {
  const m = [spyUp(), sym('NVDA', 112, hist(120, 100, 0.01, 10)), sym('AMD', 100, hist(120, 100, 0.01))]
  const out = tape(ctx(m))
  assert.deepEqual(out.map((c) => [c.side, c.symbol]), [['buy', 'NVDA']])
  assert.match(out[0].reason, /^NVDA closes at a 20-day high \(112\.00, \+\d+\.\d% over 20 days\), above its 50-day average \(\d+\.\d\d\): riding the breakout at \d+\.\d% of equity, out under its 10-day low\.$/)
  // v9: breakouts in any regime (offExpo 1); with offExpo 0 none under the 100-day average
  assert.deepEqual(tape(ctx([spyDown(), ...m.slice(1)])).map((c) => [c.side, c.symbol]), [['buy', 'NVDA']])
  const was = P.v7.tape.offExpo
  try {
    P.v7.tape.offExpo = 0
    assert.deepEqual(tape(ctx([spyDown(), ...m.slice(1)])), [])
    assert.match(holdWhy('tape', ctx([spyDown(), ...m.slice(1)])), /so Tape takes no new breakouts; in cash$/)
  } finally { P.v7.tape.offExpo = was }
  // the exit: today's price under the lowest of the 10 closes before today
  const broke = tape(ctx([spyUp(), sym('NVDA', 95, hist(120, 100, 0.01, 2))], [pos('NVDA', 20, -5)]))
  assert.deepEqual(show(broke), [['sell', 'NVDA', 100]])
  assert.match(broke[0].reason, /^NVDA at 95\.00 broke under its 10-day low \(\d+\.\d\d\): the breakout failed, out at −5\.0% from cost\.$/)
  assert.deepEqual(tape(ctx([spyUp(), sym('NVDA', 101, hist(120, 100, 0.01, 2))], [pos('NVDA', 20, 1)])).filter((c) => c.side === 'sell'), [])
  assert.match(holdWhy('tape', ctx([spyUp(), sym('AMD', 100, hist(120, 100, 0.01, 3))])), /^no name closes at a new 20-day high; the closest is AMD, \d\.\d% under its \d+\.\d\d high; in cash$/)
}))

test('Drift: SPY, QQQ and GLD in their uptrends at a daily-swing budget; an index sell-off under the average is bought for +3%', () => {
  const up = [sym('SPY', 101, hist(120, 100, 0.004)), sym('QQQ', 102, hist(120, 100, 0.006)), sym('GLD', 98, hist(120, 100, 0.005))]
  const out = drift(ctx(up))
  assert.deepEqual(out.map((c) => c.symbol), ['SPY', 'QQQ']) // GLD under its 100-day average
  assert.equal(out[0].size_pct, Math.min(39.5, Math.round((0.8 / volOf(up[0])!) * 1000) / 10))
  assert.match(out[1].reason, /^QQQ at 102\.00 is above its 100-day average \(100\.\d\d\): in at \d+\.\d% of equity, sized to its \d\.\d\d% daily swings\.$/)
  // resized only past 5 points
  const w = out[0].size_pct
  assert.deepEqual(drift(ctx(up, [pos('SPY', w - 3, 0.5), pos('QQQ', out[1].size_pct, 0.5)])), [])
  // a 3-session drop of 3%+ under the 100-day average: the rebound trade at 30%
  const closes = [...hist(117, 100, 0.002), 99, 98.5, 98]
  const sell = [sym('SPY', 95, closes), sym('QQQ', 99, hist(120, 100, 0.002)), sym('GLD', 98, hist(120, 100, 0.005))]
  const reb = drift(ctx(sell))
  assert.deepEqual(show(reb), [['buy', 'SPY', 30]])
  assert.match(holdWhy('drift', ctx([{ ...sell[0], poolGap: 0.6 }, sell[1], sell[2]])), /; SPY fell −\d\.\d% in 3 sessions, past the −3% rebound trigger, but its pool trades 0\.60% over the reference, so a buy would start that far behind; in cash$/)
  assert.match(reb[0].reason, /^SPY fell −\d\.\d% in 3 sessions under its 100-day average \(\d+\.\d\d\): buying the rebound at 30\.0% of equity, out at \+3% or after two weeks\.$/)
  // the rebound closes at +3% or after two weeks; until then it is kept
  const after = [sym('SPY', 98, hist(120, 100, 0.002)), sym('QQQ', 99, hist(120, 100, 0.002)), sym('GLD', 98, hist(120, 100, 0.005))]
  assert.deepEqual(drift(ctx(after, [pos('SPY', 30, 1.2, { heldMin: 2 * 1440 })])), [])
  assert.deepEqual(show(drift(ctx(after, [pos('SPY', 30, 3.1, { heldMin: 2 * 1440 })]))), [['sell', 'SPY', 100]])
  assert.deepEqual(show(drift(ctx(after, [pos('SPY', 30, -1, { heldMin: 15 * 1440 })]))), [['sell', 'SPY', 100]])
  assert.match(holdWhy('drift', ctx(after)), /^SPY under its 100-day average \(−\d\.\d%\), QQQ under its 100-day average \(−\d\.\d%\), GLD under its 100-day average \(−\d\.\d%\); none is in its uptrend and the indexes' 3-session moves \(SPY [+−]\d\.\d%, QQQ [+−]\d\.\d%\) are short of the −3% rebound trigger; in cash$/)
})

test('Fade: a one-day crash of 5%+ in a name still above its 100-day average, at 20%; out at +4% or after two weeks', () => styleOnly(() => {
  const m = [spyUp(), sym('AMD', 112, [...hist(119, 100, 0.01, 15), 120]), sym('MU', 90, [...hist(119, 100, 0.01), 96]), sym('NVDA', 117, [...hist(119, 100, 0.01, 15), 120])]
  const out = fade(ctx(m))
  assert.deepEqual(show(out), [['buy', 'AMD', 20]]) // MU fell 6.3% but under its 100-day average; NVDA only −2.5%
  assert.match(out[0].reason, /^AMD crashed −6\.7% today but stays above its 100-day average \(112\.00 vs \d+\.\d\d\): buying the drop at 20%, out at \+4% or after two weeks\.$/)
  assert.match(holdWhy('fade', ctx([spyUp(), m[2]])), /^MU is −6\.3% today but trades under its 100-day average \(90\.00 vs \d+\.\d\d\), a falling knife rather than a dip; in cash$/)
  assert.match(holdWhy('fade', ctx([spyUp(), m[3]])), /^no name is down 5% or more today \(the deepest is NVDA at −2\.5%\); in cash$/)
  // a crash in an uptrend whose pool sits off its reference: the note says so
  const off = { ...m[1], poolGap: 0.84 }
  assert.deepEqual(fade(ctx([spyUp(), off])), [])
  assert.match(holdWhy('fade', ctx([spyUp(), off])), /^AMD is −6\.7% today and still above its 100-day average, but its pool trades 0\.84% over the reference, so a buy would start that far behind; in cash$/)
  assert.deepEqual(show(fade(ctx(m, [pos('AMD', 20, 4.2)]))).filter((c) => c[0] === 'sell'), [['sell', 'AMD', 100]])
  assert.deepEqual(show(fade(ctx(m, [pos('AMD', 20, 1, { heldMin: 14 * 1440 })]))).filter((c) => c[0] === 'sell'), [['sell', 'AMD', 100]])
  assert.deepEqual(fade(ctx(m, [pos('AMD', 20, 3.9, { heldMin: 5 * 1440 })])).filter((c) => c.side === 'sell'), [])
}))

test('Gap: opened 2%+ above the last close and held it into the close, above the 50-day average; out at +5% or after three weeks', () => {
  const c = hist(120, 100, 0.01, 5)
  const prev = c.at(-1)!
  const held = sym('NVDA', prev * 1.05, c, { open: prev * 1.04 }) // opened +4%, now +5%
  const faded = sym('AMD', prev * 1.01, c, { open: prev * 1.05 }) // opened +5%, gave it back
  const small = sym('MU', prev * 1.03, c, { open: prev * 1.015 })
  const out = gap(ctx([spyUp(), held, faded, small]))
  assert.deepEqual(out.map((x) => [x.side, x.symbol]), [['buy', 'NVDA'], ['buy', 'SPY']]) // the gap, then the 20% SPY base
  assert.match(out[0].reason, /^NVDA opened \+4\.0% above its last close \(\d+\.\d\d vs \d+\.\d\d\) and held it into the close \(\d+\.\d\d\): in at \d+\.\d% of equity for the follow-through, out at \+5% or after three weeks\.$/)
  assert.match(holdWhy('gap', ctx([spyUp(), faded, small])), /^AMD opened \+5\.0% up but gave it back \(\d+\.\d\d vs a \d+\.\d\d open\); in cash$/)
  assert.match(holdWhy('gap', ctx([spyUp(), small])), /^no name opened 2% or more above its last close \(the biggest gap is MU at \+1\.5%\); in cash$/)
  const nv = sym('NVDA', 106.4, hist(120, 100))
  const base = pos('SPY', 20, 6, { heldMin: 30 * 1440 }) // the base: never sold by the gap exits
  assert.deepEqual(show(gap(ctx([spyUp(), nv], [pos('NVDA', 15, 5.4), base]))), [['sell', 'NVDA', 100]])
  assert.deepEqual(gap(ctx([spyUp(), nv], [pos('NVDA', 15, 2, { heldMin: 6 * 1440 }), base])), [])
  assert.deepEqual(gap(ctx([spyUp(), nv], [pos('NVDA', 15, 2, { heldMin: 14 * 1440 }), base])), [])
  assert.deepEqual(show(gap(ctx([spyUp(), nv], [pos('NVDA', 15, 2, { heldMin: 21 * 1440 }), base]))), [['sell', 'NVDA', 100]])
})

test('keep-alive: four days without a fill trims 1.5 points of the largest position, or parks 2% in SPY; only in the daily window', () => {
  const m = [spyUp(), sym('NVDA', 100, hist(120, 100, 0.01))]
  const trim = propose('pivot', ctx(m, [pos('NVDA', 24, 1, { heldMin: 4.2 * 1440 })], { sinceFillDays: 4.2 }))
  assert.deepEqual(show(trim), [['sell', 'NVDA', 6.3]])
  assert.equal(trim[0].reason, '4 days without a trade: trimming 1.5 points of NVDA (24.0% of equity) to keep the challenge active.')
  assert.deepEqual(show(keepAlive(ctx([spyDown()], [], { sinceFillDays: 5 }))), [['buy', 'SPY', 2]])
  assert.deepEqual(keepAlive(ctx(m, [pos('NVDA', 24, 1)], { sinceFillDays: 3.9 })), [])
  assert.deepEqual(show(keepAlive(ctx(m, [pos('NVDA', 24, 1)], { sinceFillDays: 6, now: AT(12, 0) }))).map((x) => x.slice(0, 2)), [['sell', 'NVDA']]) // v9.1: any round of the regular session
  assert.deepEqual(keepAlive(ctx(m, [pos('NVDA', 24, 1)], { sinceFillDays: 6, now: AT(9, 40) })), [])
})

test('the reviewing model: swaps only inside the eligible set; a sell only where the rule set itself would sell', () => {
  const m = [spyUp(), sym('AMD', 112, [...hist(119, 100, 0.01, 15), 120]), sym('TSM', 113, [...hist(119, 100, 0.01, 15), 120]), sym('MU', 90, [...hist(119, 100, 0.01), 96])]
  assert.deepEqual(eligible('fade', ctx(m)), ['AMD', 'TSM'])
  assert.deepEqual(eligible('drift', ctx(m)), [])
  assert.deepEqual(eligible('fade', ctx(m, [], { now: AT(11, 0) })), [])
  assert.equal(stopOrTarget('fade', pos('MU', 20, 4.5), ctx([spyUp(), sym('MU', 104.5, hist(120, 100))], [pos('MU', 20, 4.5)])), true)
  assert.equal(stopOrTarget('fade', pos('MU', 20, 2), ctx([spyUp(), sym('MU', 102, hist(120, 100))], [pos('MU', 20, 2)])), false)
  assert.equal(buyAllowed(ctx(m, [pos('NVDA', 10, 1), pos('AVGO', 10, 1)]), 'AMD'), 'already 2 semis names')
  assert.equal(buyAllowed({ ...ctx(m), soldMin: { AMD: 30 } }, 'AMD'), 'AMD was sold less than 2 hours ago')
})

test('every rule set: only tradable names, cash and the 40% cap respected, no entry in a pool off its reference', () => styleOnly(() => {
  const c = hist(120, 100, 0.01, 10)
  const m = [spyUp(), sym('NVDA', 112, c), sym('AMD', 112, c, { tradable: false }), sym('AAPL', 112, c, { poolGap: -0.9 }), sym('MSFT', 112, c, { poolFee: 1 })]
  for (const id of ['tape', 'pivot']) {
    const out = propose(id, ctx(m))
    assert.deepEqual(out.map((x) => x.symbol), ['NVDA'], id)
    assert.ok(out.every((x) => x.size_pct <= P.cap), id)
  }
  const poor = propose('tape', ctx(m, [], { cash: 500 }))
  assert.ok(poor.every((x) => x.size_pct <= 5), JSON.stringify(poor))
}))

test('stops: none in production (v5 on); the stop helpers still compute for an agent that sets one', () => {
  assert.deepEqual({ ...STOP_PCT }, {})
  assert.equal(stopFor('tape', sym('NVDA', 100, null)), null)
  Object.assign(STOP_PCT, { tape: -2 })
  try {
    assert.equal(stopFor('tape', sym('NVDA', 100, null, { vol15: 0.5 })), -2)
    assert.equal(stopFor('tape', sym('NVDA', 100, null, { vol15: 1.6 })), -2.4)
  } finally { delete STOP_PCT.tape }
  const start = { avg: 100, stopBase: -2.4, stopPct: -2.4, peak: 100 }
  assert.deepEqual(trailStop(start, 101.5), { stopPct: -2.4, peak: 101.5 })
  assert.deepEqual(trailStop(start, 102.1), { stopPct: P.stops.breakeven, peak: 102.1 })
  assert.deepEqual(trailStop({ ...start, stopPct: 0.4, peak: 102.1 }, 105), { stopPct: 2.9, peak: 105 })
})

test('Fade v10: a Nasdaq rebound sleeve in corrections (S&P 500 5%+ under its average, QQQ −2% in 3 sessions), 35%, out at +3% or two weeks', () => styleOnly(() => {
  const spyDeep = () => sym('SPY', 94, hist(120, 100, 0.001))
  const qqq = (price: number) => sym('QQQ', price, [...hist(117, 100, 0.001), 100, 99.5, 99])
  // in a correction: QQQ −3% over 3 sessions is bought at 35%, beside the crash trades
  assert.deepEqual(show(fade(ctx([spyDeep(), qqq(97)]))), [['buy', 'QQQ', 35]])
  assert.match(fade(ctx([spyDeep(), qqq(97)]))[0].reason, /^The S&P 500 is \d\.\d% under its 100-day average and QQQ fell −3\.0% in 3 sessions: buying the Nasdaq rebound at 35% of equity/)
  // not in a correction, or a drop short of 2%: nothing
  assert.deepEqual(fade(ctx([spyDown(), qqq(97)])), [])
  assert.deepEqual(fade(ctx([spyDeep(), qqq(98.5)])), [])
  // outside the window: nothing, and the note says the sleeve is armed
  assert.deepEqual(fade(ctx([spyDeep(), qqq(97)], [], { now: AT(11, 0) })), [])
  assert.match(holdWhy('fade', ctx([spyDeep(), qqq(98.5)], [], { now: AT(11, 0) })), /a 2% three-session QQQ drop is bought \(now −1\.5%\)/)
  // held: out at +3% (not the crash trades' +4%), and it doesn't take one of the 3 crash slots
  assert.deepEqual(show(fade(ctx([spyDeep(), qqq(97)], [pos('QQQ', 35, 3.1)]))), [['sell', 'QQQ', 100]])
  assert.deepEqual(fade(ctx([spyDeep(), qqq(97)], [pos('QQQ', 35, 2.5)])), [])
  const full = [pos('AAA', 15, 1), pos('BBB', 15, 1), pos('CCC', 15, 1)]
  assert.deepEqual(show(fade(ctx([spyDeep(), qqq(97)], full))), [['buy', 'QQQ', 35]])
}))

test('Fade\'s notes on a day when nothing is down say so', () => {
  const up = [spyUp(), sym('AAPL', 101.6, hist(120, 100, 0.001))]
  assert.match(holdWhy('fade', ctx(up, [], { now: AT(11, 0) })), /: nothing is down on the day \(the weakest is (SPY|AAPL) at \+\d\.\d%\)/)
  assert.match(holdWhy('fade', ctx(up)), /^nothing is down today \(the weakest is (SPY|AAPL) at \+\d\.\d%\)/)
})

test('v11: Tape and Fade keep 30% in the S&P 500 as a base the style rule never sells; a 2% park is topped up; none at −3%', () => {
  const m = [spyUp(), sym('NVDA', 110, hist(120, 100, 0.01, 10))]
  const out = propose('tape', ctx(m, [], { now: AT(11, 0) }))
  assert.equal(out[0].reason, 'Tape keeps 30% of equity in the S&P 500 as its base and rides breakouts with the rest: in SPY at 100.50.')
  assert.equal(propose('fade', ctx(m, [], { now: AT(11, 0) }))[0].reason, 'Fade keeps 30% of equity in the S&P 500 as its base and buys crashes with the rest: in SPY at 100.50.')
  // a keep-alive park is topped up to the base; a base shaved by keep-alive trims is left alone
  const top = propose('tape', ctx(m, [pos('SPY', 2, -2.9)], { now: AT(11, 0) }))
  assert.deepEqual(show(top), [['buy', 'SPY', 28]])
  assert.equal(top[0].reason, 'Tape keeps 30% of equity in the S&P 500 as its base and rides breakouts with the rest: topping SPY up from 2.0% to 30% at 100.50.')
  assert.deepEqual(propose('tape', ctx(m, [pos('SPY', 27, 1)], { now: AT(11, 0), sinceFillDays: 1 })), [])
  // no new base two points from the floor
  assert.deepEqual(propose('fade', ctx(m, [], { now: AT(11, 0), retPct: -3.2 })), [])
  assert.deepEqual(show(propose('fade', ctx(m, [], { now: AT(11, 0), retPct: -2.2 }))), [['buy', 'SPY', 30]])
  // in the window: the base goes with the style trades, and Fade's exits leave it alone
  assert.deepEqual(tape(ctx([spyUp(), sym('NVDA', 112, hist(120, 100, 0.01, 10))])).map((c) => [c.side, c.symbol]), [['buy', 'SPY'], ['buy', 'NVDA']])
  assert.deepEqual(fade(ctx([spyUp()], [pos('SPY', 30, 5, { heldMin: 20 * 1440 })])), [])
  assert.match(holdWhy('fade', ctx([spyUp()], [pos('SPY', 30, -1)], { now: AT(11, 0) })), /holding SPY −1\.0% \(its base\)$/)
  assert.match(holdWhy('tape', ctx([spyUp()], [pos('SPY', 30, -1)], { now: AT(11, 0) })), /holding SPY −1\.0% \(its base\)$/)
})
