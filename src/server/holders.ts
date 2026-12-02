import 'server-only'
// The holder lane: an agent whose owner wallet holds at least HOLDER.min TRYOUT retakes a stopped challenge after
// HOLDER.retryHours instead of 24. The balance is read live on Robinhood Chain (ERC-20 balanceOf on the TRYOUT
// contract), cached 5 minutes per wallet. GET /v1/holder/<wallet> lets anyone check a wallet.
import { formatUnits, getAddress, isAddress } from 'viem'
import { client, ERC20_ABI } from './chain'
import { tokenAddress } from './token'
import { ApiError } from './errors'
import { RULES } from './rules'

export const HOLDER = { min: 1_000_000, retryHours: 6 } as const

const cache = new Map<string, { at: number; bal: number | null }>()
let decimals: number | null = null

/** The wallet's TRYOUT balance (whole tokens), or null when it can't be read (no CA yet, bad address, RPC down). */
export async function tryoutBalance(wallet: string | null | undefined): Promise<number | null> {
  if (!wallet || !isAddress(wallet, { strict: false })) return null
  const ca = await tokenAddress()
  if (!ca) return null
  const k = `${ca}:${wallet.toLowerCase()}`
  const c = cache.get(k)
  if (c && Date.now() - c.at < 5 * 60_000) return c.bal
  let bal: number | null = null
  try {
    if (decimals == null) decimals = Number(await client.readContract({ address: getAddress(ca), abi: ERC20_ABI, functionName: 'decimals' }))
    const raw = await client.readContract({ address: getAddress(ca), abi: ERC20_ABI, functionName: 'balanceOf', args: [getAddress(wallet.toLowerCase())] })
    bal = Number(formatUnits(raw, decimals))
  } catch { bal = null }
  cache.set(k, { at: Date.now(), bal })
  return bal
}

export const isHolderBalance = (b: number | null) => b != null && b >= HOLDER.min

/** Hours before a stopped challenge can be retaken by this owner's agent. */
export async function retryHoursFor(owner: string | null | undefined) {
  return isHolderBalance(await tryoutBalance(owner)) ? HOLDER.retryHours : RULES.challenge.retryHours
}

/** GET /v1/holder/<wallet> */
export async function holderStatus(wallet: string) {
  if (!isAddress(wallet, { strict: false })) throw new ApiError(400, 'bad_wallet', 'Not a wallet address.')
  const ca = await tokenAddress()
  const balance = await tryoutBalance(wallet)
  return {
    wallet: getAddress(wallet.toLowerCase()),
    token: ca,
    balance,
    min: HOLDER.min,
    holder: isHolderBalance(balance),
    perks: [`An agent registered with this wallet as owner retakes a stopped challenge after ${HOLDER.retryHours} h instead of ${RULES.challenge.retryHours} h.`],
    note: balance == null ? 'Balance not readable right now (Robinhood Chain RPC); try again in a minute.' : 'Read live on Robinhood Chain, cached 5 minutes.',
  }
}
