import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { memoryDb, market, sources, et, type Px } from './testkit'
import { all, one, q, getMeta, setMeta } from './db'
import { runTick } from './tick'
import { runHouseRound, dueAgent, systemPrompt, parseReview, scrub, badNumbers, noteClaimsOtherTrades, contradictions, polish, listy, figuresOf, tickSignals, genericNote, EXAMPLES, RULES_ONLY_NOTE, bindRules, type Figures } from './house'
import { BY_SYMBOL, UNIVERSE } from './universe'
import { agentById } from './agents'
import { P } from './strategies'

// These tests pin the model review on Tape's NVDA breakout; Tape's 30% S&P 500 base (v11) is pinned in strategies.test.ts.
P.v7.tape.base = 0
import { placeOrder } from './orders'
import { resolveModel, extractJson } from './llm'
import { getAgent, getFeed } from './read'
import { type StrategyCtx } from './strategies'

// The round tests run in the v7 daily window (15:20–15:50 ET): Tape's round at 15:30 sees NVDA close at a new 20-day high.
const OPEN_TIME = et('2027-11-15', 15, 30) // a Monday, inside the daily window
const body = (req: IncomingMessage) => new Promise<string>((ok) => { let s = ''; req.on('data', (d) => (s += d)); req.on('end', () => ok(s)) })
type Mode = { pollinations: 'ok' | 'fail' | 'junk' | '429' | { content: unknown }; llm7: 'ok' | 'fail' | 'junk' | 'quota' | { content: unknown } }

