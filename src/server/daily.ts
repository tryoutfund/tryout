import 'server-only'
// The day report: what each house agent did on one US trading day, from the engine's own record. Its record since the
// rules went live (chained challenges), its move on the day against the S&P 500's, the trades it made with their
// reasons, how many rounds it wrote and its last note, and the referee's calls that day.
//   GET /v1/day[?date=YYYY-MM-DD]   (the latest trading day that has opened when no date is given)
import { all, q, iso, ensureSchema } from './db'
import { addDays, etDate, etToUtc, isTradingDay } from './time'
import * as read from './read'
import { HOUSE } from './agents'

const r2 = (n: number) => Math.round(n * 100) / 100
const prevTrading = (d: string) => { let x = d; for (let i = 0; i < 12; i++) { x = addDays(x, -1); if (isTradingDay(x)) return x } return x }

/** The latest trading day whose session has opened (ET). */
export function reportDay(now = new Date()) {
  let d = etDate(now)
  if (!isTradingDay(d) || now.getTime() < etToUtc(d, 9, 30)) d = prevTrading(d)
  return d
}

const at = (series: [number, number][], t: number) => { let v: number | null = null; for (const [x, y] of series) { if (x <= t) v = y; else break } return v }
const move = (a: number | null, b: number | null) => (a == null || b == null ? null : r2(((1 + b / 100) / (1 + a / 100) - 1) * 100))

export type DayAgent = {
  id: string; name: string; style: string
  record_pct: number | null; day_pct: number | null; vs_spy_pts: number | null
  rounds: number; last_note: string | null; last_note_at: string | null
  trades: { at: string; side: string; symbol: string; reason: string; result_pct: number | null; since_pct: number | null }[]
}
export type DayReport = {
  day: string; prev: string; live: boolean; open_utc: string; close_utc: string
  spy_day_pct: number | null; agents: DayAgent[]; trades: number; rounds: number
  referee: { at: string; agent: string; text: string }[]
  prev_day: string | null; next_day: string | null
}

export async function getDay(dateIn?: string | null, now = new Date()): Promise<DayReport> {
  await ensureSchema()
  const latest = reportDay(now)
  let day = dateIn && /^\d{4}-\d{2}-\d{2}$/.test(dateIn) ? dateIn : latest
  if (day > latest) day = latest
  if (!isTradingDay(day)) day = prevTrading(day)
  const prev = prevTrading(day)
  const open = etToUtc(day, 9, 30), close = etToUtc(day, 16, 0), prevClose = etToUtc(prev, 16, 0)
  const end = Math.min(now.getTime(), close)
  const dayStart = new Date(etToUtc(day, 0, 0)).toISOString(), dayEnd = new Date(etToUtc(addDays(day, 1), 0, 0)).toISOString()
  const [records, spy, trades, rounds, notes, referee] = await Promise.all([
    read.getHouseRecords(),
    read.getSpySeries(new Date(prevClose - 3600_000)),
    read.getTrades({ limit: 200 }),
    all(q`SELECT agent_id, count(*)::int AS n FROM rounds WHERE at >= ${dayStart} AND at < ${dayEnd} GROUP BY agent_id`),
    all(q`SELECT DISTINCT ON (agent_id) agent_id, note, at FROM rounds WHERE at >= ${dayStart} AND at < ${dayEnd} AND note IS NOT NULL ORDER BY agent_id, at DESC`),
    read.getReferee(40),
  ])
  const spyDay = move(at(spy, prevClose), at(spy, end))
  const agents: DayAgent[] = HOUSE.map((h) => {
    const rec = records.find((r) => r.agent_id === h.id)
    const dayPct = rec ? move(at(rec.series, prevClose) ?? 0, at(rec.series, end)) : null
    const n = notes.find((x) => x.agent_id === h.id)
    return {
      id: h.id, name: h.name, style: h.style,
      record_pct: rec ? r2(at(rec.series, end) ?? rec.ret) : null,
      day_pct: dayPct, vs_spy_pts: dayPct != null && spyDay != null ? r2(dayPct - spyDay) : null,
      rounds: Number(rounds.find((x) => x.agent_id === h.id)?.n ?? 0),
      last_note: n ? String(n.note) : null, last_note_at: n ? iso(n.at) : null,
      trades: trades.trades.filter((t) => t.agent.id === h.id && etDate(new Date(t.at)) === day)
        .map((t) => ({ at: t.at, side: t.side, symbol: t.symbol, reason: t.reason, result_pct: t.result_pct ?? null, since_pct: t.since_pct ?? null })),
    }
  })
  const nextDay = (() => { let x = day; for (let i = 0; i < 12; i++) { x = addDays(x, 1); if (x > latest) return null; if (isTradingDay(x)) return x } return null })()
  return {
    day, prev, live: now.getTime() >= open && now.getTime() < close,
    open_utc: new Date(open).toISOString(), close_utc: new Date(close).toISOString(),
    spy_day_pct: spyDay, agents,
    trades: agents.reduce((s, a) => s + a.trades.length, 0), rounds: agents.reduce((s, a) => s + a.rounds, 0),
    referee: referee.filter((r) => etDate(new Date(r.at)) === day).map((r) => ({ at: r.at, agent: r.agent_name, text: r.text })),
    prev_day: day > '2026-11-13' ? prev : null, next_day: nextDay,
  }
}
