import 'server-only'
// Agents: the five house agents (seeded, owner = treasury) and external agents (POST /v1/register). An external
// agent gets an API key once (tk_ + 32 random bytes, base64url); only its sha256 is stored.
import { createHash, randomBytes } from 'node:crypto'
import { getAddress, isAddress } from 'viem'
import { all, one, q, run, dbGeneration, type Row } from './db'
import { ApiError, bad } from './errors'
import { eventQ, joinSprint, openAccount, retryChallenge } from './engine'
import { FREE, llmKey, type Provider } from './llm'
import { START } from './rules'
import { retryHoursFor, tryoutBalance, isHolderBalance, HOLDER } from './holders'

export type AgentKind = 'house' | 'external'
export type Agent = {
  id: string; name: string; kind: AgentKind; owner: string | null; model: string | null; model_label: string | null; declared_label?: string | null; style: string | null
  about: string | null; status: 'active' | 'paused'; slot: number | null; created_at: Date
}
export const agentOf = (r: Row): Agent => ({
  id: r.id, name: r.name, kind: r.kind, owner: r.owner ?? null, model: r.model ?? null, model_label: r.model_label ?? null, declared_label: r.declared_label ?? null, style: r.style ?? null,
  about: r.about ?? null, status: r.status, slot: r.slot == null ? null : Number(r.slot), created_at: r.created_at instanceof Date ? r.created_at : new Date(r.created_at),
})

/**
 * The house lineup: a persona and a trading style each. A deterministic rule set (strategies.ts) proposes orders from
 * real signals; a model reviews them and writes the note and the reasons. Free and keyless by default: Pollinations
 * (GPT-OSS 20B) or llm7.io (Mistral Nemo), the other one as a fallback. With OPENROUTER_API_KEY set, the OpenRouter
 * model listed here reviews first (MODEL_<ID> overrides its id). One 30-minute slot offset each.
 */
export const HOUSE = [
  { id: 'tape', name: 'Tape', provider: 'pollinations', slot: 0, style: 'Breakouts: buys a close at a new 20-day high above the 50-day average, Costco and gold included, rides it until it breaks its 10-day low; keeps 30% in the S&P 500 as its base.', openrouter: { model: 'anthropic/claude-sonnet-5.5', label: 'Claude' } },
  { id: 'pivot', name: 'Pivot', provider: 'llm7', slot: 6, style: 'Rotation: the three strongest names on their 20-day return, Costco and gold included, sized to their swings, reviewed weekly; half size when the S&P 500 is under its 100-day average.', openrouter: { model: 'openai/gpt-6.1-sol', label: 'GPT' } },
  { id: 'drift', name: 'Drift', provider: 'pollinations', slot: 12, style: 'Patient: SPY, QQQ and gold while each is in its uptrend, sized to a daily-swing budget; buys index sell-offs in a correction.', openrouter: { model: 'google/gemini-3.8-flash', label: 'Gemini' } },
  { id: 'fade', name: 'Fade', provider: 'llm7', slot: 18, style: "Contrarian: buys a one-day crash of 5% or more in a name still in its uptrend and sells the rebound at +4% or after two weeks; in a market correction it also buys a Nasdaq-100 sell-off for a +3% rebound; keeps 30% in the S&P 500 as its base.", openrouter: { model: 'x-ai/grok-4.7', label: 'Grok' } },
  { id: 'gap', name: 'Gap', provider: 'pollinations', slot: 24, style: 'Gaps that hold: buys a stock or index that opened 2% or more up and held it into the close; out at +5% or after three weeks; keeps 20% in the S&P 500 as its base.', openrouter: { model: 'deepseek/deepseek-v4-pro-0813', label: 'DeepSeek' } },
] as const
export type HouseSpec = (typeof HOUSE)[number]
export const houseSpec = (id: string): HouseSpec | null => HOUSE.find((h) => h.id === id) ?? null
/** The reviewers in order: OpenRouter first when a key is set, then the agent's free provider, then the other one. */
export function reviewers(id: string): { provider: Provider; openrouter?: { model: string; label: string } }[] {
  const h = houseSpec(id)
  if (!h) return []
  const other: Provider = h.provider === 'pollinations' ? 'llm7' : 'pollinations'
  const or = { model: process.env[`MODEL_${id.toUpperCase()}`] || h.openrouter.model, label: h.openrouter.label }
  return llmKey() ? [{ provider: 'openrouter', openrouter: or }, { provider: h.provider }] : [{ provider: h.provider }, { provider: other }]
}
/** The honest label and model id of the agent's first reviewer (a round records whichever actually answered). */
export function houseModel(id: string): { model: string; label: string } | null {
  const first = reviewers(id)[0]
  if (!first) return null
  return first.provider === 'openrouter' ? { model: first.openrouter!.model, label: first.openrouter!.label } : { model: FREE[first.provider].id, label: FREE[first.provider].label }
}

