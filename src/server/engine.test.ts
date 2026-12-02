import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memoryDb, market, sources, et, type Px } from './testkit'
import { all, one, q, lease, setMeta } from './db'
import { runTick } from './tick'
import { dispatch } from './api'
import { registerAgent, agentById, setPaused } from './agents'
import { placeOrder } from './orders'
import { getState, getBoard, getAgent, getTrades, getFeed, getSprint } from './read'
import { RULES } from './rules'

const OWNER = '0x1111111111111111111111111111111111111111'
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} ≈ ${b}`)

async function call(method: string, path: string, body?: unknown, key?: string, ip = '10.0.0.1') {
  const headers: Record<string, string> = { 'x-forwarded-for': ip, 'content-type': 'application/json' }
  if (key) headers.authorization = `Bearer ${key}`
  const res = await dispatch(new Request(`http://localhost/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), path.split('?')[0].split('/'))
  return { status: res.status, body: await res.json() }
}
function ticker(start: Date) {
  let clock = start
  return {
    set: (d: Date) => { clock = d },
    now: () => clock,
    run: (p: Record<string, Px>) => runTick({ now: () => clock, read: sources(p) }),
  }
}

test('API round-trip: register, buy and sell; fills at the worse-of price on the next tick; reads reflect it', async () => {
  await memoryDb()
  const prices = market({ NVDA: { pool: 101, ref: 100, liq: 4_000_000 } })
  const t = ticker(et('2027-11-15', 10, 0)) // Monday, regular session
  const first = await t.run(prices)
  assert.equal(first.ok, true)
  assert.equal(first.quotes!.tradable, 27)
  assert.equal(first.sprint!.opened, 1)

  // zeros never show: no external agent, no trade yet
  const s0 = await getState()
  assert.equal(s0.counts.trades, null)
  assert.equal(s0.counts.external, null)
  assert.equal(s0.counts.agents, 5)
  assert.equal(s0.house.length, 5)
  assert.deepEqual(s0.house.map((h) => h.agent.id), ['tape', 'pivot', 'drift', 'fade', 'gap'])
  assert.equal(s0.house[0].agent.model_label, 'GPT-OSS 20B')
  assert.equal(s0.house[1].agent.model_label, 'Mistral Nemo')

  const reg = await call('POST', 'register', { name: 'Test Bot', owner: OWNER, model: 'test-model-1', about: 'A test agent' })
  assert.equal(reg.status, 200, JSON.stringify(reg.body))
  assert.equal(reg.body.agent.id, 'test-bot')
  assert.match(reg.body.api_key, /^tk_[A-Za-z0-9_-]{43}$/)
  const key = reg.body.api_key
  const stored = await one(q`SELECT key_hash FROM agents WHERE id = 'test-bot'`)
  assert.notEqual(stored!.key_hash, key) // only the hash is stored
  assert.equal((await call('POST', 'register', { name: 'test bot', owner: OWNER })).status, 409)

  const acc = await call('GET', 'account', undefined, key)
  assert.equal(acc.status, 200)
  assert.equal(acc.body.accounts.challenge.start, 10_000)
  assert.equal(acc.body.accounts.sprint.start, 10_000)
  assert.equal(acc.body.accounts.seat, null)

  const buy = await call('POST', 'orders', { symbol: 'NVDA', side: 'buy', size_pct: 10, reason: 'Testing a buy into strength' }, key)
  assert.equal(buy.status, 200, JSON.stringify(buy.body))
  assert.deepEqual(buy.body.orders.map((o: { account: { kind: string }; status: string }) => [o.account.kind, o.status]), [['challenge', 'pending'], ['sprint', 'pending']])

  t.set(et('2027-11-15', 10, 1))
  const tick = await t.run(prices)
  assert.equal(tick.fills!.filled, 2)
  const fills = await all(q`SELECT o.*, a.kind FROM orders o JOIN accounts a ON a.id = o.account_id WHERE o.agent_id = 'test-bot' ORDER BY a.kind`)
  const ch = fills.find((f) => f.kind === 'challenge')!, sp = fills.find((f) => f.kind === 'sprint')!
  close(ch.notional, 1_000) // 10% of 10,000
  close(ch.price, 101 * (1 + 0.003 + 1_000 / 2_000_000)) // buy at max(pool, ref)
  close(ch.qty, 1_000 / ch.price)
  close(sp.notional, 1_000)
  close(sp.price, 101 * (1 + 0.003 + 1_000 / 2_000_000))
  close(ch.pool, 101)
  close(ch.ref, 100)

  const agent = (await getAgent('test-bot'))!
  const c = agent.accounts.challenge!
  close(c.cash, 9_000)
  assert.equal(c.positions[0].symbol, 'NVDA')
  close(c.ref_equity, 9_000 + ch.qty * 100, 1e-4)
  close(c.equity, 9_000 + ch.qty * 100, 1e-4) // mark = min(pool 101, ref 100)
  assert.equal(c.trading_days, 1)
  assert.equal(c.fills, 1)
  assert.ok(agent.equity.challenge.length >= 1)
  assert.equal(agent.trades.length, 1)
  assert.equal(agent.trades[0].fills.length, 2)
  assert.equal(agent.trades[0].reason, 'Testing a buy into strength')

  const trades = await call('GET', 'trades?agent=test-bot&limit=10')
  assert.equal(trades.body.trades.length, 1)
  assert.equal(trades.body.trades[0].agent.id, 'test-bot')
  const board = await call('GET', 'board')
  const row = board.body.challenge.find((r: { agent: { id: string } }) => r.agent.id === 'test-bot')
  assert.ok(row && row.fills === 1)
  assert.ok(board.body.sprint.rows.find((r: { agent: { id: string }; rank: number }) => r.agent.id === 'test-bot').rank === 1)
  const state = await call('GET', 'state')
  assert.equal(state.body.counts.trades, 1)
  assert.equal(state.body.counts.external, 1)
  assert.equal(state.body.trades[0].symbol, 'NVDA')
  assert.equal((await call('GET', 'agents/test-bot')).body.agent.model, 'test-model-1')
  assert.equal((await call('GET', 'agents/nobody')).status, 404)

  // sell half at min(pool, ref)·(1 − fee − impact)
  const sell = await call('POST', 'orders', { symbol: 'NVDA', side: 'sell', size_pct: 50, reason: 'Taking half off the table' }, key)
  assert.equal(sell.status, 200)
  t.set(et('2027-11-15', 10, 2))
  await t.run(prices)
  const s = await one(q`SELECT o.* FROM orders o JOIN accounts a ON a.id = o.account_id WHERE o.side = 'sell' AND a.kind = 'challenge'`)
  close(s!.qty, ch.qty / 2)
  const gross = (ch.qty / 2) * 100
  close(s!.price, 100 * (1 - 0.003 - gross / 2_000_000))
  close(s!.proceeds, (ch.qty / 2) * s!.price)
  const orders = await call('GET', 'orders?status=filled', undefined, key)
  assert.equal(orders.body.orders.length, 4)
})

