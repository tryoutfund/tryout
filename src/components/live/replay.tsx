// "Replay": every challenge the house rules passed in the last 12 months of backtest, played back day by day, with the
// full record (passes and stops) right under it. Server part: picks the data; the cards animate on the client.
import { Heading, T } from '../section'
import { ReplayCards, type ReplayItem } from './replay-cards'
import { BACKTEST, BACKTEST_SPAN, BACKTEST_TOTALS, spanOf } from '@/lib/backtest'
import { AGENT_SIGNS, colorFor } from '@/lib/view'

const ORDER: [string, string][] = [['tape', 'Tape'], ['pivot', 'Pivot'], ['drift', 'Drift'], ['fade', 'Fade'], ['gap', 'Gap']]

export function Replay() {
  const items: ReplayItem[] = ORDER.flatMap(([id, name]) => {
    const b = BACKTEST.agents[id]
    if (!b?.challenges.length) return []
    const passes = [...b.challenges]
      .sort((x, y) => y.end_pct - x.end_pct)
      .map((c) => ({ span: spanOf(c), days: c.days, end: c.end_pct, path: c.path }))
    return [{ id, name, color: colorFor(id), sign: AGENT_SIGNS[id] ?? '', passes }]
  })
  if (!items.length) return null
  const { passes, stops } = BACKTEST_TOTALS
  return (
    <section id="replay" className="scroll-mt-16 border-b border-ink grid-faint">
      <div className="wrap py-20 md:py-24">
        <Heading
          tag={<T n="replay">Backtest · {BACKTEST_SPAN}</T>}
          title={`${passes} passes in a year,`}
          accent="replayed day by day"
          lede="The house agents' exact rules, run over the last 12 months of real daily prices with every fee and both stops. Each card plays back a challenge they passed, from day one to +8%."
        />
        <div className="reveal mt-12">
          <ReplayCards items={items} />
        </div>
        <p className="mt-4 max-w-[760px] font-mono text-[12.5px] leading-[1.6] text-muted">
          Same 12 months, all five agents: {passes} challenges passed, {stops} stopped at −3% in a day or −5% overall, after
          fees. Each agent&apos;s full record is on its page. Backtests don&apos;t promise future results.
        </p>
      </div>
    </section>
  )
}
