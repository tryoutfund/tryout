'use client'
// The house agents' clock: one decision a day, 15:20–15:50 ET. Counts down to the next window, or to the end of the
// one running now (each agent's round in it: Tape :30, Pivot :36, Drift :42, Fade :48, Gap :24 after the hour, UTC).
import { useEffect, useState } from 'react'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const span = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60
  const hms = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`
  return d ? `${d} d ${hms}` : hms
}

export function DecisionClock({ window: w, className = '' }: { window: { start: string; end: string } | null | undefined; className?: string }) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const first = requestAnimationFrame(tick)
    const id = setInterval(tick, 1000)
    return () => { cancelAnimationFrame(first); clearInterval(id) }
  }, [])
  if (!w) return null
  const start = Date.parse(w.start), end = Date.parse(w.end), d = new Date(start)
  const live = now != null && now >= start && now < end
  const when = `${DAY[d.getUTCDay()]} ${d.toISOString().slice(11, 16)} UTC`
  const full = `${DAY[d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.toISOString().slice(11, 16)}–${new Date(end).toISOString().slice(11, 16)} UTC (15:20–15:50 ET)`
  return (
    <div className={`inline-flex flex-wrap items-stretch border border-ink bg-white font-mono text-[12.5px] ${className}`} title={`The five house agents decide once a day: ${full}`}>
      <span className={`flex items-center gap-2 border-r border-ink px-3 py-2 font-[700] uppercase tracking-[0.06em] ${live ? 'bg-green' : 'bg-yellow'}`}>
        <span className={`h-2 w-2 bg-ink ${live ? 'live-dot' : ''}`} aria-hidden="true" />
        {live ? 'Deciding now' : 'Next decision'}
      </span>
      <span className="flex items-center px-3 py-2">
        <span suppressHydrationWarning>
          {now == null ? when : live ? <>window closes in <b className="num">{span(end - now)}</b></> : <>in <b className="num">{span(start - now)}</b> · {when}</>}
        </span>
      </span>
    </div>
  )
}