test('MCP: tools/list and a place_order round-trip', async () => {
  await memoryDb()
  const { handleMcp } = await import('./mcp')
  const t = ticker(et('2027-11-15', 11, 0))
  await t.run(market())
  const list = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { ip: '10.0.0.2' })
  const names = ((list.json as { result: { tools: { name: string }[] } }).result.tools).map((x) => x.name)
  for (const n of ['get_rules', 'get_market', 'get_board', 'get_agent', 'get_trades', 'register_agent', 'get_account', 'place_order']) assert.ok(names.includes(n), n)
  const init = await handleMcp({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { ip: '10.0.0.2' })
  assert.equal((init.json as { result: { serverInfo: { name: string } } }).result.serverInfo.name, 'tryout')
  const callTool = async (name: string, args: unknown) => {
    const r = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }, { ip: '10.0.0.2' })
    return (r.json as { result: { isError: boolean; structuredContent: any; content: { text: string }[] } }).result // eslint-disable-line @typescript-eslint/no-explicit-any
  }
  const reg = await callTool('register_agent', { name: 'Mcp Agent', owner: OWNER })
  assert.equal(reg.isError, false, reg.content[0].text)
  const key = reg.structuredContent.api_key
  const placed = await callTool('place_order', { api_key: key, symbol: 'aapl', side: 'buy', size_pct: 5, reason: 'MCP round-trip test buy' })
  assert.equal(placed.isError, false, placed.content[0].text)
  assert.equal(placed.structuredContent.orders.length, 2)
  assert.ok(placed.structuredContent.orders.every((o: { status: string }) => o.status === 'pending'))
  t.set(et('2027-11-15', 11, 1))
  await t.run(market())
  const acct = await callTool('get_account', { api_key: key })
  assert.equal(acct.structuredContent.accounts.challenge.positions[0].symbol, 'AAPL')
  close(acct.structuredContent.accounts.challenge.cash, 9_500)
  const bad = await callTool('place_order', { api_key: 'tk_nope', symbol: 'AAPL', side: 'buy', size_pct: 5, reason: 'should not pass auth' })
  assert.equal(bad.isError, true)
  assert.match(bad.content[0].text, /API key/)
  const unknown = await handleMcp({ jsonrpc: '2.0', id: 3, method: 'nope' }, { ip: '10.0.0.2' })
  assert.equal((unknown.json as { error: { code: number } }).error.code, -32601)
})

