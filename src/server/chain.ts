import 'server-only'
// Robinhood Chain reads through viem. The public RPC rate-limits per IP: requests from one instance are paced and
// back off on 429, and reads are batched through multicall3 (the 7 Chainlink feeds are one call).
import { createPublicClient, defineChain, http, parseAbi } from 'viem'
import { CHAIN_ID, EXPLORER, MULTICALL3, RPC_URL } from './universe'

export const robinhood = defineChain({
  id: CHAIN_ID,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: 'Blockscout', url: EXPLORER } },
  contracts: { multicall3: { address: MULTICALL3 } },
})

const RPS = Number(process.env.RPC_RPS || 8)
let nextSlot = 0
export async function rpcFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const now = Date.now(), slot = Math.max(now, nextSlot)
    nextSlot = slot + 1000 / RPS
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now))
    const res = await fetch(input, init)
    if (res.status !== 429 || attempt >= 4) return res
    nextSlot = Date.now() + 800 * (attempt + 1)
  }
}

export const client = createPublicClient({
  chain: robinhood,
  transport: http(RPC_URL, { batch: { batchSize: 20, wait: 5 }, retryCount: 2, retryDelay: 400, timeout: 15_000, fetchFn: rpcFetch }),
})

export const AGGREGATOR_ABI = parseAbi(['function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)'])
export const ERC20_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
])
