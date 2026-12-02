'use client'
// The engine's pulse: how long ago the last tick read the pools, and roughly when the next one runs (every minute).
import { useEffect, useState } from 'react'

const age = (s: number) => (s < 120 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`)

import { reopenLabel, type Closed } from '@/lib/view'

export function Heartbeat({ at, label = 'Engine live', className = '', closed = null }: { at: string | null; label?: string; className?: string; closed?: Closed }) {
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
  const s = now != null && at ? Math.max(0, Math.round((now - Date.parse(at)) / 1000)) : null
  const fresh = s != null && s < 150
  const next = now != null ? 60 - Math.floor((now / 1000) % 60) : null
  if (closed) return (
    <span className={`inline-flex items-center gap-2 num ${className}`}>
      <span className="h-2 w-2 shrink-0 bg-yellow border border-ink" aria-hidden="true" />
      <span>
        {label} · US market closed{closed.holiday ? ` for ${closed.holiday}` : ''}{closed.reopensAt ? ` · quotes resume ${reopenLabel(closed.reopensAt)}` : ''}
      </span>
    </span>
  )
  return (
    <span className={`inline-flex items-center gap-2 num ${className}`}>
      <span className={`h-2 w-2 shrink-0 ${fresh || s == null ? 'bg-green live-dot' : 'bg-muted'}`} aria-hidden="true" />
      <span suppressHydrationWarning>
        {label}
        {s != null ? ` · last tick ${age(s)}` : ''}
        {fresh && next != null ? ` · next in ~${next} s` : ''}
      </span>
    </span>
  )
}