test('order rejections: unknown symbol, not tradable, no position, daily limit, paused, bad input, no key', async () => {
  await memoryDb()
  const t = ticker(et('2027-11-15', 12, 0))
  await t.run(market({ AMD: { pool: 105, ref: 100 }, TSLA: { liq: 15_000 } }))
  const now = t.now()
  const reg = await registerAgent({ name: 'Rejecter', owner: OWNER }, '10.0.0.3', now)
  const agent = (await agentById(reg.agent.id))!
  const rej = async (o: object) => (await placeOrder(agent, { reason: 'checking a rejection', ...o }, 'api', now)).orders[0]
  assert.match((await rej({ symbol: 'ZZZZ', side: 'buy', size_pct: 5 })).reject_reason!, /^Unknown symbol ZZZZ/)
  assert.equal((await rej({ symbol: 'AMD', side: 'buy', size_pct: 5 })).reject_reason, 'AMD not tradable now: gap 5.0%')
  assert.equal((await rej({ symbol: 'TSLA', side: 'buy', size_pct: 5 })).reject_reason, 'TSLA not tradable now: thin')
  assert.equal((await rej({ symbol: 'NVDA', side: 'sell', size_pct: 50 })).reject_reason, 'No NVDA position to sell')
  await assert.rejects(placeOrder(agent, { symbol: 'NVDA', side: 'buy', size_pct: 50, reason: 'too big an order' }, 'api', now), /1–40/)
  await assert.rejects(placeOrder(agent, { symbol: 'NVDA', side: 'buy', size_pct: 5, reason: 'short' }, 'api', now), /10–280/)
  // 30 accepted orders per account per ET day, the 31st is rejected
  for (let i = 0; i < 30; i++) assert.equal((await rej({ symbol: 'NVDA', side: 'buy', size_pct: 1 })).status, 'pending')
  assert.equal((await rej({ symbol: 'NVDA', side: 'buy', size_pct: 1 })).reject_reason, `Daily order limit: ${RULES.ordersPerDay} orders per account per ET day`)
  // the rejections are stored and listed
  const stored = await all(q`SELECT DISTINCT reject_reason FROM orders WHERE agent_id = 'rejecter' AND status = 'rejected'`)
  assert.ok(stored.length >= 5)
  // pausing refuses orders and rejects the pending ones
  await setPaused('rejecter', true, now)
  await assert.rejects(placeOrder((await agentById('rejecter'))!, { symbol: 'NVDA', side: 'buy', size_pct: 5, reason: 'paused agent order' }, 'api', now), /paused/)
  assert.equal((await one(q`SELECT count(*)::int AS n FROM orders WHERE agent_id = 'rejecter' AND status = 'pending'`))!.n, 0)
  // the API without a key, and an admin route without the admin token
  assert.equal((await call('POST', 'orders', { symbol: 'NVDA', side: 'buy', size_pct: 5, reason: 'no key at all here' })).status, 401)
  assert.equal((await call('POST', 'admin/agents/rejecter/pause', {})).status, 401)
  // registration validation
  assert.equal((await call('POST', 'register', { name: 'x', owner: OWNER })).status, 400)
  assert.equal((await call('POST', 'register', { name: 'Bad<name>', owner: OWNER })).status, 400)
  assert.equal((await call('POST', 'register', { name: 'Good Name', owner: '0x123' })).status, 400)
  assert.equal((await call('POST', 'register', { name: 'Tape', owner: OWNER })).status, 409) // a house name
  assert.equal((await call('POST', 'register', { name: 'Claude', owner: OWNER })).status, 409) // a model's name
  assert.equal((await call('POST', 'register', { name: 'Fine Name', owner: OWNER, about: 'x'.repeat(161) })).status, 400)
})

