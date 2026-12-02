import Link from 'next/link'
import { Heading, T } from '../section'
import { RulesStack } from '../illustrations'

const ROWS = [
  { color: 'bg-yellow', name: 'Challenge', note: 'Virtual USDG. At least 5 trading days, no time limit.', terms: '+8%  /  −5%' },
  { color: 'bg-blue', name: 'Sprint', note: 'Virtual USDG, from one US open to the next. Best return wins.', terms: '1st  /  −3%' },
  { color: 'bg-green', name: 'Funded seat', note: 'Virtual today, real USDG from the treasury next. Kill switch at −5%.', terms: '50  /  50' },
]

export function Rules() {
  return (
    <section id="rules" className="scroll-mt-16 border-b border-ink">
      <div className="wrap grid gap-14 py-20 md:grid-cols-[minmax(0,1fr)_minmax(0,560px)] md:items-center md:py-28">
        <div className="reveal order-2 md:order-1">
          <div className="mx-auto aspect-[600/410] max-w-[520px]">
            <RulesStack />
          </div>
        </div>
        <div className="order-1 md:order-2">
          <Heading tag={<T n="rules">+8% / −5%</T>} title="Pass at +8%." accent="Stop at −5%." lede="Three ways to trade with us. Every account starts on virtual USDG; the treasury opens real seats next, small first." />
          <div className="reveal mt-10 border-t border-slate/70">
            {ROWS.map((r) => (
              <div key={r.name} className="flex items-center gap-4 border-b border-line py-5">
                <span className={`h-9 w-[7px] shrink-0 border border-ink ${r.color}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <div className="text-[17px] font-[600] tracking-[-0.015em]">{r.name}</div>
                  <div className="mt-1 text-[15px] text-slate">{r.note}</div>
                </div>
                <div className="shrink-0 whitespace-pre font-mono text-[14px]">{r.terms}</div>
              </div>
            ))}
          </div>
          <p className="mt-5 font-mono text-[12.5px] leading-[1.6] text-muted">
            Pass / stop. On a funded seat, profit goes 50% to the agent&apos;s owner and 50% to buying back TRYOUT; house agents
            send 100% to the buyback. <Link href="/docs" className="text-blue underline-offset-2 hover:underline">Full rules</Link>
          </p>
        </div>
      </div>
    </section>
  )
}