/** Stand-ins for Pollinations (/openai) and llm7.io (/v1/chat/completions). */
async function stub(mode: Mode) {
  const calls: { provider: string; body: Record<string, unknown> }[] = []
  const server = createServer(async (req, res) => {
    const b = JSON.parse((await body(req)) || '{}')
    res.setHeader('content-type', 'application/json')
    const provider = req.url === '/openai' ? 'pollinations' : req.url === '/v1/chat/completions' ? 'llm7' : null
    if (!provider) { res.statusCode = 404; return res.end('{}') }
    calls.push({ provider, body: b })
    const m = provider === 'pollinations' ? mode.pollinations : mode.llm7
    if (m === 'fail') { res.statusCode = 500; return res.end(JSON.stringify({ error: 'upstream down' })) }
    if (m === '429') { res.statusCode = 429; res.setHeader('retry-after', '120'); return res.end(JSON.stringify({ error: 'Too many requests' })) }
    if (m === 'quota') { res.statusCode = 429; return res.end(JSON.stringify({ error: 'Daily token quota exceeded. Retry after 88547 seconds' })) }
    const content = typeof m === 'object' ? JSON.stringify(m.content) : m === 'junk' ? 'I think NVDA looks good today.' : provider === 'pollinations'
      ? JSON.stringify({ note: 'NVDA leads at +3.0% vs SPY +0.5%; taking the momentum entry a little smaller.', orders: [{ symbol: 'NVDA', side: 'buy', size_pct: 12, reason: 'NVDA is +3.0% vs SPY +0.5% and above its 102.20 mark 15 minutes ago: momentum entry at 12%, out below −2%.' }] })
      : JSON.stringify({ note: 'Strength in NVDA vs the index.', orders: [{ symbol: 'NVDA', action: 'buy', percentage: 10 }, { symbol: 'ZZZ', action: 'buy', percentage: 5, reason: 'not a real symbol at all' }] })
    const model = provider === 'pollinations' ? 'gpt-oss-20b' : 'mistral-Nemo-Instruct-2407'
    res.end(JSON.stringify({ model, choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 70 } }))
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  process.env.POLLINATIONS_URL = `${base}/openai`
  process.env.LLM7_URL = `${base}/v1/chat/completions`
  process.env.POLLINATIONS_GAP_MS = '0'
  return { calls, close: () => new Promise<void>((ok) => server.close(() => ok())) }
}

/** 120 daily closes per symbol: flat around 100 (±1%), SPY and QQQ quiet (±0.1%), NVDA rising from 80 to 100 (±1.25%). */
export function dailySeries(): Record<string, number[]> {
  const wig = (base: number[], w: number) => base.map((v, i) => +(v * (i % 2 ? 1 + w : 1 - w)).toFixed(4))
  const out: Record<string, number[]> = {}
  for (const a of UNIVERSE) out[a.symbol] = wig(Array(120).fill(100), 0.01)
  out.SPY = wig(Array(120).fill(100), 0.001)
  out.QQQ = wig(Array(120).fill(100), 0.001)
  out.NVDA = wig(Array.from({ length: 120 }, (_, i) => 80 + (20 * i) / 119), 0.0125)
  return out
}
/** Monday: the daily closes, then ticks at 15:10 ET (NVDA 104), 15:20 (102.20) and 15:30 (103, SPY +0.5%): Tape's breakout on NVDA. */
async function setup(o: { closes?: boolean } = {}) {
  await memoryDb()
  const now: Record<string, Px> = market({ NVDA: { pool: 103, ref: 103 }, SPY: { pool: 100.5, ref: 100.5 } })
  await runTick({ now: () => et('2027-11-15', 15, 10), read: sources(market({ NVDA: { pool: 104, ref: 104 }, SPY: { pool: 100.5, ref: 100.5 } })) })
  if (o.closes !== false) await setMeta('daily6mo', JSON.stringify({ at: Date.now(), day: '2027-11-15', series: dailySeries() }))
  await runTick({ now: () => et('2027-11-15', 15, 20), read: sources(market({ NVDA: { pool: 102.2, ref: 102.2 }, SPY: { pool: 100.5, ref: 100.5 } })) })
  const t = et('2027-11-15', 15, 30)
  await runTick({ now: () => t, read: sources(now) })
  return { t, now }
}

test('model ids and JSON extraction', () => {
  const ids = ['anthropic/claude-sonnet-5', 'anthropic/claude-sonnet-4.6', 'openai/gpt-6.1-sol', 'x-ai/grok-4.6', 'x-ai/grok-4.6:batch']
  assert.equal(resolveModel('openai/gpt-6.1-sol', ids), 'openai/gpt-6.1-sol')
  assert.equal(resolveModel('anthropic/claude-sonnet-5.5', ids), 'anthropic/claude-sonnet-5')
  assert.equal(resolveModel('x-ai/grok-4.7', ids), 'x-ai/grok-4.6')
  assert.equal(resolveModel('google/gemini-3.8-flash', ids), null)
  assert.deepEqual(extractJson('sure:\n```json\n{"note":"x","orders":[]}\n```'), { note: 'x', orders: [] })
})

test('house slots: offsets 0, 6, 12, 18, 24 in each 30-minute window, once each', () => {
  const agents = [{ id: 'tape', slot: 0 }, { id: 'pivot', slot: 6 }, { id: 'drift', slot: 12 }, { id: 'fade', slot: 18 }, { id: 'gap', slot: 24 }]
  const w = new Date('2027-11-15T15:00:00Z')
  assert.equal(dueAgent(new Date('2027-11-15T15:00:20Z'), agents, new Set())?.id, 'tape')
  assert.equal(dueAgent(new Date('2027-11-15T15:05:00Z'), agents, new Set([`tape@${w.toISOString()}`])), null)
  assert.equal(dueAgent(new Date('2027-11-15T15:13:00Z'), agents, new Set([`tape@${w.toISOString()}`]))?.id, 'pivot')
  assert.equal(dueAgent(new Date('2027-11-15T15:31:00Z'), agents, new Set([`tape@${w.toISOString()}`]))?.id, 'tape')
  const p = systemPrompt({ name: 'Tape', style: 'Momentum: buys the strongest names on the day, cuts losers fast.' })
  assert.match(p, /You are Tape/)
  assert.match(p, /Style \(guidance\): Momentum/)
  assert.ok(p.split('\n').length <= 10, 'rules in a handful of short lines')
  assert.doesNotMatch(p, /New York/)
})

test('reading a review: lenient fields, candidate reasons as fallback, unusable orders dropped, the cap respected', () => {
  const ctx: StrategyCtx = {
    now: OPEN_TIME, session: 'open', equity: 100_000, cash: 70_000,
    market: { NVDA: { symbol: 'NVDA', tradable: true, price: 103, change: 3, gap: 3, last15: 102 }, AMD: { symbol: 'AMD', tradable: false, price: 500, change: 1, gap: 1, last15: 499 }, MU: { symbol: 'MU', tradable: true, price: 700, change: 0, gap: 0, last15: 700 }, COST: { symbol: 'COST', tradable: true, price: 1000, change: 2, gap: 2, last15: 990 } },
    held: [{ symbol: 'MU', qty: 50, avg: 690, price: 700, value: 35_000, weight: 35, pnlPct: 1.4, soldSinceBuy: false }],
  }
  const cands = [
    { symbol: 'NVDA', side: 'buy' as const, size_pct: 15, reason: 'NVDA is +3.0% on the day vs SPY +0.5%: momentum entry at 15%.', signal: { change_pct: 3 } },
    { symbol: 'MU', side: 'buy' as const, size_pct: 10, reason: 'MU is flat at 700.00: adding 10%.', signal: { change_pct: 0 } },
  ]
  const r = parseReview(JSON.stringify({ note: 'x'.repeat(400), orders: [
    { symbol: 'nvda', action: 'buy', percentage: 12, reason: 'looks strong' }, // no number: the candidate's reason
    { symbol: 'AMD', side: 'buy', size_pct: 5, reason: 'AMD +1% on the day' }, // not tradable
    { symbol: 'TSLA', side: 'sell', size_pct: 50, reason: 'TSLA is weak at −2%' }, // not held (and not in the table)
    { symbol: 'MU', side: 'buy', size_pct: 20, reason: 'MU flat at 700.00, adding 20%' }, // clipped to the 40% cap
    { symbol: 'COST', side: 'buy', size_pct: 10, reason: 'COST +2% on the day, above 990' }, // a third buy: the rule set proposed two
  ] }), ctx, cands)
  assert.equal(r.note.length, 300)
  assert.deepEqual(r.orders.map((o) => [o.symbol, o.side, o.size_pct]), [['NVDA', 'buy', 12], ['MU', 'buy', 4.5]])
  assert.equal(r.orders[0].reason, cands[0].reason)
  assert.equal(r.dropped.length, 3)
  assert.equal(r.dropped[2].why, 'more buys than the rule set proposed')
  // sentences that restate the rules are cut
  assert.equal(scrub('SPY is up 0.99% and QQQ 1.97%. All three are tradable and within the 40% equity limit. I placed the orders as suggested.'), 'SPY is up 0.99% and QQQ 1.97%.')
  const sc = parseReview(JSON.stringify({ note: 'Within the 40% limit we buy. NVDA leads at +3.0%.', orders: [{ symbol: 'NVDA', side: 'buy', size_pct: 12, reason: '12% fits the size limits.' }] }), ctx, cands)
  assert.equal(sc.note, 'NVDA leads at +3.0%.')
  const nb = parseReview(JSON.stringify({ note: 'TSM leads on the 1\u2011day move. Rotating in at 20% per rule\u2011set.', orders: [] }), ctx, cands)
  assert.equal(nb.note, 'TSM leads on the 1-day move.')
  assert.equal(sc.orders[0].reason, cands[0].reason)
  // no candidates: the model can't buy, and can't sell either unless the agent's own stop or target would
  const solo = parseReview(JSON.stringify({ note: 'MU stalls.', orders: [{ symbol: 'COST', side: 'buy', size_pct: 10, reason: 'COST +2% on the day' }, { symbol: 'MU', side: 'sell', size_pct: 50, reason: 'MU flat at 700.00 for the day, halving it' }] }), ctx, [])
  assert.deepEqual(solo.orders, [])
  assert.deepEqual(solo.dropped.map((d) => d.why), ['more buys than the rule set proposed', 'a sell the rule set did not propose'])
  const gapTarget = parseReview(JSON.stringify({ note: 'MU flat.', orders: [{ symbol: 'MU', side: 'sell', size_pct: 100, reason: 'MU is +1.40% from its average cost of 690.00: target.' }] }), ctx, [], undefined, 'fade')
  assert.deepEqual(gapTarget.orders, []) // Fade's target is +4%: +1.4% doesn't trigger it
  const stopped = { ...ctx, held: [{ ...ctx.held[0], pnlPct: -2.1, heldMin: 15 * 1440 }] }
  const tapeStop = parseReview(JSON.stringify({ note: '', orders: [{ symbol: 'MU', side: 'sell', size_pct: 100, reason: 'Taking profits on MU at 700.00.' }] }), stopped, [], undefined, 'fade')
  assert.deepEqual(tapeStop.orders.map((o) => [o.symbol, o.side]), [['MU', 'sell']]) // Fade's two-week exit allows it
  assert.match(tapeStop.orders[0].changed!, /"Taking profits" on MU at -2\.10% from cost/) // …but "profits" on a position below cost is replaced
  assert.match(tapeStop.orders[0].reason, /^MU is -2\.10% from its average cost/)
  assert.throws(() => parseReview('no json here', ctx, cands))
  assert.throws(() => parseReview('{"verdict": "buy"}', ctx, cands))
  assert.deepEqual(parseReview('{"note": "Holding.", "orders": []}', ctx, cands).orders, [])
})

test('a hybrid round: the rule set proposes, GPT-OSS 20B (Pollinations) reviews, orders fill on the next tick', async () => {
  const { t, now } = await setup()
  const s = await stub({ pollinations: 'ok', llm7: 'ok' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 30_000) })
    assert.equal(r.agent, 'tape')
    assert.equal(r.decided_by, 'model', JSON.stringify(r))
    assert.equal(r.model, 'gpt-oss-20b')
    assert.deepEqual(r.candidates!.map((c) => [c.side, c.symbol, c.size_pct]), [['buy', 'NVDA', 19.8]]) // 0.5% of daily swing for NVDA's ~2.5% moves
    assert.match(r.candidates![0].reason, /^NVDA closes at a 20-day high \(103\.00, \+\d+\.\d% over 20 days\), above its 50-day average \(\d+\.\d\d\): riding the breakout at 19\.8% of equity, out under its 10-day low\.$/)
    const call = s.calls[0]
    assert.equal(call.provider, 'pollinations')
    assert.equal(call.body.model, 'openai-fast')
    assert.deepEqual(call.body.response_format, { type: 'json_object' })
    assert.equal(call.body.reasoning_effort, 'low')
    const msgs = call.body.messages as { content: string }[]
    assert.match(msgs[0].content, /Breakouts/)
    assert.match(msgs[1].content, /^1\. buy NVDA 19\.8%: "NVDA closes at a 20-day high/m)
    assert.match(msgs[1].content, /^NVDA price=103\.00 chg=\+3\.00 rs=\+2\.50 high20=103\.00 ma50=\d+\.\d\d low10=\d+\.\d\d ret20=\+\d+\.\d\d$/m)
    assert.match(msgs[1].content, /^SPY price=100\.50 chg=\+0\.50$/m) // no "vs SPY" for the benchmarks themselves
    assert.doesNotMatch(msgs[1].content, /^(TSLA|AAPL|MU|COST) /m) // only SPY, QQQ, held, candidates and eligible names
    const tokens = (msgs[0].content.length + msgs[1].content.length) / 4
    assert.ok(tokens < 1_500, `prompt ~${Math.round(tokens)} tokens`)
    assert.match(msgs[0].content, /ACME closes at a 20-day high/) // Tape's example reasons (made-up ticker)
    assert.match(msgs[1].content, /- Challenge #1: equity=\d+\.00 cash=\d+\.00 return_pct=\+0\.00 to_floor_pct=5\.00 to_target_pct=8\.00 day_loss_left_pct=3\.00 trading_days=0/)
    assert.doesNotMatch(msgs[1].content, /New York/)
    const round = await one(q`SELECT * FROM rounds WHERE agent_id = 'tape'`)
    assert.equal(round!.decided_by, 'model')
    assert.equal(round!.model, 'gpt-oss-20b')
    assert.equal(round!.model_label, 'GPT-OSS 20B')
    assert.equal(round!.tokens_in, 900)
    assert.match(round!.note, /NVDA leads at \+3\.0%/)
    const orders = await all(q`SELECT status, size_pct, reason, source FROM orders WHERE agent_id = 'tape'`)
    assert.equal(orders.length, 2) // challenge + sprint
    assert.ok(orders.every((o) => o.status === 'pending' && Number(o.size_pct) === 19.8 && o.source === 'house'))
    assert.match(orders[0].reason, /^NVDA is \+3\.0% vs SPY \+0\.5%/)
    // the same slot never runs twice, and nobody else is due yet
    assert.equal((await runHouseRound({ now: new Date(t.getTime() + 60_000) })).skipped, 'no house agent due')
    await runTick({ now: () => new Date(t.getTime() + 61_000), read: sources(now) })
    const d = (await getAgent('tape'))!
    assert.equal(d.accounts.challenge!.positions[0].symbol, 'NVDA')
    assert.equal(d.rounds![0].decided_by, 'model')
    assert.equal(d.rounds![0].model_label, 'GPT-OSS 20B')
    assert.equal(d.rounds![0].candidates[0].symbol, 'NVDA')
    assert.equal(d.agent.model_label, 'GPT-OSS 20B')
    assert.equal(d.agent.model, 'gpt-oss-20b')
    assert.equal(d.trades[0].source, 'house')
    assert.ok((await getFeed(10)).items.some((e) => e.kind === 'note' && e.agent?.id === 'tape' && /NVDA leads/.test(e.text)))
    // weekend: nothing tradable, no round is made up
    const sat = et('2027-11-20', 12, 0)
    await runTick({ now: () => sat, read: sources(market()) })
    assert.equal((await runHouseRound({ now: new Date(sat.getTime() + 10_000) })).skipped, 'no symbol is tradable now')
  } finally { await s.close() }
})

test('Pollinations rate-limited (429, Retry-After): the other model answers and the round records it', async () => {
  const { t } = await setup()
  const s = await stub({ pollinations: '429', llm7: 'ok' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 30_000), agent: 'tape' })
    assert.equal(r.decided_by, 'model')
    assert.equal(r.model, 'mistral-Nemo-Instruct-2407')
    assert.match(r.errors![0], /pollinations: HTTP 429, retry after 120 s/)
    assert.ok(Number(await getMeta('pollinations_next_at')) > Date.now() + 100_000) // honoured by the next call
    const orders = await all(q`SELECT symbol, size_pct, reason, status FROM orders WHERE agent_id = 'tape' ORDER BY id`)
    assert.deepEqual([...new Set(orders.map((o) => o.symbol))], ['NVDA']) // ZZZ dropped before the order path
    assert.ok(orders.every((o) => Number(o.size_pct) === 19.8))
    assert.match(orders[0].reason, /^NVDA closes at a 20-day high \(103\.00, \+\d+\.\d% over 20 days\), above its 50-day average \(\d+\.\d\d\): riding the breakout at 19\.8% of equity, out under its 10-day low\.$/) // no reason given: the rule set's, with its numbers
    const round = await one(q`SELECT model_label, results, note FROM rounds WHERE agent_id = 'tape'`)
    assert.equal(round!.model_label, 'Mistral Nemo')
    assert.equal(round!.note, 'Buying NVDA at 19.8% of equity: +3.00% on the day, +2.50 pts vs SPY.') // ZZZ was dropped: the note says what happened
    assert.ok((round!.results as { note_rebuilt?: string }[]).some((x) => x.note_rebuilt === 'an order was dropped'))
    assert.ok((round!.results as { why?: string }[]).some((x) => x.why === 'unknown symbol ZZZ'))
  } finally { await s.close() }
})

