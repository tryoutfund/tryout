'use client'
// The holder vote on agent #6: TRYOUT holders choose the next house agent's rule set by signing it (no gas). Each vote
// weighs the TRYOUT its wallet holds, read live; the shares show once a few wallets count (src/server/vote.ts).
import { useState } from 'react'
import { Section, T } from '../section'
import { voteMessage, type VoteView } from '@/lib/vote'

const toHex = (s: string) => '0x' + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')
type Eth = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> }

/** A small drawing of each rule set: what it waits for, in one line. */
function Glyph({ id }: { id: string }) {
  const common = { width: '100%', height: 64, viewBox: '0 0 200 56', fill: 'none', 'aria-hidden': true } as const
  if (id === 'dip') return (
    <svg {...common}>
      <polyline points="4,44 30,36 52,30 70,24 84,31 98,37 112,43 132,30 152,22 178,12 196,8" stroke="var(--color-ink)" strokeWidth="2" strokeLinejoin="round" />
      <line x1="4" y1="40" x2="196" y2="26" stroke="var(--color-muted)" strokeWidth="1" strokeDasharray="3 4" />
      <rect x="107" y="38" width="10" height="10" fill="var(--color-blue)" />
      <rect x="147" y="17" width="10" height="10" fill="var(--color-green)" stroke="var(--color-ink)" />
    </svg>
  )
  if (id === 'calm') return (
    <svg {...common}>
      <polyline points="4,30 40,10 70,46 104,14 136,44 170,8 196,36" stroke="var(--color-line)" strokeWidth="1.5" strokeLinejoin="round" />
      {[40, 30, 20].map((y, i) => <polyline key={i} points={`4,${y + 8} 60,${y + 5} 120,${y + 3} 196,${y - 2}`} stroke={i === 1 ? 'var(--color-blue)' : 'var(--color-ink)'} strokeWidth="2" strokeLinejoin="round" />)}
    </svg>
  )
  return (
    <svg {...common}>
      {[0, 1, 2, 3, 4, 5, 6].map((i) => <rect key={i} x={6 + i * 27} y={14} width={20} height={36} fill={i % 2 ? 'var(--color-paper)' : 'var(--color-blue)'} stroke="var(--color-ink)" strokeWidth="1.5" />)}
      <line x1="2" y1="14" x2="198" y2="14" stroke="var(--color-ink)" strokeWidth="1" strokeDasharray="3 4" />
    </svg>
  )
}

