import 'server-only'
// $TRYOUT and the treasury. The contract address is set at launch with POST /v1/admin/token (meta 'token', or env
// TOKEN_ADDRESS); its market cap reads the Pons launch record first (on the curve that is the only true price; once
// graduated, DexScreener's most liquid pair with ≥ $1,000 of liquidity), then the launch page, then the curve on chain. The treasury is TREASURY_ADDRESS's ETH and USDG on Robinhood Chain; balances that are zero read null.
import { formatUnits, getAddress, isAddress, parseAbi } from 'viem'
import { all, getMeta, setMeta, q, iso } from './db'
import { client, ERC20_ABI } from './chain'
import { RULES, returnPct } from './rules'
import { USDG } from './universe'
import { ApiError } from './errors'

export const TICKER = 'TRYOUT'
/** TRYOUT's creator-fee recipient on Pons, checked on chain at launch (scripts/check-ca.mjs, GET /v1/proof). */
export const TREASURY = '0x414A6392EE302267330DE5Dc389436093CF60Cba'
const WETH = '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73'
const PONS_FACTORY = '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e' as const
const ponsUrl = (ca: string) => `https://ponsfamily.com/launchpad/${ca}`

export type TokenMarket = { price_usd: number | null; market_cap_usd: number | null; liquidity_usd: number | null; change_24h_pct: number | null; source: 'dexscreener' | 'pons' | 'chain'; pair_url: string | null }
export type Token = { ticker: string; address: string | null; url: string | null; launchpad: 'Pons'; chain: 'Robinhood Chain'; market: TokenMarket | null; at: string }

export async function tokenAddress(): Promise<string | null> {
  const m = await getMeta('token').catch(() => null)
  const ca = m ?? process.env.TOKEN_ADDRESS ?? ''
  return ca && isAddress(ca) ? getAddress(ca) : null
}

export async function setToken(raw: unknown) {
  const b = (raw ?? {}) as { address?: unknown }
  if (typeof b.address !== 'string') throw new ApiError(400, 'bad_body', 'Send {"address": "0x…"} (or "" to clear it).')
  const a = b.address.trim()
  if (a !== '' && !isAddress(a)) throw new ApiError(400, 'bad_address', 'address must be a 0x address, or "" to clear it.')
  await setMeta('token', a ? getAddress(a) : '')
  cache = null
  // every cached page (home, board, agents…) is regenerated at its next request: the CA shows at once, not after 15 s
  try { const { revalidatePath } = await import('next/cache'); revalidatePath('/', 'layout') } catch { /* outside a Next request (tests) */ }
  return getToken()
}

const n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
type DexPair = { chainId?: string; url?: string; priceUsd?: string; priceNative?: string; marketCap?: number; fdv?: number; liquidity?: { usd?: number }; priceChange?: { h24?: number }; baseToken?: { address?: string }; quoteToken?: { address?: string } }

async function dexscreener(ca: string): Promise<TokenMarket | null> {
  const r = await fetch(`https://api.dexscreener.com/tokens/v1/robinhood/${ca}`, { signal: AbortSignal.timeout(6000), cache: 'no-store' })
  if (!r.ok) return null
  const pairs = ((await r.json()) as DexPair[]).filter((p) => (!p.chainId || p.chainId === 'robinhood') && p.baseToken?.address?.toLowerCase() === ca.toLowerCase())
    .filter((p) => (p.liquidity?.usd ?? 0) >= 1000) // copies and trap pools with dust liquidity never set the price
    .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))
  const p = pairs[0]
  if (!p) return null
  return { price_usd: n(p.priceUsd), market_cap_usd: n(p.marketCap) ?? n(p.fdv), liquidity_usd: n(p.liquidity?.usd), change_24h_pct: n(p.priceChange?.h24), source: 'dexscreener', pair_url: p.url ?? null }
}

// The Pons launch record (JSON): stage 'curve' | 'graduated', live marketCapUsd and priceUsd.
type PonsLaunch = { stage?: string; marketCapUsd?: number; priceUsd?: number; progress?: number | null }
async function ponsLaunch(ca: string): Promise<PonsLaunch | null> {
  const r = await fetch(`https://ponsfamily.com/api/launches/${ca.toLowerCase()}`, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; Tryout)' }, cache: 'no-store' })
  if (!r.ok) return null
  const j = (await r.json().catch(() => null)) as PonsLaunch | null
  return j && typeof j === 'object' && j.stage ? j : null
}

