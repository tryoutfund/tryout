'use client'
// "Live checks": every house agent reads the market in its own slot of each 30-minute window (Tape :00/:30, Pivot
// :06/:36, Drift :12/:42, Fade :18/:48, Gap :24/:54 UTC) and writes what it sees, whether it trades or holds. New checks
// slide in when the board refreshes; the countdown says which agent checks next.
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import type { CheckView } from '@/lib/view'
import { colorFor } from '@/lib/view'
import { reopenLabel, type Closed } from '@/lib/view'

const SLOTS: [string, string, number][] = [['tape', 'Tape', 0], ['pivot', 'Pivot', 6], ['drift', 'Drift', 12], ['fade', 'Fade', 18], ['gap', 'Gap', 24]]

function nextCheck(now: number) {
  let best: { name: string; id: string; at: number } | null = null
  for (const [id, name, off] of SLOTS) {
    const d = new Date(now)
    const m = d.getUTCMinutes() % 30
    const base = now - (m * 60 + d.getUTCSeconds()) * 1000 - d.getUTCMilliseconds()
    let at = base + off * 60_000 + 13_000 // rounds run ~13 s into their minute
    if (at <= now) at += 30 * 60_000
    if (!best || at < best.at) best = { id, name, at }
  }
  return best!
}
const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const ago = (iso: string, now: number) => {
  const m = Math.floor((now - Date.parse(iso)) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ago`
}

export function NextCheck({ closed = null }: { closed?: Closed }) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = requestAnimationFrame(tick)
    const id = setInterval(tick, 1000)
    return () => {
      cancelAnimationFrame(first)
      clearInterval(id)
    }
  }, [])
  if (closed) return (
    <span className="inline-flex items-start gap-2 border border-ink bg-white px-3 py-2 font-mono text-[13px]">
      <span className="mt-[5px] h-2.5 w-2.5 shrink-0 border border-ink bg-yellow" aria-hidden="true" />
      <span>US market closed{closed.holiday ? ` for ${closed.holiday}` : ''}{closed.reopensAt ? <>: checks resume <b>{reopenLabel(closed.reopensAt)}</b></> : null}</span>
    </span>
  )
  if (now == null) return <span className="font-mono text-[13px] text-muted">Next check …</span>
  const n = nextCheck(now)
  return (
    <span className="inline-flex items-center gap-2 border border-ink bg-white px-3 py-2 font-mono text-[13px]">
      <span className="h-2.5 w-2.5 border border-ink live-dot" style={{ background: colorFor(n.id) }} aria-hidden="true" />
      Next check: <b>{n.name}</b> in <b className="num">{mmss(n.at - now)}</b>
    </span>
  )
}

export function ChecksFeed({ checks }: { checks: CheckView[] }) {
  const seen = useRef<Set<number> | null>(null)
  const [now, setNow] = useState<number | null>(null)
  const fresh = new Set<number>()
  if (seen.current) for (const c of checks) if (!seen.current.has(c.id)) fresh.add(c.id)
  useEffect(() => {
    seen.current = new Set(checks.map((c) => c.id))
  }, [checks])
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = requestAnimationFrame(tick)
    const id = setInterval(tick, 30_000)
    return () => {
      cancelAnimationFrame(first)
      clearInterval(id)
    }
  }, [])
  return (
    <ul>
      {checks.map((c) => (
        <li key={c.id} className={`border-b border-line py-4 last:border-b-0 ${fresh.has(c.id) ? 'check-in' : ''}`}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[12.5px]">
            <span className="text-muted num" suppressHydrationWarning>
              {new Date(c.at).toISOString().slice(11, 16)} UTC{now != null ? ` · ${ago(c.at, now)}` : ''}
            </span>
            <Link href={`/agents/${c.agentId}`} className="inline-flex items-center gap-1.5 font-[600] text-ink hover:text-blue">
              <span className="h-2.5 w-2.5 border border-ink" style={{ background: colorFor(c.agentId) }} aria-hidden="true" />
              {c.agentName}
            </Link>
            <span className={`px-1.5 py-[1px] font-[700] ${c.traded ? 'bg-green' : 'border border-line text-muted'}`}>{c.traded ? 'TRADED' : 'HELD'}</span>
            {c.by === 'model' && c.modelLabel ? <span className="text-muted">checked by {c.modelLabel}</span> : c.by === 'rules' ? <span className="text-muted">rule set</span> : null}
          </div>
          <p className="mt-1.5 text-[15.5px] leading-[1.5] text-ink">{c.note.replace(/^Held:\s*(.)/, (_, ch: string) => ch.toUpperCase())}</p>
        </li>
      ))}
    </ul>
  )
}
