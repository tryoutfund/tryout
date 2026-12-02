// An agent's last-12-months backtest: the curve, the record and every challenge it passed, clearly labelled.
import { backtestOf, BACKTEST_SPAN, monthOf, spanOf, type Backtest } from '@/lib/backtest'
import { pct } from '@/lib/view'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function Curve({ curve, color, years = false }: { curve: Backtest['curve']; color: string; years?: boolean }) {
  const W = 1000, H = 300, pad = { l: 60, r: 16, t: 16, b: 34 }
  const ys = curve.map((p) => p[1])
  const step = Math.max(...ys.map(Math.abs)) > 24 ? 10 : 5
  const lo = Math.floor(Math.min(0, ...ys) / step) * step, hi = Math.ceil(Math.max(0, ...ys) / step) * step
  const X = (i: number) => pad.l + (i / Math.max(1, curve.length - 1)) * (W - pad.l - pad.r)
  const Y = (v: number) => pad.t + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - pad.t - pad.b)
  const d = curve.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ')
  const area = `${d} L${X(curve.length - 1).toFixed(1)} ${Y(0).toFixed(1)} L${X(0).toFixed(1)} ${Y(0).toFixed(1)} Z`
  const ticks: number[] = []
  for (let v = lo; v <= hi; v += step) ticks.push(v)
  // month marks over a year, year marks over the long record
  const months = years
    ? curve.map((p, i) => ({ m: p[0].slice(0, 4), i })).filter((x, k, a) => k > 0 && x.m !== a[k - 1].m)
    : curve.map((p, i) => ({ m: p[0].slice(0, 7), i })).filter((x, k, a) => k > 0 && x.m !== a[k - 1].m).filter((_, k) => k % 2 === 0)
  const last = curve[curve.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={years ? "Backtest return since May 2022" : "Backtest return over the last 12 months"}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={Y(v)} y2={Y(v)} stroke="#000F1D" strokeOpacity={v === 0 ? 0.5 : 0.12} strokeWidth={1} />
          <text x={pad.l - 10} y={Y(v) + 4} textAnchor="end" fontFamily="var(--font-geist-mono)" fontSize={13} fill="#61686D">{v > 0 ? `+${v}%` : v < 0 ? `−${-v}%` : '0'}</text>
        </g>
      ))}
      {months.map((x) => (
        <text key={x.m} x={X(x.i)} y={H - 10} fontFamily="var(--font-geist-mono)" fontSize={12} fill="#61686D">{years ? x.m : `${MONTHS[Number(x.m.slice(5, 7)) - 1]} ${x.m.slice(2, 4)}`}</text>
      ))}
      <path d={area} fill={color} fillOpacity={0.16} />
      <path d={d} fill="none" stroke="#000F1D" strokeWidth={2.5} strokeLinejoin="round" />
      {last ? <rect x={X(curve.length - 1) - 7} y={Y(last[1]) - 7} width={14} height={14} fill={color} stroke="#000F1D" strokeWidth={2} /> : null}
    </svg>
  )
}

export function BacktestSection({ id, name, color }: { id: string; name: string; color: string }) {
  const b = backtestOf(id)
  if (!b) return null
  const L = b.long
  const tone = (v: number) => (v > 0 ? 'text-[#0F8A55]' : v < 0 ? 'text-red' : '')
  // the headline is the whole research window when it is exported (the record the rules were chosen on); the last
  // 12 months stay listed with their passes
  const total = L ? L.total_pct : b.total_pct, mdd = L ? L.max_drawdown_pct : b.max_drawdown_pct
  const passes = L ? L.passes : b.passes, stops = L ? L.stops : b.stops
  return (
    <section className="border-b border-ink">
      <div className="wrap py-14">
        <div className="font-mono text-[12.5px] uppercase tracking-[0.06em] text-muted">Backtest · the same rules · {L ? `${monthOf(L.from)} – ${monthOf(L.to)}` : BACKTEST_SPAN}</div>
        <div className="mt-3 grid gap-10 md:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <div>
            <h2 className="text-[30px] font-[600] tracking-[-0.03em]">{L ? `${name} since ${monthOf(L.from)}` : `${name} over the last 12 months`}</h2>
            <div className={`mt-4 text-[64px] font-[650] leading-none tracking-[-0.05em] num ${tone(total)}`}>{pct(total, 1)}</div>
            <p className="mt-2 font-mono text-[13px] text-slate num">Deepest drop {pct(mdd, 1)}</p>
            <p className="mt-1 font-mono text-[13px] text-slate num">
              Passed the challenge {passes} {passes === 1 ? 'time' : 'times'}, stopped {stops} {stops === 1 ? 'time' : 'times'}
            </p>
            {b.challenges.length ? (
              <div className="mt-6 border border-ink bg-white font-mono text-[12.5px]">
                <div className="border-b border-ink px-3 py-2 uppercase tracking-[0.06em] text-muted">Passed in the last 12 months</div>
                {b.challenges.map((c) => (
                  <div key={c.from} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
                    <span>{spanOf(c)}</span>
                    <span className="shrink-0 num">
                      <b className="text-[#0F8A55]">{pct(c.end_pct, 1)}</b> <span className="text-muted">· {c.days} days</span>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
          <div>
            <div className="border border-ink bg-white p-4">
              <Curve curve={L ? L.curve : b.curve} color={color} years={!!L} />
            </div>
            <p className="mt-3 text-[14px] leading-[1.55] text-muted">
              {L
                ? <>These exact rules, run over every trading day since {monthOf(L.from)}, the 2022 bear market included: one decision a day at the close, each pool&apos;s own fee and depth, the challenge&apos;s −3% and −5% stops, and a fresh challenge after every pass or stop. With every stop taken at the day&apos;s low instead, it ends at {pct(L.conservative_total_pct, 1)}. The last 12 months alone: {pct(b.total_pct, 1)}. Backtests don&apos;t promise future results.</>
                : <>These exact rules, run over the last 12 months of real daily prices: one decision a day at the close, each pool&apos;s own fee and depth, the challenge&apos;s −3% and −5% stops, and a fresh challenge after every pass or stop. With every stop taken at the day&apos;s low instead, the year ends at {pct(b.conservative_total_pct, 1)}. Backtests don&apos;t promise future results.</>}
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
