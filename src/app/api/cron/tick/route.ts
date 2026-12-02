import { runTick } from '@/server/tick'
import { cronAllowed } from '@/server/http'
import { sessionAt } from '@/server/time'

// Vercel Cron, every minute: quotes → fills → guard → sprint roll → equity points (under a lease, safe to overlap).
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request) {
  if (!cronAllowed(req)) return new Response('unauthorized', { status: 401 })
  // weekends and US holidays: one tick every 15 minutes, nothing touches the database in between, so it can sleep (its
  // monthly compute quota ran out on 29 Nov 2026 with a tick every minute around the clock)
  const now = new Date()
  if (sessionAt(now) === 'closed' && now.getUTCMinutes() % 15 !== 0) return Response.json({ ok: true, skipped: 'market closed: a tick every 15 minutes' }, { headers: { 'cache-control': 'no-store' } })
  try { return Response.json(await runTick(), { headers: { 'cache-control': 'no-store' } }) }
  catch (e) { console.error('[tryout] cron tick', e); return Response.json({ ok: false, error: String((e as Error).message).slice(0, 300) }, { status: 500 }) }
}
