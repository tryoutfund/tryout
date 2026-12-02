import 'server-only'
// Prices for every symbol, once a tick:
// - pool: DexScreener, every pair of each token (token-pairs endpoint), the main pair = the most liquid pair whose
//   price is within 1.5% of the liquidity-weighted median, with its liquidity in USD;
// - reference: the Chainlink 24/5 feed on Robinhood Chain for the 7 that have one (one multicall), Yahoo Finance for
//   the rest (one spark call, pre/post-market bars included, the chart endpoint as a fallback), plus Yahoo's
//   previous close for every symbol (1-day change);
// - depth: the main pair's in-range liquidity and LP fee, read on chain (depth.ts), for the fill's price impact;
// - session and tradable flag with the reason when not.
// A source that fails this tick keeps its last value with its own timestamp, so freshness rules still apply.
import { getAddress, isAddress } from 'viem'
import { all, one, q, run, iso, getMeta, setMeta } from './db'
import { client, AGGREGATOR_ABI } from './chain'
import { UNIVERSE, type Asset, type RefSource } from './universe'
import { RULES } from './rules'
import { poolDepths, type PoolDepth } from './depth'
import { etDate, etParts, floorTo, sessionAt, type SessionId } from './time'

export type Quote = {
  symbol: string; name: string; address: string
  pool: number | null; poolAt: Date | null; liq: number | null; pair: string | null; dex: string | null; pairUrl: string | null
  depth?: number | null; poolFee?: number | null // in-range depth in USD and the pool's LP fee (fraction), from the chain
  ref: number | null; refSource: RefSource; refAt: Date | null; yahoo: number | null; yahooAt: Date | null; prevClose: number | null; lastClose: number | null
  session: SessionId; tradable: boolean; reason: string | null; at: Date
}

// --- DexScreener ------------------------------------------------------------------------------------------------
const DEX = 'https://api.dexscreener.com'
const DEX_HEADERS = { accept: 'application/json', 'user-agent': 'Tryout/1.0 (+https://tryout.fund)' }
type RawPair = {
  chainId?: string; dexId?: string; labels?: string[]; url?: string; pairAddress?: string; priceUsd?: string; priceNative?: string
  baseToken?: { address?: string; symbol?: string }; quoteToken?: { address?: string; symbol?: string }; liquidity?: { usd?: number }
}
export type DexPair = { id: string; dex: string; base: string; quote: string; baseSymbol: string | null; quoteSymbol: string | null; priceUsd: number | null; priceNative: number | null; liquidityUsd: number | null; url: string | null }
const n = (v: unknown) => { if (v == null || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null }

export function toPair(p: RawPair): DexPair | null {
  if (!p.baseToken?.address || !p.quoteToken?.address || !isAddress(p.baseToken.address) || !isAddress(p.quoteToken.address)) return null
  if (p.chainId && p.chainId !== 'robinhood') return null
  const dex = p.dexId ? `${p.dexId}${p.labels?.length ? ' ' + p.labels.join('/') : ''}` : 'dex'
  return {
    id: (p.pairAddress ?? '').toLowerCase(), dex, base: getAddress(p.baseToken.address), quote: getAddress(p.quoteToken.address),
    baseSymbol: p.baseToken.symbol ?? null, quoteSymbol: p.quoteToken.symbol ?? null,
    priceUsd: n(p.priceUsd), priceNative: n(p.priceNative), liquidityUsd: n(p.liquidity?.usd), url: p.url ?? null,
  }
}
/** A token's USD price in one pair, whether it is the base or the quote. */
export function usdOf(p: DexPair, token: string): number | null {
  if (p.priceUsd == null || p.priceUsd <= 0) return null
  if (p.base.toLowerCase() === token.toLowerCase()) return p.priceUsd
  if (p.quote.toLowerCase() === token.toLowerCase()) return p.priceNative && p.priceNative > 0 ? p.priceUsd / p.priceNative : null
  return null
}
/** The most liquid pair whose price is within 1.5% of the liquidity-weighted median (pairs under $1K don't vote). */
export function mainPairOf(ps: DexPair[], token: string): DexPair | null {
  const priced = ps.map((p) => ({ p, v: usdOf(p, token), w: p.liquidityUsd ?? 0 })).filter((x) => x.v != null && x.w >= 1_000) as { p: DexPair; v: number; w: number }[]
  if (!priced.length) return null
  const sorted = [...priced].sort((a, b) => a.v - b.v), half = sorted.reduce((s, x) => s + x.w, 0) / 2
  let acc = 0, median = sorted[0].v
  for (const x of sorted) { acc += x.w; if (acc >= half) { median = x.v; break } }
  return priced.filter((x) => Math.abs(x.v / median - 1) <= 0.015).sort((a, b) => b.w - a.w)[0]?.p ?? null
}

async function getJson(url: string, timeoutMs: number, headers: Record<string, string> = DEX_HEADERS): Promise<unknown> {
  const r = await fetch(url, { headers, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
  if (!r.ok) throw new Error(`${new URL(url).host} HTTP ${r.status}`)
  return r.json()
}

/** Main pair per symbol. Every pair of each token (5 calls at a time); the batch endpoint fills any gap. */
export async function dexMain(assets: Asset[] = UNIVERSE): Promise<Map<string, DexPair>> {
  const out = new Map<string, DexPair>()
  const queue = [...assets]
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let a = queue.shift(); a; a = queue.shift()) {
      try {
        const raw = (await getJson(`${DEX}/token-pairs/v1/robinhood/${a.address.toLowerCase()}`, 8_000)) as RawPair[]
        const pairs = (Array.isArray(raw) ? raw : []).map(toPair).filter((p): p is DexPair => !!p)
        const m = mainPairOf(pairs, a.address)
        if (m) out.set(a.symbol, m)
      } catch { /* filled below */ }
    }
  }))
  const missing = assets.filter((a) => !out.has(a.symbol))
  if (missing.length) {
    try {
      const raw = (await getJson(`${DEX}/tokens/v1/robinhood/${missing.map((a) => a.address).join(',')}`, 8_000)) as RawPair[]
      const pairs = (Array.isArray(raw) ? raw : []).map(toPair).filter((p): p is DexPair => !!p)
      for (const a of missing) {
        const m = mainPairOf(pairs.filter((p) => usdOf(p, a.address) != null), a.address)
        if (m) out.set(a.symbol, m)
      }
    } catch { /* this tick keeps the last pool price */ }
  }
  return out
}

