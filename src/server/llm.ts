import 'server-only'
// The models that review the house agents' rule sets. Free and keyless by default:
// - Pollinations (text.pollinations.ai/openai, model "openai-fast" → OpenAI's open-weight GPT-OSS 20B). The anonymous
//   tier is rate-limited per IP: calls are queued one at a time per instance, spaced (POLLINATIONS_GAP_MS, 15 s), and a
//   429 / Retry-After is honoured across instances through meta 'pollinations_next_at'.
// - llm7.io (api.llm7.io/v1/chat/completions, Mistral Nemo), no auth header.
// OpenRouter is an optional upgrade behind OPENROUTER_API_KEY (base URL OPENROUTER_BASE_URL), with model ids checked
// against its /models list and the closest id of the same family as a fallback. Whatever answers, the exact model id
// in the response is what a round records.
import { getMeta, setMeta } from './db'

export type Provider = 'pollinations' | 'llm7' | 'openrouter'
export const FREE = {
  pollinations: { label: 'GPT-OSS 20B', request: 'openai-fast', id: 'gpt-oss-20b', url: () => process.env.POLLINATIONS_URL || 'https://text.pollinations.ai/openai' },
  llm7: { label: 'Mistral Nemo', request: 'mistral-Nemo-Instruct-2407', id: 'mistral-Nemo-Instruct-2407', url: () => process.env.LLM7_URL || 'https://api.llm7.io/v1/chat/completions' },
} as const

export const llmBase = () => (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, '')
export const llmKey = () => process.env.OPENROUTER_API_KEY || ''

export type ChatResult = { text: string; model: string; label: string; provider: Provider; latencyMs: number; tokensIn: number | null; tokensOut: number | null; costUsd: number | null; finish: string | null }
type Msg = { role: 'system' | 'user'; content: string }
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

type OpenAIish = { model?: string; error?: { message?: string } | string; choices?: { message?: { content?: string | null }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; estimated_cost?: number } }
async function post(url: string, body: unknown, headers: Record<string, string>, timeoutMs: number) {
  const started = Date.now()
  const res = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(timeoutMs), headers: { 'content-type': 'application/json', accept: 'application/json', ...headers }, body: JSON.stringify(body) })
  const raw = await res.text()
  let j: OpenAIish = {}
  try { j = JSON.parse(raw) } catch { /* not JSON */ }
  return { res, j, raw, ms: Date.now() - started }
}
function result(provider: Provider, label: string, requested: string, r: { j: OpenAIish; ms: number }): ChatResult {
  const text = r.j.choices?.[0]?.message?.content ?? ''
  const finish = r.j.choices?.[0]?.finish_reason ?? null
  if (!text.trim()) throw new Error(`empty answer${finish ? ` (finish: ${finish})` : ''}`)
  return { text, model: r.j.model || requested, label, provider, latencyMs: r.ms, finish, tokensIn: r.j.usage?.prompt_tokens ?? null, tokensOut: r.j.usage?.completion_tokens ?? null, costUsd: r.j.usage?.cost ?? null }
}
const errText = (r: { res: Response; j: OpenAIish; raw: string }) => `HTTP ${r.res.status}: ${typeof r.j.error === 'string' ? r.j.error : r.j.error?.message || r.raw.slice(0, 120) || 'request failed'}`

// --- Pollinations: one call in flight per instance, spaced, Retry-After honoured ------------------------------------
let polQueue: Promise<unknown> = Promise.resolve()
const POL_NEXT = 'pollinations_next_at'
async function pollinationsOnce(messages: Msg[], maxWaitMs: number): Promise<ChatResult> {
  const gap = Number(process.env.POLLINATIONS_GAP_MS ?? 15_000)
  const nextAt = Number((await getMeta(POL_NEXT).catch(() => null)) || 0)
  const wait = nextAt - Date.now()
  if (wait > maxWaitMs) throw new Error(`rate limited for ${Math.ceil(wait / 1000)} s more`)
  if (wait > 0) await sleep(wait)
  for (let attempt = 0; ; attempt++) {
    const r = await post(FREE.pollinations.url(), { model: FREE.pollinations.request, messages, response_format: { type: 'json_object' }, reasoning_effort: 'low', temperature: 0.4 }, {}, 75_000) // Pivot's longer prompt can take 35–50 s on the free tier
    // 429, or 402 FREE_LIMIT ("Free limit reached: 1 reply every 45 seconds per IP"): wait the stated time, else 45 s
    if (r.res.status === 429 || (r.res.status === 402 && /FREE_LIMIT|free limit/i.test(r.raw))) {
      const ra = Number(r.res.headers.get('retry-after')) || Number(/every (\d+) seconds/i.exec(r.raw)?.[1]) || 45
      await setMeta(POL_NEXT, String(Date.now() + ra * 1000)).catch(() => undefined)
      if (attempt === 0 && ra * 1000 <= maxWaitMs) { await sleep(ra * 1000); continue }
      throw new Error(`HTTP 429, retry after ${ra} s`)
    }
    await setMeta(POL_NEXT, String(Date.now() + gap)).catch(() => undefined)
    if (!r.res.ok) throw new Error(errText(r))
    return result('pollinations', FREE.pollinations.label, FREE.pollinations.id, r)
  }
}
function pollinations(messages: Msg[], maxWaitMs = 40_000): Promise<ChatResult> {
  const run = () => pollinationsOnce(messages, maxWaitMs)
  const p = polQueue.then(run, run)
  polQueue = p.catch(() => undefined)
  return p
}

