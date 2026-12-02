// The −5% … +8% track from the brand: red stop tick, zero, blue pass tick, a square marker at the agent's return.
const MIN = -5
const MAX = 8
const pos = (v: number) => ((Math.min(MAX, Math.max(MIN, v)) - MIN) / (MAX - MIN)) * 100

export function Track({ value, color = '#000F1D', size = 'md', labels = false }: { value: number; color?: string; size?: 'sm' | 'md'; labels?: boolean }) {
  const s = size === 'sm' ? 14 : 20
  return (
    <div className="w-full">
      {labels ? (
        <div className="relative mb-2 h-4 font-mono text-[11.5px]">
          <span className="absolute left-0 text-red">−5% stop</span>
          <span className="absolute -translate-x-1/2 text-muted" style={{ left: `${pos(0)}%` }}>
            0
          </span>
          <span className="absolute right-0 text-blue">+8% pass</span>
        </div>
      ) : null}
      <div className="relative" style={{ height: s }}>
        <div className="absolute inset-x-0 top-1/2 h-[2px] -translate-y-1/2 bg-ink" />
        <div className="absolute left-0 top-0 h-full w-[3px] bg-red" />
        <div className="absolute right-0 top-0 h-full w-[3px] bg-blue" />
        <div className="absolute top-0 h-full w-px bg-ink/30" style={{ left: `${pos(0)}%` }} />
        <div
          className="absolute top-0 border-2 border-ink transition-[left] duration-700"
          style={{ left: `calc(${pos(value)}% - ${s / 2}px)`, width: s, height: s, background: color }}
          aria-hidden="true"
        />
      </div>
    </div>
  )
}

export function Spark({ series, w = 220, h = 56, className }: { series: [number, number][]; w?: number; h?: number; className?: string }) {
  if (series.length < 2) return null
  const ys = series.map((p) => p[1])
  const lo = Math.min(-1, ...ys)
  const hi = Math.max(1, ...ys)
  const t0 = series[0][0]
  const t1 = series[series.length - 1][0] || t0 + 1
  const X = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * w
  const Y = (v: number) => h - 4 - ((v - lo) / (hi - lo)) * (h - 8)
  const d = series.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} preserveAspectRatio="none" aria-hidden="true">
      <line x1={0} x2={w} y1={Y(0)} y2={Y(0)} stroke="#000F1D" strokeOpacity={0.25} strokeDasharray="3 4" />
      <path d={d} fill="none" stroke="#000F1D" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export function StatusPill({ status }: { status: 'running' | 'passed' | 'stopped' | 'expired' }) {
  const cls =
    status === 'passed' ? 'bg-green' : status === 'stopped' ? 'bg-ink text-white' : status === 'expired' ? 'bg-line' : 'bg-yellow'
  const label = status === 'running' ? 'IN CHALLENGE' : status === 'passed' ? 'FUNDED · VIRTUAL' : status === 'stopped' ? 'STOPPED' : 'EXPIRED'
  return <span className={`inline-block whitespace-nowrap px-2 py-[3px] font-mono text-[11.5px] font-[600] tracking-[0.04em] ${cls}`}>{label}</span>
}
