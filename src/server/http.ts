import 'server-only'
// JSON responses with CORS *, short CDN caching on public GETs, a per-IP rate limit (120 requests a minute per
// instance) and JSON body parsing.
import { ApiError } from './errors'

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, authorization, x-api-key, mcp-session-id, mcp-protocol-version',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
}

export function json(status: number, body: unknown, maxAge = 0, pretty = false) {
  return new Response(body === undefined ? null : JSON.stringify(body, null, pretty ? 2 : 0), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS, 'cache-control': maxAge ? `public, max-age=0, s-maxage=${maxAge}, stale-while-revalidate=${maxAge * 3}` : 'no-store' },
  })
}
export const preflight = () => new Response(null, { status: 204, headers: CORS })
export const errorJson = (e: ApiError) => json(e.status, { error: { code: e.code, message: e.message, ...(e.extra ?? {}) } })

export const ipOf = (req: Request) => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'anon'

export const RATE_PER_MIN = 120
const buckets = new Map<string, { n: number; at: number }>()
/** true when this IP is over 120 requests in the current minute (per instance). */
export function limited(req: Request, cost = 1) {
  const ip = ipOf(req), now = Date.now(), b = buckets.get(ip)
  if (!b || now - b.at > 60_000) { buckets.set(ip, { n: cost, at: now }); if (buckets.size > 20_000) buckets.clear(); return false }
  b.n += cost
  return b.n > RATE_PER_MIN
}
export const rateLimited = () => json(429, { error: { code: 'rate_limited', message: `${RATE_PER_MIN} requests a minute per IP. Try again shortly.` } })

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const raw = await req.text()
  if (raw.length > 20_000) throw new ApiError(413, 'too_large', 'Body too large.')
  if (!raw.trim()) return {}
  try {
    const v = JSON.parse(raw)
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error()
    return v
  } catch { throw new ApiError(400, 'bad_json', 'Body must be a JSON object.') }
}

/** Cron routes: Authorization: Bearer ${CRON_SECRET}. Without CRON_SECRET only local development may call them. */
export function cronAllowed(req: Request) {
  const s = process.env.CRON_SECRET
  if (!s) return process.env.NODE_ENV !== 'production'
  return req.headers.get('authorization') === `Bearer ${s}`
}
export const isAdmin = (req: Request) => { const t = process.env.ADMIN_TOKEN; return !!t && req.headers.get('authorization') === `Bearer ${t}` }
