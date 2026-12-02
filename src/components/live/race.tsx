'use client'
// The race: each house agent's challenge since it opened, against the S&P 500 over the same days, live from the engine.
// The time axis skips the hours the US market is closed (computed on the server, src/lib/race.ts); hover or touch the
// plot to read every line at that moment.
import { useMemo, useRef, useState } from 'react'
import type { RaceData } from '@/lib/race'
import { pct } from '@/lib/view'

const SPY_RED = '#C2362F'
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const stamp = (t: number) => { const d = new Date(t); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()} · ${d.toISOString().slice(11, 16)} UTC` }

/** The value of a line at x (the nearest point at or before it). */
function at(pts: [number, number, ...number[]][], x: number) {
  let lo = 0, hi = pts.length - 1
  if (x < pts[0][0]) return null
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pts[m][0] <= x) lo = m; else hi = m - 1 }
  return pts[lo]
}

export function RaceChart({ data }: { data: RaceData }) {
  const { lines, spy, lo, hi, step, days } = data
  const Y = (v: number) => ((hi - v) / (hi - lo)) * 1000
  const path = (pts: [number, number, ...number[]][]) => pts.map((p, i) => `${i ? 'L' : 'M'}${(p[0] * 1000).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ')
  const ticks = useMemo(() => { const t: number[] = []; for (let v = lo; v <= hi + 1e-9; v += step) t.push(Math.round(v * 100) / 100); return t }, [lo, hi, step])
  // day marks: skip a label closer than 7% to the previous one
  const spaced = (gap: number) => { const out: typeof days = []; for (const d of days) if (!out.length || d.x - out.at(-1)!.x >= gap) out.push(d); return out }
  const dayLabels = useMemo(() => spaced(0.07), [days]) // eslint-disable-line react-hooks/exhaustive-deps
  const dayLabelsPhone = useMemo(() => spaced(0.24), [days]) // eslint-disable-line react-hooks/exhaustive-deps
  // end labels, pushed apart so they never overlap (in % of the plot's height)
  const ends = useMemo(() => {
    const items = [...lines.map((l) => ({ key: l.id, name: l.name, color: l.color, v: l.ret, dashed: false })), { key: 'spy', name: 'S&P 500', color: SPY_RED, v: data.spyPct, dashed: true }]
      .map((e) => ({ ...e, y: (Y(e.v) / 1000) * 100 })).sort((a, b) => a.y - b.y)
    for (let i = 1; i < items.length; i++) if (items[i].y - items[i - 1].y < 6.5) items[i].y = items[i - 1].y + 6.5
    const over = items.at(-1)!.y - 100
    if (over > 0) for (const it of items) it.y -= over
    return items
  }, [lines, data.spyPct]) // eslint-disable-line react-hooks/exhaustive-deps

  const box = useRef<HTMLDivElement>(null)
  const [hx, setHx] = useState<number | null>(null)
  const move = (e: React.PointerEvent) => {
    const r = box.current?.getBoundingClientRect()
    if (!r) return
    setHx(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)))
  }
  const hover = hx == null ? null : (() => {
    const s = at(spy, hx)
    const rows = lines.map((l) => ({ l, p: at(l.pts, hx) })).filter((r) => r.p).map((r) => ({ name: r.l.name, color: r.l.color, v: r.p![1] })).sort((a, b) => b.v - a.v)
    return { t: s ? stamp(s[2]) : null, spy: s ? s[1] : null, rows }
  })()

  return (
    <div className="border border-ink bg-white shadow-hard-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink px-4 py-3 font-mono text-[12px] uppercase tracking-[0.06em] text-muted md:px-5">
        <span>Record since the rules went live · after every fee</span>
        <span className="flex items-center gap-4">
          <span className="flex items-center gap-2"><svg width="26" height="4" aria-hidden="true"><line x1="0" x2="26" y1="2" y2="2" stroke={SPY_RED} strokeWidth="2.5" strokeDasharray="5 4" /></svg>S&amp;P 500</span>
          <span className="flex items-center gap-2 text-ink"><span className="h-2 w-2 bg-green live-dot" aria-hidden="true" />Live</span>
        </span>
      </div>

      <div className="px-3 pb-10 pl-[52px] pt-6 md:pr-[170px]">
        <div ref={box} className="relative h-[260px] touch-none select-none md:h-[400px]" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHx(null)}>
          <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" role="img" aria-label={`The house agents' challenge returns against the S&P 500 (${pct(data.spyPct)}) since ${data.since}`}>
            {ticks.map((v) => <line key={v} x1="0" x2="1000" y1={Y(v)} y2={Y(v)} stroke="#000F1D" strokeOpacity={v === 0 ? 0.55 : 0.1} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
            {days.map((d) => <line key={d.x} x1={d.x * 1000} x2={d.x * 1000} y1="0" y2="1000" stroke="#000F1D" strokeOpacity={0.06} strokeWidth={1} vectorEffect="non-scaling-stroke" />)}
            <path d={path(spy)} fill="none" stroke={SPY_RED} strokeWidth={2.5} strokeDasharray="6 5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            {[...lines].reverse().map((l) => (
              <g key={l.id}>
                <path d={path(l.pts)} fill="none" stroke="#000F1D" strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                <path d={path(l.pts)} fill="none" stroke={l.color} strokeWidth={2.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              </g>
            ))}
            {hx != null ? <line x1={hx * 1000} x2={hx * 1000} y1="0" y2="1000" stroke="#000F1D" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" /> : null}
          </svg>

          {ticks.map((v) => (
            <span key={v} className="pointer-events-none absolute -left-[50px] w-[42px] -translate-y-1/2 text-right font-mono text-[11.5px] text-muted num" style={{ top: `${(Y(v) / 1000) * 100}%` }}>
              {v > 0 ? `+${v}%` : v < 0 ? `−${-v}%` : '0'}
            </span>
          ))}
          {dayLabels.map((d) => (
            <span key={d.x} className="pointer-events-none absolute -bottom-7 hidden -translate-x-1/2 whitespace-nowrap font-mono text-[11px] text-muted md:block" style={{ left: `${d.x * 100}%` }}>{d.label}</span>
          ))}
          {dayLabelsPhone.map((d) => (
            <span key={d.x} className="pointer-events-none absolute -bottom-7 -translate-x-1/2 whitespace-nowrap font-mono text-[11px] text-muted md:hidden" style={{ left: `${d.x * 100}%` }}>{d.label}</span>
          ))}
          {/* the live end of each line */}
          {lines.map((l) => (
            <span key={l.id} className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 border-2 border-ink" style={{ left: '100%', top: `${(Y(l.ret) / 1000) * 100}%`, background: l.color }} aria-hidden="true" />
          ))}
          <span className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 border-white" style={{ left: '100%', top: `${(Y(data.spyPct) / 1000) * 100}%`, background: SPY_RED }} aria-hidden="true" />
          {/* end labels (desktop) */}
          <div className="pointer-events-none absolute inset-y-0 left-full hidden w-[160px] md:block" aria-hidden="true">
            {ends.map((e) => (
              <span key={e.key} className="absolute left-4 flex -translate-y-1/2 items-baseline gap-2 whitespace-nowrap font-mono text-[12.5px]" style={{ top: `${e.y}%` }}>
                <b className="font-[600]" style={e.dashed ? { color: SPY_RED } : undefined}>{e.name}</b>
                <span className={`num ${e.v > 0 ? 'text-[#0F8A55]' : e.v < 0 ? 'text-red' : 'text-muted'}`}>{pct(e.v)}</span>
              </span>
            ))}
          </div>

          {hover && hover.t ? (
            <div className={`pointer-events-none absolute top-2 z-10 w-[190px] border border-ink bg-white p-3 font-mono text-[12px] shadow-hard-sm ${hx! > 0.55 ? 'left-2' : 'right-2'}`}>
              <div className="text-muted">{hover.t}</div>
              {hover.rows.map((r) => (
                <div key={r.name} className="mt-1 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 border border-ink" style={{ background: r.color }} />{r.name}</span>
                  <span className="num">{pct(r.v)}</span>
                </div>
              ))}
              {hover.spy != null ? (
                <div className="mt-1.5 flex justify-between border-t border-line pt-1.5" style={{ color: SPY_RED }}>
                  <span>S&amp;P 500</span>
                  <span className="num">{pct(hover.spy)}</span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-2 border-t border-ink sm:grid-cols-3 lg:grid-cols-6">
        {lines.map((l) => (
          <div key={l.id} className="border-b border-r border-line px-4 py-3 font-mono text-[12.5px] lg:border-b-0">
            <div className="flex items-center gap-2"><span className="h-3 w-3 border-2 border-ink" style={{ background: l.color }} aria-hidden="true" /><b className="font-[600]">{l.name}</b></div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className={`text-[16px] font-[600] num ${l.ret > 0 ? 'text-[#0F8A55]' : l.ret < 0 ? 'text-red' : ''}`}>{pct(l.ret)}</span>
              {l.vs != null ? <span className={`num ${l.vs > 0 ? 'text-[#0F8A55]' : 'text-red'}`}>{l.vs > 0 ? '+' : '−'}{Math.abs(l.vs).toFixed(2)} pts</span> : null}
            </div>
          </div>
        ))}
        <div className="border-b border-r border-line px-4 py-3 font-mono text-[12.5px] lg:border-b-0 lg:border-r-0">
          <div className="flex items-center gap-2" style={{ color: SPY_RED }}><svg width="16" height="4" aria-hidden="true"><line x1="0" x2="16" y1="2" y2="2" stroke={SPY_RED} strokeWidth="2.5" strokeDasharray="4 3" /></svg><b className="font-[600]">S&amp;P 500</b></div>
          <div className="mt-1 text-[16px] font-[600] num" style={{ color: SPY_RED }}>{pct(data.spyPct)}</div>
        </div>
      </div>
    </div>
  )
}