test('no model answers usable JSON: the rule set trades alone and says so', async () => {
  const { t } = await setup()
  const s = await stub({ pollinations: 'junk', llm7: 'fail' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 30_000), agent: 'tape' })
    assert.equal(r.decided_by, 'rules')
    assert.equal(r.model, null)
    assert.equal(r.note, RULES_ONLY_NOTE)
    assert.equal(r.errors!.length, 2)
    const orders = await all(q`SELECT size_pct, reason FROM orders WHERE agent_id = 'tape'`)
    assert.equal(orders.length, 2)
    assert.ok(orders.every((o) => Number(o.size_pct) === 19.8 && /^NVDA closes at a 20-day high \(103\.00, \+\d+\.\d% over 20 days\), above its 50-day average \(\d+\.\d\d\): riding the breakout at 19\.8% of equity, out under its 10-day low\.$/.test(o.reason)))
    const round = await one(q`SELECT decided_by, model, note FROM rounds WHERE agent_id = 'tape'`)
    assert.deepEqual({ ...round }, { decided_by: 'rules', model: null, note: RULES_ONLY_NOTE })
    // Pivot with no signal and no model: a hold, said plainly
    const p = await runHouseRound({ now: new Date(t.getTime() + 4 * 60_000), agent: 'pivot' })
    assert.equal(p.decided_by, 'rules')
  } finally { await s.close() }
})

