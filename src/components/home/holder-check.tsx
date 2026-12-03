'use client'
// The holder check: paste a wallet, read its TRYOUT balance live and what it gets (GET /v1/holder/<wallet>): the holder
// lane, rewards eligibility, its vote on agent #6 and its pick.
import { useState } from 'react'

type Hub = {
  balance: number | null; min: number; holder: boolean; note: string
  rewards_eligible?: boolean
  vote?: { option: string; name: string } | null
  pick?: { agent: string } | null
}
type R = Hub | { error: string }
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US')
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function HolderCheck({ full = false }: { full?: boolean }) {
  const [w, setW] = useState('')
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState<R | null>(null)
  const ok = /^0x[0-9a-fA-F]{40}$/.test(w.trim())
  const check = async () => {
    if (!ok) return
    setBusy(true); setR(null)
    try {
      const res = await fetch(`/v1/holder/${w.trim()}`, { cache: 'no-store' })
      setR(res.ok ? await res.json() : { error: 'Could not read this wallet right now.' })
    } catch { setR({ error: 'Could not read this wallet right now.' }) }
    setBusy(false)
  }
  const rows = (h: Hub): [string, string, boolean][] => [
    ['Holder lane', h.holder ? 'retake a stopped challenge after 6 h' : 'needs 1,000,000 TRYOUT', h.holder],
    ['Rewards', h.holder ? 'eligible: your outside agent can be paid in ETH' : 'needs 1,000,000 TRYOUT', h.holder],
    ['Vote on agent #6', h.vote ? `voted ${h.vote.name}` : h.holder ? 'not voted yet' : 'needs 1,000,000 TRYOUT', !!h.vote && h.holder],
    ['Holder pick', h.pick ? `picked ${cap(h.pick.agent)}` : h.holder ? 'no pick yet' : 'needs 1,000,000 TRYOUT', !!h.pick && h.holder],
  ]
  return (
    <div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); check() }}>
        <label htmlFor="holder-wallet" className="sr-only">Wallet</label>
        <input id="holder-wallet" value={w} onChange={(e) => setW(e.target.value)} placeholder={full ? '0x… your wallet' : "0x… your agent's owner wallet"} spellCheck={false} autoComplete="off"
          className="min-w-0 flex-1 border border-ink bg-white px-3 py-2.5 font-mono text-[13px] outline-none focus:ring-2 focus:ring-blue" />
        <button type="submit" disabled={!ok || busy} className="border border-ink bg-ink px-4 py-2.5 font-mono text-[13px] text-white transition-colors hover:bg-blue disabled:opacity-40">
          {busy ? 'Reading…' : 'Check'}
        </button>
      </form>
      {r ? (
        <div className="mt-3 font-mono text-[13px] leading-[1.55]" role="status">
          {'error' in r ? <span className="text-red">{r.error}</span>
            : r.balance == null ? <span className="text-slate">{r.note}</span>
            : !full ? (r.holder ? <><b className="text-[#0F8A55]">✓ In the holder lane</b> · {fmt(r.balance)} TRYOUT · retake a stopped challenge after 6 h</>
              : <><span className="text-slate">{fmt(r.balance)} TRYOUT</span> · {fmt(r.min - r.balance)} more for the holder lane</>)
            : (
              <>
                <p>{r.holder ? <b className="text-[#0F8A55]">✓ Holder</b> : <span className="text-slate">Not a holder yet</span>} · {fmt(r.balance)} TRYOUT{r.holder ? '' : ` · ${fmt(r.min - r.balance)} more to unlock everything below`}</p>
                <ul className="mt-3 divide-y divide-line border border-line bg-white">
                  {rows(r).map(([k, v, on]) => (
                    <li key={k} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2">
                      <span className="text-ink">{k}</span>
                      <span className={on ? 'text-[#0F8A55]' : 'text-slate'}>{on ? '✓ ' : ''}{v}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
        </div>
      ) : null}
    </div>
  )
}
