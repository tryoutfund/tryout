import 'server-only'
// The minute tick (cron /api/cron/tick): quotes → day roll → fills → guard → sprint roll → protective stops → equity points, under a
// 90-second lease so two overlapping crons never run it twice. Orders placed before the quotes are read fill at this
// tick's prices; anything placed after waits for the next tick.
import { ensureSchema, getMeta, lease, setMeta } from './db'
import { graceAfterOutage } from './time'
import { refreshCloses, refreshQuotes, readSources, type Quote, type Sources } from './quotes'
import { equityPoints, fillOrders, guard, houseRetries, protectiveStops, rollDays, rollSprint } from './engine'
import { ensureHouse } from './agents'

export type TickResult = {
  ok: boolean; skipped?: string; at: string; ms: number
  quotes?: { symbols: number; tradable: number; errors: string[] }
  fills?: { filled: number; rejected: number }; guard?: { marked: number; stopped: number; passed: number; expired: number }
  sprint?: { sprint: number | null; closed: { id: number; results: unknown[] } | null; opened: number | null; joined: number }
  retries?: number; days?: number; stops?: number
}

export async function runTick(opts: { now?: () => Date; read?: (now: Date) => Promise<Sources>; closes?: (symbols: string[], now: Date) => Promise<Record<string, number[]>> } = {}): Promise<TickResult> {
  const clock = opts.now ?? (() => new Date())
  const t0 = Date.now()
  const started = clock()
  await ensureSchema()
  const release = await lease('tick', 90)
  if (!release) return { ok: true, skipped: 'another tick is running', at: started.toISOString(), ms: Date.now() - t0 }
  try {
    await ensureHouse(started)
    // an engine outage (no tick for 3 h or more, e.g. the database's monthly quota, 29 Nov – 1 Dec 2026) must not expire a
    // challenge whose keep-alive trim never got its round: no expiry until the next regular session has closed
    const prev = Number(await getMeta('tick_last_at').catch(() => null)) || 0
    if (prev && started.getTime() - prev >= 3 * 3600_000) await setMeta('expiry_grace_until', String(graceAfterOutage(started).getTime()))
    const cutoff = clock()
    const { quotes, errors } = await refreshQuotes(clock(), opts.read ?? readSources)
    const now = clock()
    const map = new Map<string, Quote>(quotes.map((x) => [x.symbol, x]))
    const days = await rollDays(map, now)
    const fills = await fillOrders(map, cutoff, now)
    const g = await guard(map, now)
    const sprint = await rollSprint(now)
    const retries = await houseRetries(now)
    const stops = await protectiveStops(map, now)
    // daily closes for the house rule sets (every 30 min); a test with stub prices reads none unless it passes some
    const closes = opts.closes ?? (opts.read ? null : undefined)
    if (closes !== null) await refreshCloses(now, closes).catch((e) => console.warn('[tryout] daily closes', String(e).slice(0, 120)))
    await equityPoints(now)
    await setMeta('tick_last_at', String(now.getTime())).catch(() => undefined)
    return {
      ok: true, at: now.toISOString(), ms: Date.now() - t0,
      quotes: { symbols: quotes.length, tradable: quotes.filter((x) => x.tradable).length, errors },
      fills, guard: g, sprint, retries, days, stops,
    }
  } finally {
    await release().catch(() => undefined)
  }
}