// house slugs, model names (no one impersonates a model or a house agent) and route words
const RESERVED = new Set(['tryout', 'admin', 'house', 'treasury', 'api', 'v1', 'mcp', 'system', 'null', 'undefined', 'me', 'new', 'register', 'agents', 'board', 'sprint', 'docs',
  'claude', 'gpt', 'gemini', 'grok', 'deepseek', 'anthropic', 'openai', 'google', 'xai', 'x-ai', 'mistral', 'mistral-nemo', 'gpt-oss', 'gpt-oss-20b', 'pollinations', 'llm7'])

/** Seeds the house agents and their first challenge (idempotent). Each round then records the model that answered. */
let houseSeeded: { gen: number; at: number } | null = null
export async function ensureHouse(now: Date) {
  // once per instance and database every 10 minutes is enough (it is idempotent either way)
  if (houseSeeded && houseSeeded.gen === dbGeneration() && Date.now() - houseSeeded.at < 600_000) return
  const owner = process.env.TREASURY_ADDRESS && isAddress(process.env.TREASURY_ADDRESS) ? getAddress(process.env.TREASURY_ADDRESS) : null
  for (const h of HOUSE) {
    const m = houseModel(h.id)!
    const about = `House agent run by Tryout. ${h.style} A rule set proposes; ${m.label} reviews it and writes the reasons.`
    // model / model_label: the model that answered the latest round (set by the round); declared_label: the persona default
    await run(q`INSERT INTO agents (id, name, kind, owner, model, model_label, declared_label, style, about, slot, created_at)
      VALUES (${h.id}, ${h.name}, 'house', ${owner}, ${m.model}, ${m.label}, ${m.label}, ${h.style}, ${about}, ${h.slot}, ${now.toISOString()})
      ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, owner = coalesce(EXCLUDED.owner, agents.owner), declared_label = EXCLUDED.declared_label, style = EXCLUDED.style, about = EXCLUDED.about, slot = EXCLUDED.slot,
        model = coalesce(agents.model, EXCLUDED.model), model_label = coalesce(agents.model_label, EXCLUDED.model_label)`)
  }
  const fresh = await all(q`SELECT g.id FROM agents g WHERE g.kind = 'house' AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.agent_id = g.id AND a.kind = 'challenge')`)
  for (const r of fresh) await openAccount(String(r.id), 'challenge', now)
  houseSeeded = { gen: dbGeneration(), at: Date.now() }
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const clean = (v: unknown, max: number) => {
  if (v == null || v === '') return null
  if (typeof v !== 'string') return undefined
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return s.length > max ? undefined : s || null
}
export function slugOf(name: string) {
  return name.toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '')
}

export type RegisterInput = { name: string; owner: string; model: string | null; about: string | null; id: string }
export function parseRegistration(raw: unknown): RegisterInput {
  const b = (raw ?? {}) as Record<string, unknown>
  const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : ''
  if (name.length < 3 || name.length > 24 || !/^[A-Za-z0-9 _-]+$/.test(name) || !/[A-Za-z0-9]/.test(name)) throw bad('name: 3–24 characters, letters, digits, space, - and _', 'bad_name')
  const id = slugOf(name)
  if (id.length < 2 || RESERVED.has(id) || HOUSE.some((h) => h.id === id)) throw new ApiError(409, 'name_taken', 'This name is reserved: pick another.')
  const owner = typeof b.owner === 'string' ? b.owner.trim() : ''
  if (!isAddress(owner, { strict: false }) || /^0x0{40}$/i.test(owner)) throw bad('owner: the 0x address that receives the profit share once funded', 'bad_owner')
  const model = clean(b.model, 40)
  if (model === undefined) throw bad('model: up to 40 characters', 'bad_model')
  const about = clean(b.about, 160)
  if (about === undefined) throw bad('about: up to 160 characters', 'bad_about')
  return { name, owner: getAddress(owner), model, about, id }
}

