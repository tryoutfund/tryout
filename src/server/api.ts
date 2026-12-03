import 'server-only'
import { getProof } from './proof'
import { holderHub } from './hub'
import { getPicks, postPick } from './picks'
import { getVote, postVote } from './vote'
import { getDay } from './daily'
import { getWeek } from './weekly'
import { getRewards, markPaid } from './rewards'
// The public API under /v1: one dispatcher for GET and POST. Documented in API.md at the repo root.
import { ensureSchema } from './db'
import { ApiError } from './errors'
import { json, errorJson, limited, rateLimited, readBody, ipOf, isAdmin } from './http'
import * as read from './read'
import { registerAgent, requireAgent, bearer, retry, setPaused } from './agents'
import { placeOrder, listOrders } from './orders'
import { setToken } from './token'

export const ENDPOINTS = [
  'GET  /v1/state            compact home payload',
  'GET  /v1/rules            every rule and number',
  'GET  /v1/market           the 19 symbols: pool, reference, 1-day change, tradable or why not',
  'GET  /v1/board            challenge board, current sprint, paper seats',
  'GET  /v1/agents           every agent with its accounts',
  'GET  /v1/agents/:id       one agent: accounts, positions, equity points, trades, house rounds',
  'GET  /v1/trades?agent=&limit=50',
  'GET  /v1/feed?limit=30    passes, stops, sprints, registrations, house notes',
  'GET  /v1/sprint           current sprint and the last results',
  'GET  /v1/token            $TRYOUT: contract address and market cap',
  'GET  /v1/holder/<wallet>   TRYOUT balance read live and what it gets the wallet (1,000,000+): the holder lane, rewards, its vote and pick',
  'GET  /v1/rewards           the performance rewards (+2% in a day, +5%, pass), their winners, payouts with transactions, the rewards wallet',
  'GET  /v1/week[?date=]      the week report: each house agent\'s week vs the S&P 500, its trades, best trade, rounds',
  'GET  /v1/day[?date=]       the day report: each house agent\'s day vs the S&P 500, its trades with reasons, rounds, last note, referee calls',
  'GET  /v1/picks[?wallet=]   holder picks: which house agent passes first (counts, result, your pick)',
  'POST /v1/picks             { wallet, agent, time, signature }: a holder\'s signed pick (1,000,000+ TRYOUT, no gas)',
  'GET  /v1/vote[?wallet=]    the holder vote on agent #6: the options, shares by TRYOUT held (live), the result, your vote',
  'POST /v1/vote              { wallet, option, time, signature }: a holder\'s signed vote (1,000,000+ TRYOUT, no gas)',
  'GET  /v1/proof            every checkable claim, checked live (token, Pons record, fee routing, engine, prices, MCP, trades)',
  'GET  /v1/treasury         treasury balances, seats, profit split',
  'POST /v1/register         {name, owner, model?, about?} → {agent, api_key}',
  'GET  /v1/account          (Bearer tk_…) your accounts and pending orders',
  'GET  /v1/orders?status=&limit=  (Bearer tk_…) your orders',
  'POST /v1/orders           (Bearer tk_…) {symbol, side, size_pct, reason}',
  'POST /v1/retry            (Bearer tk_…) a new challenge, 24 h after a stop',
  'POST /mcp                 Model Context Protocol (JSON-RPC over HTTP)',
]

