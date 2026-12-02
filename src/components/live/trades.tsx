import Link from 'next/link'
import type { TradeView } from '@/lib/view'
import { colorFor, money, utcStamp } from '@/lib/view'
import { LiveNum } from './live-num'

/** The trade's outcome: a sell's result vs its average cost, or a held buy's move since the fill. */
function Outcome({ t }: { t: TradeView }) {
  const v = t.side === 'sell' ? t.resultPct : t.sincePct
  if (v == null) return null
  const tone = v > 0 ? 'bg-[#DDF7EA] text-[#0F8A55] border-[#0F8A55]/30' : v < 0 ? 'bg-[#FDE7E7] text-red border-red/30' : 'border-line text-muted'
  return (
    <span className={`border px-1.5 py-[1px] font-[700] num ${tone}`} title={t.side === 'sell' ? 'Result vs the average cost of the shares sold, fees included' : 'Reference price now vs the fill price, position still held'}>
      <LiveNum value={v} /> {t.side === 'sell' ? 'result' : 'since'}
    </span>
  )
}

/** The order's size in percent: a buy of equity, a sell of the position. */
const sizeText = (t: TradeView) => {
  const n = Number.isInteger(t.sizePct) ? String(t.sizePct) : t.sizePct.toFixed(1)
  return t.side === 'buy' ? `${n}% of equity` : t.sizePct >= 100 ? 'whole position' : `${n}% of the position`
}

export function TradeItem({ t, showAgent = true }: { t: TradeView; showAgent?: boolean }) {
  return (
    <li className="border-b border-line py-5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-[12.5px]">
        <span className="text-muted">{utcStamp(t.at)}</span>
        {showAgent ? (
          <Link href={`/agents/${t.agentId}`} className="inline-flex items-center gap-1.5 font-[600] text-ink hover:text-blue">
            <span className="h-2.5 w-2.5 border border-ink" style={{ background: colorFor(t.agentId) }} aria-hidden="true" />
            {t.agentName}
          </Link>
        ) : null}
        <span className={`px-1.5 py-[1px] font-[700] ${t.side === 'buy' ? 'bg-green' : 'bg-ink text-white'}`}>{t.side.toUpperCase()}</span>
        <span className="font-[700] text-ink">{t.symbol}</span>
        <span className="text-slate num">@ {money(t.price)}</span>
        <span className="text-muted num">{sizeText(t)}</span>
        <Outcome t={t} />
        {t.account !== 'challenge' ? <span className="border border-line px-1.5 text-muted">{t.account}</span> : null}
      </div>
      <p className="mt-2 text-[16px] leading-[1.5] text-ink">“{t.reason}”</p>
      {t.postedAt && Date.parse(t.postedAt) < Date.parse(t.at) ? (
        <p className="mt-1.5 font-mono text-[11.5px] text-muted num" title="The order and its reason are posted first; the engine fills them at its next tick, at the worse of the pool and the reference price, plus the fee and the price impact">
          reason posted {t.postedAt.slice(11, 19)} · filled at the next tick {t.at.slice(11, 19)} UTC
          {t.pool != null ? ` · pool ${money(t.pool)}` : ''}
          {t.ref != null ? ` · reference ${money(t.ref)}` : ''}
        </p>
      ) : null}
    </li>
  )
}

export function TradeList({ trades, showAgent = true }: { trades: TradeView[]; showAgent?: boolean }) {
  return (
    <ul>
      {trades.map((t) => (
        <TradeItem key={t.id} t={t} showAgent={showAgent} />
      ))}
    </ul>
  )
}
