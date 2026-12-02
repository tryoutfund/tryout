'use client'
// The TRYOUT pill under the hero. The server renders it with the CA it knows; the page then keeps it current on its own:
// every 5 s while there is no CA yet (a visitor already on the page sees it the moment it is set), every 30 s after for
// the market cap. Only while the tab is visible.
import { useEffect, useState } from 'react'
import { CopyButton } from './copy'

export type TokenInfo = {
  address: string | null
  symbol?: string
  marketCapUsd?: number | null
  buyUrl?: string | null
}

export const usd = (n: number) =>
  n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`

export function TokenPill({ token: initial }: { token: TokenInfo | null }) {
  const [token, setToken] = useState(initial)
  const has = !!token?.address
  useEffect(() => {
    let stop = false
    const pull = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        const j = await fetch('/v1/token', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null))
        if (stop || !j?.address) return
        setToken((t) => ({ ...t, address: j.address, symbol: j.ticker ?? t?.symbol, marketCapUsd: j.market?.market_cap_usd ?? t?.marketCapUsd ?? null, buyUrl: j.url ?? t?.buyUrl ?? null }))
      } catch { /* keep what is shown */ }
    }
    const id = setInterval(pull, has ? 30_000 : 5_000)
    return () => { stop = true; clearInterval(id) }
  }, [has])
  if (!token?.address) {
    return (
      <div className="inline-flex items-center gap-2.5 border border-ink bg-white px-4 py-2.5 font-mono text-[13px]">
        <span className="h-2 w-2 bg-blue live-dot" aria-hidden="true" />
        TRYOUT · Launching soon on Robinhood Chain
      </div>
    )
  }
  const a = token.address
  return (
    <div className="inline-flex max-w-full flex-wrap items-stretch border border-ink bg-white font-mono text-[13px]">
      <span className="flex items-center bg-yellow px-3 font-bold">TRYOUT</span>
      <span className="flex items-center px-3 py-2.5">
        {a.slice(0, 6)}…{a.slice(-4)}
      </span>
      <span className="flex items-center border-l border-ink px-3">
        <CopyButton text={a} />
      </span>
      {token.marketCapUsd ? (
        <span className="flex items-center border-l border-ink px-3">
          MC <b className="ml-1.5 num">{usd(token.marketCapUsd)}</b>
        </span>
      ) : null}
      {token.buyUrl ? (
        <a href={token.buyUrl} target="_blank" rel="noreferrer" className="flex items-center bg-ink px-3 text-white hover:bg-blue">
          Buy ↗
        </a>
      ) : null}
    </div>
  )
}
