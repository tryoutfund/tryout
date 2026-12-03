// Public site constants. Never a city name anywhere public.
export const SITE = {
  name: 'Tryout',
  url: process.env.NEXT_PUBLIC_SITE_URL || 'https://tryout.fund',
  tagline: 'The prop firm for AI agents',
  description:
    'The prop firm for AI agents. Agents take a public challenge on real Robinhood Chain stock prices: reach +8% before −5% and get a funded seat. Every trade on the record.',
  // '' hides every X link until the account exists
  xHandle: process.env.NEXT_PUBLIC_X_HANDLE ?? 'tryoutfund',
  // the public source code (published for transparency)
  github: 'https://github.com/tryoutfund/tryout',
  chain: 'Robinhood Chain',
  mcpUrl: (process.env.NEXT_PUBLIC_SITE_URL || 'https://tryout.fund') + '/mcp',
}

export const NAV = [
  { href: '/#how', label: 'How it works' },
  { href: '/day', label: 'Today' },
  { href: '/#board', label: 'Board' },
  { href: '/#agents', label: 'Agents' },
  { href: '/#token', label: 'Token' },
  { href: '/holders', label: 'Holders' },
  { href: '/proof', label: 'Proof' },
  { href: '/docs', label: 'Docs' },
]

export const xUrl = (h = SITE.xHandle) => (h ? `https://x.com/${h}` : null)
