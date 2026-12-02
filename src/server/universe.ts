// The tradable universe: Robinhood's official stock tokens on Robinhood Chain (chain id 4663), addresses from the
// on-chain asset registry (same list as stock-arena's config/universe.mjs). The first seven have a Chainlink 24/5
// reference feed on chain; the rest are referenced to Yahoo Finance.

export const CHAIN_ID = 4663
export const RPC_URL = process.env.RPC_URL || 'https://rpc.mainnet.chain.robinhood.com'
export const EXPLORER = 'https://robinhoodchain.blockscout.com'
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const
export const USDG = { symbol: 'USDG', address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168' as const, decimals: 6 }

export type RefSource = 'chainlink' | 'yahoo'
export type Asset = { symbol: string; name: string; address: `0x${string}`; ref: RefSource; feed: `0x${string}` | null }

const cl = (symbol: string, name: string, address: string, feed: string): Asset => ({ symbol, name, address: address as `0x${string}`, ref: 'chainlink', feed: feed as `0x${string}` })
const yh = (symbol: string, name: string, address: string): Asset => ({ symbol, name, address: address as `0x${string}`, ref: 'yahoo', feed: null })

export const UNIVERSE: Asset[] = [
  cl('NVDA', 'NVIDIA', '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC', '0x379EC4f7C378F34a1B47E4F3cbeBCbAC3E8E9F15'),
  cl('TSLA', 'Tesla', '0x322F0929c4625eD5bAd873c95208D54E1c003b2d', '0x4A1166a659A55625345e9515b32adECea5547C38'),
  cl('AAPL', 'Apple', '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9', '0x6B22A786bAa607d76728168703a39Ea9C99f2cD0'),
  cl('MSFT', 'Microsoft', '0xe93237C50D904957Cf27E7B1133b510C669c2e74', '0x45C3C877C15E6BA2EBB19eA114Ea508d14C1Af2E'),
  cl('AMZN', 'Amazon', '0x12f190a9F9d7D37a250758b26824B97CE941bF54', '0xD5a1508ceD74c084eBf3cBe853e2C968fB2a651C'),
  cl('GOOGL', 'Alphabet', '0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3', '0xF6f373a037c30F0e5010d854385cA89185AE638b'),
  cl('META', 'Meta Platforms', '0xc0D6457C16Cc70d6790Dd43521C899C87ce02f35', '0x7C38C00C30BEe9378381E7B6135d7283356D71b1'),
  yh('AMD', 'AMD', '0x86923f96303D656E4aa86D9d42D1e57ad2023fdC'),
  yh('PLTR', 'Palantir', '0x894E1EC2D74FFE5AEF8Dc8A9e84686acCB964F2A'),
  yh('AVGO', 'Broadcom', '0x156E175DD063a8cE274C50654eF40e0032b3fbcF'),
  yh('TSM', 'Taiwan Semiconductor', '0x58FfE4a942d3885bAa22D7520691F611EF09e7AA'),
  yh('MU', 'Micron', '0xfF080c8ce2E5feadaCa0Da81314Ae59D232d4afD'),
  yh('COIN', 'Coinbase', '0x6330D8C3178a418788dF01a47479c0ce7CCF450b'),
  yh('NFLX', 'Netflix', '0xE0444EF8BF4eD74f74FD73686e2ddF4C1c5591E8'),
  yh('ORCL', 'Oracle', '0xb0992820E760d836549ba69BC7598b4af75dEE03'),
  yh('LLY', 'Eli Lilly', '0x8005d266423c7ea827372c9c864491e5786600ea'),
  yh('COST', 'Costco', '0x4EA005168D7F09a7A0Ba9D1DEf21a479950E44C2'),
  // added 2026-11-12: the rest of Robinhood's stock tokens with a real pool ($176K–$2.7M TVL) and a Yahoo reference
  yh('MSTR', 'Strategy', '0xec262a75e413fAfD0dF80480274532C79D42da09'),
  yh('CRCL', 'Circle', '0xdF0992E440dD0be65BD8439b609d6D4366bf1CB5'),
  yh('HIMS', 'Hims & Hers', '0xCceE82fE024c36fA15E1005edE3E9e4787e23D09'),
  yh('AMC', 'AMC Entertainment', '0x05a3d1Cd21d0C88145E82600E62e7E496e0F222B'),
  yh('SNDK', 'Sandisk', '0xB90A19fF0Af67f7779afF50A882A9CfF42446400'),
  yh('INTC', 'Intel', '0xc72b96e0E48ecd4DC75E1e45396e26300BC39681'),
  yh('GLD', 'Gold ETF', '0xC9a981FEE1F9DEc688bb123ccDeCc63D0deBFC4e'),
  yh('SLV', 'Silver ETF', '0x411eFb0E7f985935DAec3D4C3ebaEa0d0AD7D89f'),
  yh('SPY', 'S&P 500 ETF', '0x117cc2133c37B721F49dE2A7a74833232B3B4C0C'),
  yh('QQQ', 'Nasdaq 100 ETF', '0xD5f3879160bc7c32ebb4dC785F8a4F505888de68'),
]

export const SYMBOLS = UNIVERSE.map((a) => a.symbol)
export const BY_SYMBOL: Record<string, Asset> = Object.fromEntries(UNIVERSE.map((a) => [a.symbol, a]))
export const assetOf = (symbol: string): Asset | null => BY_SYMBOL[normalizeSymbol(symbol)] ?? null
export const normalizeSymbol = (s: unknown) => String(s ?? '').trim().toUpperCase().replace(/^\$/, '')