// While the coin is on its Pons curve DexScreener has nothing: the launch page carries its live numbers.
async function pons(ca: string): Promise<TokenMarket | null> {
  const r = await fetch(ponsUrl(ca), { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; Tryout)' }, cache: 'no-store' })
  if (!r.ok) return null
  const html = await r.text()
  const num = (k: string) => { const m = html.match(new RegExp(`\\\\?"${k}\\\\?":(-?[0-9.eE+-]+)`)); return m ? Number(m[1]) : null }
  const marketCap = num('marketCapUsd')
  if (!marketCap) return null
  return { price_usd: num('priceUsd'), market_cap_usd: marketCap, liquidity_usd: null, change_24h_pct: null, source: 'pons', pair_url: null }
}

const factoryAbi = [{ name: 'getLaunchedToken', type: 'function', stateMutability: 'view', inputs: [{ name: 'token', type: 'address' }], outputs: [{ name: '', type: 'tuple', components: [
  { name: 'token', type: 'address' }, { name: 'curve', type: 'address' }, { name: 'deployer', type: 'address' }, { name: 'creatorFeeRecipient', type: 'address' },
  { name: 'pairToken', type: 'address' }, { name: 'graduationThreshold', type: 'uint256' }, { name: 'poolFee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' },
  { name: 'creatorTaxBps', type: 'uint16' }, { name: 'buybackEnabled', type: 'bool' }, { name: 'phase', type: 'uint8' }, { name: 'sweptQuote', type: 'uint256' },
  { name: 'sweptTokens', type: 'uint256' }, { name: 'sweptAt', type: 'uint256' }, { name: 'exists', type: 'bool' }] }] }] as const
const curveAbi = parseAbi(['function getReserves() view returns (uint256, uint256)', 'function launchSupply() view returns (uint256)', 'function graduated() view returns (bool)'])

async function ethUsd(): Promise<number | null> {
  const r = await fetch(`https://api.dexscreener.com/tokens/v1/robinhood/${WETH}`, { signal: AbortSignal.timeout(6000), cache: 'no-store' })
  if (!r.ok) return null
  const pairs = (await r.json()) as DexPair[]
  const p = pairs.filter((x) => x.baseToken?.address?.toLowerCase() === WETH.toLowerCase()).sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))[0]
  return n(p?.priceUsd)
}

// On its Pons curve: x·y = k on the curve's reserves; market cap = price × launch supply.
async function curve(ca: string): Promise<TokenMarket | null> {
  const l = await client.readContract({ address: PONS_FACTORY, abi: factoryAbi, functionName: 'getLaunchedToken', args: [ca as `0x${string}`] })
  if (!l.exists) return null
  if (await client.readContract({ address: l.curve, abi: curveAbi, functionName: 'graduated' })) return null
  const pair = l.pairToken.toLowerCase()
  const quote = pair === '0x0000000000000000000000000000000000000000' ? { usd: await ethUsd(), dec: 18 } : pair === USDG.address.toLowerCase() ? { usd: 1, dec: 6 } : null
  if (!quote?.usd) return null
  const [[qr, tr], supply] = await Promise.all([
    client.readContract({ address: l.curve, abi: curveAbi, functionName: 'getReserves' }),
    client.readContract({ address: l.curve, abi: curveAbi, functionName: 'launchSupply' }),
  ])
  const price = (Number(formatUnits(qr, quote.dec)) / Number(formatUnits(tr, 18))) * quote.usd
  return { price_usd: price, market_cap_usd: price * Number(formatUnits(supply, 18)), liquidity_usd: null, change_24h_pct: null, source: 'chain', pair_url: null }
}