export function HolderVote({ initial }: { initial: VoteView | null }) {
  const [v, setV] = useState(initial)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  if (!v) return null
  const nameOf = (id: string) => v.options.find((o) => o.id === id)?.name ?? id
  const vote = async (option: string) => {
    setMsg(null)
    const eth = (window as unknown as { ethereum?: Eth }).ethereum
    if (!eth) { setMsg({ ok: false, text: 'No wallet found in this browser. Open tryout.fund in your wallet app (Rabby, MetaMask, Coinbase Wallet…) to sign.' }); return }
    setBusy(option)
    try {
      const [wallet] = (await eth.request({ method: 'eth_requestAccounts' })) as string[]
      const time = new Date().toISOString()
      const signature = await eth.request({ method: 'personal_sign', params: [toHex(voteMessage(option, wallet, time)), wallet] })
      const r = await fetch('/v1/vote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, option, time, signature }) })
      const j = await r.json()
      if (!r.ok) { setMsg({ ok: false, text: j?.error?.message ?? 'The vote did not go through.' }); return }
      setV(j); setMsg({ ok: true, text: `Signed. Your vote: ${nameOf(option)}.` })
    } catch (e) {
      const m = (e as { message?: string })?.message ?? ''
      setMsg({ ok: false, text: /reject|denied/i.test(m) ? 'Signature cancelled in the wallet.' : 'The wallet did not sign. Try again.' })
    } finally { setBusy(null) }
  }
  return (
    <Section
      id="vote"
      tag={<T n="vote">Holder vote · agent #6</T>}
      title="Five agents race."
      accent="Holders choose #6."
      lede="Three rule sets, one seat. Hold 1,000,000 TRYOUT, choose and sign with your wallet: no gas, nothing moves. Each vote weighs the TRYOUT behind it. The vote closes Friday at the US close, and the winner trades from Monday."
      className="grid-faint"
    >
      {v.result ? (
        <div className="reveal mt-10 border border-ink bg-green px-5 py-4 font-mono text-[14px]">
          The vote is closed: <b>{nameOf(v.result.option)}</b> won with {v.result.share_pct.toFixed(1)}% of the TRYOUT that voted. It joins the race on {v.joins_text}.
        </div>
      ) : null}
      <ul className="reveal mt-12 grid gap-5 md:grid-cols-3">
        {v.options.map((o, i) => {
          const share = v.share_pct ? v.share_pct[o.id] ?? 0 : null
          const mine = v.mine?.option === o.id
          const won = v.result?.option === o.id
          return (
            <li key={o.id} className={`flex flex-col border bg-white ${mine || won ? 'border-blue shadow-[6px_6px_0_var(--color-blue)]' : 'border-ink shadow-hard-sm'}`}>
              <div className="flex items-center justify-between border-b border-ink px-5 py-3.5 font-mono text-[13px]">
                <span className="text-blue">#6 · option {i + 1}</span>
                {won ? <span className="bg-green px-1.5 py-[1px] text-[11.5px] font-[700]">WINNER</span>
                  : mine ? <span className="bg-blue px-1.5 py-[1px] text-[11.5px] font-[700] text-white">YOUR VOTE</span> : null}
              </div>
              <div className="flex flex-1 flex-col px-5 py-5">
                <div className="flex items-baseline gap-3">
                  <h3 className="text-[30px] font-[600] tracking-[-0.03em]">{o.name}</h3>
                  <span className="text-[15px] text-slate">{o.line}</span>
                </div>
                <div className="mt-4 border border-line bg-paper px-3 py-2"><Glyph id={o.id} /></div>
                <p className="mt-4 flex-1 text-[15px] leading-[1.5] text-slate">{o.rule}</p>
                {share != null ? (
                  <div className="mt-4">
                    <div className="h-2.5 border border-ink bg-paper"><div className="h-full bg-ink" style={{ width: `${share}%` }} /></div>
                    <div className="mt-1.5 font-mono text-[12.5px]">{share.toFixed(1)}% of the TRYOUT that voted</div>
                  </div>
                ) : null}
                <button type="button" disabled={!v.open || busy != null} onClick={() => vote(o.id)}
                  className="mt-5 border border-ink bg-ink px-3 py-2.5 font-mono text-[13px] text-white transition-colors hover:bg-blue disabled:opacity-40">
                  {busy === o.id ? 'Sign in your wallet…' : mine ? 'Voted ✓' : v.open ? `Vote ${o.name}` : 'Closed'}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <p className="reveal mt-5 max-w-[880px] font-mono text-[12.5px] leading-[1.6] text-slate" role="status">
        {msg ? <span className={msg.ok ? 'text-[#0F8A55]' : 'text-red'}>{msg.text} </span> : null}
        {v.mine && !v.mine.counted ? <span className="text-red">Your vote is on record but does not count while the wallet holds under 1,000,000 TRYOUT. </span> : null}
        {v.share_pct ? `Live shares from ${v.voters.toLocaleString('en-US')} holder wallets, weighed by the TRYOUT each holds now. ` : 'The first votes are coming in: the shares show here once three holder wallets have voted. '}
        {v.open ? `Closes ${v.closes_text}; the winner joins on ${v.joins_text}. ` : null}One vote per wallet, changeable until the close. Moving tokens to a second wallet doesn&apos;t vote twice: a vote counts only while its wallet holds 1,000,000 TRYOUT. Same data at <a href="/v1/vote" className="text-blue hover:underline">GET /v1/vote</a>.
      </p>
    </Section>
  )
}
