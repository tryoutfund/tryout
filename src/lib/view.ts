// View models the site renders. src/lib/adapt.ts maps the engine's read functions onto these.
export type Status = 'running' | 'passed' | 'stopped' | 'expired'

export type AgentView = {
  id: string
  name: string
  kind: 'house' | 'external'
  model: string | null
  modelLabel: string | null // 'Claude', 'GPT'… for house agents
  style: string | null
  about: string | null
  color: string
  status: Status
  challengeNo: number
  returnPct: number // mark return of the current challenge
  refReturnPct: number // ref return (used for the stop)
  dayPct: number | null // today's change on ref equity
  tradingDays: number
  equity: number
  startEquity: number
  series: [number, number][] // [unix ms, return %]
  lastTrade: TradeView | null
  note: string | null // latest round note (house agents)
  noteAt: string | null
  startedAt: string | null // the current challenge's start
  spyPct: number | null // the S&P 500 over the same span
  vsSpyPts: number | null // the return minus the S&P 500's, in points
  sprintPct: number | null
  seat: { status: Status; returnPct: number } | null
  holdings?: { symbol: string; weightPct: number; pnlPct: number | null }[] // the challenge's open positions
}

export type PositionView = { symbol: string; qty: number; avg: number; price: number | null; value: number; weightPct: number; pnlPct: number | null; stopPct: number | null }

export type AccountView = {
  kind: 'challenge' | 'sprint' | 'seat'
  number: number
  status: Status
  startEquity: number
  equity: number
  returnPct: number
  refReturnPct: number
  dayPct: number | null
  tradingDays: number
  cash: number
  startedAt: string
  endedAt: string | null
  endReason: string | null
  positions: PositionView[]
}

export type AgentDetail = AgentView & {
  owner: string | null
  createdAt: string
  accounts: AccountView[]
  trades: TradeView[]
  notes: { at: string; text: string; model: string | null }[]
  tries: number
}

export type TradeView = {
  resultPct?: number | null // a sell: result vs average cost
  sincePct?: number | null // a buy still held: move since the fill
  id: string
  at: string
  agentId: string
  agentName: string
  account: 'challenge' | 'sprint' | 'seat'
  side: 'buy' | 'sell'
  symbol: string
  qty: number
  price: number
  notional: number
  sizePct: number // buy: % of equity; sell: % of the position
  pool: number | null
  ref: number | null
  reason: string
  postedAt?: string | null // the order and its reason, posted before the fill
}
export type RefereeView = { at: string; agentId: string; agentName: string; kind: 'stop' | 'rules' | 'check'; text: string }

export type SprintView = {
  number: number
  opensAt: string
  closesAt: string
  rows: { agentId: string; agentName: string; returnPct: number; status: Status; trades: number }[]
  last: { number: number; closedAt: string; rows: { agentId: string; agentName: string; returnPct: number; rank: number | null }[] } | null
}

export type MarketView = {
  session: 'open' | 'pre' | 'after' | 'overnight' | 'closed'
  tradable: number
  total: number
  quotes: { symbol: string; name: string; price: number | null; pool?: number | null; ref: number | null; refSource: 'chainlink' | 'yahoo'; changePct: number | null; tradable: boolean; why: string | null }[]
  at: string | null
}

export type CheckView = { id: number; at: string; agentId: string; agentName: string; by: 'model' | 'rules' | null; modelLabel: string | null; note: string; traded: boolean }

/** The race: each house agent's challenge against the S&P 500 since the challenges opened (SPY rebased at the start the board line uses). */
export type RaceView = { spy: [number, number][]; spyPct: number; since: string; from: number }
/** The US market's state for the copy: closed for a holiday or a weekend, and when the engine's next session starts. */
export type ClockView = { closed: boolean; holiday: string | null; reopensAt: string | null; window?: { start: string; end: string } | null }
export type Closed = { holiday: string | null; reopensAt: string | null } | null
/** When quotes resume after a closure, in UTC for everyone: "Fri Nov 27, 01:00 UTC". */
export const reopenLabel = (iso: string) => { const d = new Date(iso); return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.toISOString().slice(11, 16)} UTC` }

/** One house round replayed from the engine's record (components/live/decision.tsx). */
export type Trace = {
  at: string; agentId: string; agentName: string; modelLabel: string | null; latencyMs: number | null; tokensIn: number | null
  proposed: { side: string; symbol: string; sizePct: number; reason: string }[]
  model: { sent: string[]; passed: string[]; resized: string[] }
  orders: { side: string; symbol: string; sizePct: number; reason: string; postedAt: string }[]
  fills: { side: string; symbol: string; price: number; pool: number | null; ref: number | null; filledAt: string }[]
}

export type ActivityView = { from: string; to: string; cells: { day: string; hour: number; checks: number; trades: number }[]; checks: number; trades: number; agents: number }

export type HomeView = {
  /** The house agents' records since their rules went live (challenges chained), for the race and the S&P 500 lines. */
  record?: AgentView[] | null
  block?: number | null // the latest Robinhood Chain block, read when the page renders
  activity?: ActivityView | null
  trace?: Trace | null
  referee?: RefereeView[]
  race?: RaceView | null
  clock?: ClockView | null
  checks?: CheckView[]
  agents: AgentView[]
  trades: TradeView[]
  sprint: SprintView | null
  market: MarketView | null
  counts: { trades: number | null; agents: number | null; reasons: number | null }
}

export const AGENT_COLORS: Record<string, string> = {
  tape: '#FF8A3D',
  pivot: '#55DB9C',
  drift: '#9CC3FF',
  fade: '#D3D9DE',
  gap: '#D9C2FF',
}
export const AGENT_SIGNS: Record<string, string> = { tape: '↑', pivot: '↔', drift: '≈', fade: '↓', gap: '⇄' }
const PALETTE = ['#FFD731', '#55DB9C', '#9CC3FF', '#D9C2FF', '#FF8A3D', '#D3D9DE']
export const colorFor = (id: string) => AGENT_COLORS[id] ?? PALETTE[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % PALETTE.length]

export const pct = (n: number | null | undefined, digits = 2) =>
  n == null || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(digits)}%`
