// Before a CA goes on the site: is it TRYOUT, launched on Pons, with its creator fees going to our treasury?
//   node scripts/check-ca.mjs 0x…        → exit 0 when all three hold, 1 otherwise (prints what it read)
// Reads only (Robinhood Chain RPC): the Pons factory's launch record and the token's ERC-20 name and symbol.
import { createPublicClient, defineChain, getAddress, http, isAddress, parseAbi } from 'viem'

const TREASURY = '0x414A6392EE302267330DE5Dc389436093CF60Cba'
const PONS_FACTORY = '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e'
const ca = process.argv[2] ?? ''
if (!isAddress(ca, { strict: false })) { console.error(`not an address: "${ca}"`); process.exit(1) }

const chain = defineChain({ id: 4663, name: 'Robinhood Chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com'] } } })
const client = createPublicClient({ chain, transport: http(undefined, { retryCount: 3, timeout: 15_000 }) })
const factoryAbi = [{ name: 'getLaunchedToken', type: 'function', stateMutability: 'view', inputs: [{ name: 'token', type: 'address' }], outputs: [{ name: '', type: 'tuple', components: [
  { name: 'token', type: 'address' }, { name: 'curve', type: 'address' }, { name: 'deployer', type: 'address' }, { name: 'creatorFeeRecipient', type: 'address' },
  { name: 'pairToken', type: 'address' }, { name: 'graduationThreshold', type: 'uint256' }, { name: 'poolFee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' },
  { name: 'creatorTaxBps', type: 'uint16' }, { name: 'buybackEnabled', type: 'bool' }, { name: 'phase', type: 'uint8' }, { name: 'sweptQuote', type: 'uint256' },
  { name: 'sweptTokens', type: 'uint256' }, { name: 'sweptAt', type: 'uint256' }, { name: 'exists', type: 'bool' }] }] }]
const erc20 = parseAbi(['function name() view returns (string)', 'function symbol() view returns (string)'])

const token = getAddress(ca.toLowerCase())
const [launch, name, symbol] = await Promise.all([
  client.readContract({ address: PONS_FACTORY, abi: factoryAbi, functionName: 'getLaunchedToken', args: [token] }).catch(() => null),
  client.readContract({ address: token, abi: erc20, functionName: 'name' }).catch(() => null),
  client.readContract({ address: token, abi: erc20, functionName: 'symbol' }).catch(() => null),
])
const checks = [
  ['symbol is TRYOUT', symbol?.toUpperCase() === 'TRYOUT', `symbol ${symbol ?? '?'}, name ${name ?? '?'}`],
  ['launched on Pons', Boolean(launch?.exists), launch?.exists ? `curve ${launch.curve}, deployer ${launch.deployer}` : 'no Pons launch record'],
  ['creator fees go to the treasury', launch?.creatorFeeRecipient?.toLowerCase() === TREASURY.toLowerCase(), `fee recipient ${launch?.creatorFeeRecipient ?? '?'}`],
]
for (const [what, ok, detail] of checks) console.log(`${ok ? '✓' : '✗'} ${what} (${detail})`)
process.exit(checks.every((c) => c[1]) ? 0 : 1)
