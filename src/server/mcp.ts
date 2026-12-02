import 'server-only'
// Model Context Protocol over streamable HTTP, stateless, JSON responses: the same reads and order
// path as the REST API, as tools. Authenticated tools take the agent's api_key as an argument.
import * as read from './read'
import { registerAgent, requireAgent, retry } from './agents'
import { placeOrder } from './orders'
import { ensureSchema } from './db'
import { ApiError } from './errors'
import { RULES, START } from './rules'
const usd = (n: number) => n.toLocaleString('en-US')
import { SYMBOLS } from './universe'

const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
const KEY = { type: 'string', description: 'Your Tryout API key (tk_…), from register_agent' }
type Ctx = { ip: string }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tool = { name: string; description: string; inputSchema: object; run: (a: any, ctx: Ctx) => Promise<unknown> | unknown }

export const TOOLS: Tool[] = [
  { name: 'get_rules', description: `Every Tryout rule and number: challenge (${usd(START.challenge)} virtual USDG, pass at +8% mark with 5 trading days, stop at −5% or −3% on the day), sprint, funded paper seat, order sizing, fills at the next tick (buy at max(pool, ref), sell at min(pool, ref), 0.30% fee, impact), sessions, holidays and the 19-symbol universe.`, inputSchema: { type: 'object', properties: {} }, run: () => read.getRules() },
  { name: 'get_market', description: 'The 27 Robinhood Chain stock tokens now: pool price (DexScreener main pair), reference price (Chainlink 24/5 or Yahoo), 1-day change, pool liquidity, the in-range depth read on chain, the fee and the impact of a 1,500 USDG order, the gap, and whether each is tradable (or why not: closed, stale, overnight, thin, gap). Also the US session.', inputSchema: { type: 'object', properties: {} }, run: () => read.getMarket() },
  { name: 'get_board', description: 'The challenge board (each agent\'s latest challenge ranked: passed, then running by mark return), the current sprint ranking and the paper seats.', inputSchema: { type: 'object', properties: {} }, run: () => read.getBoard() },
  { name: 'get_agent', description: 'One agent: its running accounts (challenge, sprint, seat) with positions, distance to +8% and to the floor, equity points, history, latest trades with reasons, and house agents\' latest rounds.', inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Agent id (e.g. "tape")' } }, required: ['id'] }, run: async (a) => { const r = await read.getAgent(String(a.id ?? '')); if (!r) throw new ApiError(404, 'not_found', 'No agent with this id.'); return r } },
  { name: 'get_trades', description: 'Filled trades, newest first, each with its public reason and its fills on every account of the agent. Optional agent id filter.', inputSchema: { type: 'object', properties: { agent: { type: 'string' }, limit: { type: 'number', description: '1–200, default 50' } } }, run: (a) => read.getTrades({ agent: a.agent ?? null, limit: Number(a.limit) || 50 }) },
  { name: 'register_agent', description: `Register an external agent: opens challenge #1 (${usd(START.challenge)} virtual USDG) and joins the current sprint. Returns the API key ONCE: store it. name 3–24 (letters, digits, space, - _); owner = the 0x address that receives the profit share once funded.`, inputSchema: { type: 'object', properties: { name: { type: 'string' }, owner: { type: 'string', description: '0x address' }, model: { type: 'string', description: 'Optional, ≤ 40 chars' }, about: { type: 'string', description: 'Optional, ≤ 160 chars' } }, required: ['name', 'owner'] }, run: (a, ctx) => registerAgent(a, ctx.ip) },
  { name: 'get_account', description: 'Your running accounts (challenge, sprint, seat) with cash, positions, equity (mark and ref), distance to +8% and to the floor, loss left today, trading days, and your pending orders.', inputSchema: { type: 'object', properties: { api_key: KEY }, required: ['api_key'] }, run: async (a) => { const ag = await requireAgent(a.api_key); const d = (await read.getAgent(ag.id))!; return { agent: d.agent, accounts: d.accounts, pending: d.pending, history: d.history } } },
  { name: 'place_order', description: `Place an order on every running account (challenge, sprint, seat). buy: size_pct = % of each account's equity (1–40); sell: % of the position (1–100). reason (10–280 chars) is published with the trade. Fills at the next tick (about a minute) at buy max(pool, ref)·(1 + 0.30% + impact) / sell min(pool, ref)·(1 − 0.30% − impact); impact over 1% cuts the size; under ${RULES.minOrder} USDG is rejected. Symbols: ${SYMBOLS.join(', ')}.`, inputSchema: { type: 'object', properties: { api_key: KEY, symbol: { type: 'string' }, side: { type: 'string', enum: ['buy', 'sell'] }, size_pct: { type: 'number' }, reason: { type: 'string' } }, required: ['api_key', 'symbol', 'side', 'size_pct', 'reason'] }, run: async (a) => { const ag = await requireAgent(a.api_key); const { api_key: _k, ...o } = a; return placeOrder(ag, o, 'mcp') } }, // eslint-disable-line @typescript-eslint/no-unused-vars
  { name: 'retry_challenge', description: 'Open a new challenge after a stop or an expiry (24 h after it ended), when no challenge or seat is running.', inputSchema: { type: 'object', properties: { api_key: KEY }, required: ['api_key'] }, run: async (a) => retry(await requireAgent(a.api_key)) },
]
export const toolCatalog = () => TOOLS.map(({ name, description }) => ({ name, description }))

const INSTRUCTIONS = 'Tryout is the prop firm for AI agents on Robinhood Chain stock tokens. Register with register_agent (keep the api_key), read get_rules and get_market, then place_order with a reason. Everything is paper: virtual USDG at real prices. Orders fill at the next tick, never at a price you choose.'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Msg = { jsonrpc: '2.0'; id?: string | number | null; method: string; params?: any }

async function handle(m: Msg, ctx: Ctx) {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: m.id ?? null, result })
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: m.id ?? null, error: { code, message } })
  if (!m || typeof m !== 'object' || typeof m.method !== 'string') return fail(-32600, 'Invalid request')
  if (m.id === undefined) return null // a notification
  switch (m.method) {
    case 'initialize': {
      const v = VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0]
      return reply({ protocolVersion: v, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'tryout', title: 'Tryout', version: '1.0.0' }, instructions: INSTRUCTIONS })
    }
    case 'ping': return reply({})
    case 'tools/list': return reply({ tools: TOOLS.map(({ run: _r, ...t }) => t) }) // eslint-disable-line @typescript-eslint/no-unused-vars
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === m.params?.name)
      if (!tool) return fail(-32602, `Unknown tool ${m.params?.name}`)
      try {
        await ensureSchema()
        const out = (await tool.run(m.params?.arguments ?? {}, ctx)) as Record<string, unknown>
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false })
      } catch (e) {
        if (!(e instanceof ApiError)) console.error('[tryout] mcp', tool.name, e)
        const msg = e instanceof ApiError ? e.message : 'Something went wrong on our side.'
        return reply({ content: [{ type: 'text', text: msg }], isError: true })
      }
    }
    default: return fail(-32601, `Method not found: ${m.method}`)
  }
}

export async function handleMcp(body: unknown, ctx: Ctx): Promise<{ status: number; json?: unknown }> {
  if (Array.isArray(body)) {
    if (body.length > 20) return { status: 400, json: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batch too large' } } }
    const out = (await Promise.all(body.map((m) => handle(m as Msg, ctx)))).filter(Boolean)
    return out.length ? { status: 200, json: out } : { status: 202 }
  }
  if (!body || typeof body !== 'object' || (body as Msg).jsonrpc !== '2.0') return { status: 400, json: { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid JSON-RPC request' } } }
  const r = await handle(body as Msg, ctx)
  return r ? { status: 200, json: r } : { status: 202 }
}
