'use client'
// "Inside one decision": one real house round replayed step by step from the engine's own record (src/server/read.ts
// getDecisionTrace): the read, the rule set's proposal, the model's call, the referee, the orders posted with their
// reasons, the fills at the next tick. The steps appear one after another the first time the terminal scrolls into
// view (all at once with reduced motion), then stay.
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { money, type Trace } from '@/lib/view'


const hms = (iso: string) => iso.slice(11, 19)
const pctTxt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
const TAG: Record<string, [string, string]> = {
  engine: ['ENGINE', 'bg-sky text-ink'],
  rules: ['RULES', 'bg-green text-ink'],
  model: ['MODEL', 'bg-lilac text-ink'],
  referee: ['REFEREE', 'bg-yellow text-ink'],
  orders: ['ORDERS', 'bg-white text-ink'],
  fill: ['FILL', 'bg-green text-ink'],
}

function Step({ on, time, tag, proof, title, children }: { on: boolean; time: string; tag: keyof typeof TAG; proof: string; title: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className={`grid gap-x-5 gap-y-2 border-b border-white/10 px-5 py-5 transition-[opacity,transform] duration-500 last:border-b-0 md:grid-cols-[86px_112px_minmax(0,1fr)] md:px-6 ${on ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'}`}>
      <span className="font-mono text-[12.5px] text-white/55 num">{time}</span>
      <span><span className={`inline-block px-1.5 py-[2px] font-mono text-[11.5px] font-[700] tracking-[0.04em] ${TAG[tag][1]}`}>{TAG[tag][0]}</span></span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-[16px] leading-[1.45] text-white">{title}</p>
          <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-white/45">{proof}</span>
        </div>
        {children ? <div className="mt-2.5 space-y-1.5 font-mono text-[12.5px] leading-[1.55] text-white/75">{children}</div> : null}
      </div>
    </li>
  )
}

export function DecisionReplay({ t }: { t: Trace }) {
  const box = useRef<HTMLOListElement>(null)
  const [shown, setShown] = useState(0)
  const total = 6
  useEffect(() => {
    const el = box.current
    if (!el) return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setShown(total); return }
    let timer: ReturnType<typeof setInterval> | null = null
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting) || timer) return
      setShown(1)
      timer = setInterval(() => setShown((n) => { if (n >= total) { clearInterval(timer!); return n } return n + 1 }), 420)
      io.disconnect()
    }, { threshold: 0.25 })
    io.observe(el)
    return () => { io.disconnect(); if (timer) clearInterval(timer) }
  }, [])
  const roundAt = hms(t.at), posted = t.orders[0]?.postedAt, filled = t.fills[0]?.filledAt
  const n = t.proposed.length
  const all = t.model.passed.length || t.model.resized.length
  return (
    <div className="border border-ink bg-ink text-white shadow-[10px_10px_0_var(--color-blue)]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 px-5 py-3.5 font-mono text-[12.5px] md:px-6">
        <span className="flex items-center gap-2.5">
          <span className="flex gap-1.5" aria-hidden="true"><i className="block h-2.5 w-2.5 rounded-full bg-white/25" /><i className="block h-2.5 w-2.5 rounded-full bg-white/25" /><i className="block h-2.5 w-2.5 rounded-full bg-white/25" /></span>
          <span className="ml-1 text-white/70">tryout · {t.agentName.toLowerCase()} · one round</span>
        </span>
        <span className="flex items-center gap-2 text-white/70"><span className="h-2 w-2 bg-yellow" aria-hidden="true" />recorded {t.at.slice(0, 10)} · {roundAt} UTC</span>
      </div>
      <ol ref={box}>
        <Step on={shown >= 1} time={roundAt} tag="engine" proof="on chain" title="Reads every stock token: its main pool on Robinhood Chain, checked against Chainlink." />
        <Step on={shown >= 2} time={roundAt} tag="rules" proof="the rule set" title={<>{t.agentName}&apos;s rule set proposes {n} {n === 1 ? 'trade' : 'trades'}.</>}>
          {t.proposed.map((p) => (
            <p key={p.symbol + p.side}><b className="text-white">{p.side.toUpperCase()} {p.symbol} {pctTxt(p.sizePct)}%</b> · {p.reason}</p>
          ))}
        </Step>
        <Step on={shown >= 3} time={posted ? hms(posted) : roundAt} tag="model" proof="the model's call" title={<>{t.modelLabel ?? 'The model'} reviews them{t.latencyMs ? ` in ${(t.latencyMs / 1000).toFixed(1)} s` : ''}{t.tokensIn ? `, ${t.tokensIn.toLocaleString('en-US')} tokens read` : ''}.</>}>
          {t.model.sent.length ? <p>Sent back: <b className="text-white">{t.model.sent.join(', ')}</b></p> : null}
          {t.model.passed.length ? <p>Passed on: <b className="text-yellow">{t.model.passed.join(', ')}</b></p> : null}
          {t.model.resized.length ? <p>Resized: <b className="text-yellow">{t.model.resized.join(', ')}</b></p> : null}
        </Step>
        <Step on={shown >= 4} time={posted ? hms(posted) : roundAt} tag="referee" proof="the engine" title={all ? <>The rules decide every trade: all {n} go out at the rule set&apos;s size. The model only writes the reasons.</> : <>The rules decide every trade; the model wrote the reasons.</>} />
        <Step on={shown >= 5} time={posted ? hms(posted) : roundAt} tag="orders" proof="public" title={<>{t.orders.length} {t.orders.length === 1 ? 'order' : 'orders'} posted, each with its reason, before any fill.</>} />
        <Step on={shown >= 6} time={filled ? hms(filled) : ''} tag="fill" proof="on the record" title="Filled at the engine's next tick, at the worse of the pool and the reference, plus the 0.30% fee and the price impact.">
          {t.fills.map((f) => (
            <p key={f.symbol + f.side}>
              <b className="text-white">{f.side.toUpperCase()} {f.symbol} @ {money(f.price)}</b>
              {f.pool != null ? ` · pool ${money(f.pool)}` : ''}{f.ref != null ? ` · reference ${money(f.ref)}` : ''}
            </p>
          ))}
        </Step>
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/15 px-5 py-3.5 font-mono text-[12.5px] md:px-6">
        <span className="text-white/60">Every round is recorded like this one. Nothing on this page is a mock-up.</span>
        <Link href={`/agents/${t.agentId}`} className="text-yellow hover:underline">{t.agentName}&apos;s page →</Link>
      </div>
    </div>
  )
}