// --- Chainlink ------------------------------------------------------------------------------------------------------
export type Ref = { price: number; at: Date }
export async function chainlinkRefs(assets: Asset[] = UNIVERSE): Promise<Map<string, Ref>> {
  const feeds = assets.filter((a) => a.ref === 'chainlink' && a.feed)
  const out = new Map<string, Ref>()
  const res = await client.multicall({ allowFailure: true, contracts: feeds.map((a) => ({ address: a.feed!, abi: AGGREGATOR_ABI, functionName: 'latestRoundData' as const })) })
  res.forEach((r, i) => {
    if (r.status !== 'success') return
    const [, answer, , updatedAt] = r.result as readonly [bigint, bigint, bigint, bigint, bigint]
    const price = Number(answer) / 1e8
    if (price > 0 && updatedAt > 0n) out.set(feeds[i].symbol, { price, at: new Date(Number(updatedAt) * 1000) })
  })
  return out
}

// --- Yahoo Finance ----------------------------------------------------------------------------------------------
const UAS = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'Mozilla/5.0']
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))
// Yahoo rate-limits by IP and user agent: a 429 moves to the other host, then another agent (four tries at most)
async function yget(path: string): Promise<unknown | null> {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(`https://${i % 2 ? 'query2' : 'query1'}.finance.yahoo.com${path}`, { headers: { 'user-agent': UAS[Math.floor(i / 2) % UAS.length], accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(8_000) })
      if (r.status === 429 || r.status >= 500) { await sleep(350); continue }
      if (!r.ok) return null
      return await r.json()
    } catch { await sleep(250) }
  }
  return null
}
type YMeta = { symbol?: string; currency?: string; regularMarketPrice?: number; regularMarketTime?: number; previousClose?: number; chartPreviousClose?: number }
type YResp = { meta?: YMeta; timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } }
export type YahooQuote = { price: number; at: Date; prevClose: number | null; lastClose: number | null }