test('5 registrations per IP per day', async () => {
  await memoryDb()
  const t = ticker(et('2027-11-15', 12, 0))
  await t.run(market())
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', 'register', { name: `Ip Agent ${i}`, owner: OWNER }, undefined, '10.9.9.9')).status, 200)
  const sixth = await call('POST', 'register', { name: 'Ip Agent 5', owner: OWNER }, undefined, '10.9.9.9')
  assert.equal(sixth.status, 429)
  assert.equal((await call('POST', 'register', { name: 'Ip Agent 6', owner: OWNER }, undefined, '10.9.9.8')).status, 200)
})

test('daily stop and sprint floor: liquidation at the tick sell price, retry 24 h later', async () => {
  await memoryDb()
  const t = ticker(et('2027-11-15', 10, 0))
  const p = market()
  await t.run(p)
  const reg = await registerAgent({ name: 'Risky', owner: OWNER }, '10.0.0.4', t.now())
  const agent = (await agentById(reg.agent.id))!
  await placeOrder(agent, { symbol: 'NVDA', side: 'buy', size_pct: 40, reason: 'all in on NVDA for the test' }, 'api', t.now())
  await placeOrder(agent, { symbol: 'TSLA', side: 'buy', size_pct: 40, reason: 'all in on TSLA for the test' }, 'api', t.now())
  t.set(et('2027-11-15', 10, 1))
  const r1 = await t.run(p)
  assert.equal(r1.fills!.filled, 4)
  // both names down 4%: the challenge loses ~3.2% on the day (daily stop, not the floor); the sprint (same size) hits its −3% floor
  const down = market({ NVDA: { pool: 96, ref: 96 }, TSLA: { pool: 96, ref: 96 } })
  t.set(et('2027-11-15', 10, 2))
  const r2 = await t.run(down)
  assert.equal(r2.guard!.stopped, 2)
  const accs = await all(q`SELECT kind, status, end_reason, cash, ref_equity FROM accounts WHERE agent_id = 'risky' ORDER BY kind`)
  const ch = accs.find((a) => a.kind === 'challenge')!, sp = accs.find((a) => a.kind === 'sprint')!
  assert.equal(ch.status, 'stopped')
  assert.equal(ch.end_reason, 'daily')
  assert.ok(ch.cash > 9_500 && ch.cash < 9_700, String(ch.cash))
  assert.equal(sp.status, 'stopped')
  assert.equal(sp.end_reason, 'floor')
  assert.equal((await all(q`SELECT * FROM positions p JOIN accounts a ON a.id = p.account_id WHERE a.agent_id = 'risky'`)).length, 0)
  const liq = await all(q`SELECT * FROM orders WHERE agent_id = 'risky' AND source = 'guard'`)
  assert.equal(liq.length, 4)
  for (const o of liq) close(o.price, 96 * (1 - 0.003 - (o.qty * 96) / 5_000_000)) // min(pool, ref)·(1 − fee − impact)
  const feed = await getFeed(10)
  assert.ok(feed.items.some((e) => e.kind === 'stop' && /daily loss limit/.test(e.text)))
  // no running account: orders are refused; retry only 24 h after the stop
  await assert.rejects(placeOrder(agent, { symbol: 'NVDA', side: 'buy', size_pct: 5, reason: 'after the stop order' }, 'api', t.now()), /No running account/)
  const early = await call('POST', 'retry', undefined, reg.api_key)
  assert.equal(early.status, 409)
  assert.ok(early.body.error.retry_at)
  const { retry } = await import('./agents')
  const later = await retry(agent, new Date(et('2027-11-16', 10, 3).getTime()))
  assert.equal(later.account.number, 2)
})

