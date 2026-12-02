import { test } from 'node:test'
import assert from 'node:assert/strict'
import { depthOf } from './depth'

test('in-range depth: 2 × the virtual reserve of the stock token, in USD, whichever side it is on', () => {
  // a pool at price 1 (token1 per token0, raw), L = 1e24, 18 decimals: virtual reserves 1e6 tokens each
  const one = 2n ** 96n
  assert.equal(Math.round(depthOf({ sqrtPriceX96: one, liquidity: 10n ** 24n, stockIs0: true, decimals: 18, priceUsd: 100 })!), 200_000_000)
  // √P = 2: token0 virtual = L/2, token1 virtual = 2L
  assert.equal(Math.round(depthOf({ sqrtPriceX96: one * 2n, liquidity: 10n ** 24n, stockIs0: true, decimals: 18, priceUsd: 10 })!), 10_000_000)
  assert.equal(Math.round(depthOf({ sqrtPriceX96: one * 2n, liquidity: 10n ** 24n, stockIs0: false, decimals: 18, priceUsd: 10 })!), 40_000_000)
  assert.equal(depthOf({ sqrtPriceX96: one, liquidity: 0n, stockIs0: true, decimals: 18, priceUsd: 10 }), null)
})