/**
 * Latest price (the last bar, pre/post-market included, else the regular-market price) and the previous regular
 * close: during a trading day's regular and after-hours sessions that is Yahoo's previousClose; before the open,
 * overnight and on closed days it is the latest regular close.
 */
export function yahooQuoteOf(r: YResp | undefined, now: Date): YahooQuote | null {
  const m = r?.meta
  if (!m || (m.currency && m.currency !== 'USD')) return null
  const ts = r?.timestamp ?? [], cl = r?.indicators?.quote?.[0]?.close ?? []
  let i = Math.min(ts.length, cl.length) - 1
  while (i >= 0 && !(Number(cl[i]) > 0)) i--
  const rmp = Number(m.regularMarketPrice) > 0 ? Number(m.regularMarketPrice) : null
  const rmt = m.regularMarketTime ? new Date(m.regularMarketTime * 1000) : null
  let price: number | null = null, at: Date | null = null
  if (i >= 0) { price = Number(cl[i]); at = new Date(ts[i] * 1000) }
  if (rmp && rmt && (!at || rmt > at)) { price = rmp; at = rmt }
  if (!price || !at) return null
  const sameDay = rmt && etDate(rmt) === etDate(now) && etParts(now).hour < 20
  const prevClose = sameDay ? (Number(m.previousClose) > 0 ? Number(m.previousClose) : Number(m.chartPreviousClose) > 0 ? Number(m.chartPreviousClose) : null) : rmp
  // the latest regular close: during the regular session that is the previous close, otherwise the regular price
  const lastClose = sessionAt(now) === 'open' ? prevClose : rmp
  return { price, at, prevClose, lastClose }
}

export async function yahooQuotes(symbols: string[], now: Date): Promise<Map<string, YahooQuote>> {
  const out = new Map<string, YahooQuote>()
  for (let i = 0; i < symbols.length; i += 20) {
    const batch = symbols.slice(i, i + 20)
    const j = (await yget(`/v7/finance/spark?symbols=${batch.map(encodeURIComponent).join(',')}&range=1d&interval=5m&includePrePost=true`)) as { spark?: { result?: { symbol: string; response?: YResp[] }[] } } | null
    for (const r of j?.spark?.result ?? []) { const v = yahooQuoteOf(r.response?.[0], now); if (v) out.set(r.symbol.toUpperCase(), v) }
  }
  for (const s of symbols.filter((x) => !out.has(x)).slice(0, 8)) {
    const j = (await yget(`/v8/finance/chart/${encodeURIComponent(s)}?range=1d&interval=5m&includePrePost=true`)) as { chart?: { result?: YResp[] } } | null
    const v = yahooQuoteOf(j?.chart?.result?.[0], now)
    if (v) out.set(s, v)
  }
  return out
}

// --- daily closes (the house rule sets' daily history) ------------------------------------------------------------------
/** The regular-session closes of the last ~6 months of sessions before today, oldest first, for each symbol (Yahoo's
 *  daily spark). The v7 house rule sets read their 20-, 50- and 100-day averages, highs, lows and volatility from it. */
