import { test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, mainPairOf, yahooQuoteOf, buildQuotes, type DexPair } from './quotes'
import { etToUtc } from './time'

const now = new Date(etToUtc('2026-11-16', 11, 0)) // Monday, regular session
const ago = (min: number) => new Date(now.getTime() - min * 60_000)
const cl = { ref: 'chainlink' as const }, yh = { ref: 'yahoo' as const }
const base = { session: 'open' as const, now, pool: 100, poolAt: now, liq: 500_000, ref: 100, refAt: ago(2), yahoo: 100, yahooAt: ago(1) }

test('tradable when fresh, in line and liquid', () => {
  assert.deepEqual(evaluate({ asset: cl, ...base }), { tradable: true, reason: null })
  assert.deepEqual(evaluate({ asset: yh, ...base }), { tradable: true, reason: null })
})

test('not tradable: closed, stale, overnight, thin, gap, no pool', () => {
  assert.equal(evaluate({ asset: cl, ...base, session: 'closed' }).reason, 'closed')
  assert.equal(evaluate({ asset: yh, ...base, refAt: ago(21) }).reason, 'stale')
  assert.equal(evaluate({ asset: yh, ...base, session: 'overnight' }).reason, 'overnight')
  assert.equal(evaluate({ asset: cl, ...base, session: 'overnight', yahoo: null, yahooAt: null }).tradable, true)
  assert.equal(evaluate({ asset: cl, ...base, liq: 19_999 }).reason, 'thin')
  assert.equal(evaluate({ asset: cl, ...base, pool: 103.4 }).reason, 'gap 3.4%')
  assert.equal(evaluate({ asset: cl, ...base, pool: 97.1 }).tradable, true)
  assert.equal(evaluate({ asset: cl, ...base, pool: null }).reason, 'no pool')
  assert.equal(evaluate({ asset: cl, ...base, poolAt: ago(6) }).reason, 'stale')
})

test('Chainlink deviation feeds: an old round is fresh while Yahoo agrees within 1%', () => {
  // 18 hours since the last round (a quiet stock), Yahoo live and within 0.3%: fresh
  assert.equal(evaluate({ asset: cl, ...base, refAt: ago(18 * 60), yahoo: 100.3 }).tradable, true)
  // Yahoo live and 1.5% away: the round is stale
  assert.equal(evaluate({ asset: cl, ...base, refAt: ago(60), yahoo: 101.5 }).reason, 'stale')
  // over 26 hours: stale whatever Yahoo says
  assert.equal(evaluate({ asset: cl, ...base, refAt: ago(27 * 60) }).reason, 'stale')
  // a fresh round (≤ 15 min) does not need Yahoo
  assert.equal(evaluate({ asset: cl, ...base, refAt: ago(10), yahoo: 105 }).tradable, true)
})

const T = '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', Q = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168', W = '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73'
const pair = (o: Partial<DexPair>): DexPair => ({ id: '0x', dex: 'uniswap', base: T, quote: Q, baseSymbol: 'NVDA', quoteSymbol: 'USDG', priceUsd: 100, priceNative: 100, liquidityUsd: 100_000, url: null, ...o })

test('main pair: the most liquid pair within 1.5% of the liquidity-weighted median', () => {
  const ps = [
    pair({ id: 'a', priceUsd: 175, liquidityUsd: 1_200_000 }),
    pair({ id: 'b', priceUsd: 175.5, liquidityUsd: 1_900_000 }),
    pair({ id: 'c', priceUsd: 312, liquidityUsd: 2_500_000 }), // a DEX misreading the price
    pair({ id: 'd', priceUsd: 176, liquidityUsd: 900_000 }),
    pair({ id: 'e', priceUsd: 50, liquidityUsd: 500 }), // under $1K: does not vote
  ]
  assert.equal(mainPairOf(ps, T)?.id, 'b')
  // the token as the quote side: price = priceUsd / priceNative
  const q = pair({ id: 'q', base: W, quote: T, baseSymbol: 'WETH', quoteSymbol: 'NVDA', priceUsd: 3500, priceNative: 20, liquidityUsd: 3_000_000 })
  assert.equal(mainPairOf([q], T)?.id, 'q')
})

test('Yahoo: last bar with pre/post-market, previous close by session', () => {
  const tue = Math.floor(etToUtc('2026-11-10', 16, 0) / 1000)
  const preWed = new Date(etToUtc('2026-11-11', 7, 50))
  const r = { meta: { currency: 'USD', regularMarketPrice: 168.89, regularMarketTime: tue, previousClose: 178.67 }, timestamp: [tue - 300, Math.floor(preWed.getTime() / 1000) - 60], indicators: { quote: [{ close: [168.5, 175.68] }] } }
  const v = yahooQuoteOf(r, preWed)!
  assert.equal(v.price, 175.68)
  assert.equal(v.prevClose, 168.89) // before the open, the last regular close
  const inSession = new Date(etToUtc('2026-11-10', 15, 0))
  const r2 = { meta: { currency: 'USD', regularMarketPrice: 169, regularMarketTime: Math.floor(inSession.getTime() / 1000), previousClose: 178.67 }, timestamp: [], indicators: { quote: [{ close: [] }] } }
  const v2 = yahooQuoteOf(r2, inSession)!
  assert.equal(v2.price, 169)
  assert.equal(v2.prevClose, 178.67) // during the day, Yahoo's previous close
})

test('a source that fails keeps the last stored value with its own time', () => {
  const prev = new Map([['AMD', { symbol: 'AMD', name: 'AMD', address: '0x', pool: 500, poolAt: ago(1), liq: 300_000, pair: 'AMD/SPY', dex: 'uniswap v4', pairUrl: null, ref: 501, refSource: 'yahoo' as const, refAt: ago(1), yahoo: 501, yahooAt: ago(1), prevClose: 490, lastClose: 495, session: 'open' as const, tradable: true, reason: null, at: ago(1) }]])
  const qs = buildQuotes({ dex: new Map(), chainlink: new Map(), yahoo: new Map() }, prev, now)
  const amd = qs.find((x) => x.symbol === 'AMD')!
  assert.equal(amd.pool, 500)
  assert.equal(amd.ref, 501)
  assert.equal(amd.tradable, true)
  const later = buildQuotes({ dex: new Map(), chainlink: new Map(), yahoo: new Map() }, prev, new Date(now.getTime() + 10 * 60_000))
  assert.equal(later.find((x) => x.symbol === 'AMD')!.reason, 'stale')
  assert.equal(qs.find((x) => x.symbol === 'NVDA')!.reason, 'no pool')
})