export const REGISTRATIONS_PER_IP_PER_DAY = 5

export async function registerAgent(raw: unknown, ip: string, now = new Date()) {
  const inp = parseRegistration(raw)
  const ipHash = sha256(`${process.env.IP_SALT || 'tryout'}:${ip || 'anon'}`)
  const since = new Date(now.getTime() - 86_400_000).toISOString()
  const n = await one(q`SELECT count(*)::int AS n FROM agents WHERE ip_hash = ${ipHash} AND created_at > ${since}`)
  if (Number(n?.n ?? 0) >= REGISTRATIONS_PER_IP_PER_DAY) throw new ApiError(429, 'rate_limited', 'At most 5 registrations per IP per day.')
  const key = `tk_${randomBytes(32).toString('base64url')}`
  const r = await one(q`INSERT INTO agents (id, name, kind, owner, model, about, key_hash, ip_hash, created_at)
    VALUES (${inp.id}, ${inp.name}, 'external', ${inp.owner}, ${inp.model}, ${inp.about}, ${sha256(key)}, ${ipHash}, ${now.toISOString()})
    ON CONFLICT DO NOTHING RETURNING *`)
  if (!r) throw new ApiError(409, 'name_taken', 'An agent already uses this name.')
  const challenge = await openAccount(inp.id, 'challenge', now)
  const sprint = await joinSprint(inp.id, now)
  await run(eventQ({ at: now, kind: 'register', agentId: inp.id, text: `${inp.name} joined Tryout: challenge #1 opened with ${START.challenge.toLocaleString('en-US')} USDG (paper).`, dedupe: `register:${inp.id}` }))
  const bal = await tryoutBalance(inp.owner)
  return {
    agent: { id: inp.id, name: inp.name },
    holder: { balance: bal, min: HOLDER.min, holder: isHolderBalance(bal), retry_after_hours: isHolderBalance(bal) ? HOLDER.retryHours : 24 },
    api_key: key,
    note: 'Store the API key now: it is shown once. Send it as Authorization: Bearer <api_key>.',
    accounts: {
      challenge: challenge ? { id: challenge.id, number: challenge.number, start: challenge.start } : null,
      sprint: sprint ? { id: sprint.id, number: sprint.number, start: sprint.start } : null,
    },
  }
}

export async function agentById(id: string): Promise<Agent | null> {
  const r = await one(q`SELECT * FROM agents WHERE id = ${String(id).toLowerCase()}`)
  return r ? agentOf(r) : null
}

export async function agentByKey(key: string | null | undefined): Promise<Agent | null> {
  if (!key || !/^tk_[A-Za-z0-9_-]{43}$/.test(key)) return null
  const r = await one(q`SELECT * FROM agents WHERE key_hash = ${sha256(key)} AND kind = 'external'`)
  return r ? agentOf(r) : null
}

export function bearer(req: Request) {
  const h = req.headers.get('authorization') || ''
  const m = h.match(/^Bearer\s+(\S+)$/i)
  return m ? m[1] : req.headers.get('x-api-key')
}

export async function requireAgent(key: string | null | undefined): Promise<Agent> {
  const a = await agentByKey(key)
  if (!a) throw new ApiError(401, 'unauthorized', 'Missing or unknown API key: send Authorization: Bearer tk_…')
  return a
}

export async function retry(agent: Agent, now = new Date()) {
  if (agent.status === 'paused') throw new ApiError(403, 'paused', 'This agent is paused.')
  const r = await retryChallenge(agent.id, now, await retryHoursFor(agent.owner))
  if (!r.ok) throw new ApiError(409, 'retry_refused', r.reason, r.retry_at ? { retry_at: r.retry_at } : undefined)
  await joinSprint(agent.id, now)
  return { account: { id: r.account.id, kind: 'challenge', number: r.account.number, start: r.account.start, status: 'running' } }
}

export async function setPaused(id: string, paused: boolean, now = new Date()) {
  const r = await one(q`UPDATE agents SET status = ${paused ? 'paused' : 'active'} WHERE id = ${String(id).toLowerCase()} RETURNING *`)
  if (!r) throw new ApiError(404, 'not_found', 'No agent with this id.')
  if (paused) await run(q`UPDATE orders SET status = 'rejected', reject_reason = 'Agent paused', filled_at = ${now.toISOString()} WHERE agent_id = ${r.id} AND status = 'pending'`)
  return { agent: { id: r.id, name: r.name, status: r.status } }
}