const KEEP = 130 // sessions
const CLOSES_KEY = 'daily6mo'
export async function fetchCloses(symbols: string[], now: Date): Promise<Record<string, number[]>> {
  const out: Record<string, number[]> = {}
  const today = etDate(now)
  for (let i = 0; i < symbols.length; i += 20) {
    const batch = symbols.slice(i, i + 20)
    const j = (await yget(`/v7/finance/spark?symbols=${batch.map(encodeURIComponent).join(',')}&range=6mo&interval=1d`)) as { spark?: { result?: { symbol: string; response?: YResp[] }[] } } | null
    for (const r of j?.spark?.result ?? []) {
      const resp = r.response?.[0], ts = resp?.timestamp ?? [], cl = resp?.indicators?.quote?.[0]?.close ?? []
      const before: number[] = []
      for (let k = 0; k < Math.min(ts.length, cl.length); k++) if (Number(cl[k]) > 0 && etDate(new Date(ts[k] * 1000)) < today) before.push(Number(cl[k]))
      if (before.length) out[r.symbol.toUpperCase()] = before.slice(-KEEP)
    }
  }
  return out
}
/** Refreshed by the tick every 30 minutes (and on a new ET day); a failed read keeps the last one. */
export async function refreshCloses(now: Date, read: (symbols: string[], now: Date) => Promise<Record<string, number[]>> = fetchCloses) {
  const prev = await getMeta(CLOSES_KEY).catch(() => null)
  const p = prev ? (JSON.parse(prev) as { at: number; day: string }) : null
  if (p && p.day === etDate(now) && now.getTime() - p.at < 30 * 60_000) return false
  const series = await read(UNIVERSE.map((a) => a.symbol), now).catch(() => ({}))
  if (!Object.keys(series).length) return false
  await setMeta(CLOSES_KEY, JSON.stringify({ at: now.getTime(), day: etDate(now), series }))
  return true
}
/** The stored daily closes (oldest first, sessions before the day they were read), or null when older than 4 days. */
export async function loadCloses(): Promise<Record<string, number[]> | null> {
  const v = await getMeta(CLOSES_KEY)
  if (!v) return null
  const p = JSON.parse(v) as { at: number; day: string; series: Record<string, number[]> }
  return Date.now() - p.at < 4 * 86_400_000 ? p.series : null
}

// --- Tradable ---------------------------------------------------------------------------------------------------
const ageMin = (at: Date | null, now: Date) => (at ? (now.getTime() - at.getTime()) / 60_000 : Infinity)

/**
 * Is the symbol tradable now, and why not. Chainlink's stock feeds on Robinhood Chain publish on a ~0.5% deviation
 * (a quiet stock can go many hours without a round), so a Chainlink reference counts as fresh when its round is
 * under 15 minutes old, or under 26 hours old and in line (≤ 1%) with Yahoo's live price when Yahoo has one. Yahoo
 * references must be under 20 minutes old, and Yahoo names have no overnight reference.
 */
export function evaluate(i: {
  asset: Pick<Asset, 'ref'>; session: SessionId; now: Date
  pool: number | null; poolAt: Date | null; liq: number | null; ref: number | null; refAt: Date | null; yahoo: number | null; yahooAt: Date | null
}): { tradable: boolean; reason: string | null } {
  const T = RULES.tradable
  if (i.session === 'closed') return { tradable: false, reason: 'closed' }
  if (!(i.pool && i.pool > 0) || ageMin(i.poolAt, i.now) > 5) return { tradable: false, reason: i.pool ? 'stale' : 'no pool' }
  if (i.asset.ref === 'yahoo' && i.session === 'overnight') return { tradable: false, reason: 'overnight' }
  if (!(i.ref && i.ref > 0)) return { tradable: false, reason: 'stale' }
  const age = ageMin(i.refAt, i.now)
  if (i.asset.ref === 'chainlink') {
    const yahooLive = i.yahoo && ageMin(i.yahooAt, i.now) <= T.yahooFreshMin ? i.yahoo : null
    const fresh = age <= T.chainlinkFreshMin || (age <= T.chainlinkMaxAgeH * 60 && (yahooLive == null || Math.abs(i.ref / yahooLive - 1) <= T.chainlinkAgreeMax))
    if (!fresh) return { tradable: false, reason: 'stale' }
  } else if (age > T.yahooFreshMin) return { tradable: false, reason: 'stale' }
  if (!(i.liq && i.liq >= T.minLiq)) return { tradable: false, reason: 'thin' }
  const gap = Math.abs(i.pool / i.ref - 1)
  if (gap > T.gapMax) return { tradable: false, reason: `gap ${(gap * 100).toFixed(1)}%` }
  return { tradable: true, reason: null }
}

