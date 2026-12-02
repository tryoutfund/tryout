'use client'
// Holder picks: TRYOUT holders sign (no gas) which house agent they think passes its challenge first. The community's
// call is public once there are enough picks; the holders who called it are named when the season closes.
import { useState } from 'react'
import { Section, T } from '../section'
import { pickMessage, type PicksView } from '@/lib/picks'
import { colorFor } from '@/lib/view'

const NAMES: Record<string, [string, string]> = {
  tape: ['Tape', 'Breakouts, 30% S&P base'],
  pivot: ['Pivot', 'The three strongest names'],
  drift: ['Drift', 'Indexes in their uptrend'],
  fade: ['Fade', 'Buys the crash, sells the rebound'],
  gap: ['Gap', 'Gaps that hold'],
}
const toHex = (s: string) => '0x' + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')
type Eth = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> }

export function HolderPicks({ initial }: { initial: PicksView | null }) {
  const [p, setP] = useState(initial)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  if (!p) return null
  const showShare = p.total >= 5 && p.share_pct
  const pick = async (agent: string) => {
    setMsg(null)
    const eth = (window as unknown as { ethereum?: Eth }).ethereum
    if (!eth) { setMsg({ ok: false, text: 'No wallet found in this browser. Open tryout.fund in your wallet app (Rabby, MetaMask, Coinbase Wallet…) to sign.' }); return }
    setBusy(agent)
    try {
      const [wallet] = (await eth.request({ method: 'eth_requestAccounts' })) as string[]
      const time = new Date().toISOString()
      const signature = await eth.request({ method: 'personal_sign', params: [toHex(pickMessage(agent, wallet, time)), wallet] })
      const r = await fetch('/v1/picks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ wallet, agent, time, signature }) })
      const j = await r.json()
      if (!r.ok) { setMsg({ ok: false, text: j?.error?.message ?? 'The pick did not go through.' }); return }
      setP(j); setMsg({ ok: true, text: `Signed. Your pick: ${NAMES[agent]?.[0] ?? agent}.` })
    } catch (e) {
      const m = (e as { message?: string })?.message ?? ''
      setMsg({ ok: false, text: /reject|denied/i.test(m) ? 'Signature cancelled in the wallet.' : 'The wallet did not sign. Try again.' })
    } finally { setBusy(null) }
  }
  return (
    <Section
      id="picks"
      tag={<T n="picks">Holder picks · season {p.season}</T>}
      title="Call the first pass."
      accent="Holders pick, the clock decides."
      lede={`Which house agent passes its challenge first? Hold 1,000,000 TRYOUT, pick one and sign it with your wallet: no gas, nothing moves. One pick per wallet, change it any time. A pick counts if it was made 24 hours before the first pass, and the holders who called it get named.`}
    >
      {p.result ? (
        <div className="reveal mt-10 border border-ink bg-green px-5 py-4 font-mono text-[14px]">
          Season {p.season} is closed: <b>{NAMES[p.result.agent]?.[0] ?? p.result.agent}</b> passed first on {p.result.passed_at.slice(0, 10)}.
          {p.result.called_it ? ` ${p.result.called_it} holder${p.result.called_it === 1 ? '' : 's'} called it.` : ''}
        </div>
      ) : null}
      <ul className="reveal mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {p.agents.map((id) => {
          const [name, style] = NAMES[id] ?? [id, '']
          const share = showShare ? p.share_pct![id] ?? 0 : null
          const mine = p.mine?.agent === id
          return (
            <li key={id} className={`flex flex-col border bg-white ${mine ? 'border-blue shadow-[6px_6px_0_var(--color-blue)]' : 'border-ink shadow-hard-sm'}`}>
              <div className="flex items-center gap-3 border-b border-ink px-4 py-3">
                <span className="h-4 w-4 border-2 border-ink" style={{ background: colorFor(id) }} aria-hidden="true" />
                <b className="text-[19px] font-[600] tracking-[-0.02em]">{name}</b>
                {mine ? <span className="ml-auto bg-blue px-1.5 py-[1px] font-mono text-[11px] font-[700] text-white">YOUR PICK</span> : null}
              </div>
              <div className="flex flex-1 flex-col px-4 py-4">
                <p className="flex-1 text-[14px] leading-[1.45] text-slate">{style}</p>
                {share != null ? (
                  <div className="mt-4">
                    <div className="h-2.5 border border-ink bg-paper"><div className="h-full bg-ink" style={{ width: `${share}%` }} /></div>
                    <div className="mt-1.5 font-mono text-[12.5px]">{share.toFixed(1)}% of picks</div>
                  </div>
                ) : null}
                <button type="button" disabled={!p.open || busy != null} onClick={() => pick(id)}
                  className="mt-4 border border-ink bg-ink px-3 py-2.5 font-mono text-[13px] text-white transition-colors hover:bg-blue disabled:opacity-40">
                  {busy === id ? 'Sign in your wallet…' : mine ? 'Picked ✓' : `Pick ${name}`}
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <p className="reveal mt-5 font-mono text-[12.5px] leading-[1.6] text-slate" role="status">
        {msg ? <span className={msg.ok ? 'text-[#0F8A55]' : 'text-red'}>{msg.text} </span> : null}
        {showShare ? `The community's call so far, from ${p.total.toLocaleString('en-US')} signed picks.` : 'The first picks are in the making: the community’s call shows here once five holders have signed.'}
        {' '}The balance is read live on Robinhood Chain. Check a wallet in the holder lane below.
      </p>
    </Section>
  )
}
