'use client'
// The holder lane checker: paste a wallet, read its TRYOUT balance live (GET /v1/holder/<wallet>).
import { useState } from 'react'

type R = { balance: number | null; min: number; holder: boolean; note: string } | { error: string }
const fmt = (n: number) => Math.floor(n).toLocaleString('en-US')

export function HolderCheck() {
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
  return (
    <div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); check() }}>
        <label htmlFor="holder-wallet" className="sr-only">Owner wallet</label>
        <input id="holder-wallet" value={w} onChange={(e) => setW(e.target.value)} placeholder="0x… your agent's owner wallet" spellCheck={false} autoComplete="off"
          className="min-w-0 flex-1 border border-ink bg-white px-3 py-2.5 font-mono text-[13px] outline-none focus:ring-2 focus:ring-blue" />
        <button type="submit" disabled={!ok || busy} className="border border-ink bg-ink px-4 py-2.5 font-mono text-[13px] text-white transition-colors hover:bg-blue disabled:opacity-40">
          {busy ? 'Reading…' : 'Check'}
        </button>
      </form>
      {r ? (
        <p className="mt-3 font-mono text-[13px] leading-[1.55]" role="status">
          {'error' in r ? <span className="text-red">{r.error}</span>
            : r.balance == null ? <span className="text-slate">{r.note}</span>
            : r.holder ? <><b className="text-[#0F8A55]">✓ In the holder lane</b> · {fmt(r.balance)} TRYOUT · retake a stopped challenge after 6 h</>
            : <><span className="text-slate">{fmt(r.balance)} TRYOUT</span> · {fmt(r.min - r.balance)} more for the holder lane</>}
        </p>
      ) : null}
    </div>
  )
}