// --- Store ------------------------------------------------------------------------------------------------------
const date = (v: unknown) => (v == null ? null : v instanceof Date ? v : new Date(String(v)))
export function quoteOf(r: Record<string, unknown>): Quote {
  return {
    symbol: String(r.symbol), name: String(r.name), address: String(r.address),
    pool: r.pool == null ? null : Number(r.pool), poolAt: date(r.pool_at), liq: r.liq == null ? null : Number(r.liq),
    pair: (r.pair as string) ?? null, dex: (r.dex as string) ?? null, pairUrl: (r.pair_url as string) ?? null,
    depth: r.depth == null ? null : Number(r.depth), poolFee: r.pool_fee == null ? null : Number(r.pool_fee),
    ref: r.ref == null ? null : Number(r.ref), refSource: r.ref_source as RefSource, refAt: date(r.ref_at),
    yahoo: r.yahoo == null ? null : Number(r.yahoo), yahooAt: date(r.yahoo_at), prevClose: r.prev_close == null ? null : Number(r.prev_close),
    lastClose: r.last_close == null ? null : Number(r.last_close), session: r.session as SessionId, tradable: !!r.tradable, reason: (r.reason as string) ?? null, at: date(r.at)!,
  }
}
export async function loadQuotes(): Promise<Map<string, Quote>> {
  const rows = await all(q`SELECT * FROM quotes`)
  return new Map(rows.map((r) => [String(r.symbol), quoteOf(r)]))
}

export type Sources = { dex: Map<string, DexPair>; chainlink: Map<string, Ref>; yahoo: Map<string, YahooQuote>; depth?: Map<string, PoolDepth>; errors: string[] }
export async function readSources(now: Date): Promise<Sources> {
  const errors: string[] = []
  const [dex, cl, yh] = await Promise.allSettled([
    dexMain(),
    chainlinkRefs(),
    yahooQuotes(UNIVERSE.map((a) => a.symbol), now),
  ])
  if (dex.status === 'rejected') errors.push(`dexscreener: ${String(dex.reason).slice(0, 120)}`)
  if (cl.status === 'rejected') errors.push(`chainlink: ${String(cl.reason).slice(0, 120)}`)
  if (yh.status === 'rejected') errors.push(`yahoo: ${String(yh.reason).slice(0, 120)}`)
  let depth = new Map<string, PoolDepth>()
  if (dex.status === 'fulfilled') {
    try {
      depth = await Promise.race([poolDepths(dex.value, usdOf), new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 8_000))])
    } catch (e) { errors.push(`depth: ${String(e).slice(0, 120)}`) }
  }
  return {
    depth,
    dex: dex.status === 'fulfilled' ? dex.value : new Map(),
    chainlink: cl.status === 'fulfilled' ? cl.value : new Map(),
    yahoo: yh.status === 'fulfilled' ? yh.value : new Map(),
    errors,
  }
}

/** This tick's quotes from the sources, each part falling back to the last stored value. */
export function buildQuotes(src: Omit<Sources, 'errors'>, prev: Map<string, Quote>, now: Date): Quote[] {
  const session = sessionAt(now)
  return UNIVERSE.map((a) => {
    const p = prev.get(a.symbol)
    const d = src.dex.get(a.symbol)
    const y = src.yahoo.get(a.symbol)
    const c = a.ref === 'chainlink' ? src.chainlink.get(a.symbol) : null
    const pool = d ? usdOf(d, a.address) : null
    const out: Quote = {
      symbol: a.symbol, name: a.name, address: a.address,
      pool: pool ?? p?.pool ?? null, poolAt: pool != null ? now : p?.poolAt ?? null,
      liq: pool != null ? d!.liquidityUsd : p?.liq ?? null,
      pair: d ? `${d.base.toLowerCase() === a.address.toLowerCase() ? `${d.baseSymbol}/${d.quoteSymbol}` : `${d.quoteSymbol}/${d.baseSymbol}`}` : p?.pair ?? null,
      dex: d?.dex ?? p?.dex ?? null, pairUrl: d?.url ?? p?.pairUrl ?? null,
      // a missed chain read keeps the last depth only while the main pair is the same pool
      ...(() => { const dp = src.depth?.get(a.symbol), same = !d || d.url === p?.pairUrl; return { depth: dp?.depth ?? (same ? p?.depth ?? null : null), poolFee: dp?.fee ?? (same ? p?.poolFee ?? null : null) } })(),
      ref: null, refSource: a.ref, refAt: null,
      yahoo: y?.price ?? p?.yahoo ?? null, yahooAt: y?.at ?? p?.yahooAt ?? null, prevClose: y?.prevClose ?? p?.prevClose ?? null, lastClose: y?.lastClose ?? p?.lastClose ?? null,
      session, tradable: false, reason: null, at: now,
    }
    if (a.ref === 'chainlink') { out.ref = c?.price ?? p?.ref ?? null; out.refAt = c?.at ?? p?.refAt ?? null }
    else { out.ref = out.yahoo; out.refAt = out.yahooAt }
    Object.assign(out, evaluate({ asset: a, session, now, pool: out.pool, poolAt: out.poolAt, liq: out.liq, ref: out.ref, refAt: out.refAt, yahoo: out.yahoo, yahooAt: out.yahooAt }))
    return out
  })
}

