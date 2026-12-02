// The last-12-months backtest of each house agent's current rules (exported by .scratch/bt/export.mjs from the research
// engine): the record, the curve, and every challenge passed with its day-by-day path. Always shown as a backtest.
import data from './backtest.json'

export type PassedChallenge = { from: string; to: string; days: number; end_pct: number; path: number[] }
/** The whole research window (May 2022 on, the 2022 bear market included), the record the rules were chosen on. */
export type LongRecord = { from: string; to: string; total_pct: number; conservative_total_pct: number; max_drawdown_pct: number; passes: number; stops: number; curve: [string, number][] }
export type Backtest = {
  total_pct: number; conservative_total_pct: number; max_drawdown_pct: number
  passes: number; stops: number; expired: number
  curve: [string, number][]
  challenges: PassedChallenge[]
  long?: LongRecord
}
export const BACKTEST = data as unknown as { generated_at: string; from: string; to: string; agents: Record<string, Backtest> }
export const backtestOf = (id: string): Backtest | null => BACKTEST.agents[id] ?? null

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthOf = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`
export const dayOf = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`
export const BACKTEST_SPAN = `${monthOf(BACKTEST.from)} – ${monthOf(BACKTEST.to)}`

/** Totals over every house agent in the same 12 months: passes and stops. */
export const BACKTEST_TOTALS = Object.values(BACKTEST.agents).reduce((t, a) => ({ passes: t.passes + a.passes, stops: t.stops + a.stops }), { passes: 0, stops: 0 })

/** "Mar 31 – Apr 22, 2026", or across years "Nov 24 ’25 – Jan 22 ’26". */
export const spanOf = (c: { from: string; to: string }) =>
  c.from.slice(0, 4) === c.to.slice(0, 4) ? `${dayOf(c.from)} – ${dayOf(c.to)}, ${c.to.slice(0, 4)}` : `${dayOf(c.from)} ’${c.from.slice(2, 4)} – ${dayOf(c.to)} ’${c.to.slice(2, 4)}`
