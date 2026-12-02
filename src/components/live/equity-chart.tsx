// Return % over time with the +8% pass and −5% stop lines, in the brand style.
export function EquityChart({ series, color = '#1F6FEB' }: { series: [number, number][]; color?: string }) {
  const W = 1000
  const H = 360
  const pad = { l: 56, r: 16, t: 20, b: 34 }
  const ys = series.map((p) => p[1])
  const lo = Math.min(-5.5, ...ys)
  const hi = Math.max(8.5, ...ys)
  const t0 = series[0]?.[0] ?? Date.now() - 3600e3
  const t1 = series.length > 1 ? series[series.length - 1][0] : t0 + 3600e3
  const X = (t: number) => pad.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - pad.l - pad.r)
  const Y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b)
  const d = series.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ')
  const area = series.length > 1 ? `${d} L${X(t1).toFixed(1)} ${Y(0).toFixed(1)} L${X(t0).toFixed(1)} ${Y(0).toFixed(1)} Z` : ''
  const ticks = [-5, 0, 4, 8]
  const last = series[series.length - 1]
  const fmt = (t: number) => new Date(t).toISOString().slice(5, 16).replace('T', ' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Return over time against the +8% pass line and the −5% stop line">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={Y(v)} y2={Y(v)} stroke={v === 8 ? '#1F6FEB' : v === -5 ? '#C2362F' : '#000F1D'} strokeOpacity={v === 8 || v === -5 ? 1 : 0.15} strokeWidth={v === 8 || v === -5 ? 2 : 1} strokeDasharray={v === 8 || v === -5 ? '8 6' : undefined} />
          <text x={pad.l - 10} y={Y(v) + 4} textAnchor="end" fontFamily="var(--font-geist-mono)" fontSize={13} fill={v === 8 ? '#1F6FEB' : v === -5 ? '#C2362F' : '#61686D'}>
            {v > 0 ? `+${v}%` : v < 0 ? `−${-v}%` : '0'}
          </text>
        </g>
      ))}
      {area ? <path d={area} fill={color} fillOpacity={0.14} /> : null}
      {series.length > 1 ? <path d={d} fill="none" stroke="#000F1D" strokeWidth={2.5} strokeLinejoin="round" /> : null}
      {last ? <rect x={X(last[0]) - 7} y={Y(last[1]) - 7} width={14} height={14} fill={color} stroke="#000F1D" strokeWidth={2} /> : null}
      {series.length > 1 ? (
        <>
          <text x={pad.l} y={H - 8} fontFamily="var(--font-geist-mono)" fontSize={12} fill="#61686D">
            {fmt(t0)} UTC
          </text>
          <text x={W - pad.r} y={H - 8} textAnchor="end" fontFamily="var(--font-geist-mono)" fontSize={12} fill="#61686D">
            {fmt(t1)} UTC
          </text>
        </>
      ) : null}
    </svg>
  )
}
