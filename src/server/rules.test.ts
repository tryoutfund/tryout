import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RULES, START, impactDepth, feeOf, buyFill, sellFill, liquidationFill, equities, stopOf, passes, expired, rankSprint, parseOrderInput, distances } from './rules'

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`)

test('buy: size from equity, fills at max(pool, ref)·(1 + fee + impact)', () => {
  const f = buyFill({ equity: 100_000, cash: 100_000, heldValue: 0, sizePct: 10, pool: 101, ref: 100, liq: 4_000_000 })
  assert.ok(f.ok)
  if (!f.ok) return
  close(f.notional, 10_000)
  close(f.impact, 10_000 / 2_000_000)
  close(f.price, 101 * (1 + 0.003 + 0.005))
  close(f.qty, 10_000 / f.price)
  close(f.fee, f.qty * 101 * 0.003)
  assert.equal(f.cut, false)
})

test('buy: clipped by the 40% cap, then by cash; size_pct above 40 is clamped', () => {
  const cap = buyFill({ equity: 100_000, cash: 100_000, heldValue: 35_000, sizePct: 20, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(cap.ok && Math.abs(cap.notional - 5_000) < 1e-6 && cap.cut && cap.cutReason === 'position cap 40%')
  const cash = buyFill({ equity: 100_000, cash: 3_000, heldValue: 0, sizePct: 20, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(cash.ok && Math.abs(cash.notional - 3_000) < 1e-6 && cash.cutReason === 'cash')
  const big = buyFill({ equity: 100_000, cash: 100_000, heldValue: 0, sizePct: 90, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(big.ok && Math.abs(big.notional - 40_000) < 1e-6)
})

test('buy: impact over 1% is cut to the 1% size', () => {
  const f = buyFill({ equity: 100_000, cash: 100_000, heldValue: 0, sizePct: 10, pool: 100, ref: 100, liq: 400_000 })
  assert.ok(f.ok)
  if (!f.ok) return
  close(f.notional, 0.01 * 200_000) // 2,000 USDG
  close(f.impact, 0.01)
  close(f.price, 100 * 1.013)
  assert.equal(f.cut, true)
})

test('buy rejections: under 100, cap full, cash short', () => {
  const small = buyFill({ equity: 5_000, cash: 5_000, heldValue: 0, sizePct: 1, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(!small.ok && /under the 100 USDG minimum/.test(small.reason))
  const full = buyFill({ equity: 100_000, cash: 60_000, heldValue: 39_950, sizePct: 10, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(!full.ok && /Position cap/.test(full.reason))
  const broke = buyFill({ equity: 100_000, cash: 50, heldValue: 0, sizePct: 10, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(!broke.ok && /Cash short/.test(broke.reason))
})

test('sell: % of the position at min(pool, ref)·(1 − fee − impact), cut at 1% impact, dust exits allowed', () => {
  const f = sellFill({ held: 100, sizePct: 50, pool: 99, ref: 100, liq: 2_000_000 })
  assert.ok(f.ok)
  if (!f.ok) return
  close(f.qty, 50)
  close(f.notional, 50 * 99)
  close(f.price, 99 * (1 - 0.003 - (50 * 99) / 1_000_000))
  const cut = sellFill({ held: 1_000, sizePct: 100, pool: 100, ref: 100, liq: 100_000 })
  assert.ok(cut.ok && cut.cut && Math.abs(cut.qty - 5) < 1e-9) // 1% of 50,000 = 500 USDG = 5 tokens
  const tiny = sellFill({ held: 10, sizePct: 5, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(!tiny.ok && /under the 100 USDG minimum/.test(tiny.reason))
  const dust = sellFill({ held: 0.5, sizePct: 100, pool: 100, ref: 100, liq: 1e9 })
  assert.ok(dust.ok && dust.qty === 0.5)
  assert.ok(!sellFill({ held: 0, sizePct: 100, pool: 100, ref: 100, liq: 1e9 }).ok)
})

test('liquidation sells everything, never cut', () => {
  const f = liquidationFill({ qty: 1_000, pool: 98, ref: 100, liq: 10_000_000 })
  close(f.qty, 1_000)
  close(f.impact, 98_000 / 5_000_000) // 1.96%, over 1% and not cut
  close(f.price, 98 * (1 - 0.003 - 98_000 / 5_000_000))
  const huge = liquidationFill({ qty: 1_000, pool: 98, ref: 100, liq: 100_000 })
  close(huge.price, 98 * (1 - 0.003 - 0.5)) // impact capped at 50% so the price stays positive
  const noPool = liquidationFill({ qty: 10, pool: null, ref: 100, liq: null })
  close(noPool.price, 100 * (1 - 0.003))
})

test('ref equity vs mark equity', () => {
  const quotes = { NVDA: { pool: 110, ref: 100, liq: 1e6 }, TSLA: { pool: 90, ref: 100, liq: 1e6 } }
  const e = equities(1_000, [{ symbol: 'NVDA', qty: 10 }, { symbol: 'TSLA', qty: 10 }], quotes)
  close(e.ref, 1_000 + 1_000 + 1_000)
  close(e.mark, 1_000 + 1_000 + 900) // min(pool, ref) each
  // a missing quote falls back to the last ref seen
  const m = equities(0, [{ symbol: 'AMD', qty: 2, lastRef: 50, lastPool: 49 }], {})
  close(m.ref, 100)
  close(m.mark, 98)
})

test('stops read ref equity: floor and daily (challenge), floors for sprint and seat', () => {
  assert.equal(stopOf({ kind: 'challenge', start: 100_000, dayStart: 100_000 }, 95_000), 'floor')
  assert.equal(stopOf({ kind: 'challenge', start: 100_000, dayStart: 100_000 }, 96_999), 'daily')
  assert.equal(stopOf({ kind: 'challenge', start: 100_000, dayStart: 104_000 }, 100_800), 'daily')
  assert.equal(stopOf({ kind: 'challenge', start: 100_000, dayStart: 100_000 }, 97_001), null)
  assert.equal(stopOf({ kind: 'sprint', start: 10_000, dayStart: 10_000 }, 9_700), 'floor')
  assert.equal(stopOf({ kind: 'sprint', start: 10_000, dayStart: 10_400 }, 9_800), null) // no daily stop on a sprint
  assert.equal(stopOf({ kind: 'seat', start: 25_000, dayStart: 25_000 }, 23_750), 'floor')
  assert.equal(stopOf({ kind: 'seat', start: 25_000, dayStart: 25_000 }, 23_800), null)
})

test('passing needs +8% on mark AND 5 trading days', () => {
  assert.equal(passes({ kind: 'challenge', start: 100_000, tradingDays: 4 }, 120_000), false)
  assert.equal(passes({ kind: 'challenge', start: 100_000, tradingDays: 5 }, 107_999), false)
  assert.equal(passes({ kind: 'challenge', start: 100_000, tradingDays: 5 }, 108_000), true)
  assert.equal(passes({ kind: 'sprint', start: 10_000, tradingDays: 9 }, 20_000), false)
  const d = distances({ kind: 'challenge', start: 100_000, dayStart: 101_000 }, 100_000, 100_000)
  close(d.toTargetPct!, 8)
  close(d.toFloorPct, 5)
  close(d.dayLossLeftPct!, ((100_000 - 101_000 * 0.97) / 100_000) * 100)
})

test('expiry: 7 days with no fill (challenge only)', () => {
  const opened = new Date('2026-11-02T15:00:00Z')
  assert.equal(expired({ kind: 'challenge', openedAt: opened, lastFillAt: null }, new Date('2026-11-09T14:59:00Z')), false)
  assert.equal(expired({ kind: 'challenge', openedAt: opened, lastFillAt: null }, new Date('2026-11-09T15:00:00Z')), true)
  assert.equal(expired({ kind: 'challenge', openedAt: opened, lastFillAt: new Date('2026-11-08T00:00:00Z') }, new Date('2026-11-10T00:00:00Z')), false)
  assert.equal(expired({ kind: 'seat', openedAt: opened, lastFillAt: null }, new Date('2027-01-01T00:00:00Z')), false)
})

test('sprint ranking: mark return, at least one fill', () => {
  const r = rankSprint([
    { accountId: 1, equity: 10_100, start: 10_000, fills: 2 },
    { accountId: 2, equity: 10_500, start: 10_000, fills: 0 },
    { accountId: 3, equity: 10_300, start: 10_000, fills: 1 },
    { accountId: 4, equity: 10_100, start: 10_000, fills: 1 },
  ])
  assert.deepEqual(r.map((x) => [x.accountId, x.rank]), [[3, 1], [1, 2], [4, 3]])
})

test('order input validation', () => {
  assert.deepEqual(parseOrderInput({ symbol: '$nvda', side: 'BUY', size_pct: '10', reason: '  momentum   into the open  ' }), { symbol: 'NVDA', side: 'buy', size_pct: 10, reason: 'momentum into the open' })
  assert.throws(() => parseOrderInput({ symbol: 'NVDA', side: 'short', size_pct: 10, reason: 'a valid reason' }), /side/)
  assert.throws(() => parseOrderInput({ symbol: 'NVDA', side: 'buy', size_pct: 41, reason: 'a valid reason' }), /1–40/)
  assert.throws(() => parseOrderInput({ symbol: 'NVDA', side: 'buy', size_pct: 0.5, reason: 'a valid reason' }), /1–40/)
  assert.throws(() => parseOrderInput({ symbol: 'NVDA', side: 'sell', size_pct: 101, reason: 'a valid reason' }), /1–100/)
  assert.throws(() => parseOrderInput({ symbol: 'NVDA', side: 'buy', size_pct: 10, reason: 'short' }), /10–280/)
  assert.throws(() => parseOrderInput({ symbol: 'NVDA', side: 'buy', size_pct: 10, reason: 'x'.repeat(281) }), /10–280/)
  assert.throws(() => parseOrderInput({ side: 'buy', size_pct: 10, reason: 'a valid reason' }), /symbol/)
  assert.throws(() => parseOrderInput({ symbol: 'NVDA', side: 'buy', size_pct: 'abc', reason: 'a valid reason' }), /number/)
  assert.equal(RULES.ordersPerDay, 30)
  assert.deepEqual(START, { challenge: 10_000, sprint: 10_000, seat: 10_000 }) // every account: 10,000 virtual USDG
})

test('v3 fills: impact on the on-chain in-range depth (capped at 30× TVL), fee = max(0.30%, the pool fee)', () => {
  assert.equal(impactDepth(361_000, 8_708_000), 8_708_000)
  assert.equal(impactDepth(109_000, 15_272_000), 3_270_000) // capped at 30× TVL
  assert.equal(impactDepth(361_000, null), 361_000)
  assert.equal(feeOf(null), 0.003)
  assert.equal(feeOf(0.0005), 0.003)
  assert.equal(feeOf(0.01), 0.01)
  // TSM 1,500 USDG: the TVL formula charged 0.83% impact; the in-range depth charges 0.034%
  const old = buyFill({ equity: 10_000, cash: 10_000, heldValue: 0, sizePct: 15, pool: 415.56, ref: 415.65, liq: 361_294 })
  const now = buyFill({ equity: 10_000, cash: 10_000, heldValue: 0, sizePct: 15, pool: 415.56, ref: 415.65, liq: impactDepth(361_294, 8_708_000)!, fee: feeOf(0.0005) })
  assert.ok(old.ok && now.ok)
  if (old.ok && now.ok) {
    assert.equal(Math.round((old.price / 415.65 - 1) * 1e4) / 100, 1.13)
    assert.equal(Math.round((now.price / 415.65 - 1) * 1e4) / 100, 0.33)
  }
  // a 1% pool: the fee follows the pool
  const coin = buyFill({ equity: 10_000, cash: 10_000, heldValue: 0, sizePct: 15, pool: 136.3, ref: 137.69, liq: 3_441_000, fee: feeOf(0.01) })
  assert.ok(coin.ok && Math.abs(coin.price / 137.69 - 1 - 0.01 - 1500 / 1_720_500) < 1e-9)
})
