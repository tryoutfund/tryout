// Test helpers (not shipped by any route): an in-memory Postgres (PGlite) behind the db layer, and market sources
// built from a price table, so the whole engine runs offline with exact numbers.
import { PGlite } from '@electric-sql/pglite'
import { getAddress } from 'viem'
import { setBackend, type Backend, type Row } from './db'
import { UNIVERSE } from './universe'
import { etToUtc } from './time'
import type { DexPair, Sources } from './quotes'

export async function memoryDb() {
  const pg = new PGlite()
  await pg.waitReady
  const backend: Backend = {
    query: async (text, values) => (await pg.query(text, values as unknown[])).rows as Row[],
    transaction: async (qs) => pg.transaction(async (t) => {
      const out: Row[][] = []
      for (const x of qs) out.push((await t.query(x.text, x.values as unknown[])).rows as Row[])
      return out
    }),
  }
  setBackend(backend)
  return pg
}

export type Px = { pool: number; ref: number; liq: number; yahoo?: number; refAgeMin?: number; prevClose?: number; lastClose?: number }
/** A market where every symbol trades at 100 with deep pools, overridable per symbol. */
export function market(over: Record<string, Partial<Px>> = {}): Record<string, Px> {
  return Object.fromEntries(UNIVERSE.map((a) => [a.symbol, { pool: 100, ref: 100, liq: 10_000_000, ...over[a.symbol] }]))
}

const QUOTE = getAddress('0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168')
export function sources(prices: Record<string, Px>): (now: Date) => Promise<Sources> {
  return async (now: Date) => {
    const dex = new Map<string, DexPair>(), chainlink = new Map(), yahoo = new Map()
    for (const a of UNIVERSE) {
      const p = prices[a.symbol]
      if (!p) continue
      dex.set(a.symbol, { id: `0x${a.symbol.toLowerCase().padEnd(40, '0')}`, dex: 'uniswap v4', base: a.address, quote: QUOTE, baseSymbol: a.symbol, quoteSymbol: 'USDG', priceUsd: p.pool, priceNative: p.pool, liquidityUsd: p.liq, url: null })
      const at = new Date(now.getTime() - (p.refAgeMin ?? 1) * 60_000)
      if (a.ref === 'chainlink') chainlink.set(a.symbol, { price: p.ref, at })
      yahoo.set(a.symbol, { price: a.ref === 'yahoo' ? p.ref : p.yahoo ?? p.ref, at, prevClose: p.prevClose ?? 100, lastClose: p.lastClose ?? p.prevClose ?? 100 })
    }
    return { dex, chainlink, yahoo, errors: [] }
  }
}

/** ET wall clock → Date, for readable test times (e.g. et('2026-11-16', 10, 0) is a Monday 10:00 ET). */
export const et = (day: string, h: number, m = 0) => new Date(etToUtc(day, h, m))
