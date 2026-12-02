import 'server-only'
// The race chart's geometry, on the server: a time axis that skips the hours the US market is closed (weekends and
// holidays, when nothing trades), each line thinned to at most 240 points, and the day marks at each US open.
import type { AgentView, RaceView } from './view'
import { etDate, etToUtc, sessionAt } from '@/server/time'

export type RaceLine = { id: string; name: string; color: string; ret: number; vs: number | null; pts: [number, number][] }
export type RaceData = { lines: RaceLine[]; spy: [number, number, number][]; spyPct: number; since: string; days: { x: number; label: string }[]; lo: number; hi: number; step: number }

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const thin = <T,>(a: T[], n = 240) => (a.length <= n ? a : a.filter((_, i) => i % Math.ceil(a.length / n) === 0 || i === a.length - 1))

export function raceData(agents: AgentView[], race: RaceView, colorOf: (id: string) => string, now = Date.now()): RaceData | null {
  const house = agents.filter((a) => a.kind === 'house' && a.status === 'running' && a.startedAt && a.series.length >= 2)
  if (house.length < 3) return null
  const start = Math.min(race.from, ...house.map((a) => Date.parse(a.startedAt!)))
  // closed stretches between start and now, hour by hour (the engine's own session calendar)
  const H = 3600e3, closed: [number, number][] = []
  for (let t = start - (start % H); t < now; t += H) {
    if (sessionAt(t) !== 'closed') continue
    const last = closed.at(-1)
    if (last && last[1] === t) last[1] = t + H
    else closed.push([t, t + H])
  }
  const off = (t: number) => closed.reduce((s, [a, b]) => s + Math.max(0, Math.min(t, b) - a) * (t > a ? 1 : 0), 0)
  const total = Math.max(1, now - start - off(now))
  const X = (t: number) => Math.min(1, Math.max(0, (t - start - off(t)) / total))
  const r2 = (v: number) => Math.round(v * 100) / 100, r4 = (v: number) => Math.round(v * 1e4) / 1e4
  const lines: RaceLine[] = house.map((a) => {
    const pts = thin(a.series.filter(([t]) => t >= start)).map(([t, v]): [number, number] => [r4(X(t)), r2(v)])
    pts.push([1, r2(a.returnPct)]) // the line ends on the board's own figure
    return { id: a.id, name: a.name, color: colorOf(a.id), ret: a.returnPct, vs: a.vsSpyPts, pts }
  }).sort((a, b) => b.ret - a.ret)
  const spy = thin(race.spy).map(([t, v]): [number, number, number] => [r4(X(t)), r2(v), t])
  spy[spy.length - 1] = [1, r2(race.spyPct), now]
  const ys = [0, ...lines.flatMap((l) => l.pts.map((p) => p[1])), ...spy.map((p) => p[1])]
  const span = Math.max(...ys) - Math.min(...ys), step = span > 8 ? 2 : 1
  const lo = Math.floor((Math.min(...ys) - 0.3) / step) * step, hi = Math.ceil((Math.max(...ys) + 0.3) / step) * step
  // a mark at each US open (09:30 ET) inside the range
  const days: { x: number; label: string }[] = []
  for (let d = etDate(start); ; ) {
    const open = etToUtc(d, 9, 30)
    if (open > now) break
    if (open >= start && sessionAt(open + 60_000) === 'open') { const u = new Date(open); days.push({ x: r4(X(open)), label: `${MON[u.getUTCMonth()]} ${u.getUTCDate()}` }) }
    const n = new Date(Date.parse(`${d}T12:00:00Z`) + 86400e3); d = n.toISOString().slice(0, 10)
  }
  return { lines, spy, spyPct: race.spyPct, since: race.since, days, lo, hi, step }
}
