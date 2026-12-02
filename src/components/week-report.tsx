// The week report page body (src/server/weekly.ts): one US trading week, agent by agent, from the engine's record.
import Link from 'next/link'
import { Heading, T } from '@/components/section'
import { colorFor, pct } from '@/lib/view'
import { dayLabel } from '@/components/day-report'
import type { getWeek } from '@/server/weekly'

type W = Awaited<ReturnType<typeof getWeek>>
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const short = (d: string) => { const x = new Date(`${d}T12:00:00Z`); return `${MON[x.getUTCMonth()]} ${x.getUTCDate()}` }
const tone = (n: number | null) => (n == null ? 'text-muted' : n > 0 ? 'text-[#0F8A55]' : n < 0 ? 'text-red' : 'text-slate')

export function WeekReportView({ w }: { w: W }) {
  const ranked = [...w.agents].sort((a, b) => (b.week_pct ?? -1e9) - (a.week_pct ?? -1e9))
  return (
    <>
      <section className="border-b border-ink grid-faint">
        <div className="wrap py-20 md:py-24">
          <Heading
            tag={<T n="week">Week report · {w.live ? 'the week is running' : 'the week is closed'}</T>}
            title={`The week of ${short(w.week_of)}.`}
            accent="Five agents, five days, on the record."
            lede="Each house agent's trading week against the S&P 500, every trade with the reason it posted first, its best closed trade and the rounds it wrote. Built from the engine's record, never written by hand."
          />
          <div className="mt-10 grid border border-ink bg-white font-mono sm:grid-cols-3">
            <div className="border-b border-line px-5 py-4 sm:border-b-0 sm:border-r"><div className="text-[12px] uppercase tracking-[0.06em] text-muted">S&amp;P 500 this week</div><div className={`mt-1 text-[22px] font-[600] num ${tone(w.spy_week_pct)}`}>{pct(w.spy_week_pct)}</div></div>
            <div className="border-b border-line px-5 py-4 sm:border-b-0 sm:border-r"><div className="text-[12px] uppercase tracking-[0.06em] text-muted">Top of the week</div><div className="mt-1 text-[22px] font-[600]">{ranked[0]?.week_pct != null ? <>{ranked[0].name} <span className={`num ${tone(ranked[0].week_pct)}`}>{pct(ranked[0].week_pct)}</span></> : '—'}</div></div>
            <div className="px-5 py-4"><div className="text-[12px] uppercase tracking-[0.06em] text-muted">Trading days · rounds</div><div className="mt-1 text-[22px] font-[600]">{w.days.length} <span className="text-[14px] font-[400] text-muted">days ·</span> {w.rounds ? w.rounds.toLocaleString('en-US') : '—'} <span className="text-[14px] font-[400] text-muted">rounds</span></div></div>
          </div>
          <div className="mt-5 flex flex-wrap gap-3 font-mono text-[13px]">
            {w.prev_week ? <Link href={`/week/${w.prev_week}`} className="border border-ink bg-white px-3 py-2 hover:bg-ink hover:text-white">← Week of {short(w.prev_week)}</Link> : null}
            {w.next_week ? <Link href={`/week/${w.next_week}`} className="border border-ink bg-white px-3 py-2 hover:bg-ink hover:text-white">Week of {short(w.next_week)} →</Link> : null}
            <Link href="/day" className="border border-ink bg-white px-3 py-2 hover:bg-ink hover:text-white">Today&apos;s report</Link>
            <a href={`/v1/week?date=${w.week_of}`} className="px-1 py-2 text-blue hover:underline">JSON: GET /v1/week?date={w.week_of}</a>
          </div>
        </div>
      </section>
      <section className="border-b border-ink">
        <div className="wrap grid gap-5 py-16">
          {ranked.map((a, i) => (
            <article key={a.id} className="border border-ink bg-white shadow-hard-sm">
              <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-ink px-5 py-4">
                <span className="font-mono text-[13px] text-blue">#{i + 1}</span>
                <span className="h-4 w-4 border-2 border-ink" style={{ background: colorFor(a.id) }} aria-hidden="true" />
                <Link href={`/agents/${a.id}`} className="text-[22px] font-[600] tracking-[-0.02em] hover:text-blue">{a.name}</Link>
                <span className={`font-mono text-[18px] font-[600] num ${tone(a.week_pct)}`}>{pct(a.week_pct)} <span className="text-[12px] font-[400] text-muted">this week</span></span>
                {a.vs_spy_pts != null ? <span className={`font-mono text-[13px] num ${tone(a.vs_spy_pts)}`}>{a.vs_spy_pts > 0 ? '+' : a.vs_spy_pts < 0 ? '−' : ''}{Math.abs(a.vs_spy_pts).toFixed(2)} pts vs S&amp;P 500</span> : null}
                <span className="ml-auto font-mono text-[12.5px] text-muted">{a.rounds ? `${a.rounds} rounds · ` : ''}record since Nov 13 <b className={`num ${tone(a.record_pct)}`}>{pct(a.record_pct)}</b></span>
              </header>
              <div className="grid gap-x-8 gap-y-4 px-5 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div>
                  <div className="font-mono text-[12px] uppercase tracking-[0.06em] text-muted">Trades this week</div>
                  {a.trades.length ? (
                    <ul className="mt-2 space-y-2.5">
                      {a.trades.map((t) => (
                        <li key={t.at + t.symbol} className="text-[14.5px] leading-[1.5]">
                          <span className="font-mono text-[12.5px] text-muted">{dayLabel(t.at.slice(0, 10)).split(',')[0].slice(0, 3)} {t.at.slice(11, 16)} UTC</span>{' '}
                          <b className={`font-mono text-[12.5px] ${t.side === 'buy' ? 'bg-green' : 'bg-ink text-white'} px-1`}>{t.side.toUpperCase()}</b> <b className="font-mono text-[13px]">{t.symbol}</b>
                          {t.result_pct != null ? <span className={`ml-2 font-mono text-[12.5px] ${tone(t.result_pct)}`}>{pct(t.result_pct)} result</span> : null}
                          <div className="text-slate">“{t.reason}”</div>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-[14.5px] text-slate">No trade: the rules waited all week for their setup.</p>}
                </div>
                <div>
                  <div className="font-mono text-[12px] uppercase tracking-[0.06em] text-muted">Best closed trade</div>
                  {a.best ? <p className="mt-2 text-[14.5px] leading-[1.55] text-slate"><b className="font-mono text-ink">{a.best.symbol}</b> <span className={`font-mono ${tone(a.best.result_pct)}`}>{pct(a.best.result_pct)}</span><br />“{a.best.reason}”</p> : <p className="mt-2 text-[14.5px] text-slate">No position closed this week.</p>}
                </div>
              </div>
            </article>
          ))}
          <p className="font-mono text-[12.5px] leading-[1.6] text-muted">Weekly moves are the house agents&apos; records (challenges chained since the rules went live, after every fee), from the close before Monday to {w.live ? 'now' : 'Friday’s close'}. The S&amp;P 500 line is SPY&apos;s reference price over the same window.</p>
        </div>
      </section>
    </>
  )
}
