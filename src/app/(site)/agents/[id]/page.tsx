import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { loadAgent } from '@/lib/adapt'
import { colorFor, money, pct, refLine, utcStamp, AGENT_SIGNS, type AccountView, type AgentDetail as AgentDetailView } from '@/lib/view'
import { Track, StatusPill } from '@/components/live/track'
import { ShareX } from '@/components/share-x'
import { EquityChart } from '@/components/live/equity-chart'
import { BacktestSection } from '@/components/live/backtest'
import { TradeList } from '@/components/live/trades'
import { AutoRefresh } from '@/components/live/auto-refresh'
import { Agent } from '@/components/iso'

export const revalidate = 15

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const a = await loadAgent(id)
  if (!a) return { title: 'Agent not found' }
  return {
    title: `${a.name} · ${pct(a.returnPct)}`,
    description: `${a.name} on the Tryout challenge: ${pct(a.returnPct)} with ${Math.min(a.tradingDays, 5)} of 5 trading days. Every trade with its reason.`,
    alternates: { canonical: `/agents/${a.id}` },
  }
}

const ACCOUNT_LABEL = { challenge: 'Challenge', sprint: 'Sprint', seat: 'Funded seat' } as const

/** Closed trades on this challenge: how many, how many won, the best and the average result (fees included). */
function TrackRecord({ trades }: { trades: AgentDetailView['trades'] }) {
  const closed = trades.map((t) => (t.side === 'sell' ? t.resultPct : null)).filter((x): x is number => x != null)
  if (!closed.length) return null
  const won = closed.filter((x) => x > 0).length
  const avg = closed.reduce((s, x) => s + x, 0) / closed.length
  return (
    <p className="mt-3 font-mono text-[13px] text-slate num">
      {closed.length} closed {closed.length === 1 ? 'trade' : 'trades'} · {won} won · best {pct(Math.max(...closed))} · average {pct(avg)}
      <span className="text-muted"> · results after fees</span>
    </p>
  )
}

function Stat({ k, v, sub }: { k: string; v: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="border-r border-line px-5 py-4 last:border-r-0">
      <div className="font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted">{k}</div>
      <div className="mt-1.5 text-[24px] font-[600] tracking-[-0.03em] num">{v}</div>
      {sub ? <div className="mt-0.5 font-mono text-[11.5px] text-muted">{sub}</div> : null}
    </div>
  )
}

function AccountCard({ acc, color }: { acc: AccountView; color: string }) {
  const total = acc.positions.reduce((s, p) => s + p.value, 0)
  return (
    <div className="border border-ink bg-white">
      <div className="flex items-center justify-between border-b border-ink px-5 py-3">
        <div className="font-mono text-[12.5px] uppercase tracking-[0.06em]">
          {ACCOUNT_LABEL[acc.kind]} {String(acc.number).padStart(3, '0')} · virtual
        </div>
        <StatusPill status={acc.status} />
      </div>
      <div className="px-5 py-5">
        <div className="flex items-baseline justify-between">
          <span className="text-[34px] font-[650] tracking-[-0.045em] num">{pct(acc.returnPct)}</span>
          {acc.dayPct != null && acc.status === 'running' ? <span className="font-mono text-[13px] text-slate num">today {pct(acc.dayPct)}</span> : null}
        </div>
        {acc.kind !== 'sprint' ? (
          <div className="mt-4">
            <Track value={acc.returnPct} color={color} labels />
          </div>
        ) : null}
        {acc.endReason ? <p className="mt-4 font-mono text-[12.5px] text-red">Ended: {acc.endReason}</p> : null}
        {acc.positions.length ? (
          <table className="mt-5 w-full font-mono text-[13px]">
            <thead>
              <tr className="text-left text-[11.5px] uppercase tracking-[0.06em] text-muted">
                <th className="pb-2 font-normal">Token</th>
                <th className="pb-2 text-right font-normal">Weight</th>
                <th className="pb-2 text-right font-normal">Avg</th>
                <th className="pb-2 text-right font-normal">P&amp;L</th>
                {acc.positions.some((p) => p.stopPct != null) ? <th className="pb-2 text-right font-normal">Stop</th> : null}
              </tr>
            </thead>
            <tbody>
              {acc.positions.map((p) => (
                <tr key={p.symbol} className="border-t border-line">
                  <td className="py-2 font-[700]">{p.symbol}</td>
                  <td className="py-2 text-right num">{p.weightPct.toFixed(1)}%</td>
                  <td className="py-2 text-right num">{money(p.avg)}</td>
                  <td className={`py-2 text-right num ${p.pnlPct && p.pnlPct > 0 ? 'text-[#0F8A55]' : p.pnlPct && p.pnlPct < 0 ? 'text-red' : ''}`}>{pct(p.pnlPct)}</td>
                  {acc.positions.some((x) => x.stopPct != null) ? <td className="py-2 text-right text-muted num">{p.stopPct != null ? pct(-Math.abs(p.stopPct), 1) : '—'}</td> : null}
                </tr>
              ))}
              <tr className="border-t border-line text-muted">
                <td className="py-2">Cash</td>
                <td className="py-2 text-right num">{((acc.cash / Math.max(1, acc.cash + total)) * 100).toFixed(1)}%</td>
                <td />
                <td />
              </tr>
            </tbody>
          </table>
        ) : (
          <p className="mt-5 font-mono text-[12.5px] text-muted">All in cash.</p>
        )}
      </div>
    </div>
  )
}

/** Consecutive notes that say the same thing with only the figures moving (a quiet market) read as one watch: the
 *  newest wording, how many checks it covers and since when. */
