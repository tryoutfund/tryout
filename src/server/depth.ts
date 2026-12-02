import 'server-only'
// The real depth of each main pair at the current price, read on Robinhood Chain every tick (one multicall).
// The main pairs are Uniswap v3 pools and Uniswap v4 pools (PoolManager singleton, read through StateView). Their
// liquidity is concentrated: the in-range liquidity L at the current price behaves like a constant-product pool with
// virtual reserves L/√P (token0) and L·√P (token1), so a fill of n USD moves the average price by n / (depth / 2),
// where depth = 2 × the virtual reserve of the stock token, in USD. Checked against exact Uniswap v4 quotes
// (META 0.011% vs 0.010%, COIN 0.087% vs 0.08% for 1,500 USDG). The pool's own LP fee is read with it.
import { parseAbi } from 'viem'
import { client, ERC20_ABI } from './chain'
import { UNIVERSE } from './universe'
import type { DexPair } from './quotes'

export const STATE_VIEW = '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b' as const // Uniswap v4 StateView on Robinhood Chain
const V3_ABI = parseAbi([
  'function slot0() view returns (uint160 sqrtPriceX96, int24 tick, uint16, uint16, uint16, uint8, bool)',
  'function liquidity() view returns (uint128)',
  'function fee() view returns (uint24)',
])
const SV_ABI = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128)',
])

export type PoolDepth = { depth: number; fee: number } // depth in USD; fee as a fraction (0.003 = 0.30%)

/** In-range depth in USD from the pool state (pure, unit-tested). */
export function depthOf(o: { sqrtPriceX96: bigint; liquidity: bigint; stockIs0: boolean; decimals: number; priceUsd: number }): number | null {
  const sp = Number(o.sqrtPriceX96) / 2 ** 96, L = Number(o.liquidity)
  if (!(sp > 0) || !(L > 0) || !(o.priceUsd > 0)) return null
  const virtualStock = (o.stockIs0 ? L / sp : L * sp) / 10 ** o.decimals
  const d = 2 * virtualStock * o.priceUsd
  return Number.isFinite(d) && d > 0 ? d : null
}

let decimals: Map<string, number> | null = null
async function stockDecimals(): Promise<Map<string, number>> {
  if (decimals) return decimals
  const res = await client.multicall({ contracts: UNIVERSE.map((a) => ({ address: a.address, abi: ERC20_ABI, functionName: 'decimals' as const })), allowFailure: true })
  const m = new Map<string, number>()
  UNIVERSE.forEach((a, i) => { const r = res[i]; if (r.status === 'success') m.set(a.symbol, Number(r.result)) })
  if (m.size === UNIVERSE.length) decimals = m
  return m
}

/** Depth and LP fee of every main pair that is a Uniswap v3 pool (20-byte id) or a v4 pool (32-byte id). */
export async function poolDepths(dex: Map<string, DexPair>, usdOf: (p: DexPair, token: string) => number | null): Promise<Map<string, PoolDepth>> {
  const dec = await stockDecimals()
  type Job = { symbol: string; v4: boolean; stockIs0: boolean; price: number; at: number }
  const jobs: Job[] = [], calls: any[] = []
  for (const a of UNIVERSE) {
    const p = dex.get(a.symbol)
    if (!p || !/^uniswap/i.test(p.dex) || dec.get(a.symbol) == null) continue
    const price = usdOf(p, a.address)
    if (!(price && price > 0)) continue
    const other = p.base.toLowerCase() === a.address.toLowerCase() ? p.quote : p.base
    const stockIs0 = BigInt(a.address) < BigInt(other) // v3 and v4 both sort the pair by address
    if (/^0x[0-9a-f]{64}$/.test(p.id)) {
      jobs.push({ symbol: a.symbol, v4: true, stockIs0, price, at: calls.length })
      calls.push({ address: STATE_VIEW, abi: SV_ABI, functionName: 'getSlot0', args: [p.id] }, { address: STATE_VIEW, abi: SV_ABI, functionName: 'getLiquidity', args: [p.id] })
    } else if (/^0x[0-9a-f]{40}$/.test(p.id)) {
      jobs.push({ symbol: a.symbol, v4: false, stockIs0, price, at: calls.length })
      calls.push({ address: p.id, abi: V3_ABI, functionName: 'slot0' }, { address: p.id, abi: V3_ABI, functionName: 'liquidity' }, { address: p.id, abi: V3_ABI, functionName: 'fee' })
    }
  }
  const out = new Map<string, PoolDepth>()
  if (!calls.length) return out
  const res = await client.multicall({ contracts: calls, allowFailure: true })
  for (const j of jobs) {
    const s0 = res[j.at], liq = res[j.at + 1], fee = j.v4 ? null : res[j.at + 2]
    if (s0.status !== 'success' || liq.status !== 'success' || (fee && fee.status !== 'success')) continue
    const slot = s0.result as readonly [bigint, number, number, number]
    const depth = depthOf({ sqrtPriceX96: slot[0], liquidity: liq.result as bigint, stockIs0: j.stockIs0, decimals: dec.get(j.symbol)!, priceUsd: j.price })
    const feePips = j.v4 ? Number(slot[3]) : Number(fee!.result)
    if (depth != null && feePips >= 0 && feePips < 1_000_000) out.set(j.symbol, { depth, fee: feePips / 1e6 })
  }
  return out
}