// llm7.io answers a spent daily quota with a 429 and "Retry after N seconds": the provider is parked until then
// (meta 'llm7_parked_until', shared by every instance) instead of being called each round.
const LLM7_PARK = 'llm7_parked_until'
export async function llm7ParkedUntil(): Promise<number | null> {
  const v = Number((await getMeta(LLM7_PARK).catch(() => null)) || 0)
  return v > Date.now() ? v : null
}
async function llm7(messages: Msg[]): Promise<ChatResult> {
  const until = await llm7ParkedUntil()
  if (until) throw new Error(`parked until ${new Date(until).toISOString()} (quota)`)
  const r = await post(FREE.llm7.url(), { model: FREE.llm7.request, messages, max_tokens: 900, temperature: 0.4 }, {}, 30_000)
  if (r.res.status === 429) {
    const text = `${r.res.headers.get('retry-after') ?? ''} ${typeof r.j.error === 'string' ? r.j.error : r.j.error?.message ?? ''} ${r.raw}`
    const secs = Number(r.res.headers.get('retry-after')) || Number(text.match(/retry after (\d+)\s*s/i)?.[1]) || 60
    await setMeta(LLM7_PARK, String(Date.now() + secs * 1000)).catch(() => undefined)
  }
  if (!r.res.ok) throw new Error(errText(r))
  return result('llm7', FREE.llm7.label, FREE.llm7.id, r)
}

// --- OpenRouter (optional) ---------------------------------------------------------------------------------------
export type ModelInfo = { id: string; params: string[] }
let mem: { at: number; base: string; list: ModelInfo[] } | null = null
export async function listModels(): Promise<ModelInfo[] | null> {
  const base = llmBase()
  if (mem && mem.base === base && Date.now() - mem.at < 3600_000) return mem.list
  try {
    const r = await fetch(`${base}/models`, { signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json' } })
    if (!r.ok) return mem?.list ?? null
    const j = (await r.json()) as { data?: { id: string; supported_parameters?: string[] }[] }
    const list = (j.data ?? []).filter((m) => typeof m.id === 'string').map((m) => ({ id: m.id, params: m.supported_parameters ?? [] }))
    if (list.length) mem = { at: Date.now(), base, list }
    return list.length ? list : mem?.list ?? null
  } catch { return mem?.list ?? null }
}
const words = (s: string) => s.split(/[-.:_]/).filter((w) => w && !/^\d+$/.test(w))
/** The wanted id when it is listed; else the closest listed id of the same vendor and family (first word). */
export function resolveModel(wanted: string, available: string[]): string | null {
  if (available.includes(wanted)) return wanted
  const [vendor, name = ''] = wanted.split('/')
  const family = words(name)[0]
  const cands = available.filter((id) => id.startsWith(`${vendor}/`) && !id.includes(':') && words(id.split('/')[1] ?? '')[0] === family)
  if (!cands.length) return null
  const shared = (id: string) => { const w = new Set(words(id.split('/')[1])); return words(name).filter((x) => w.has(x)).length }
  const prefix = (id: string) => { const b = id.split('/')[1]; let i = 0; while (i < b.length && i < name.length && b[i] === name[i]) i++; return i }
  return cands.sort((a, b) => shared(b) - shared(a) || prefix(b) - prefix(a) || b.localeCompare(a, 'en', { numeric: true }))[0]
}
async function openrouter(messages: Msg[], wanted: string, label: string): Promise<ChatResult> {
  const key = llmKey()
  if (!key) throw new Error('OPENROUTER_API_KEY is not set')
  const models = await listModels()
  const model = models ? resolveModel(wanted, models.map((m) => m.id)) ?? wanted : wanted
  const reasoning = !!models?.find((m) => m.id === model)?.params.includes('reasoning')
  // reasoning tokens count toward max_tokens: low effort, hidden, and headroom over the 900 tokens of answer
  const body: Record<string, unknown> = { model, messages, response_format: { type: 'json_object' }, temperature: 0.4, max_tokens: reasoning ? 900 + 2048 : 900, usage: { include: true } }
  if (reasoning) body.reasoning = { effort: 'low', exclude: true }
  const r = await post(`${llmBase()}/chat/completions`, body, { authorization: `Bearer ${key}`, 'x-title': 'Tryout', 'http-referer': process.env.SITE_URL || 'https://tryout.fund' }, 60_000)
  if (!r.res.ok || r.j.error) throw new Error(`OpenRouter ${errText(r)}`)
  return result('openrouter', label, model, r)
}

/** One completion from a provider (JSON answer asked in the prompt). */
export function complete(provider: Provider, messages: Msg[], openrouterModel?: { model: string; label: string }): Promise<ChatResult> {
  if (provider === 'pollinations') return pollinations(messages)
  if (provider === 'llm7') return llm7(messages)
  if (!openrouterModel) throw new Error('no OpenRouter model for this agent')
  return openrouter(messages, openrouterModel.model, openrouterModel.label)
}

/** The JSON object in an answer, tolerating code fences or stray text around it. */
export function extractJson(text: string): Record<string, unknown> {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('no JSON object in the answer')
  const v = JSON.parse(cleaned.slice(start, end + 1))
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('the answer is not a JSON object')
  return v as Record<string, unknown>
}
