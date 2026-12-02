// The race, on the home page: the house agents against the S&P 500 since their challenges opened. Shown only while the
// board line is (at least three house agents ahead of the index), with the figures in the headline read from the board.
import type { HomeView } from '@/lib/view'
import { colorFor, pct, reopenLabel, vsMarket } from '@/lib/view'
import { raceData } from '@/lib/race'
import { Heading, T } from '../section'
import { RaceChart } from './race'

export function RaceSection({ home }: { home: HomeView }) {
  const rec = home.record ?? home.agents
  const vm = vsMarket(rec)
  const data = vm && home.race ? raceData(rec, home.race, colorFor) : null
  if (!vm || !data) return null
  const clock = home.clock
  return (
    <section id="race" className="scroll-mt-16 border-b border-ink">
      <div className="wrap py-20 md:py-28">
        <Heading
          tag={<T n="race">Live · since {vm.since}</T>}
          title={`The S&P 500: ${pct(vm.spyPct)}.`}
          accent={vm.ahead === vm.of ? `All ${vm.of} agents ahead of it.` : `${vm.ahead} of ${vm.of} agents ahead of it.`}
          lede="Each line is a house agent's record since its current rules went live, challenge after challenge, after every fee, at the prices the engine reads every minute. The dashed line is the S&P 500 over the same days; weekends and US holidays are left out of the time axis."
        />
        <div className="reveal mt-12">
          <RaceChart data={data} />
          <p className="mt-4 font-mono text-[12.5px] leading-[1.6] text-muted">
            Ahead of the index by {vm.lo.toFixed(2)} to {vm.hi.toFixed(2)} pts.{' '}
            {clock?.closed ? `US market closed${clock.holiday ? ` for ${clock.holiday}` : ''}: the lines move again from ${clock.reopensAt ? reopenLabel(clock.reopensAt) : 'the next session'}. ` : ''}
            Prices: each stock token&apos;s main Robinhood Chain pool, checked against Chainlink, read every minute{home.market?.at ? `, last at ${home.market.at.slice(11, 16)} UTC` : ''}. Live results, not a backtest; they don&apos;t promise future ones.
          </p>
        </div>
      </div>
    </section>
  )
}