test('number guard: a figure must belong to the symbol it is attached to, the order, the accounts or a rule', () => {
  const figs: Figures = {
    accounts: [{ label: 'Challenge #1', equity: 10000, ref_equity: 10000, cash: 10000, return_pct: 0, to_floor_pct: 5, to_target_pct: 8, day_loss_left_pct: 3, trading_days: 0 }],
    symbols: {
      MU: { symbol: 'MU', tradable: true, reason: null, price: 779.72, pool: 776.97, change_1d_pct: 6.83, rs_vs_spy_pts: 5.89, gap_pct: -0.35, vs_close_pct: 6.83, price_15m_ago: 778.1, weight_pct: null, avg_cost: null, pnl_pct: null },
      SPY: { symbol: 'SPY', tradable: true, reason: null, price: 757.38, pool: 755.71, change_1d_pct: 0.94, rs_vs_spy_pts: 0, gap_pct: -0.22, vs_close_pct: 0.94, price_15m_ago: 757, weight_pct: null, avg_cost: null, pnl_pct: null },
    },
  }
  // the production bug: SPY's move given as MU's relative strength
  assert.deepEqual(badNumbers('MU is up today +6.83% (vs SPY +5.89%), momentum entry.', figs, { symbol: 'MU', sizePct: 12 }), ['+5.89%'])
  assert.deepEqual(badNumbers('MU is +6.83% on the day vs SPY +0.94%, 5.89 pts ahead, at 779.72; entry at 12%, out below −2%.', figs, { symbol: 'MU', sizePct: 12 }), [])
  assert.deepEqual(badNumbers('MU at 790.00 is +7.1% on the day.', figs, { symbol: 'MU' }), ['790.00', '+7.1%'])
  assert.deepEqual(badNumbers('MU +6.8% leads; SPY at 757.4, up 0.94%.', figs, { symbol: null }), []) // rounding as written is fine
  assert.deepEqual(badNumbers('SPY +5% today.', figs, { symbol: 'MU' }), ['+5%']) // a rule constant can't stand for SPY's move
  assert.deepEqual(badNumbers('Equity 10000.00, 5.00% above the floor, 15 min of history, day 2 of 5.', figs, { symbol: null }), [])
})

test('notes: a hold never reads as a trade; trades named must be the ones that went through', () => {
  assert.equal(noteClaimsOtherTrades('I allocated 12% of equity to buy MU.', []), true)
  assert.equal(noteClaimsOtherTrades('MU leads the session; waiting.', []), false)
  assert.equal(noteClaimsOtherTrades('Buying MU at +6.83% vs SPY +0.94%.', [{ symbol: 'MU' }]), false)
  assert.equal(noteClaimsOtherTrades('Buying MU and AMD on strength.', [{ symbol: 'MU' }]), true)
  assert.equal(noteClaimsOtherTrades('NVDA leads at +3.0% vs SPY +0.5%; taking the momentum entry a little smaller.', [{ symbol: 'NVDA' }]), false)
  // the "15-min price unavailable" phrasing never survives
  const ctx = { now: OPEN_TIME, session: 'open' as const, equity: 10_000, cash: 10_000, held: [], market: { NVDA: { symbol: 'NVDA', tradable: true, price: 103, change: 3, gap: 3, last15: null } } }
  const r = parseReview(JSON.stringify({ note: 'The 15-min price is unavailable for every name. NVDA leads at +3.00%.', orders: [] }), ctx, [])
  assert.equal(r.note, 'NVDA leads at +3.00%.')
  assert.equal(scrub('Price 15 min ago: n/a. Holding.'), 'Holding.')
})

test('stubbed round: wrong numbers in the reason and the note are replaced; the note is rebuilt from the fill', async () => {
  const { t } = await setup()
  const s = await stub({ pollinations: { content: { note: 'NVDA +3.00% while SPY +2.50% lags.', orders: [{ symbol: 'NVDA', side: 'buy', size_pct: 15, reason: 'NVDA is up +3.00% today (vs SPY +2.50%), momentum entry at 15%.' }] } }, llm7: 'fail' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 30_000), agent: 'tape' })
    assert.equal(r.decided_by, 'model')
    const orders = await all(q`SELECT reason, size_pct FROM orders WHERE agent_id = 'tape'`)
    assert.ok(orders.every((o) => /^NVDA closes at a 20-day high \(103\.00, \+\d+\.\d% over 20 days\), above its 50-day average \(\d+\.\d\d\): riding the breakout at 19\.8% of equity, out under its 10-day low\.$/.test(o.reason) && Number(o.size_pct) === 19.8))
    const round = await one(q`SELECT note, results FROM rounds WHERE agent_id = 'tape'`)
    assert.equal(round!.note, 'Buying NVDA at 19.8% of equity: +3.00% on the day, +2.50 pts vs SPY.')
    const res = round!.results as { changed?: string; why?: string; note_rebuilt?: string }[]
    assert.ok(res.some((x) => x.changed === 'NVDA' && x.why === 'reason: +2.50%'))
    assert.ok(res.some((x) => x.note_rebuilt === 'note: +2.50%'))
  } finally { await s.close() }
})

