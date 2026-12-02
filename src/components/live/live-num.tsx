'use client'
// A live number: counts up from zero the first time it scrolls into view, then glides to each new value the board
// refresh brings and flashes green or red on the change. The value is always the real one passed in; only the
// transition is animated. Server render and no-JS show the value as is.
import { useEffect, useRef, useState } from 'react'

type Kind = 'pct' | 'pts' | 'price'
const fmt = (v: number, kind: Kind, digits: number) => {
  if (kind === 'price') return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
  const r = Number(v.toFixed(digits))
  const s = `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(digits)}`
  return kind === 'pct' ? `${s}%` : `${s} pts`
}
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function LiveNum({ value, kind = 'pct', digits = 2, count = true, className = '' }: { value: number; kind?: Kind; digits?: number; count?: boolean; className?: string }) {
  const [shown, setShown] = useState(value)
  const [flash, setFlash] = useState<{ n: number; dir: 'up' | 'down' } | null>(null)
  const from = useRef(value)
  const seen = useRef(false)
  const ref = useRef<HTMLSpanElement>(null)
  const raf = useRef(0)

  const glide = (a: number, b: number, ms: number) => {
    cancelAnimationFrame(raf.current)
    const t0 = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms)
      const e = 1 - (1 - t) ** 3
      setShown(a + (b - a) * e)
      if (t < 1) raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
  }

  // first view: count up from zero
  useEffect(() => {
    const el = ref.current
    if (!el || !count || kind === 'price' || reduced() || value === 0) {
      seen.current = true
      return
    }
    const io = new IntersectionObserver(
      (es) => {
        if (!es.some((e) => e.isIntersecting)) return
        io.disconnect()
        seen.current = true
        glide(0, from.current, 1100)
      },
      { threshold: 0.4 },
    )
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // every new value: glide to it and flash the direction
  useEffect(() => {
    const prev = from.current
    from.current = value
    if (prev === value) return
    const id = requestAnimationFrame(() => setFlash((f) => ({ n: (f?.n ?? 0) + 1, dir: value > prev ? 'up' : 'down' })))
    if (!seen.current || reduced()) {
      const id2 = requestAnimationFrame(() => setShown(value))
      return () => { cancelAnimationFrame(id); cancelAnimationFrame(id2) }
    }
    glide(prev, value, 800)
    return () => cancelAnimationFrame(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  return (
    <span ref={ref} className={`num ${className}`}>
      <span key={flash?.n ?? 0} className={flash ? (flash.dir === 'up' ? 'flash-up' : 'flash-down') : undefined}>
        {fmt(shown, kind, digits)}
      </span>
    </span>
  )
}
