import type { MarketView } from '@/lib/view'
import { LiveNum } from './live-num'

const PICK = ['NVDA', 'TSLA', 'AAPL', 'COST', 'QQQ', 'MU', 'AVGO', 'SPY'] // the big names and what the house agents hold

/** A static row of live stock-token cells under the hero (no auto-scroll). */
export function MarketStrip({ market }: { market: MarketView | null }) {
  const qs = (market?.quotes ?? []).filter((q) => PICK.includes(q.symbol) && q.price != null).sort((a, b) => PICK.indexOf(a.symbol) - PICK.indexOf(b.symbol))
  if (qs.length < 4) return null
  return (
    <div className="border-b border-ink bg-white">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8">
        {qs.slice(0, 8).map((q) => (
          <div key={q.symbol} className="border-b border-r border-[#DCE7F8] px-4 py-3 lg:border-b-0">
            <div className="flex items-center justify-between font-mono text-[12px]">
              <span className="font-[700]">{q.symbol}</span>
              <span className={`h-1.5 w-1.5 ${q.tradable ? 'bg-green' : 'bg-line'}`} title={q.tradable ? 'tradable' : q.why ?? 'frozen'} aria-hidden="true" />
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono num">
              <LiveNum value={q.price!} kind="price" className="text-[15px]" />
              <span className={`text-[12px] ${q.changePct && q.changePct > 0 ? 'text-[#0F8A55]' : q.changePct && q.changePct < 0 ? 'text-red' : 'text-muted'}`}>{q.changePct != null ? <LiveNum value={q.changePct} count={false} /> : '—'}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