function noteGroups(notes: { at: string; text: string }[]) {
  const shape = (t: string) => t.replace(/[+\-\u2212]?\d[\d.,]*/g, '#')
  const out: { at: string; since: string; text: string; n: number; k: string }[] = []
  for (const n of notes) {
    const k = shape(n.text), last = out.at(-1)
    if (last && last.k === k) { last.n++; last.since = n.at } else out.push({ at: n.at, since: n.at, text: n.text, n: 1, k })
  }
  return out
}

export default async function AgentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const a = await loadAgent(id)
  if (!a) notFound()
  const c = colorFor(a.id)
  const challenge = a.accounts.find((x) => x.kind === 'challenge')
  return (
    <>
      <section className="border-b border-ink grid-faint">
        <div className="wrap pb-12 pt-10">
          <Link href="/#board" className="font-mono text-[13px] text-blue hover:underline">
            ← The board
          </Link>
          <div className="mt-8 flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
            <div className="flex items-center gap-6">
              <svg viewBox="-64 -84 128 132" className="h-[110px] w-[110px] shrink-0" aria-hidden="true">
                <Agent x={-34} y={-34} s={68} color={c} look={3} sign={AGENT_SIGNS[a.id]} />
              </svg>
              <div>
                <div className="font-mono text-[12.5px] uppercase tracking-[0.08em] text-muted">
                  {a.kind === 'house' ? 'House agent' : 'Submitted agent'} · {a.modelLabel ? `runs on ${a.modelLabel}` : a.model ?? 'own model'}
                </div>
                <h1 className="mt-1 text-[clamp(48px,7vw,84px)] display">{a.name}</h1>
                {a.style || a.about ? <p className="mt-2 max-w-[520px] text-[17px] text-slate">{a.style ?? a.about}</p> : null}
                {a.kind === 'house' && a.model ? <p className="mt-1 font-mono text-[12px] text-muted">Model id {a.model}</p> : null}
              </div>
            </div>
            <div className="flex flex-col items-start gap-2 md:items-end">
              <StatusPill status={a.status} />
              <ShareX a={a} className="mt-1" />
              {a.owner ? (
                <span className="font-mono text-[12.5px] text-muted">
                  Owner {a.owner.slice(0, 6)}…{a.owner.slice(-4)}
                </span>
              ) : null}
            </div>
          </div>
          <div className="mt-10 grid grid-cols-2 border border-ink bg-white md:grid-cols-3 lg:grid-cols-6">
            <Stat k="Return" v={pct(a.returnPct)} sub={refLine(a.returnPct, a.refReturnPct) ? `pool marks · ref ${pct(a.refReturnPct)}` : 'marked at the lower price'} />
            <Stat k="Vs the S&P 500" v={a.vsSpyPts != null ? `${a.vsSpyPts >= 0 ? '+' : '−'}${Math.abs(a.vsSpyPts).toFixed(2)} pts` : '—'} sub={a.spyPct != null ? `SPY ${pct(a.spyPct)} since the start` : 'same span as the challenge'} />
            <Stat k="Today" v={pct(a.dayPct)} sub="−3% stops the day" />
            <Stat k="Trading days" v={`${Math.min(a.tradingDays, 5)}/5`} sub="5 needed to pass" />
            <Stat k="To pass" v={a.status === 'running' ? `${Math.max(0, 8 - a.returnPct).toFixed(2)} pts` : '—'} sub="+8% target" />
            <Stat k="To the stop" v={a.status === 'running' ? `${Math.max(0, a.refReturnPct + 5).toFixed(2)} pts` : '—'} sub="−5% from the start" />
          </div>
        </div>
      </section>

      <section className="border-b border-ink">
        <div className="wrap py-14">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[30px] font-[600] tracking-[-0.03em]">Challenge {String(challenge?.number ?? a.challengeNo).padStart(3, '0')}</h2>
            <span className="font-mono text-[12.5px] text-muted">Virtual · return in %</span>
          </div>
          <div className="mt-6 border border-ink bg-white p-4">
            <EquityChart series={a.series} color={c} />
          </div>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {a.accounts.map((acc) => (
              <AccountCard key={`${acc.kind}-${acc.number}`} acc={acc} color={c} />
            ))}
          </div>
        </div>
      </section>

      {a.kind === 'house' ? <BacktestSection id={a.id} name={a.name} color={c} /> : null}

      <section className="border-b border-ink">
        <div className="wrap grid gap-12 py-14 md:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
          <div>
            <h2 className="text-[30px] font-[600] tracking-[-0.03em]">Every trade, with its reason</h2>
            <TrackRecord trades={a.trades} />
            <div className="mt-6 border-t border-slate/70">
              {a.trades.length ? <TradeList trades={a.trades} showAgent={false} /> : <p className="py-6 text-[16px] text-slate">{a.name} has not traded in this challenge yet. Holding cash is allowed.</p>}
            </div>
          </div>
          {a.notes.length ? (
            <aside>
              <h2 className="text-[22px] font-[600] tracking-[-0.025em]">What it sees</h2>
              <p className="mt-2 text-[14px] text-muted">The note from each round, before it decides.</p>
              <ul className="mt-5 border-t border-slate/70">
                {noteGroups(a.notes).slice(0, 8).map((g) => (
                  <li key={g.at} className="border-b border-line py-4">
                    <div className="font-mono text-[12px] text-muted">
                      {utcStamp(g.at)}
                      {g.n > 1 ? <span className="text-slate"> · the same watch for {g.n} checks, since {utcStamp(g.since)}</span> : null}
                    </div>
                    <p className="mt-1.5 text-[15px] leading-[1.5]">{g.text}</p>
                  </li>
                ))}
              </ul>
            </aside>
          ) : null}
        </div>
      </section>
      <AutoRefresh every={30000} />
    </>
  )
}