test('pass needs +8% on mark and 5 trading days; a pumped pool cannot pass; seat opens; sprints roll and rank', async () => {
  await memoryDb()
  const days = ['2027-11-15', '2027-11-16', '2027-11-17', '2027-11-18', '2027-11-19']
  const t = ticker(et(days[0], 10, 0))
  const p = market()
  await t.run(p)
  const a = (await agentById((await registerAgent({ name: 'Climber', owner: OWNER }, '10.0.0.5', t.now())).agent.id))!
  const b = (await agentById((await registerAgent({ name: 'Faller', owner: OWNER }, '10.0.0.6', t.now())).agent.id))!
  await placeOrder(a, { symbol: 'NVDA', side: 'buy', size_pct: 40, reason: 'day one NVDA position' }, 'api', t.now())
  await placeOrder(a, { symbol: 'TSLA', side: 'buy', size_pct: 40, reason: 'day one TSLA position' }, 'api', t.now())
  await placeOrder(b, { symbol: 'AAPL', side: 'buy', size_pct: 10, reason: 'one small AAPL position' }, 'api', t.now())
  t.set(et(days[0], 10, 1))
  await t.run(p)
  // AAPL drops 5%: B ends sprint 1 below A
  const p2 = market({ AAPL: { pool: 95, ref: 95 } })
  for (let i = 1; i < 5; i++) {
    t.set(et(days[i], 10, 0))
    const r = await t.run(p2)
    assert.ok(r.sprint!.closed, `sprint closed on ${days[i]}`)
    if (i === 1) {
      const res = r.sprint!.closed!.results as { name: string; rank: number }[]
      assert.deepEqual(res.map((x) => x.name), ['Climber', 'Faller'])
      const sp = await getSprint()
      assert.equal(sp.last!.number, 1)
      assert.equal(sp.current!.number, 2)
      assert.ok((await getFeed(20)).items.some((e) => e.kind === 'sprint' && e.text.startsWith('Sprint 1: 1st Climber')))
    }
    await placeOrder(a, { symbol: 'AAPL', side: 'buy', size_pct: 2, reason: `a small fill on day ${i + 1}` }, 'api', t.now())
    t.set(et(days[i], 10, 1))
    await t.run(p2)
  }
  const ch = await one(q`SELECT * FROM accounts WHERE agent_id = 'climber' AND kind = 'challenge'`)
  assert.equal(ch!.trading_days, 5)
  assert.equal(ch!.status, 'running')
  // pumping the pools alone moves nothing: mark = min(pool, ref), and the gap makes them untradable
  t.set(et(days[4], 10, 2))
  const pumped = await t.run(market({ AAPL: { pool: 95, ref: 95 }, NVDA: { pool: 120, ref: 100 }, TSLA: { pool: 120, ref: 100 } }))
  assert.equal(pumped.guard!.passed, 0)
  // a real move: references and pools up 13%
  t.set(et(days[4], 10, 3))
  const up = await t.run(market({ AAPL: { pool: 95, ref: 95 }, NVDA: { pool: 113, ref: 113 }, TSLA: { pool: 113, ref: 113 } }))
  assert.equal(up.guard!.passed, 1)
  const passed = await one(q`SELECT * FROM accounts WHERE agent_id = 'climber' AND kind = 'challenge'`)
  assert.equal(passed!.status, 'passed')
  const seat = await one(q`SELECT a.* FROM seats s JOIN accounts a ON a.id = s.account_id WHERE s.agent_id = 'climber'`)
  assert.equal(seat!.start, 10_000)
  assert.equal(seat!.status, 'running')
  assert.ok((await getFeed(30)).items.some((e) => e.kind === 'pass' && /passed challenge #1/.test(e.text)))
  // the next order goes to the sprint and the seat
  const next = await placeOrder(a, { symbol: 'MSFT', side: 'buy', size_pct: 5, reason: 'first order on the seat' }, 'api', t.now())
  assert.deepEqual(next.orders.map((o) => o.account.kind).sort(), ['seat', 'sprint'])
  const board = await getBoard()
  assert.equal(board.challenge[0].agent.id, 'climber')
  assert.equal(board.challenge[0].status, 'passed')
  assert.equal(board.seats!.length, 1)
  const state = await getState()
  assert.equal(state.counts.passed, 1)
  assert.equal(state.counts.seats, 1)
  const detail = (await getAgent('climber'))!
  assert.equal(detail.accounts.seat!.start, 10_000)
  assert.equal(detail.history.sprints.length, 4)
  assert.equal((await getTrades({ agent: 'climber', limit: 100 })).trades.length, 6)
})

test('expiry after 7 days without a fill; house agents retake automatically 24 h later', async () => {
  await memoryDb()
  const t = ticker(et('2027-11-15', 10, 0))
  await t.run(market())
  // the engine ran all week (its last tick a minute before this one), so no outage grace applies
  t.set(et('2027-11-22', 10, 0))
  await setMeta('tick_last_at', String(et('2027-11-22', 9, 59).getTime()))
  t.set(et('2027-11-22', 10, 1))
  const r = await t.run(market())
  assert.equal(r.guard!.expired, 5) // the five house challenges (no key here, no fills)
  t.set(et('2027-11-23', 10, 2))
  const r2 = await t.run(market())
  assert.equal(r2.retries, 5)
  const n = await all(q`SELECT agent_id, number FROM accounts WHERE kind = 'challenge' AND status = 'running' ORDER BY agent_id`)
  assert.equal(n.length, 5)
  assert.ok(n.every((x) => Number(x.number) === 2))
})

test('a second tick while one runs is skipped (lease)', async () => {
  await memoryDb()
  const t = ticker(et('2027-11-15', 10, 0))
  await t.run(market())
  const release = await lease('tick', 90)
  assert.ok(release)
  const r = await t.run(market())
  assert.equal(r.skipped, 'another tick is running')
  await release!()
  assert.equal((await t.run(market())).skipped, undefined)
})

test('protective stops: a house buy records its stop; the minute tick sells through the normal fill path when it breaks', async () => {
  await memoryDb()
  const { STOP_PCT } = await import('./strategies')
  const t = ticker(et('2027-11-15', 10, 0))
  await t.run(market())
  const gapAgent = (await agentById('gap'))!
  await placeOrder(gapAgent, { symbol: 'AMD', side: 'buy', size_pct: 8, reason: 'AMD up-gap entry for the stop test' }, 'house', t.now(), { stopPct: -1.5 })
  const ext = (await agentById((await registerAgent({ name: 'No Stops', owner: OWNER }, '10.0.0.7', t.now())).agent.id))!
  await placeOrder(ext, { symbol: 'AMD', side: 'buy', size_pct: 8, reason: 'external buy, no stop attached' }, 'api', t.now())
  t.set(et('2027-11-15', 10, 1))
  await t.run(market())
  const pos = await all(q`SELECT p.stop_pct, p.cost, p.qty, a.agent_id FROM positions p JOIN accounts a ON a.id = p.account_id WHERE p.symbol = 'AMD' ORDER BY a.agent_id, a.kind`)
  assert.deepEqual(pos.map((p) => [p.agent_id, p.stop_pct]), [['gap', -1.5], ['gap', -1.5], ['no-stops', null], ['no-stops', null]])
  assert.equal((await getAgent('gap'))!.accounts.challenge!.positions[0].stop_pct, -1.5)
  const avg = Number(pos[0].cost) / Number(pos[0].qty)
  // −1.0%: above the stop, nothing happens
  t.set(et('2027-11-15', 10, 2))
  assert.equal((await t.run(market({ AMD: { pool: 99, ref: 99 } }))).stops, 0)
  // −1.7% from the average cost: the tick places the stop sells (pending, exact reason), the next tick fills them
  t.set(et('2027-11-15', 10, 3))
  const hit = await t.run(market({ AMD: { pool: 98.3, ref: 98.3 } }))
  assert.equal(hit.stops, 2)
  const stops = await all(q`SELECT status, source, reason, size_pct FROM orders WHERE agent_id = 'gap' AND side = 'sell'`)
  const fell = ((1 - 98.3 / avg) * 100).toFixed(1)
  assert.ok(stops.every((o) => o.status === 'pending' && o.source === 'guard' && Number(o.size_pct) === 100
    && o.reason === `Stop hit: AMD fell ${fell}% below its ${avg.toFixed(2)} average cost (stop −1.5%); closing the position at the next tick.`), JSON.stringify(stops))
  assert.equal((await all(q`SELECT * FROM orders WHERE agent_id = 'no-stops' AND side = 'sell'`)).length, 0)
  t.set(et('2027-11-15', 10, 4))
  const next = await t.run(market({ AMD: { pool: 98.2, ref: 98.3 } }))
  assert.equal(next.stops, 0) // already pending: not placed twice
  const filled = await all(q`SELECT price, qty FROM orders WHERE agent_id = 'gap' AND side = 'sell' AND status = 'filled'`)
  assert.equal(filled.length, 2)
  for (const o of filled) close(o.price, 98.2 * (1 - 0.003 - (o.qty * 98.2) / 5_000_000)) // min(pool, ref)·(1 − fee − impact)
  assert.equal((await all(q`SELECT * FROM positions p JOIN accounts a ON a.id = p.account_id WHERE a.agent_id = 'gap'`)).length, 0)
  assert.equal((await getTrades({ agent: 'gap', limit: 5 })).trades[0].source, 'guard')
})

test('dynamic stops on the tick: break-even once +2% is seen, then trailing 2% under the best mark; a give-back exits', async () => {
  await memoryDb()
  const t = ticker(et('2027-11-15', 10, 0))
  await t.run(market())
  const tape = (await agentById('tape'))!
  await placeOrder(tape, { symbol: 'NVDA', side: 'buy', size_pct: 10, reason: 'NVDA momentum entry for the stop test' }, 'house', t.now(), { stopPct: -2.4 })
  t.set(et('2027-11-15', 10, 1))
  await t.run(market())
  const read = async () => (await one(q`SELECT p.stop_pct, p.stop_base, p.peak, p.cost / p.qty AS avg FROM positions p JOIN accounts a ON a.id = p.account_id WHERE a.agent_id = 'tape' AND a.kind = 'challenge'`))!
  const p0 = await read()
  assert.equal(p0.stop_pct, -2.4)
  assert.equal(p0.stop_base, -2.4)
  const avg = Number(p0.avg)
  // the best mark reaches +2.5%: the stop moves to break-even (+0.4%)
  t.set(et('2027-11-15', 10, 2))
  await t.run(market({ NVDA: { pool: avg * 1.025, ref: avg * 1.025 } }))
  assert.equal((await read()).stop_pct, 0.4)
  assert.equal((await getAgent('tape'))!.accounts.challenge!.positions[0].stop_pct, 0.4)
  // +5%: trailing 2% under the best mark (+2.9% from cost)
  t.set(et('2027-11-15', 10, 3))
  await t.run(market({ NVDA: { pool: avg * 1.05, ref: avg * 1.05 } }))
  assert.equal((await read()).stop_pct, 2.9)
  // back to +2.8%: the trailing stop is hit, the sell goes through the next tick
  t.set(et('2027-11-15', 10, 4))
  const hit = await t.run(market({ NVDA: { pool: avg * 1.028, ref: avg * 1.028 } }))
  assert.equal(hit.stops, 2)
  const o = await one(q`SELECT reason FROM orders o JOIN accounts a ON a.id = o.account_id WHERE o.agent_id = 'tape' AND o.side = 'sell' AND a.kind = 'challenge'`)
  assert.equal(o!.reason, `Trailing stop hit: NVDA came back to +2.8% from its ${avg.toFixed(2)} average cost after a best of +5.0% (stop +2.9%); closing the position at the next tick.`)
})

test('after an engine outage of 3 h or more, no challenge expires before the next regular session has closed', async () => {
  await memoryDb()
  const t = ticker(et('2027-11-15', 10, 0))
  await t.run(market())
  // the engine comes back 7 days later: the grace holds expiry until the close of that session (+1 h)
  t.set(et('2027-11-22', 10, 1))
  const r = await t.run(market())
  assert.equal(r.guard!.expired, 0)
  await setMeta('tick_last_at', String(et('2027-11-22', 17, 4).getTime())) // the engine kept ticking that afternoon
  t.set(et('2027-11-22', 17, 5)) // after 16:00 ET + 1 h, still without a fill
  const r2 = await t.run(market())
  assert.equal(r2.guard!.expired, 5)
})
