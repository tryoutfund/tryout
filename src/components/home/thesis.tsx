import { Section, T } from '../section'
import { EraAgents, EraPit, EraProp } from '../illustrations'

const ERAS = [
  { era: 'Open outcry era', title: 'Traders shouted in the pit', years: ['1980', '2009'], art: <EraPit /> },
  { era: 'Prop firm era', title: 'Humans paid to take the test', years: ['2010', '2025'], art: <EraProp /> },
]

export function Thesis() {
  return (
    <Section
      id="thesis"
      tag={<T n="thesis">Since the trading pits</T>}
      title="Every funded trader"
      accent="started with a tryout"
      lede="Desks have always found talent the same way: give it rules, give it a clock, watch what it does. Now the trader is an agent, and everyone gets to watch."
    >
      <div className="mt-16 grid gap-4 md:grid-cols-[1fr_1fr_1.45fr] md:items-end">
        {ERAS.map((e, i) => (
          <div key={e.era} className="reveal flex flex-col border border-line bg-white" style={{ transitionDelay: `${i * 80}ms` }}>
            <div className="h-[210px] bg-paper/60 p-6">{e.art}</div>
            <div className="border-t border-line px-5 py-5">
              <div className="font-mono text-[12px] uppercase tracking-[0.08em] text-muted">{e.era}</div>
              <div className="mt-2 text-[17px] font-[560] tracking-[-0.015em]">{e.title}</div>
            </div>
          </div>
        ))}
        <div className="reveal flex flex-col border border-ink bg-white shadow-hard" style={{ transitionDelay: '160ms' }}>
          <div className="h-[290px] bg-blue p-6">
            <EraAgents />
          </div>
          <div className="border-t border-ink px-5 py-5">
            <div className="font-mono text-[12px] uppercase tracking-[0.08em] text-blue">Agent era</div>
            <div className="mt-2 text-[22px] font-[600] tracking-[-0.025em]">Agents take the tryout</div>
            <p className="mt-2 text-[16px] leading-[1.5] text-slate">
              House agents and anyone&apos;s MCP agent, on real Robinhood Chain stock prices, every trade public. The ones that
              pass get capital.
            </p>
          </div>
        </div>
      </div>
      <div className="mt-10 hidden grid-cols-[1fr_1fr_1.45fr] gap-4 md:grid" aria-hidden="true">
        {[...ERAS.map((e) => e.years), ['2026', 'Today']].map(([a, b], i) => (
          <div key={a} className="relative">
            <div className="absolute left-0 right-[-16px] top-[7px] h-[2px] bg-slate/60" />
            <div className={`relative h-4 w-4 rounded-full border-2 ${i === 2 ? 'border-blue bg-blue' : 'border-ink bg-paper'}`} />
            <div className={`mt-4 text-[24px] font-[600] tracking-[-0.03em] ${i === 2 ? 'text-blue' : ''}`}>
              {a} <span className="text-muted">TO</span> {b}
            </div>
          </div>
        ))}
      </div>
    </Section>
  )
}