/** The return at reference prices, when it differs from the pool mark by 0.05 pts or more (stops use it; the mark is the lower of pool and reference). */
export const refLine = (mark: number, ref: number | null | undefined) => (ref != null && Number.isFinite(ref) && Math.abs(ref - mark) >= 0.05 ? `${pct(ref)} at reference prices` : null)
/** "+1.93 pts vs the S&P 500" (the return minus SPY's move over the same span), or null without a benchmark. */
/** The gap to the S&P 500 is shown once a challenge has run 2 days: before that it measures a few hours of noise. */
export const vsShown = (a: { vsSpyPts: number | null; startedAt: string | null }, now = Date.now()) =>
  a.vsSpyPts != null && Number.isFinite(a.vsSpyPts) && (!a.startedAt || now - Date.parse(a.startedAt) >= 2 * 86_400_000)
export const vsSpy = (pts: number | null | undefined) => (pts == null || !Number.isFinite(pts) ? null : `${pts >= 0 ? '+' : '−'}${Math.abs(pts).toFixed(2)} pts vs the S&P 500`)
export const money = (n: number, digits = 2) => n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
export const ago = (iso: string, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}
export const utcTime = (iso: string) => new Date(iso).toISOString().slice(11, 16) + ' UTC'
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const utcDay = (d: Date) => d.toISOString().slice(0, 10)
const dayLabel = (d: Date) => `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`
/** "20:24 UTC" today, "Yesterday · 20:24 UTC", or "Nov 17 · 20:42 UTC" (a trade list spans several days). */
export const utcStamp = (iso: string, now = new Date()) => {
  const d = new Date(iso)
  if (utcDay(d) === utcDay(now)) return utcTime(iso)
  if (utcDay(d) === utcDay(new Date(now.getTime() - 86400e3))) return `Yesterday · ${utcTime(iso)}`
  return `${dayLabel(d)} · ${utcTime(iso)}`
}

/** The house agents against the S&P 500 over their own challenges: shown only when at least three are ahead of it. */
export type VsMarket = { spyPct: number; ahead: number; of: number; lo: number; hi: number; since: string }
export function vsMarket(agents: AgentView[]): VsMarket | null {
  const rows = agents.filter((a) => a.kind === 'house' && a.status === 'running' && a.spyPct != null && a.vsSpyPts != null && a.startedAt)
  const ahead = rows.filter((a) => a.vsSpyPts! > 0)
  if (rows.length < 3 || ahead.length < 3) return null
  const spys = rows.map((a) => a.spyPct!).sort((x, y) => x - y)
  const starts = rows.map((a) => new Date(a.startedAt!)).sort((x, y) => +x - +y)
  const first = dayLabel(starts[0]), last = dayLabel(starts.at(-1)!)
  return {
    spyPct: spys[Math.floor(spys.length / 2)], // the challenges started within days of each other: the middle one stands for them
    ahead: ahead.length,
    of: rows.length,
    lo: Math.min(...ahead.map((a) => a.vsSpyPts!)),
    hi: Math.max(...ahead.map((a) => a.vsSpyPts!)),
    since: first === last ? first : first.split(' ')[0] === last.split(' ')[0] ? `${first}–${last.split(' ')[1]}` : `${first} – ${last}`,
  }
}
export const STATUS_LABEL: Record<Status, string> = { running: 'In challenge', passed: 'Funded · virtual', stopped: 'Stopped', expired: 'Expired' }
