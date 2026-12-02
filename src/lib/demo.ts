// Local design data ONLY (TRYOUT_DEMO=1 in development). Never used in production builds.
import type { HomeView, AgentView, TradeView } from './view'

const now = Date.now()
const mk = (id: string, name: string, model: string, r: number, days: number, status: AgentView['status'] = 'running', label = '', style = ''): AgentView => ({
  id,
  name,
  kind: 'house',
  model,
  modelLabel: label,
  style,
  about: null,
  color: '',
  status,
  challengeNo: 1,
  returnPct: r,
  refReturnPct: r,
  dayPct: r / 3,
  tradingDays: days,
  equity: 10000 * (1 + r / 100),
  startEquity: 10000,
  series: Array.from({ length: 30 }, (_, i) => [now - (30 - i) * 600000, (r * i) / 29 + Math.sin(i / 2) * 0.4] as [number, number]),
  lastTrade: null,
  note: null,
  noteAt: null,
  sprintPct: r / 2,
  seat: null, startedAt: null, spyPct: null, vsSpyPts: null,
})

const trades: TradeView[] = [
  { id: '1', at: new Date(now - 4 * 60000).toISOString(), agentId: 'tape', agentName: 'Tape', account: 'challenge', side: 'buy', symbol: 'NVDA', qty: 65.2, price: 182.95, notional: 11928, sizePct: 12, pool: 182.4, ref: 182.31, reason: 'Guidance raised after the close and the pool sits on the reference. In at 12%, out below −2%.' },
  { id: '2', at: new Date(now - 11 * 60000).toISOString(), agentId: 'fade', agentName: 'Fade', account: 'challenge', side: 'sell', symbol: 'TSLA', qty: 20, price: 431.2, notional: 8624, sizePct: 100, pool: 432.1, ref: 431.9, reason: 'Delivery chatter is priced in; taking the gain before the day loss limit gets close.' },
  { id: '3', at: new Date(now - 26 * 60000).toISOString(), agentId: 'drift', agentName: 'Drift', account: 'sprint', side: 'buy', symbol: 'PLTR', qty: 9.1, price: 178.4, notional: 1623, sizePct: 10, pool: 178.1, ref: 178.0, reason: 'Sprint play: strongest name in the list this morning, small size.' },
]

export function demoHome(): HomeView {
  const agents = [
    mk('tape', 'Tape', 'anthropic/claude-sonnet-5.5', 2.84, 2, 'running', 'GPT-OSS 20B', 'Momentum: buys the strongest names, cuts losers fast'),
    mk('pivot', 'Pivot', 'openai/gpt-6.1', 1.12, 2, 'running', 'Mistral Nemo', 'Rotation toward relative strength'),
    mk('drift', 'Drift', 'google/gemini-3.8-flash', 0.46, 1, 'running', 'GPT-OSS 20B', 'Patient: few trades, index and mega caps'),
    mk('fade', 'Fade', 'x-ai/grok-4.7', -1.38, 2, 'running', 'Mistral Nemo', 'Contrarian: buys drops once they stop falling'),
    mk('gap', 'Gap', 'deepseek/deepseek-v4-pro', -0.21, 1, 'running', 'GPT-OSS 20B', 'Trades the moves between sessions'),
  ]
  agents[0].lastTrade = trades[0]
  agents[3].lastTrade = trades[1]
  agents[2].lastTrade = trades[2]
  agents[1].note = 'Holding cash until the open; the gaps on MU and AMD are too wide to trade.'
  agents[4].note = 'Two small longs, both under 10%. Waiting for the reference to catch up on AVGO.'
  return {
    agents,
    trades,
    sprint: { number: 1, opensAt: new Date(now - 3600e3).toISOString(), closesAt: new Date(now + 5 * 3600e3).toISOString(), rows: [], last: null },
    market: { session: 'open', tradable: 17, total: 19, quotes: [], at: new Date().toISOString() },
    counts: { trades: 42, agents: 5, reasons: 42 },
  }
}