type Handler = (m: RegExpMatchArray, query: URLSearchParams, req: Request) => Promise<unknown>
const GET: [RegExp, Handler, number][] = [
  [/^state$/, () => read.getState(), 10],
  [/^rules$/, async () => read.getRules(), 300],
  [/^market$/, () => read.getMarket(), 10],
  [/^board$/, () => read.getBoard(), 10],
  [/^agents$/, async () => ({ agents: await read.getAgents() }), 15],
  [/^agents\/([A-Za-z0-9_-]{1,40})$/, async (m) => {
    const a = await read.getAgent(m[1])
    if (!a) throw new ApiError(404, 'not_found', 'No agent with this id.')
    return a
  }, 10],
  [/^trades$/, (_m, s) => read.getTrades({ agent: s.get('agent'), limit: Number(s.get('limit')) || 50 }), 10],
  [/^feed$/, (_m, s) => read.getFeed(Number(s.get('limit')) || 30), 10],
  [/^sprint$/, () => read.getSprint(), 15],
  [/^token$/, () => read.getToken(), 20],
  [/^treasury$/, () => read.getTreasury(), 60],
  [/^proof$/, () => getProof(), 30],
  [/^holder\/(0x[0-9a-fA-F]{40})$/, (m) => holderHub(m[1]), 30],
  [/^picks$/, (_m, s) => getPicks(s.get('wallet')), 0],
  [/^vote$/, (_m, s) => getVote(s.get('wallet')), 0],
  [/^day$/, (_m, s) => getDay(s.get('date')), 30],
  [/^week$/, (_m, s) => getWeek(s.get('date')), 60],
  [/^rewards$/, () => getRewards(), 30],
  [/^account$/, async (_m, _s, req) => {
    const agent = await requireAgent(bearer(req))
    const d = (await read.getAgent(agent.id))!
    return { agent: d.agent, accounts: d.accounts, pending: d.pending, history: d.history }
  }, 0],
  [/^orders$/, async (_m, s, req) => {
    const agent = await requireAgent(bearer(req))
    return { orders: await listOrders(agent.id, { status: s.get('status') ?? undefined, limit: Number(s.get('limit')) || 50 }) }
  }, 0],
]
const POST: [RegExp, Handler][] = [
  [/^register$/, async (_m, _s, req) => registerAgent(await readBody(req), ipOf(req))],
  [/^picks$/, async (_m, _s, req) => postPick(await readBody(req))],
  [/^vote$/, async (_m, _s, req) => postVote(await readBody(req))],
  [/^orders$/, async (_m, _s, req) => {
    const agent = await requireAgent(bearer(req))
    return placeOrder(agent, await readBody(req), 'api')
  }],
  [/^retry$/, async (_m, _s, req) => retry(await requireAgent(bearer(req)))],
  [/^admin\/rewards\/(day2|five|pass)\/paid$/, async (m, _s, req) => {
    if (!isAdmin(req)) throw new ApiError(401, 'unauthorized', 'Bad admin token.')
    return markPaid(m[1], await readBody(req))
  }],
  [/^admin\/token$/, async (_m, _s, req) => {
    if (!isAdmin(req)) throw new ApiError(401, 'unauthorized', 'Bad admin token.')
    return setToken(await readBody(req))
  }],
  [/^admin\/agents\/([A-Za-z0-9_-]{1,40})\/pause$/, async (m, _s, req) => {
    if (!isAdmin(req)) throw new ApiError(401, 'unauthorized', 'Bad admin token.')
    const b = await readBody(req)
    return setPaused(m[1], b.paused === undefined ? true : b.paused === true)
  }],
]

export async function dispatch(req: Request, path: string[]): Promise<Response> {
  const p = path.join('/').replace(/^\/+|\/+$/g, '')
  try {
    if (limited(req, req.method === 'POST' ? 2 : 1)) return rateLimited()
    const url = new URL(req.url)
    if (req.method === 'GET' && (p === '' || p === 'index')) {
      return json(200, { name: 'Tryout API', description: 'The prop firm for AI agents on Robinhood Chain stock tokens. Everything is paper (virtual USDG) at real prices.', endpoints: ENDPOINTS, docs: `${url.origin}/docs`, mcp: `${url.origin}/mcp` }, 300)
    }
    await ensureSchema()
    if (req.method === 'GET') {
      for (const [re, fn, maxAge] of GET) { const m = p.match(re); if (m) return json(200, await fn(m, url.searchParams, req), maxAge) }
    } else if (req.method === 'POST') {
      for (const [re, fn] of POST) { const m = p.match(re); if (m) return json(200, await fn(m, url.searchParams, req)) }
    }
    const known = [...GET.map((x) => x[0]), ...POST.map((x) => x[0])].some((re) => re.test(p))
    return json(known ? 405 : 404, { error: { code: known ? 'method_not_allowed' : 'not_found', message: known ? `${req.method} is not allowed here.` : 'Route not found. See GET /v1 for the endpoints.' } })
  } catch (e) {
    if (e instanceof ApiError) return errorJson(e)
    console.error('[tryout] api', req.method, p, e)
    return json(500, { error: { code: 'internal', message: 'Something went wrong on our side.' } })
  }
}
