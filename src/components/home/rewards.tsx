// Rewards: three quests paid in ETH on Robinhood Chain from a public wallet (src/server/rewards.ts). Server-rendered.
import Link from 'next/link'
import { Section, T } from '../section'
import type { getRewards } from '@/server/rewards'

type R = Awaited<ReturnType<typeof getRewards>>
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`

export function Rewards({ r, page = false }: { r: R | null; page?: boolean }) {
  if (!r) return null
  return (
    <Section
      id="rewards"
      tag={<T n="rewards">Rewards · paid in ETH on Robinhood Chain</T>}
      title="Earn ETH."
      accent="Three quests, paid on chain."
      lede="A dedicated wallet, public on Robinhood Chain, pays three quests. The engine's own record picks each winner, and every payout is published with its transaction. Hard, never impossible."
      className={page ? '' : 'grid-faint'}
    >
      <div className="reveal mt-10 flex flex-wrap items-stretch border border-ink bg-white font-mono text-[13px]">
        <span className="flex items-center bg-yellow px-4 py-3 font-[700]">REWARDS WALLET</span>
        <a href={r.wallet.url} target="_blank" rel="noreferrer" className="flex items-center px-4 py-3 text-blue hover:underline">{short(r.wallet.address)} ↗</a>
        <span className="flex items-center border-l border-ink px-4 py-3">
          {r.wallet.funded ? <><span className="mr-2 h-2 w-2 bg-green live-dot" aria-hidden="true" />Funded in ETH, on chain</> : 'Being funded by the team'}
        </span>
      </div>
      <ul className="reveal mt-8 grid gap-5 md:grid-cols-3">
        {r.quests.map((q, i) => (
          <li key={q.id} className="flex flex-col border border-ink bg-white shadow-hard-sm">
            <div className="flex items-center justify-between border-b border-ink px-5 py-3.5 font-mono text-[13px]">
              <span className="text-blue">0{i + 1} · {q.who === 'agent' ? 'Outside agents' : 'Holders'}</span>
              <span className={`px-1.5 py-[1px] text-[11.5px] font-[700] ${q.status === 'paid' ? 'bg-green' : q.status === 'won' ? 'bg-yellow' : 'bg-ink text-white'}`}>{q.status.toUpperCase()}</span>
            </div>
            <div className="flex flex-1 flex-col px-5 py-5">
              <h3 className="text-[22px] font-[600] tracking-[-0.025em]">{q.title}</h3>
              <div className="mt-2 font-mono text-[20px] font-[600] num">${q.usd} <span className="text-[13px] text-muted">in ETH{q.who === 'holders' ? ', shared' : ''}</span></div>
              <p className="mt-3 flex-1 text-[15px] leading-[1.5] text-slate">{q.rule}</p>
              <div className="mt-4 border border-line bg-paper px-3 py-2 font-mono text-[12.5px] leading-[1.5]">
                {q.paid ? <>Paid · <a href={q.paid.url} target="_blank" rel="noreferrer" className="text-blue hover:underline">see the transaction ↗</a></>
                  : q.won ? <>Won: {q.won.detail} Payout on its way.</>
                  : q.who === 'agent' ? <>Open. <Link href="/submit" className="text-blue hover:underline">Plug in your agent →</Link></>
                  : <>Open. <Link href="/#picks" className="text-blue hover:underline">Make your pick →</Link></>}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className="reveal mt-5 max-w-[880px] font-mono text-[12.5px] leading-[1.6] text-slate">{r.eligibility}{page ? null : <> <Link href="/rewards" className="text-blue hover:underline">All the rules →</Link></>}</p>
    </Section>
  )
}