export async function saveQuotes(qs: Quote[], now: Date) {
  const col = <K extends keyof Quote>(k: K) => qs.map((x) => x[k])
  const isoCol = (k: 'poolAt' | 'refAt' | 'yahooAt') => qs.map((x) => (x[k] ? x[k]!.toISOString() : null))
  await run(q`INSERT INTO quotes (symbol, name, address, pool, pool_at, liq, pair, dex, pair_url, depth, pool_fee, ref, ref_source, ref_at, yahoo, yahoo_at, prev_close, last_close, session, tradable, reason, at)
    SELECT * FROM unnest(${col('symbol')}::text[], ${col('name')}::text[], ${col('address')}::text[], ${col('pool')}::float8[], ${isoCol('poolAt')}::timestamptz[],
      ${col('liq')}::float8[], ${col('pair')}::text[], ${col('dex')}::text[], ${col('pairUrl')}::text[], ${qs.map((x) => x.depth ?? null)}::float8[], ${qs.map((x) => x.poolFee ?? null)}::float8[], ${col('ref')}::float8[], ${col('refSource')}::text[],
      ${isoCol('refAt')}::timestamptz[], ${col('yahoo')}::float8[], ${isoCol('yahooAt')}::timestamptz[], ${col('prevClose')}::float8[], ${col('lastClose')}::float8[], ${col('session')}::text[],
      ${col('tradable')}::boolean[], ${col('reason')}::text[], ${qs.map(() => now.toISOString())}::timestamptz[])
    ON CONFLICT (symbol) DO UPDATE SET name = EXCLUDED.name, address = EXCLUDED.address, pool = EXCLUDED.pool, pool_at = EXCLUDED.pool_at, liq = EXCLUDED.liq,
      pair = EXCLUDED.pair, dex = EXCLUDED.dex, pair_url = EXCLUDED.pair_url, depth = EXCLUDED.depth, pool_fee = EXCLUDED.pool_fee, ref = EXCLUDED.ref, ref_source = EXCLUDED.ref_source, ref_at = EXCLUDED.ref_at,
      yahoo = EXCLUDED.yahoo, yahoo_at = EXCLUDED.yahoo_at, prev_close = EXCLUDED.prev_close, last_close = EXCLUDED.last_close, session = EXCLUDED.session, tradable = EXCLUDED.tradable,
      reason = EXCLUDED.reason, at = EXCLUDED.at`)
  // one chart row per symbol every 15 minutes (the bucket makes a second tick in the same window a no-op)
  const bucket = floorTo(now, 15).toISOString()
  await run(q`INSERT INTO quote_ticks (symbol, at, pool, ref, liq, tradable)
    SELECT s, ${bucket}::timestamptz, p, r, l, t FROM unnest(${col('symbol')}::text[], ${col('pool')}::float8[], ${col('ref')}::float8[], ${col('liq')}::float8[], ${col('tradable')}::boolean[]) AS x(s, p, r, l, t)
    ON CONFLICT DO NOTHING`)
}

/** Reads the sources, builds and stores this tick's quotes. */
export async function refreshQuotes(now: Date, read: (now: Date) => Promise<Sources> = readSources) {
  const [prev, src] = await Promise.all([loadQuotes(), read(now)])
  const qs = buildQuotes(src, prev, now)
  await saveQuotes(qs, now)
  return { quotes: qs, errors: src.errors }
}

export async function lastQuoteAt(): Promise<string | null> {
  const r = await one(q`SELECT max(at) AS at FROM quotes`)
  return iso(r?.at)
}
