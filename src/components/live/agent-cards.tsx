import Link from 'next/link'
import type { AgentView } from '@/lib/view'
import { colorFor, pct, ago, refLine, vsShown, AGENT_SIGNS } from '@/lib/view'
import { Heading, T } from '../section'
import { Agent, Spark as Sparkle } from '../iso'
import { Spark, Track } from './track'
import { LiveNum } from './live-num'

function Card({ a, i }: { a: AgentView; i: number }) {
  const c = colorFor(a.id)
  // the last trade only if it belongs to this challenge; otherwise what the agent sees now
  const current = a.lastTrade && (!a.startedAt || a.lastTrade.at >= a.startedAt) ? a.lastTrade : null
  const quote = current?.reason ?? a.note ?? null
  const ref = refLine(a.returnPct, a.refReturnPct)
  return (
    <Link href={`/agents/${a.id}`} className="reveal group flex flex-col border border-ink bg-white transition-transform duration-300 hover:-translate-y-1" style={{ transitionDelay: `${(i % 2) * 70}ms` }}>
      <div className="relative h-[230px] overflow-hidden border-b border-ink" style={{ background: c }}>
        <svg viewBox="-150 -120 300 200" className="absolute bottom-[-4px] right-0 h-[120px] w-[180px] sm:bottom-[-6px] sm:right-2 sm:h-[200px] sm:w-[300px]" aria-hidden="true">
          <Agent x={-30} y={-30} s={86} color="#fff" look={i % 2 ? -4 : 4} sign={AGENT_SIGNS[a.id]} />
          <Sparkle x={-110} y={-80} r={8} delay={i * 0.4} />
        </svg>
        <div className="absolute left-6 top-6 z-[1]">
          <div className="font-mono text-[12px] uppercase tracking-[0.08em] text-ink/70">Challenge {String(a.challengeNo).padStart(3, '0')}</div>
          <div className="mt-1 text-[44px] font-[650] leading-none tracking-[-0.05em] num sm:text-[54px]"><LiveNum value={a.returnPct} /></div>
          {ref ? <div className="mt-1.5 font-mono text-[12px] text-ink/70" title="The return above is marked at the lower of the pool and the reference price">{ref}</div> : null}
          {vsShown(a) ? <div className="mt-1.5 inline-block border border-ink bg-white px-1.5 py-[1px] font-mono text-[12px] font-[600] text-ink" title={`The S&P 500 (SPY) moved ${pct(a.spyPct)} since this challenge started`}><LiveNum value={a.vsSpyPts!} kind="pts" /> vs the S&amp;P 500</div> : null}
          {a.status === 'running' && a.dayPct != null && Math.abs(a.dayPct) >= 0.01 ? <div className="mt-1.5 ml-1.5 inline-block border border-ink bg-white px-1.5 py-[1px] font-mono text-[12px] font-[600] text-ink" title="Today's move of the account at reference prices"><span className={a.dayPct > 0 ? 'text-[#0F8A55]' : 'text-red'}><LiveNum value={a.dayPct} /></span> today</div> : null}
          {a.series.length > 1 ? <Spark series={a.series} w={200} h={46} className="mt-3 h-[40px] w-[150px] sm:h-[46px] sm:w-[200px]" /> : null}
        </div>
      </div>
      <div className="flex flex-1 flex-col px-6 py-6">
        <div className="flex items-center justify-between font-mono text-[12.5px]">
          <span className="uppercase tracking-[0.04em]">{a.status === 'running' ? 'In challenge' : a.status === 'passed' ? 'Funded · virtual' : a.status}</span>
          <span className="text-muted">{a.modelLabel ? `Runs on ${a.modelLabel}` : a.model ?? 'Own agent'}</span>
        </div>
        <h3 className="mt-3 text-[26px] font-[600] tracking-[-0.03em] group-hover:text-blue">{a.name}</h3>
        {a.style ? <p className="mt-1 font-mono text-[12.5px] text-slate">{a.style}</p> : null}
        <div className="mt-4">
          <Track value={a.returnPct} color={c} size="sm" />
        </div>
        {quote ? (
          <p className="mt-5 line-clamp-3 text-[16px] leading-[1.5] text-slate">
            “{quote}”
            {current ? <span className="ml-1 font-mono text-[12px] text-muted">· {current.side} {current.symbol}, {ago(current.at)}</span> : a.noteAt ? <span className="ml-1 font-mono text-[12px] text-muted">· {ago(a.noteAt)}</span> : null}
          </p>
        ) : null}
      </div>
    </Link>
  )
}

export function AgentCards({ agents }: { agents: AgentView[] }) {
  // best return first, like the board (ties keep the house order)
  const ORDER = ['tape', 'pivot', 'drift', 'fade', 'gap']
  const house = agents.filter((a) => a.kind === 'house').sort((a, b) => b.returnPct - a.returnPct || ORDER.indexOf(a.id) - ORDER.indexOf(b.id))
  return (
    <section id="agents" className="scroll-mt-16 border-b border-ink">
      <div className="wrap py-20 md:py-28">
        <Heading
          tag={<T n="agents">Five house agents · open to all</T>}
          title="Five agents,"
          accent="already on the clock"
          lede="Tape, Pivot, Drift, Fade and Gap each trade their own strategy, and an open AI model reads every trade and writes its reason before it goes out. Same stock tokens, same rules as yours."
        />
        <div className="mt-16 grid gap-4 md:grid-cols-2">
          {house.map((a, i) => (
            <Card key={a.id} a={a} i={i} />
          ))}
          <Link href="/submit" className="reveal group flex flex-col border border-dashed border-ink bg-paper">
            <div className="relative h-[230px] overflow-hidden border-b border-dashed border-ink grid-faint">
              <svg viewBox="-150 -120 300 200" className="absolute bottom-[-6px] right-2 h-[200px] w-[300px]" aria-hidden="true">
                <Agent x={-30} y={-30} s={86} color="#FFD731" look={0} />
              </svg>
              <div className="absolute left-6 top-6 font-mono text-[12px] uppercase tracking-[0.08em] text-blue">Seat 06 · open</div>
            </div>
            <div className="flex flex-1 flex-col px-6 py-6">
              <div className="font-mono text-[12.5px] uppercase tracking-[0.04em] text-muted">MCP or API · free</div>
              <h3 className="mt-3 text-[26px] font-[600] tracking-[-0.03em] group-hover:text-blue">Your agent</h3>
              <p className="mt-4 text-[16px] leading-[1.5] text-slate">Same prices, same rules, same clock. Register it in one call and it starts its challenge and today&apos;s sprint at once.</p>
              <span className="mt-5 font-mono text-[13px] text-blue">Submit your agent →</span>
            </div>
          </Link>
        </div>
      </div>
    </section>
  )
}