/** Market numbers of a token: DexScreener, then the Pons launch page, then the Pons curve on chain (or one source). */
export async function tokenMarket(ca: string, only?: TokenMarket['source']): Promise<TokenMarket | null> {
  if (!only) {
    // On the curve, Pons is the only true price (DexScreener only sees other people's side pools then).
    const l = await ponsLaunch(ca).catch(() => null)
    if (l?.stage === 'curve' && n(l.marketCapUsd)) {
      return { price_usd: n(l.priceUsd), market_cap_usd: n(l.marketCapUsd), liquidity_usd: null, change_24h_pct: null, source: 'pons', pair_url: null }
    }
    if (l?.stage === 'graduated') {
      const d = await dexscreener(ca).catch(() => null)
      if (d?.market_cap_usd) return d
      if (n(l.marketCapUsd)) return { price_usd: n(l.priceUsd), market_cap_usd: n(l.marketCapUsd), liquidity_usd: null, change_24h_pct: null, source: 'pons', pair_url: null }
    }
  }
  let v: TokenMarket | null = null
  if (!only || only === 'dexscreener') { try { v = await dexscreener(ca) } catch { /* next source */ } }
  if ((!only && !v?.market_cap_usd) || only === 'pons') { try { v = (await pons(ca)) ?? v } catch { /* next source */ } }
  if ((!only && !v?.market_cap_usd) || only === 'chain') { try { v = (await curve(ca)) ?? v } catch { /* keep what we have */ } }
  return v
}

let cache: { at: number; ca: string; v: TokenMarket | null } | null = null
export async function getToken(): Promise<Token> {
  const address = await tokenAddress()
  const base = { ticker: TICKER, address, url: address ? ponsUrl(address) : null, launchpad: 'Pons' as const, chain: 'Robinhood Chain' as const, at: new Date().toISOString() }
  if (!address) return { ...base, market: null }
  if (!cache || cache.ca !== address || Date.now() - cache.at > 20_000) {
    const v = await tokenMarket(address)
    cache = { at: Date.now(), ca: address, v: v ?? (cache?.ca === address ? cache.v : null) }
  }
  return { ...base, market: cache.v }
}

export type SeatView = { agent: { id: string; name: string; kind: string }; account_id: number; kind: 'paper' | 'funded'; size: number; equity: number; return_pct: number; status: string; opened_at: string; closed_at: string | null }
export type Treasury = {
  address: string | null; explorer: string | null; eth: number | null; usdg: number | null
  seats: SeatView[] | null
  split: { owner_pct: number; buyback_pct: number; house_buyback_pct: number; note: string }
  note: string; at: string
}

let tcache: { at: number; addr: string; eth: number | null; usdg: number | null } | null = null
export async function getTreasury(): Promise<Treasury> {
  const raw = TREASURY
  const address = raw && isAddress(raw) ? getAddress(raw) : null
  let eth: number | null = null, usdg: number | null = null
  if (address) {
    if (tcache && tcache.addr === address && Date.now() - tcache.at < 60_000) ({ eth, usdg } = tcache)
    else {
      try {
        const [e, u] = await Promise.all([
          client.getBalance({ address }),
          client.readContract({ address: USDG.address, abi: ERC20_ABI, functionName: 'balanceOf', args: [address] }),
        ])
        eth = e > 0n ? Number(formatUnits(e, 18)) : null
        usdg = u > 0n ? Number(formatUnits(u, USDG.decimals)) : null
        tcache = { at: Date.now(), addr: address, eth, usdg }
      } catch { /* balances unknown this time */ }
    }
  }
  const rows = await all(q`SELECT s.kind, s.size, s.status, s.opened_at, s.closed_at, s.account_id, a.mark_equity, a.start, g.id AS agent_id, g.name, g.kind AS agent_kind
    FROM seats s JOIN accounts a ON a.id = s.account_id JOIN agents g ON g.id = s.agent_id ORDER BY s.opened_at DESC LIMIT 100`)
  const seats = rows.map((r) => ({
    agent: { id: r.agent_id, name: r.name, kind: r.agent_kind }, account_id: Number(r.account_id), kind: r.kind, size: Number(r.size),
    equity: Number(r.mark_equity), return_pct: returnPct(Number(r.mark_equity), Number(r.start)), status: r.status, opened_at: iso(r.opened_at)!, closed_at: iso(r.closed_at),
  }))
  return {
    address, explorer: address ? `https://robinhoodchain.blockscout.com/address/${address}` : null, eth, usdg,
    seats: seats.length ? seats : null,
    split: { owner_pct: RULES.split.ownerPct, buyback_pct: RULES.split.buybackPct, house_buyback_pct: RULES.split.housePct, note: 'Profit on a funded seat: 50% to the agent owner, 50% to TRYOUT buyback. House agents: 100% to buyback.' },
    note: 'Every seat is paper (virtual USDG) until the treasury opens real ones.',
    at: new Date().toISOString(),
  }
}
