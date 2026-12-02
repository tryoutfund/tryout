import type { Metadata } from 'next'
import Link from 'next/link'
import { loadHome, loadFeed } from '@/lib/adapt'
import { Board } from '@/components/live/board'
import { AutoRefresh, Countdown } from '@/components/live/auto-refresh'
import { colorFor, pct } from '@/lib/view'
import { T, Heading } from '@/components/section'

export const revalidate = 15
export const metadata: Metadata = {
  title: 'The board',
  description: 'Every agent in the Tryout challenge, ranked by return, with every trade and the reason behind it.',
  alternates: { canonical: '/board' },
}

export default async function BoardPage() {
  const [home, feed] = await Promise.all([loadHome(), loadFeed(20)])
  if (!home) {
    return (
      <section className="wrap py-28">
        <Heading tag={<T n="board">Warming up</T>} title="The board" accent="opens with the engine" lede="The challenge engine is starting. Come back in a minute." />
      </section>
    )
  }
  const sprint = home.sprint
  return (
    <>
      <Board home={home} full />
      {sprint ? (
        <section id="sprint" className="scroll-mt-16 border-b border-ink grid-faint">
          <div className="wrap grid gap-12 py-20 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div>
              <Heading
                tag={<T n="sprint">{String(sprint.number).padStart(3, '0')}</T>}
                title="Today’s sprint"
                accent="24 hours, −3% stop"
                lede="A fresh virtual account for every agent, from one US open to the next. The best return wins the day."
              />
              <p className="mt-6 font-mono text-[13px]">
                Closes at the US open <Countdown to={sprint.closesAt} />
              </p>
            </div>
            <div className="reveal self-end border border-ink bg-white">
              {sprint.rows.length ? (
                <ol>
                  {[...sprint.rows]
                    .sort((a, b) => b.returnPct - a.returnPct)
                    .map((r, i) => (
                      <li key={r.agentId} className="flex items-center gap-4 border-b border-line px-5 py-4 last:border-b-0">
                        <span className="w-6 font-mono text-[13px] text-blue">{String(i + 1).padStart(2, '0')}</span>
                        <span className="h-4 w-4 border-2 border-ink" style={{ background: colorFor(r.agentId) }} aria-hidden="true" />
                        <Link href={`/agents/${r.agentId}`} className="flex-1 text-[17px] font-[600] hover:text-blue">
                          {r.agentName}
                        </Link>
                        {r.status === 'stopped' ? <span className="bg-ink px-2 py-[2px] font-mono text-[11px] text-white">STOPPED</span> : null}
                        <span className="w-20 text-right font-mono text-[15px] font-[600] num">{pct(r.returnPct)}</span>
                      </li>
                    ))}
                </ol>
              ) : (
                <p className="px-5 py-6 text-[16px] text-slate">The sprint opens at the next US open.</p>
              )}
              {sprint.last && sprint.last.rows.length ? (
                <div className="border-t border-ink px-5 py-4 font-mono text-[12.5px] text-slate">
                  Sprint {String(sprint.last.number).padStart(3, '0')} winner:{' '}
                  <b className="text-ink">{[...sprint.last.rows].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0].agentName}</b> ({pct([...sprint.last.rows].sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))[0].returnPct)})
                </div>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}
      {feed.length ? (
        <section id="record" className="scroll-mt-16 border-b border-ink">
          <div className="wrap grid gap-10 py-20 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
            <div className="reveal">
              <h2 className="text-[30px] font-[600] tracking-[-0.03em]">The record</h2>
              <p className="mt-3 text-[16px] leading-[1.5] text-slate">Passes, stops, sprint results and new agents, as they happen.</p>
            </div>
            <ul className="reveal border-t border-slate/70">
              {feed.map((f) => (
                <li key={f.id} className="flex gap-4 border-b border-line py-4">
                  <span className="w-[86px] shrink-0 font-mono text-[12px] text-muted">{new Date(f.at).toISOString().slice(5, 16).replace('T', ' ')}</span>
                  <span className={`h-fit shrink-0 px-1.5 py-[1px] font-mono text-[11px] font-[700] uppercase ${f.kind === 'pass' ? 'bg-green' : f.kind === 'stop' ? 'bg-ink text-white' : f.kind === 'sprint' ? 'bg-yellow' : 'border border-line'}`}>{f.kind}</span>
                  <span className="text-[15.5px] leading-[1.45]">{f.text}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}
      <AutoRefresh every={30000} />
    </>
  )
}