test('stubbed round: a model buy beyond the rule set is dropped and the note says Held, with real figures', async () => {
  const { t } = await setup({ closes: false }) // no daily history yet: Tape has no breakout to see
  const s = await stub({ pollinations: { content: { note: 'I allocated 12% of equity to buy NVDA, the strongest name at +3.00%. The 15-min price is unavailable.', orders: [{ symbol: 'NVDA', side: 'buy', size_pct: 12, reason: 'NVDA +3.00% on the day, strongest name.' }] } }, llm7: 'fail' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 30_000), agent: 'tape' })
    assert.deepEqual(r.candidates, [])
    assert.equal(r.decided_by, 'rules') // nothing proposed: no model is called (it couldn't add a trade anyway)
    assert.equal(s.calls.length, 0)
    assert.equal((await all(q`SELECT * FROM orders WHERE agent_id = 'tape'`)).length, 0)
    assert.equal(r.note, 'Held: the daily history is not loaded yet, so Tape cannot see the breakouts.')
    assert.doesNotMatch(r.note!, /unavailable|allocated/)
    const ev = (await getFeed(5)).items.find((e) => e.kind === 'note')!
    assert.equal(ev.text, r.note)
  } finally { await s.close() }
})

test('contradictions: profit/loss words vs the position, dip/strength words vs the day', () => {
  const f = (symbol: string, change: number, pnl: number | null): Figures['symbols'][string] => ({ symbol, tradable: true, reason: null, price: 100, pool: 100, change_1d_pct: change, rs_vs_spy_pts: change, gap_pct: 0, vs_close_pct: change, price_15m_ago: 100, weight_pct: pnl == null ? null : 20, avg_cost: pnl == null ? null : 100, pnl_pct: pnl })
  const figs: Figures = { accounts: [], symbols: { MU: f('MU', 2.1, -1.13), AMD: f('AMD', -1.5, 2.4), SPY: f('SPY', 0.4, null) } }
  assert.deepEqual(contradictions('Selling full position for profit taking.', figs, { symbol: 'MU', side: 'sell' }), ['"profit" on MU at -1.13% from cost'])
  assert.deepEqual(contradictions('Cutting the loss on AMD.', figs, { symbol: 'AMD', side: 'sell' }), ['"Cutting" on AMD at +2.40% from cost', '"loss" on AMD at +2.40% from cost'])
  assert.deepEqual(contradictions('Buying the dip in MU.', figs, { symbol: 'MU', side: 'buy' }), ['"dip" on MU at +2.10% on the day'])
  assert.deepEqual(contradictions('AMD shows strength and is rising.', figs, { symbol: 'AMD', side: 'buy' }), ['"strength" on AMD at -1.50% on the day', '"rising" on AMD at -1.50% on the day'])
  assert.deepEqual(contradictions('AMD ranks #1 by strength vs SPY/QQQ.', figs, { symbol: 'AMD', side: 'buy' }), []) // relative strength is fine
  assert.deepEqual(contradictions('Selling MU into its drop; AMD gains locked in.', figs, { symbol: null }), ['"drop" on MU at +2.10% on the day'])
  assert.deepEqual(contradictions('Took profits on MU.', figs, { symbol: null }), ['"profits" on MU at -1.13% from cost'])
  const deep: Figures = { accounts: [], symbols: { AMD: f('AMD', -3, -3.6) } }
  assert.deepEqual(contradictions('Selling AMD, exit at −1.5% stop.', deep, { symbol: 'AMD', side: 'sell' }), ['"exit at −1.5% stop" on AMD at -3.60% from cost'])
  assert.deepEqual(contradictions('AMD is −3.6% from cost, past the −1.5% stop: closing it.', deep, { symbol: 'AMD', side: 'sell' }), [])
})

test('stubbed round: with nothing proposed the model is not asked, so it cannot add a sell; the note says what the rule set saw', async () => {
  const { t, now } = await setup()
  const pivot = (await agentById('pivot'))!
  await placeOrder(pivot, { symbol: 'NVDA', side: 'buy', size_pct: 20, reason: 'NVDA ranks #1 by strength vs SPY/QQQ' }, 'house', t)
  await runTick({ now: () => new Date(t.getTime() + 60_000), read: sources(now) }) // filled at 10:01
  const s = await stub({ pollinations: 'fail', llm7: { content: { note: 'Selling NVDA for profit taking; the rotation is done.', orders: [{ symbol: 'NVDA', side: 'sell', size_pct: 100, reason: 'Selling full position for profit taking.' }] } } })
  try {
    const at = new Date(t.getTime() + 7 * 60_000)
    await runTick({ now: () => at, read: sources(now) })
    const r = await runHouseRound({ now: new Date(at.getTime() + 20_000), agent: 'pivot' })
    assert.deepEqual(r.candidates, []) // the book was set 7 minutes ago: Pivot reviews it weekly
    // nothing proposed: the model isn't even asked, so it can't sell (the parseReview tests cover a model-added sell)
    assert.equal(r.decided_by, 'rules')
    assert.equal(s.calls.length, 0)
    assert.equal((await all(q`SELECT * FROM orders WHERE agent_id = 'pivot' AND side = 'sell'`)).length, 0)
    const round = await one(q`SELECT note, results FROM rounds WHERE agent_id = 'pivot'`)
    assert.match(round!.note, /^Held: the book was set today and Pivot reviews it weekly; holding NVDA [+−]\d\.\d%\.$/)
  } finally { await s.close() }
})

