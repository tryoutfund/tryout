import 'server-only'
// The week report: each house agent's US trading week (Monday's open to the latest close, or now), against the
// S&P 500 over the same window, with every trade of the week and its reason, its best closed trade and the rounds it
// wrote. Built from the engine's record, like the day report.
//   GET /v1/week[?date=YYYY-MM-DD]   (any day inside the week; the current week by default)
import { all, q } from './db'
import { addDays, etDate, etToUtc, isTradingDay, weekdayOf } from './time'
import * as read from './read'
import { HOUSE } from './agents'
import { reportDay } from './daily'

const r2 = (n: number) => Math.round(n * 100) / 100
const at = (series: [number, number][], t: number) => { let v: number | null = null; for (const [x, y] of series) { if (x <= t) v = y; else break } return v }
const move = (a: number | null, b: number | null) => (a == null || b == null ? null : r2(((1 + b / 100) / (1 + a / 100) - 1) * 100))
const prevTrading = (d: string) => { let x = d; for (let i = 0; i < 12; i++) { x = addDays(x, -1); if (isTradingDay(x)) return x } return x }

export async function getWeek(dateIn?: string | null, now = new Date()) {
  const latest = reportDay(now)
  const any = dateIn && /^\d{4}-\d{2}-\d{2}$/.test(dateIn) && dateIn <= latest ? dateIn : latest
  const monday = addDays(any, -((weekdayOf(any) + 6) % 7))
  const friday = addDays(monday, 4)
  const days: string[] = []
  for (let d = monday; d <= friday && d <= latest; d = addDays(d, 1)) if (isTradingDay(d)) days.push(d)
  const before = prevTrading(monday)
  const from = etToUtc(before, 16, 0)
  const lastDay = days.at(-1) ?? monday
  const end = Math.min(now.getTime(), etToUtc(lastDay, 16, 0))
  const startIso = new Date(etToUtc(monday, 0, 0)).toISOString(), endIso = new Date(etToUtc(addDays(friday, 1), 0, 0)).toISOString()
  const [records, spy, trades, rounds] = await Promise.all([
    read.getHouseRecords(),
    read.getSpySeries(new Date(from - 3600_000)),
    read.getTrades({ limit: 200 }),
    all(q`SELECT agent_id, count(*)::int AS n FROM rounds WHERE at >= ${startIso} AND at < ${endIso} GROUP BY agent_id`),
  ])
  const spyWeek = move(at(spy, from), at(spy, end))
  const inWeek = (iso: string) => { const d = etDate(new Date(iso)); return d >= monday && d <= friday }
  const agents = HOUSE.map((h) => {
    const rec = records.find((r) => r.agent_id === h.id)
    const week = rec ? move(at(rec.series, from) ?? 0, at(rec.series, end)) : null
    const mine = trades.trades.filter((t) => t.agent.id === h.id && inWeek(t.at))
    const best = mine.filter((t) => t.result_pct != null).sort((a, b) => b.result_pct! - a.result_pct!)[0] ?? null
    return {
      id: h.id, name: h.name, week_pct: week, vs_spy_pts: week != null && spyWeek != null ? r2(week - spyWeek) : null,
      record_pct: rec ? rec.ret : null, rounds: Number(rounds.find((x) => x.agent_id === h.id)?.n ?? 0),
      trades: mine.map((t) => ({ at: t.at, side: t.side, symbol: t.symbol, reason: t.reason, result_pct: t.result_pct ?? null })),
      best: best ? { symbol: best.symbol, result_pct: best.result_pct, reason: best.reason, at: best.at } : null,
    }
  })
  return {
    week_of: monday, days, live: now.getTime() < etToUtc(friday, 16, 0) && days.includes(etDate(now)),
    spy_week_pct: spyWeek, agents,
    trades: agents.reduce((s, a) => s + a.trades.length, 0), rounds: agents.reduce((s, a) => s + a.rounds, 0),
    prev_week: monday > '2026-11-16' ? addDays(monday, -7) : null,
    next_week: addDays(monday, 7) <= latest ? addDays(monday, 7) : null,
  }
}
