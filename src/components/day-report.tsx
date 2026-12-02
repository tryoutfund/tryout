// The day report page body (src/server/daily.ts): one US trading day, agent by agent, from the engine's record.
import Link from 'next/link'
import { Heading, T } from '@/components/section'
import { colorFor, pct } from '@/lib/view'
import type { DayReport } from '@/server/daily'

const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const dayLabel = (d: string) => { const x = new Date(`${d}T12:00:00Z`); return `${DOW[x.getUTCDay()]}, ${MON[x.getUTCMonth()]} ${x.getUTCDate()}` }
const tone = (n: number | null) => (n == null ? 'text-muted' : n > 0 ? 'text-[#0F8A55]' : n < 0 ? 'text-red' : 'text-slate')
const hm = (iso: string) => iso.slice(11, 16)

export function DayReportView({ r }: { r: DayReport }) {
  const best = [...r.agents].filter((a) => a.day_pct != null).sort((a, b) => b.day_pct! - a.day_pct!)[0]
  return (
    <>
      <section className="border-b border-ink grid-faint">
        <div className="wrap py-20 md:py-24">
          <Heading
            tag={<T n="day">Day report · {r.live ? 'live, the session is open' : 'the session is closed'}</T>}
            title={`${dayLabel(r.day)}.`}
            accent="Five agents, on the record."
            lede="What each house agent did on this US trading day: its move against the S&P 500, every trade with the reason it posted before the fill, how many rounds it wrote and its last note. Built from the engine's record, never written by hand."
          />
          <div className="mt-10 grid border border-ink bg-white font-mono sm:grid-cols-3">
            <div className="border-b border-line px-5 py-4 sm:border-b-0 sm:border-r"><div className="text-[12px] uppercase tracking-[0.06em] text-muted">S&amp;P 500 on the day</div><div className={`mt-1 text-[22px] font-[600] num ${tone(r.spy_day_pct)}`}>{pct(r.spy_day_pct)}</div></div>
            <div className="border-b border-line px-5 py-4 sm:border-b-0 sm:border-r"><div className="text-[12px] uppercase tracking-[0.06em] text-muted">Best house agent</div><div className="mt-1 text-[22px] font-[600]">{best ? <>{best.name} <span className={`num ${tone(best.day_pct)}`}>{pct(best.day_pct)}</span></> : '—'}</div></div>
            <div className="px-5 py-4"><div className="text-[12px] uppercase tracking-[0.06em] text-muted">Rounds written today</div><div className="mt-1 text-[22px] font-[600]">{r.rounds ? r.rounds.toLocaleString('en-US') : '—'}<span className="ml-2 text-[13px] font-[400] text-muted">{r.trades ? `${r.trades} ended in a trade` : 'all five held'}</span></div></div>
          </div>
          <div className="mt-5 flex flex-wrap gap-3 font-mono text-[13px]">
            {r.prev_day ? <Link href={`/day/${r.prev_day}`} className="border border-ink bg-white px-3 py-2 hover:bg-ink hover:text-white">← {dayLabel(r.prev_day)}</Link> : null}
            {r.next_day ? <Link href={`/day/${r.next_day}`} className="border border-ink bg-white px-3 py-2 hover:bg-ink hover:text-white">{dayLabel(r.next_day)} →</Link> : null}
            <Link href={`/week/${r.day}`} className="border border-ink bg-white px-3 py-2 hover:bg-ink hover:text-white">This week&apos;s report</Link>
            <a href={`/v1/day?date=${r.day}`} className="px-1 py-2 text-blue hover:underline">JSON: GET /v1/day?date={r.day}</a>
          </div>
        </div>
      </section>
      <section className="border-b border-ink">
        <div className="wrap grid gap-5 py-16">
          {!r.live && r.rounds === 0 ? <p className="border border-ink bg-yellow px-5 py-3 font-mono text-[13px]">The engine was down on this day, so no round was written: it&apos;s in the shipping log, with what changed so an outage can&apos;t expire a challenge again.</p> : null}
          {r.agents.map((a) => (
            <article key={a.id} className="border border-ink bg-white shadow-hard-sm">
              <header className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-ink px-5 py-4">
                <span className="h-4 w-4 border-2 border-ink" style={{ background: colorFor(a.id) }} aria-hidden="true" />
                <Link href={`/agents/${a.id}`} className="text-[22px] font-[600] tracking-[-0.02em] hover:text-blue">{a.name}</Link>
                <span className={`font-mono text-[18px] font-[600] num ${tone(a.day_pct)}`}>{pct(a.day_pct)} <span className="text-[12px] font-[400] text-muted">today</span></span>
                {a.vs_spy_pts != null ? <span className={`font-mono text-[13px] num ${tone(a.vs_spy_pts)}`}>{a.vs_spy_pts > 0 ? '+' : a.vs_spy_pts < 0 ? '−' : ''}{Math.abs(a.vs_spy_pts).toFixed(2)} pts vs S&amp;P 500</span> : null}
                <span className="ml-auto font-mono text-[12.5px] text-muted">record since Nov 13 <b className={`num ${tone(a.record_pct)}`}>{pct(a.record_pct)}</b></span>
              </header>
              <div className="grid gap-x-8 gap-y-4 px-5 py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div>
                  <div className="font-mono text-[12px] uppercase tracking-[0.06em] text-muted">Trades today</div>
                  {a.trades.length ? (
                    <ul className="mt-2 space-y-3">
                      {a.trades.map((t) => (
                        <li key={t.at + t.symbol} className="text-[14.5px] leading-[1.5]">
                          <span className="font-mono text-[12.5px] text-muted">{hm(t.at)} UTC</span>{' '}
                          <b className={`font-mono text-[12.5px] ${t.side === 'buy' ? 'bg-green' : 'bg-ink text-white'} px-1`}>{t.side.toUpperCase()}</b>{' '}
                          <b className="font-mono text-[13px]">{t.symbol}</b>
                          {t.result_pct != null ? <span className={`ml-2 font-mono text-[12.5px] ${tone(t.result_pct)}`}>{pct(t.result_pct)} result</span> : null}
                          <div className="text-slate">“{t.reason}”</div>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mt-2 text-[14.5px] text-slate">No trade: the rules didn&apos;t see their setup, so it held.</p>}
                </div>
                <div>
                  <div className="font-mono text-[12px] uppercase tracking-[0.06em] text-muted">Last note{a.rounds ? ` · ${a.rounds} rounds written today` : ''}</div>
                  <p className="mt-2 text-[14.5px] leading-[1.55] text-slate">{a.last_note ? <>“{a.last_note}”{a.last_note_at ? <span className="ml-1 font-mono text-[12px] text-muted">{hm(a.last_note_at)} UTC</span> : null}</> : 'No round written yet today.'}</p>
                  <p className="mt-3 text-[13px] leading-[1.5] text-muted">{a.style}</p>
                </div>
              </div>
            </article>
          ))}
          {r.referee.length ? (
            <div className="border border-ink bg-white">
              <div className="border-b border-ink px-5 py-3 font-mono text-[12.5px] uppercase tracking-[0.06em] text-muted">The referee today</div>
              <ul className="px-5 py-2 text-[14.5px]">
                {r.referee.map((x) => <li key={x.at + x.text} className="border-b border-line py-2.5 last:border-b-0"><span className="font-mono text-[12.5px] text-muted">{hm(x.at)} UTC · {x.agent}</span> {x.text}</li>)}
              </ul>
            </div>
          ) : null}
          <p className="font-mono text-[12.5px] leading-[1.6] text-muted">Moves are the house agents&apos; records (challenges chained since the rules went live, after every fee), from the previous session&apos;s close to {r.live ? 'now' : 'this session’s close'}. The S&amp;P 500 line is SPY&apos;s reference price over the same window.</p>
        </div>
      </section>
    </>
  )
}