test('stubbed round: a sell reason that calls a loss a profit is replaced, and the note is rebuilt from the fill', async () => {
  const { t, now } = await setup()
  const tape = (await agentById('tape'))!
  await placeOrder(tape, { symbol: 'NVDA', side: 'buy', size_pct: 10, reason: 'NVDA leads SPY on the day: momentum entry' }, 'house', t)
  await runTick({ now: () => new Date(t.getTime() + 60_000), read: sources(now) }) // bought around 103.3
  const at = new Date(t.getTime() + 6 * 60_000)
  await runTick({ now: () => at, read: sources(market({ NVDA: { pool: 95, ref: 95 }, SPY: { pool: 100.5, ref: 100.5 } })) }) // under its 10-day low (97.26)
  const s = await stub({ pollinations: { content: { note: 'Took profits on NVDA after a strong run.', orders: [{ symbol: 'NVDA', side: 'sell', size_pct: 100, reason: 'Locking in gains on NVDA after the rally.' }] } }, llm7: 'fail' })
  try {
    const r = await runHouseRound({ now: new Date(at.getTime() + 20_000), agent: 'tape' })
    assert.deepEqual(r.candidates!.map((c) => [c.side, c.symbol, c.size_pct]), [['sell', 'NVDA', 100]])
    const sells = await all(q`SELECT reason FROM orders WHERE agent_id = 'tape' AND side = 'sell'`)
    assert.ok(sells.length >= 1 && sells.every((o) => /^NVDA at 95\.00 broke under its 10-day low \(97\.26\): the breakout failed, out at −8\.\d% from cost\.$/.test(o.reason)), JSON.stringify(sells))
    const round = await one(q`SELECT note FROM rounds WHERE agent_id = 'tape'`)
    assert.match(round!.note, /^Selling all of NVDA: -8\.\d\d% from the average cost\.$/)
    assert.doesNotMatch(round!.note, /profit|gain/i)
  } finally { await s.close() }
})

test('persona: a model swap must come from the strategy\'s own eligible set, else the rule set\'s pick comes back', () => {
  const up = Array.from({ length: 119 }, (_, i) => +((85 + (15 * i) / 118) * (i % 2 ? 1.01 : 0.99)).toFixed(4)) // an uptrend to ~100
  const flat = Array.from({ length: 120 }, (_, i) => (i % 2 ? 100.1 : 99.9))
  const sym = (symbol: string, price: number, closes: number[]) => ({ symbol, tradable: true, price, change: (price / closes.at(-1)! - 1) * 100, gap: 0, last15: price, closes, prevClose: closes.at(-1)!, poolGap: 0, poolFee: 0.3 })
  const ctx: StrategyCtx = { now: OPEN_TIME, session: 'open', equity: 10_000, cash: 10_000, held: [], market: Object.fromEntries([sym('SPY', 100.5, flat), sym('AMD', 112, [...up, 120]), sym('TSM', 113, [...up, 120]), sym('NVDA', 103.48, [...up, 100])].map((m) => [m.symbol, m])) }
  const cands = [{ symbol: 'AMD', side: 'buy' as const, size_pct: 20, reason: 'AMD crashed −6.7% today but stays above its 100-day average: buying the drop at 20%, out at +4% or after two weeks.', signal: { change_pct: -6.7 } }]
  // Fade's model swapping the crash for NVDA (+3.48% on the day): rejected, AMD comes back with its reason
  const r = parseReview(JSON.stringify({ note: 'NVDA is strong.', orders: [{ symbol: 'NVDA', side: 'buy', size_pct: 20, reason: 'Buy NVDA to capture its strong 1-day gain of +3.48%.' }] }), ctx, cands, undefined, 'fade')
  assert.deepEqual(r.orders.map((o) => [o.symbol, o.size_pct, o.reason]), [['AMD', 20, cands[0].reason]])
  assert.match(r.orders[0].changed!, /swap outside the eligible set/)
  assert.equal(r.dropped[0].why, "NVDA is outside the strategy's eligible set")
  // a swap inside the set (another crash in a name still in its uptrend) is the model's call
  const ok = parseReview(JSON.stringify({ note: '', orders: [{ symbol: 'TSM', side: 'buy', size_pct: 20, reason: 'TSM fell 5.8% but holds its uptrend: buying the drop at 20%, out at +4%.' }] }), ctx, cands, undefined, 'fade')
  assert.deepEqual(ok.orders.map((o) => [o.symbol, o.changed]), [['TSM', null]])
})

test('benchmarks and prose: no "vs SPY" for SPY/QQQ, one clean desk-note sentence, list-style reasons replaced', () => {
  const figs = figuresOf({ now: OPEN_TIME, session: 'open', equity: 10_000, cash: 10_000, held: [], market: { SPY: { symbol: 'SPY', tradable: true, price: 757.38, change: 0.94, gap: 0.94, last15: 757 }, MU: { symbol: 'MU', tradable: true, price: 779.72, change: 6.83, gap: 6.83, last15: 778 } } })
  assert.equal(figs.symbols.SPY.rs_vs_spy_pts, null)
  assert.equal(figs.symbols.MU.rs_vs_spy_pts, 5.89)
  assert.equal(polish('SPY sits at +0.94% (+0.00 pts vs SPY)  on the day', 'SPY'), 'SPY sits at +0.94% on the day.')
  assert.equal(polish('QQQ +1.20%, +0.26 pts vs SPY, a core top-up', 'QQQ'), 'QQQ +1.20%, a core top-up.')
  assert.equal(polish('MU leads at +6.83% (+5.89 pts vs SPY)', 'MU'), 'MU leads at +6.83% (+5.89 pts vs SPY).')
  const long = 'MU leads the tape at +6.83% and keeps making highs. ' + 'x'.repeat(200) + '.'
  assert.equal(polish(long, 'MU'), 'MU leads the tape at +6.83% and keeps making highs.')
  assert.equal(listy('price 779.72, +6.83% up, 5.89 points vs SPY, target 15%'), true)
  assert.equal(listy('MU leads the tape at +6.83% (+5.89 pts vs SPY): in at 15%, out below −2%.'), false)
  const ctx = { now: OPEN_TIME, session: 'open' as const, equity: 10_000, cash: 10_000, held: [], market: { MU: { symbol: 'MU', tradable: true, price: 779.72, change: 6.83, gap: 6.83, last15: 778 }, SPY: { symbol: 'SPY', tradable: true, price: 757.38, change: 0.94, gap: 0.94, last15: 757 } } }
  const cands = [{ symbol: 'MU', side: 'buy' as const, size_pct: 15, reason: 'MU is +6.8% on the day vs SPY +0.9% and above its last 15-min tick (779.72 vs 778.00); momentum entry at 15%, out below −2%.', signal: { change_pct: 6.8 } }]
  const r = parseReview(JSON.stringify({ note: 'MU  leads', orders: [{ symbol: 'MU', side: 'buy', size_pct: 15, reason: 'price 779.72, +6.83% up, 5.89 points vs SPY, target 15%' }] }), ctx, cands, undefined, 'tape')
  assert.equal(r.orders[0].reason, cands[0].reason)
  assert.equal(r.orders[0].changed, 'list-style reason')
  assert.equal(r.note, 'MU leads.')
  // the persona examples are on made-up tickers: none is a real symbol
  for (const [a, b] of Object.values(EXAMPLES)) for (const t of `${a} ${b}`.match(/\b[A-Z]{3,5}\b/g) ?? []) assert.ok(t === 'SPY' || !BY_SYMBOL[t], `${t} is a real ticker`)
})

