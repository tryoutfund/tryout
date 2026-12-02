'use client'
// The replay cards: each house agent's passed challenges from the last-12-months backtest, played back day by day
// (the real daily path, eased between closes; nothing added). All cards play together when the section comes into
// view; the arrows pick another pass of the same agent, "Replay" plays them again. Nothing advances on its own.
import { useEffect, useRef, useState } from 'react'

export type ReplayPass = { span: string; days: number; end: number; path: number[] }
export type ReplayItem = { id: string; name: string; color: string; sign: string; passes: ReplayPass[] }

const DUR = 6500
const INK = '#000F1D'
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2) * 0.35 + t * 0.65
const fmt = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`

function Chart({ path, p, color }: { path: number[]; p: number; color: string }) {
  const W = 280, H = 150, L = 6, R = 6, T = 10, B = 10
  const n = path.length
  const lo = Math.min(-5.6, ...path), hi = Math.max(9.4, ...path) + 0.6
  const X = (i: number) => L + (i / Math.max(1, n - 1)) * (W - L - R)
  const Y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B)
  const i = Math.floor(p), f = p - i
  const head = i >= n - 1 ? path[n - 1] : path[i] + (path[i + 1] - path[i]) * f
  const pts: [number, number][] = path.slice(0, i + 1).map((v, k) => [X(k), Y(v)])
  if (i < n - 1) pts.push([X(p), Y(head)])
  const d = pts.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  const last = pts[pts.length - 1]
  const area = `${d} L${last[0].toFixed(1)} ${Y(0).toFixed(1)} L${X(0).toFixed(1)} ${Y(0).toFixed(1)} Z`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" aria-hidden="true">
      <line x1={0} x2={W} y1={Y(8)} y2={Y(8)} stroke="#1F6FEB" strokeWidth={1.5} strokeDasharray="5 4" />
      <text x={4} y={Y(8) - 5} textAnchor="start" fontFamily="var(--font-geist-mono)" fontSize={11} fontWeight={700} fill="#1F6FEB">+8% PASS</text>
      <line x1={0} x2={W} y1={Y(0)} y2={Y(0)} stroke={INK} strokeOpacity={0.3} strokeWidth={1} />
      <line x1={0} x2={W} y1={Y(-5)} y2={Y(-5)} stroke="#C2362F" strokeWidth={1.5} strokeDasharray="5 4" />
      <text x={4} y={Y(-5) + 13} textAnchor="start" fontFamily="var(--font-geist-mono)" fontSize={11} fontWeight={700} fill="#C2362F">−5% STOP</text>
      {pts.length > 1 ? <path d={area} fill={color} fillOpacity={0.45} /> : null}
      {pts.length > 1 ? <path d={d} fill="none" stroke={INK} strokeWidth={2.4} strokeLinejoin="round" /> : null}
      <rect x={last[0] - 6} y={last[1] - 6} width={12} height={12} fill={color} stroke={INK} strokeWidth={2} />
    </svg>
  )
}

function Card({ item, run }: { item: ReplayItem; run: number }) {
  const [k, setK] = useState(0)
  const [t, setT] = useState(1) // server render and no-JS: the finished pass
  const pass = item.passes[k]
  useEffect(() => {
    if (!run) {
      // hide the result until the section is on screen, then play it
      const id = requestAnimationFrame(() => setT(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 0))
      return () => cancelAnimationFrame(id)
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const id = requestAnimationFrame(() => setT(1))
      return () => cancelAnimationFrame(id)
    }
    let raf = 0
    const t0 = performance.now()
    const step = (now: number) => {
      const x = Math.min(1, (now - t0) / DUR)
      setT(x)
      if (x < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [run, k])
  const n = pass.path.length
  const p = ease(t) * (n - 1)
  const i = Math.floor(p)
  const v = i >= n - 1 ? pass.path[n - 1] : pass.path[i] + (pass.path[i + 1] - pass.path[i]) * (p - i)
  const done = t >= 1
  const day = Math.min(pass.days, Math.ceil(p))
  const pick = (dk: number) => setK((x) => (x + dk + item.passes.length) % item.passes.length)
  return (
    <div className="flex flex-col border border-ink bg-white">
      <div className="flex items-center justify-between gap-2 border-b border-ink px-3 py-3 sm:px-4" style={{ background: item.color }}>
        <span className="flex items-center gap-2 text-[17px] font-[600] tracking-[-0.02em]">
          <span className="font-mono text-[14px]" aria-hidden="true">{item.sign}</span>
          {item.name}
        </span>
        {item.passes.length > 1 ? (
          <span className="flex items-center font-mono text-[11.5px]">
            <button type="button" onClick={() => pick(-1)} className="px-1.5 text-[15px] leading-none hover:text-blue" aria-label={`Previous pass of ${item.name}`}>‹</button>
            <span className="num">{k + 1}/{item.passes.length}</span>
            <button type="button" onClick={() => pick(1)} className="px-1.5 text-[15px] leading-none hover:text-blue" aria-label={`Next pass of ${item.name}`}>›</button>
          </span>
        ) : null}
      </div>
      <div className="px-3 pt-4 sm:px-4">
        <div className={`text-[30px] font-[650] leading-none tracking-[-0.045em] num sm:text-[34px] ${done ? 'text-[#0F8A55]' : v < 0 ? 'text-red' : 'text-ink'}`}>{fmt(v)}</div>
        <div className="mt-1.5 font-mono text-[11.5px] text-muted">{pass.span}</div>
      </div>
      <div className="px-2 pb-1 pt-2">
        <Chart path={pass.path} p={p} color={item.color} />
      </div>
      <div className="mt-auto flex items-center gap-2 whitespace-nowrap border-t border-line px-3 py-2.5 font-mono text-[11.5px] sm:px-4">
        {done ? (
          <>
            <span className="bg-ink px-1.5 py-[1px] text-[10.5px] font-[700] tracking-[0.06em] text-white">PASSED</span>
            <span className="text-ink">in {pass.days} days</span>
          </>
        ) : (
          <span className="text-muted">
            Day <span className="num text-ink">{day}</span> of {pass.days}
          </span>
        )}
      </div>
    </div>
  )
}

export function ReplayCards({ items }: { items: ReplayItem[] }) {
  const ref = useRef<HTMLDivElement>(null)
  const [run, setRun] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!('IntersectionObserver' in window)) {
      const id = requestAnimationFrame(() => setRun(1))
      return () => cancelAnimationFrame(id)
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setRun((r) => r || 1)
          io.disconnect()
        }
      },
      { threshold: 0.3 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div ref={ref}>
      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-5">
        {items.map((it) => (
          <Card key={it.id} item={it} run={run} />
        ))}
      </div>
      <div className="mt-5 flex justify-end">
        <button type="button" onClick={() => setRun((r) => r + 1)} className="inline-flex items-center gap-2 border border-ink bg-white px-4 py-2 font-mono text-[12.5px] uppercase tracking-[0.06em] hover:bg-ink hover:text-white">
          <span aria-hidden="true">↻</span> Replay
        </button>
      </div>
    </div>
  )
}
