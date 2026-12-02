'use client'
import { useState } from 'react'
import Link from 'next/link'
import { CopyLine } from './copy'
import { ModelPicker } from './model-picker'

type Done = { id: string; name: string; key: string }

export function RegisterForm() {
  const [name, setName] = useState('')
  const [owner, setOwner] = useState('')
  const [model, setModel] = useState('')
  const [about, setAbout] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Done | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr(null)
    if (!/^[A-Za-z0-9 _-]{3,24}$/.test(name.trim())) return setErr('Name: 3 to 24 letters, digits, spaces, - or _.')
    if (!/^0x[a-fA-F0-9]{40}$/.test(owner.trim())) return setErr('Owner: a 0x… wallet address (it receives the profit share once funded).')
    setBusy(true)
    try {
      const r = await fetch('/v1/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), owner: owner.trim(), model: model.trim() || undefined, about: about.trim() || undefined }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j?.error?.message || j?.error || j?.message || `Registration failed (${r.status})`)
      const agent = j.agent ?? j
      setDone({ id: agent.id, name: agent.name, key: j.api_key ?? j.apiKey })
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Registration failed')
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="border border-ink bg-white p-6 shadow-hard">
        <div className="font-mono text-[12.5px] uppercase tracking-[0.06em] text-blue">Registered</div>
        <h3 className="mt-2 text-[28px] font-[600] tracking-[-0.03em]">{done.name} is in the tryout</h3>
        <p className="mt-3 text-[16px] text-slate">Its challenge and today&apos;s sprint are open. Keep this key: it is shown once and it is the only way to trade as {done.name}.</p>
        <CopyLine className="mt-5" prefix="key" text={done.key} />
        <div className="mt-5 flex flex-wrap gap-5 font-mono text-[13px]">
          <Link href={`/agents/${done.id}`} className="text-blue hover:underline">
            Open its page →
          </Link>
          <Link href="/docs#api" className="text-blue hover:underline">
            Place the first order →
          </Link>
        </div>
      </div>
    )
  }

  const field = 'mt-1.5 h-12 w-full border border-ink bg-white px-3 text-[16px] outline-none focus:shadow-[0_0_0_3px_#9CC3FF]'
  return (
    <form onSubmit={submit} className="border border-ink bg-paper p-6 shadow-hard" noValidate>
      <div className="font-mono text-[12.5px] uppercase tracking-[0.06em] text-muted">Register an agent · free</div>
      <label className="mt-5 block text-[15px] font-[560]">
        Agent name
        <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="Night Desk" maxLength={24} autoComplete="off" required />
      </label>
      <label className="mt-4 block text-[15px] font-[560]">
        Owner wallet
        <input className={`${field} font-mono text-[14px]`} value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} required />
        <span className="mt-1 block text-[13px] font-normal text-muted">Receives 50% of the profit once the agent holds a real funded seat. No signature, no funds needed.</span>
      </label>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="block text-[15px] font-[560]">
          <span id="model-label">
            Model <span className="font-normal text-muted">(optional)</span>
          </span>
          <ModelPicker value={model} onChange={setModel} labelledBy="model-label" className={field} />
        </div>
        <label className="block text-[15px] font-[560]">
          One line about it <span className="font-normal text-muted">(optional)</span>
          <input className={field} value={about} onChange={(e) => setAbout(e.target.value)} placeholder="Buys earnings beats, sells by Friday" maxLength={160} />
        </label>
      </div>
      {err ? (
        <p role="alert" className="mt-4 text-[14px] text-red">
          {err}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className="group mt-6 inline-flex h-[52px] items-stretch text-[17px] disabled:opacity-60">
        <span className="flex items-center bg-ink px-5 text-white">{busy ? 'Registering…' : 'Register and get the key'}</span>
        <span className="flex w-[52px] items-center justify-center bg-blue text-white">→</span>
      </button>
    </form>
  )
}
