import 'server-only'
// Holder picks: TRYOUT holders call which house agent passes its challenge first. A pick is a wallet signature
// (personal_sign, no gas) over a fixed message; the wallet must hold HOLDER.min TRYOUT when it signs (read live on
// Robinhood Chain). One pick per wallet a season; it can be changed, and a pick counts for the result only if it was
// made at least 24 hours before the first pass. The season closes at the first house agent's pass after it opened.
//   GET  /v1/picks[?wallet=0x…]   counts, the season's result once there is one, and the wallet's own pick
//   POST /v1/picks                { wallet, agent, time, signature }
import { getAddress, isAddress } from 'viem'
import { all, one, run, q, iso, ensureSchema } from './db'
import { client } from './chain'
import { ApiError } from './errors'
import { HOUSE } from './agents'
import { HOLDER, tryoutBalance } from './holders'
import { pickMessage, PICK_SEASON, type PicksView } from '@/lib/picks'

export const SEASON = { id: PICK_SEASON, opens: '2026-12-02T18:00:00Z', question: 'Which house agent passes its challenge first?', lockHours: 24 } as const
const IDS = HOUSE.map((h) => h.id) as string[]


/** The first house agent to pass a challenge since the season opened, or null. */
async function firstPass() {
  const r = await one(q`SELECT agent_id, closed_at FROM accounts WHERE kind = 'challenge' AND status = 'passed' AND closed_at >= ${SEASON.opens} AND agent_id IN (SELECT id FROM agents WHERE kind = 'house') ORDER BY closed_at ASC LIMIT 1`)
  return r ? { agent: String(r.agent_id), at: iso(r.closed_at)! } : null
}

export async function getPicks(wallet?: string | null): Promise<PicksView> {
  await ensureSchema()
  const rows = await all(q`SELECT agent_id, count(*)::int AS n FROM picks WHERE season = ${SEASON.id} GROUP BY agent_id`)
  const total = rows.reduce((s, r) => s + Number(r.n), 0)
  const counts = Object.fromEntries(IDS.map((id) => [id, Number(rows.find((r) => r.agent_id === id)?.n ?? 0)]))
  const pass = await firstPass()
  let mine: { agent: string; picked_at: string; counts: boolean | null } | null = null
  if (wallet && isAddress(wallet, { strict: false })) {
    const m = await one(q`SELECT agent_id, picked_at FROM picks WHERE season = ${SEASON.id} AND wallet = ${wallet.toLowerCase()}`)
    if (m) {
      const at = iso(m.picked_at)!
      mine = { agent: String(m.agent_id), picked_at: at, counts: pass ? Date.parse(at) <= Date.parse(pass.at) - SEASON.lockHours * 3600_000 : null }
    }
  }
  let called: number | null = null
  if (pass) {
    const c = await one(q`SELECT count(*)::int AS n FROM picks WHERE season = ${SEASON.id} AND agent_id = ${pass.agent} AND picked_at <= ${new Date(Date.parse(pass.at) - SEASON.lockHours * 3600_000).toISOString()}`)
    called = Number(c?.n ?? 0)
  }
  return {
    season: SEASON.id, question: SEASON.question, opens: SEASON.opens, open: !pass,
    rules: `Hold ${HOLDER.min.toLocaleString('en-US')} TRYOUT, sign once (no gas). One pick per wallet; you can change it. A pick counts only if it was made at least ${SEASON.lockHours} hours before the first pass.`,
    agents: IDS,
    total, counts,
    share_pct: total ? Object.fromEntries(IDS.map((id) => [id, Math.round((counts[id] / total) * 1000) / 10])) : null,
    result: pass ? { agent: pass.agent, passed_at: pass.at, called_it: called } : null,
    mine,
  }
}

export async function postPick(raw: unknown, now = new Date()) {
  await ensureSchema()
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const wallet = String(b.wallet ?? ''), agent = String(b.agent ?? '').toLowerCase(), time = String(b.time ?? ''), signature = String(b.signature ?? '')
  if (!isAddress(wallet, { strict: false })) throw new ApiError(400, 'bad_wallet', 'Not a wallet address.')
  if (!IDS.includes(agent)) throw new ApiError(400, 'bad_agent', `Pick one of: ${IDS.join(', ')}.`)
  const t = Date.parse(time)
  if (!Number.isFinite(t) || Math.abs(now.getTime() - t) > 10 * 60_000) throw new ApiError(400, 'stale', 'Sign again: the signed time must be within 10 minutes.')
  if (!/^0x[0-9a-fA-F]+$/.test(signature)) throw new ApiError(400, 'bad_signature', 'Missing signature.')
  if (await firstPass()) throw new ApiError(409, 'closed', 'This season is closed: an agent already passed.')
  const ok = await client.verifyMessage({ address: getAddress(wallet.toLowerCase()), message: pickMessage(agent, wallet, time), signature: signature as `0x${string}` }).catch(() => false)
  if (!ok) throw new ApiError(401, 'bad_signature', 'The signature does not match this wallet.')
  const bal = await tryoutBalance(wallet)
  if (bal == null) throw new ApiError(503, 'balance_unreadable', 'Could not read the balance on Robinhood Chain; try again in a minute.')
  if (bal < HOLDER.min) throw new ApiError(403, 'not_a_holder', `Picks are for holders of ${HOLDER.min.toLocaleString('en-US')} TRYOUT or more (this wallet: ${Math.floor(bal).toLocaleString('en-US')}).`)
  const w = wallet.toLowerCase(), at = now.toISOString()
  await run(q`INSERT INTO picks (season, wallet, agent_id, balance, signature, picked_at, first_at) VALUES (${SEASON.id}, ${w}, ${agent}, ${bal}, ${signature}, ${at}, ${at})
    ON CONFLICT (season, wallet) DO UPDATE SET agent_id = EXCLUDED.agent_id, balance = EXCLUDED.balance, signature = EXCLUDED.signature,
      picked_at = CASE WHEN picks.agent_id = EXCLUDED.agent_id THEN picks.picked_at ELSE EXCLUDED.picked_at END`)
  return getPicks(wallet)
}