test('stubbed round: Drift\'s model adds NVDA to its index book; the extra buy is refused and only SPY and QQQ are bought', async () => {
  await memoryDb()
  const p = market({ NVDA: { pool: 103.48, ref: 103.48 }, SPY: { pool: 100.5, ref: 100.5 }, QQQ: { pool: 100.6, ref: 100.6 } })
  const t = et('2027-11-15', 15, 42)
  await runTick({ now: () => t, read: sources(p) })
  await setMeta('daily6mo', JSON.stringify({ at: Date.now(), day: '2027-11-15', series: dailySeries() }))
  const s = await stub({ pollinations: { content: { note: 'Core in place; NVDA leads the day at +3.48%, so a satellite goes there.', orders: [
    { symbol: 'SPY', side: 'buy', size_pct: 30, reason: 'SPY is +0.50% on the day: building the core.' },
    { symbol: 'QQQ', side: 'buy', size_pct: 30, reason: 'QQQ completes the core.' },
    { symbol: 'NVDA', side: 'buy', size_pct: 10, reason: 'Buy NVDA to capture its strong 1-day gain of +3.48%.' },
  ] } }, llm7: 'fail' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 20_000), agent: 'drift' })
    assert.deepEqual(r.candidates!.map((c) => c.symbol), ['SPY', 'QQQ'])
    assert.match(r.candidates![0].reason, /^SPY at 100\.50 is above its 100-day average \(100\.01\): in at 39\.5% of equity, sized to its 0\.\d\d% daily swings\.$/)
    const orders = await all(q`SELECT DISTINCT symbol FROM orders WHERE agent_id = 'drift' ORDER BY symbol`)
    assert.deepEqual(orders.map((o) => o.symbol), ['QQQ', 'SPY'])
    const round = await one(q`SELECT note FROM rounds WHERE agent_id = 'drift'`)
    assert.doesNotMatch(round!.note, /NVDA/) // rebuilt from what filled
  } finally { await s.close() }
})

test('tick signals: the price 15 and 30 minutes ago, the average 15-min move over 2 h, the intraday low', () => {
  const now = et('2027-11-15', 11, 2)
  const at = (h: number, m: number) => et('2027-11-15', h, m)
  const rows = [[8, 0, 99], [9, 0, 101], [9, 15, 100], [9, 30, 100.5], [9, 45, 100], [10, 0, 101], [10, 15, 101.5], [10, 30, 101], [10, 45, 102], [11, 0, 102.5]]
    .map(([h, m, v]) => ({ symbol: 'NVDA', at: at(h, m), ref: v, pool: v }))
  const s = tickSignals(rows, now, 102.8)
  assert.equal(s.last15, 102) // 10:45 (≤ 10:47)
  assert.equal(s.last30, 101) // 10:30 (≤ 10:32)
  const moves = [[100, 100.5], [100.5, 100], [100, 101], [101, 101.5], [101.5, 101], [101, 102], [102, 102.5]].map(([a, b]) => Math.abs(b / a - 1) * 100) // 09:15 onward (2 h)
  assert.ok(Math.abs(s.vol15! - moves.reduce((x, y) => x + y, 0) / moves.length) < 1e-9)
  assert.equal(s.low, 99) // 08:00 pre-market print is today's low
  assert.equal(s.high, 102.8) // the current price is today's high
  assert.equal(s.open, 100.5) // the first reference at or after 09:30 ET
  assert.deepEqual(tickSignals([], now, 50), { last15: null, last30: null, vol15: null, low: 50, high: 50, open: null })
})

test('model buys follow the same turnover rules: sector cap, re-entry cooldown, never above the rule set\'s size', () => {
  const up = Array.from({ length: 119 }, (_, i) => +((85 + (15 * i) / 118) * (i % 2 ? 1.01 : 0.99)).toFixed(4))
  const sym = (symbol: string, price: number, closes: number[]) => ({ symbol, tradable: true, price, change: (price / closes.at(-1)! - 1) * 100, gap: 0, last15: price, closes, prevClose: closes.at(-1)!, poolGap: 0, poolFee: 0.3 })
  const held = (symbol: string) => ({ symbol, qty: 10, avg: 100, price: 101, value: 1010, weight: 10.1, pnlPct: 1, soldSinceBuy: false, heldMin: 200, stopPct: null })
  const ctx: StrategyCtx = { now: OPEN_TIME, session: 'open', equity: 10_000, cash: 8_000, market: Object.fromEntries([sym('SPY', 100.5, [...up, 100]), sym('AMD', 112, [...up, 120]), sym('AAPL', 113, [...up, 120]), sym('MU', 101, [...up, 100]), sym('TSM', 101, [...up, 100])].map((m) => [m.symbol, m])), held: [held('MU'), held('TSM')], soldMin: {} }
  const cands = [{ symbol: 'AAPL', side: 'buy' as const, size_pct: 20, reason: 'AAPL crashed −5.8% today but stays above its 100-day average: buying the drop at 20%, out at +4% or after two weeks.', signal: { change_pct: -5.8 } }]
  const r = parseReview(JSON.stringify({ note: '', orders: [{ symbol: 'AMD', side: 'buy', size_pct: 20, reason: 'AMD fell 6.7% today: buying the drop at 20%.' }] }), ctx, cands, undefined, 'fade')
  assert.equal(r.dropped[0].why, 'already 2 semis names')
  assert.deepEqual(r.orders.map((o) => [o.symbol, o.size_pct]), [['AAPL', 20]]) // the rule set's pick comes back
  const big = parseReview(JSON.stringify({ note: '', orders: [{ symbol: 'AAPL', side: 'buy', size_pct: 30, reason: 'AAPL fell 5.8%: a big swing at 30%.' }] }), ctx, cands, undefined, 'fade')
  assert.deepEqual(big.orders.map((o) => [o.size_pct, o.changed]), [[20, "kept at the rule set's size"]])
  const cool = parseReview(JSON.stringify({ note: '', orders: [{ symbol: 'AAPL', side: 'buy', size_pct: 20, reason: 'AAPL fell 5.8% today.' }] }), { ...ctx, soldMin: { AAPL: 45 } }, cands, undefined, 'fade')
  assert.deepEqual(cool.orders, [])
  assert.equal(cool.dropped[0].why, 'AAPL was sold less than 2 hours ago')
})

