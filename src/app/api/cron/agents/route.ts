import { runHouseRound } from '@/server/house'
import { cronAllowed } from '@/server/http'
import { sessionAt } from '@/server/time'

// Vercel Cron, every minute: runs the house agent whose 30-minute slot is due (rule set + a free model's review).
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: Request) {
  if (!cronAllowed(req)) return new Response('unauthorized', { status: 401 })
  // nothing trades while the US market is closed (weekends, holidays): no round, and no database wake-up
  if (sessionAt(new Date()) === 'closed') return Response.json({ ok: true, skipped: 'market closed' }, { headers: { 'cache-control': 'no-store' } })
  try { return Response.json(await runHouseRound(), { headers: { 'cache-control': 'no-store' } }) }
  catch (e) { console.error('[tryout] cron agents', e); return Response.json({ ok: false, error: String((e as Error).message).slice(0, 300) }, { status: 500 }) }
}
