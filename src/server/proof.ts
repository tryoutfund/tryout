import 'server-only'
// GET /v1/proof: every claim on the site that can be checked, checked live on each request, with where to check it
// yourself. Robinhood Chain reads (the TRYOUT contract, the Pons factory's launch record), the engine's last tick, the
// price feed, the MCP tool list and the latest trades' timestamps. Honest status for what is still paper.
import { getAddress, parseAbi } from 'viem'
import { client } from './chain'
import { getMeta } from './db'
import * as read from './read'
import { toolCatalog } from './mcp'
import { tokenAddress, TREASURY } from './token'
import { EXPLORER } from './universe'

const PONS_FACTORY = '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e' as const
const factoryAbi = [{ name: 'getLaunchedToken', type: 'function', stateMutability: 'view', inputs: [{ name: 'token', type: 'address' }], outputs: [{ name: '', type: 'tuple', components: [
  { name: 'token', type: 'address' }, { name: 'curve', type: 'address' }, { name: 'deployer', type: 'address' }, { name: 'creatorFeeRecipient', type: 'address' },
  { name: 'pairToken', type: 'address' }, { name: 'graduationThreshold', type: 'uint256' }, { name: 'poolFee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' },
  { name: 'creatorTaxBps', type: 'uint16' }, { name: 'buybackEnabled', type: 'bool' }, { name: 'phase', type: 'uint8' }, { name: 'sweptQuote', type: 'uint256' },
  { name: 'sweptTokens', type: 'uint256' }, { name: 'sweptAt', type: 'uint256' }, { name: 'exists', type: 'bool' }] }] }] as const
const erc20 = parseAbi(['function name() view returns (string)', 'function symbol() view returns (string)'])

type Check = { claim: string; ok: boolean; read: string; verify: string }

export async function getProof() {
  const now = new Date()
  const ca = await tokenAddress()
  const [launch, symbol, name, lastTick, market, trades] = await Promise.all([
    ca ? client.readContract({ address: PONS_FACTORY, abi: factoryAbi, functionName: 'getLaunchedToken', args: [getAddress(ca)] }).catch(() => null) : null,
    ca ? client.readContract({ address: getAddress(ca), abi: erc20, functionName: 'symbol' }).catch(() => null) : null,
    ca ? client.readContract({ address: getAddress(ca), abi: erc20, functionName: 'name' }).catch(() => null) : null,
    getMeta('tick_last_at').catch(() => null),
    read.getMarket().catch(() => null),
    read.getTrades({ limit: 50 }).catch(() => null),
  ])
  const tickAt = Number(lastTick) || 0
  const priced = market?.symbols.filter((s) => s.pool != null) ?? []
  const refd = priced.filter((s) => s.ref != null)
  const list = (trades as { trades?: { reason?: string | null; posted_at?: string | null; at: string }[] } | null)?.trades ?? []
  const before = list.filter((t) => t.reason && t.posted_at && Date.parse(t.posted_at) <= Date.parse(t.at))
  const tools = toolCatalog()
  const checks: Check[] = [
    { claim: 'The contract on the site is TRYOUT', ok: symbol?.toUpperCase() === 'TRYOUT', read: ca ? `${ca}: symbol ${symbol ?? '?'}, name ${name ?? '?'} (ERC-20 read on Robinhood Chain)` : 'no CA set yet', verify: ca ? `${EXPLORER}/token/${ca}` : '' },
    { claim: 'TRYOUT was launched on Pons', ok: Boolean(launch?.exists), read: launch?.exists ? `Pons factory launch record: curve ${launch.curve}, deployer ${launch.deployer}` : 'no Pons launch record', verify: `${EXPLORER}/address/${PONS_FACTORY}?tab=read_contract → getLaunchedToken(${ca ?? '<CA>'})` },
    { claim: 'Its creator fees go to the treasury', ok: Boolean(launch?.exists) && launch!.creatorFeeRecipient.toLowerCase() === TREASURY.toLowerCase(), read: launch?.exists ? `creatorFeeRecipient ${launch.creatorFeeRecipient} = treasury ${TREASURY} (creator tax ${launch.creatorTaxBps / 100}%)` : 'no Pons launch record', verify: `${EXPLORER}/address/${TREASURY}` },
    { claim: 'The engine is ticking', ok: tickAt > 0 && now.getTime() - tickAt < 20 * 60_000, read: tickAt ? `last tick ${new Date(tickAt).toISOString()} (${Math.round((now.getTime() - tickAt) / 1000)} s ago; every minute while the US market is open, every 15 min while it is shut)` : 'no tick recorded', verify: 'GET /v1/state, GET /v1/market' },
    { claim: 'Prices come from Robinhood Chain pools, checked against a reference', ok: priced.length > 0, read: `${priced.length} stock tokens with a pool price, ${refd.length} of them with a reference price (Chainlink on chain or market data)`, verify: 'GET /v1/market' },
    { claim: 'The MCP server is live', ok: tools.length > 0, read: `${tools.length} tools: ${tools.map((t) => t.name).join(', ')}`, verify: 'GET /mcp, or POST /mcp {"jsonrpc":"2.0","id":1,"method":"tools/list"}' },
    { claim: 'Every trade has its reason posted before its fill', ok: list.length > 0 && before.length === list.length, read: `${before.length} of the latest ${list.length} trades: reason posted, then filled at the next tick`, verify: 'GET /v1/trades (posted_at ≤ at on every trade)' },
  ]
  return {
    at: now.toISOString(),
    passed: checks.filter((c) => c.ok).length,
    total: checks.length,
    checks,
    status: {
      challenges: 'Live: every challenge and sprint trades virtual USDG at real Robinhood Chain prices.',
      seats: 'Funded seats are paper (virtual USDG) until the treasury opens real ones, small first, with the same −5% kill switch.',
      buyback: 'Seat profits buy TRYOUT back once real seats run (50% of an outside agent’s profit, 100% of a house agent’s).',
    },
  }
}
