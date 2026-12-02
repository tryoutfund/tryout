// The engine, hour by hour: every house round and every fill over the last 14 days, one square per UTC hour. Blue gets
// deeper with the rounds written in that hour, a yellow square marks the hours with fills. Days the US market was closed
// (weekends, holidays) stay empty and say so. Server-rendered; the title of each square gives its figures.
import type { ActivityView } from '@/lib/view'
import { isTradingDay } from '@/server/time'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10)

export function ActivityMap({ a }: { a: ActivityView }) {
  const days: string[] = []
  for (let d = a.from; d <= a.to; d = addDay(d, 1)) days.push(d)
  const by = new Map(a.cells.map((c) => [`${c.day}:${c.hour}`, c]))
  const max = Math.max(1, ...a.cells.map((c) => c.checks))
  // a trading day with no round at all: the engine was down that day (said on the row and under the map)
  const down = days.filter((d) => d < a.to && isTradingDay(d) && !a.cells.some((c) => c.day === d && c.checks > 0))
  const fill = (n: number) => (n <= 0 ? null : `color-mix(in srgb, var(--color-blue) ${Math.round(14 + 58 * Math.min(1, n / max))}%, white)`)
  return (
    <div className="border border-ink bg-white shadow-hard-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink px-5 py-3.5 font-mono text-[12.5px]">
        <span className="uppercase tracking-[0.06em] text-muted">The engine, hour by hour · last 14 days · UTC</span>
        <span className="flex flex-wrap items-center gap-4 text-slate">
          <span className="flex items-center gap-1.5"><i className="block h-3 w-3 border border-ink/30" style={{ background: fill(max)! }} aria-hidden="true" />rounds</span>
          <span className="flex items-center gap-1.5"><i className="block h-2 w-2 bg-yellow ring-1 ring-ink" aria-hidden="true" />fills</span>
        </span>
      </div>
      <div className="overflow-x-auto px-5 py-5">
        <div className="min-w-[560px]">
          <div className="grid grid-cols-[88px_repeat(24,minmax(0,1fr))] gap-[3px] font-mono text-[10.5px] text-muted">
            <span />
            {Array.from({ length: 24 }, (_, h) => <span key={h} className="text-center">{h % 6 === 0 ? String(h).padStart(2, '0') : ''}</span>)}
          </div>
          {days.map((d) => {
            const dt = new Date(`${d}T12:00:00Z`), dayCells = a.cells.filter((c) => c.day === d)
            const quiet = dayCells.every((c) => c.checks === 0)
            return (
              <div key={d} className="mt-[3px] grid grid-cols-[88px_repeat(24,minmax(0,1fr))] items-center gap-[3px]">
                <span className={`whitespace-nowrap font-mono text-[11px] ${down.includes(d) ? 'text-red' : quiet ? 'text-muted/70' : 'text-slate'}`} title={down.includes(d) ? 'The engine was down this day' : undefined}>{DOW[dt.getUTCDay()]} {MON[dt.getUTCMonth()]} {dt.getUTCDate()}</span>
                {Array.from({ length: 24 }, (_, h) => {
                  const c = by.get(`${d}:${h}`), bg = c ? fill(c.checks) : null
                  return (
                    <span key={h} className="relative block h-[15px] border border-line/70" style={bg ? { background: bg, borderColor: 'transparent' } : undefined}
                      title={c ? `${DOW[dt.getUTCDay()]} ${MON[dt.getUTCMonth()]} ${dt.getUTCDate()}, ${String(h).padStart(2, '0')}:00 UTC · ${c.checks} rounds${c.trades ? ` · ${c.trades} ${c.trades === 1 ? 'trade' : 'trades'}` : ''}` : undefined}>
                      {c?.trades ? <i className="absolute left-1/2 top-1/2 block h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 bg-yellow ring-1 ring-ink" aria-hidden="true" /> : null}
                    </span>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
      <div className="grid grid-cols-3 border-t border-ink font-mono">
        {[
          [a.checks.toLocaleString('en-US'), 'rounds written'],
          [a.trades.toLocaleString('en-US'), 'trades, each with its reason'],
          [String(a.agents), 'agents on the clock'],
        ].map(([v, k], i) => (
          <div key={k} className={`px-5 py-4 ${i ? 'border-l border-line' : ''}`}>
            <div className="text-[22px] font-[600] text-ink num">{v}</div>
            <div className="mt-0.5 text-[11.5px] uppercase tracking-[0.06em] text-muted">{k}</div>
          </div>
        ))}
      </div>
      <p className="border-t border-line px-5 py-3 font-mono text-[11.5px] text-muted">
        Empty rows: the US market was closed (weekends, holidays){down.length ? <>, except <span className="text-red">{down.map((d) => { const x = new Date(`${d}T12:00:00Z`); return `${DOW[x.getUTCDay()]} ${MON[x.getUTCMonth()]} ${x.getUTCDate()}`}).join(', ')}</span>: the engine was down (see the shipping log)</> : null}. Each round is a note an agent writes about what it sees, trade or not.
      </p>
    </div>
  )
}
