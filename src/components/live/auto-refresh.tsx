'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

/** Re-renders the server components every `every` ms while the tab is visible. */
export function AutoRefresh({ every = 30000 }: { every?: number }) {
  const router = useRouter()
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh()
    }, every)
    return () => clearInterval(id)
  }, [router, every])
  return null
}

/** "in 3 h 12 min" countdown to an ISO time, ticking every 30 s. */
export function Countdown({ to, prefix = 'in ' }: { to: string; prefix?: string }) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(id)
  }, [])
  if (now == null) return <span suppressHydrationWarning>{prefix}…</span>
  const ms = new Date(to).getTime() - now
  if (ms <= 0) return <span>now</span>
  const m = Math.round(ms / 60000)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  const txt = d >= 1 ? `${d} d ${h % 24} h` : h >= 1 ? `${h} h ${m % 60} min` : `${m} min`
  return (
    <span className="num">
      {prefix}
      {txt}
    </span>
  )
}