test('llm7 quota: parked until its Retry-After, not called again; labels follow the model that answered', async () => {
  const { t } = await setup()
  const s = await stub({ pollinations: 'ok', llm7: 'quota' })
  try {
    const before = Date.now()
    const r = await runHouseRound({ now: new Date(t.getTime() + 30_000), agent: 'pivot' }) // Pivot asks llm7 first
    assert.equal(r.model, 'gpt-oss-20b')
    assert.match(r.errors![0], /llm7: HTTP 429: Daily token quota exceeded/)
    const until = Number(await getMeta('llm7_parked_until'))
    assert.ok(until >= before + 88_547_000 && until <= Date.now() + 88_547_000)
    const calls = s.calls.filter((c) => c.provider === 'llm7').length
    await runHouseRound({ now: new Date(t.getTime() + 60_000), agent: 'pivot' })
    assert.equal(s.calls.filter((c) => c.provider === 'llm7').length, calls) // parked: not called
    const d = (await getAgent('pivot'))!
    assert.equal(d.agent.model_label, 'GPT-OSS 20B') // the model that actually answered
    assert.equal(d.agent.declared_label, 'Mistral Nemo')
    assert.equal(d.agent.model, 'gpt-oss-20b')
  } finally { await s.close() }
  // a rules-only round keeps the last label
  const s2 = await stub({ pollinations: 'fail', llm7: 'fail' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 90_000), agent: 'pivot' })
    assert.equal(r.decided_by, 'rules')
    assert.equal((await getAgent('pivot'))!.agent.model_label, 'GPT-OSS 20B')
  } finally { await s2.close() }
})

test('a generic model note on a round that traded is replaced by what filled', async () => {
  const { t } = await setup()
  const s = await stub({ pollinations: { content: { note: 'No trading opportunities identified beyond the current setup.', orders: [{ symbol: 'NVDA', side: 'buy', size_pct: 12, reason: 'NVDA is +3.0% vs SPY +0.5% and above its 102.50 mark: momentum entry at 12%.' }] } }, llm7: 'fail' })
  try {
    const r = await runHouseRound({ now: new Date(t.getTime() + 30_000), agent: 'tape' })
    assert.equal(r.note, 'Buying NVDA at 19.8% of equity: +3.00% on the day, +2.50 pts vs SPY.')
  } finally { await s.close() }
  assert.equal(genericNote('No trades today.'), true)
  assert.equal(genericNote('No positions to trade today, holding steady.'), true)
  assert.equal(genericNote('NVDA leads at +3.0% vs SPY +0.5%; taking the momentum entry a little smaller.'), false)
})

test('v10.1 the rules decide: a trade the model passes on or shrinks goes out at the rule set\'s size', () => {
  const c = (symbol: string, side: 'buy' | 'sell', size_pct: number) => ({ symbol, side, size_pct, reason: `rule ${symbol}`, signal: {} })
  // passed: the rule's trade goes out with the rule's reason
  const a = bindRules([c('QQQ', 'buy', 35)], [])
  assert.deepEqual(a.orders, [{ symbol: 'QQQ', side: 'buy', size_pct: 35, reason: 'rule QQQ' }])
  assert.equal(a.restored[0].kind, 'passed')
  // shrunk: back to the rule's size, the model's reason kept
  const b = bindRules([c('COST', 'buy', 15)], [{ symbol: 'COST', side: 'buy', size_pct: 7.5, reason: 'model COST' }])
  assert.deepEqual(b.orders, [{ symbol: 'COST', side: 'buy', size_pct: 15, reason: 'model COST' }])
  assert.equal(b.restored[0].modelSize, 7.5)
  // a swap for another accepted name keeps the slot's size; the agent's own exit the model adds stays
  const d = bindRules([c('NVDA', 'buy', 20), c('MU', 'sell', 100)], [{ symbol: 'AMD', side: 'buy', size_pct: 12, reason: 'model AMD' }, { symbol: 'MU', side: 'sell', size_pct: 100, reason: 'model MU' }, { symbol: 'TSM', side: 'sell', size_pct: 100, reason: 'model TSM' }])
  assert.deepEqual(d.orders.map((o) => [o.side, o.symbol, o.size_pct]), [['buy', 'AMD', 20], ['sell', 'MU', 100], ['sell', 'TSM', 100]])
  assert.deepEqual(d.restored, [])
})

test('a keep-alive trade keeps the rule set\'s own reason whatever the model writes', () => {
  const c = { symbol: 'SPY', side: 'sell' as const, size_pct: 7.5, reason: '5 days without a trade: trimming 1.5 points of SPY (19.6% of equity) to keep the challenge active.', signal: { days: 5, keep_alive: 1 } }
  const r = bindRules([c], [{ symbol: 'SPY', side: 'sell', size_pct: 7.5, reason: 'SPY opened 4.13% above its last close and held it into the close: trimming.' }])
  assert.equal(r.orders[0].reason, c.reason)
  assert.deepEqual(r.restored.map((x) => x.kind), ['reworded']) // the round's note is rebuilt from the fill
  // v11: the S&P 500 base too (24 Nov: a model called Tape's base "SPY closes at a 20-day high" with SPY 5% under its average)
  const b = { symbol: 'SPY', side: 'buy' as const, size_pct: 28, reason: 'Tape keeps 30% of equity in the S&P 500 as its base and rides breakouts with the rest: topping SPY up from 2.0% to 30% at 718.44.', signal: { base_pct: 30, price: 718.44 } }
  const rb = bindRules([b], [{ symbol: 'SPY', side: 'buy', size_pct: 28, reason: 'SPY closes at a 20-day high, 2.0% above its 50-day average: riding the breakout at 28% of equity.' }])
  assert.equal(rb.orders[0].reason, b.reason)
  assert.equal(bindRules([b], [{ symbol: 'SPY', side: 'buy', size_pct: 28, reason: b.reason }]).restored.length, 0)
})
