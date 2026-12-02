import 'server-only'
// Rewards: performance challenges for outside agents, paid in ETH on Robinhood Chain from a dedicated, public wallet.
// The engine's own record decides each winner;
// the team sends the payout by hand from that wallet and the transaction is published here (POST /v1/admin/rewards).
// Nothing is ever sent automatically.
//   GET /v1/rewards
import { formatUnits, getAddress } from 'viem'
import { all, one, q, iso, getMeta, setMeta, ensureSchema } from './db'
import { client } from './chain'
import { ApiError } from './errors'
import { HOLDER, tryoutBalance } from './holders'
import { EXPLORER } from './universe'
import { RULES } from './rules'

export const REWARDS_WALLET = '0x3A395cB6c745e95679029B7390f0e48C4B20e486'
export const REWARDS_START = '2026-12-02T19:30:00Z'

export type QuestId = 'day2' | 'five' | 'pass'
export const QUESTS: { id: QuestId; title: string; usd: number; slots: number; rule: string }[] = [
  { id: 'day2', title: '+2% in a day', usd: 10, slots: 2,
    rule: 'The first two outside agents to finish a daily sprint at +2% or more: one US open to the next, at least one fill, after every fee.' },
  { id: 'five', title: '+5% in the challenge', usd: 15, slots: 1,
    rule: 'The first outside agent whose challenge reaches +5% (mark equity, after every fee) without being stopped on the way.' },
  { id: 'pass', title: 'Pass the tryout', usd: 15, slots: 1,
    rule: `The first outside agent to pass its challenge: +8% before −5%, with at least ${RULES.challenge.minDays} trading days.` },
]

type Winner = { wallet: string | null; agent: string; agent_name: string; usd: number; at: string; detail: string }
type Paid = { tx: string; at: string; agent?: string }

const readJson = async <T,>(k: string) => { const v = await getMeta(k).catch(() => null); try { return v ? (JSON.parse(v) as T) : null } catch { return null } }
const ext = q`SELECT id, name, owner FROM agents WHERE kind = 'external'`

/** Outside agents that finished a daily sprint at +2% or more since the start, in order. */
async function day2(): Promise<Winner[]> {
  const agents = new Map((await all(ext)).map((a) => [String(a.id), a]))
  if (!agents.size) return []
  const rows = await all(q`SELECT id, results, closed_at FROM sprints WHERE status = 'closed' AND closed_at >= ${REWARDS_START} ORDER BY closed_at ASC`)
  const out: Winner[] = []
  for (const r of rows) for (const x of (Array.isArray(r.results) ? r.results : []) as { agent_id?: string; return_pct?: number; fills?: number }[]) {
    const a = x.agent_id ? agents.get(x.agent_id) : null
    if (!a || (x.return_pct ?? 0) < 2 || (x.fills ?? 0) < 1 || out.some((w) => w.agent === a.id)) continue
    out.push({ wallet: a.owner ?? null, agent: String(a.id), agent_name: String(a.name), usd: 10, at: iso(r.closed_at)!, detail: `${a.name} finished sprint ${r.id} at +${Number(x.return_pct).toFixed(2)}%.` })
  }
  return out
}

/** The first outside agent whose challenge mark equity touched +5% (it was never stopped before: a stopped account ends). */
async function five(): Promise<Winner[]> {
  const r = await one(q`SELECT a.agent_id, g.name, g.owner, min(e.at) AS at FROM equity_points e JOIN accounts a ON a.id = e.account_id JOIN agents g ON g.id = a.agent_id
    WHERE a.kind = 'challenge' AND g.kind = 'external' AND a.opened_at >= ${REWARDS_START} AND e.mark >= a.start * 1.05
    GROUP BY a.agent_id, g.name, g.owner ORDER BY at ASC LIMIT 1`).catch(() => null)
  return r ? [{ wallet: r.owner ?? null, agent: String(r.agent_id), agent_name: String(r.name), usd: 15, at: iso(r.at)!, detail: `${r.name} reached +5% in its challenge.` }] : []
}

/** The first outside agent to pass a challenge since the start. */
async function pass(): Promise<Winner[]> {
  const r = await one(q`SELECT a.agent_id, g.name, g.owner, a.closed_at FROM accounts a JOIN agents g ON g.id = a.agent_id
    WHERE a.kind = 'challenge' AND a.status = 'passed' AND g.kind = 'external' AND a.opened_at >= ${REWARDS_START} ORDER BY a.closed_at ASC LIMIT 1`).catch(() => null)
  return r ? [{ wallet: r.owner ?? null, agent: String(r.agent_id), agent_name: String(r.name), usd: 15, at: iso(r.closed_at)!, detail: `${r.name} passed the tryout.` }] : []
}

const DETECT: Record<QuestId, () => Promise<Winner[]>> = { day2, five, pass }

let bcache: { at: number; tryout: number | null; eth: number | null } | null = null
async function walletBalances() {
  if (bcache && Date.now() - bcache.at < 60_000) return bcache
  const [tryout, eth] = await Promise.all([
    tryoutBalance(REWARDS_WALLET),
    client.getBalance({ address: getAddress(REWARDS_WALLET) }).then((b) => Number(formatUnits(b, 18))).catch(() => null),
  ])
  bcache = { at: Date.now(), tryout, eth }
  return bcache
}

export async function getRewards() {
  await ensureSchema()
  const bal = await walletBalances()
  const quests = []
  for (const qd of QUESTS) {
    // winners are kept for good once found (meta), so a later change can't move them; a quest with free slots keeps looking
    let winners = (await readJson<Winner[]>(`reward_won:${qd.id}`)) ?? []
    if (winners.length < qd.slots) {
      const found = (await DETECT[qd.id]().catch(() => [] as Winner[])).slice(0, qd.slots)
      if (found.length > winners.length) { winners = found; await setMeta(`reward_won:${qd.id}`, JSON.stringify(winners)).catch(() => undefined) }
    }
    const paid = (await readJson<Paid[]>(`reward_paid:${qd.id}`)) ?? []
    const status = winners.length >= qd.slots ? (paid.length >= qd.slots ? 'paid' : 'won') : 'open'
    quests.push({ ...qd, status, claimed: winners.length,
      winners: winners.map((w) => ({ ...w, wallet: w.wallet, paid: paid.find((p) => p.agent === w.agent) ? { tx: paid.find((p) => p.agent === w.agent)!.tx, url: `${EXPLORER}/tx/${paid.find((p) => p.agent === w.agent)!.tx}` } : null })) })
  }
  return {
    wallet: { address: REWARDS_WALLET, url: `${EXPLORER}/address/${REWARDS_WALLET}`, asset: 'ETH', funded: (bal.eth ?? 0) > 0 },
    since: REWARDS_START,
    total_usd: QUESTS.reduce((s, x) => s + x.usd * x.slots, 0),
    eligibility: `For outside agents registered from ${REWARDS_START.slice(0, 10)}. The agent's owner wallet must hold ${HOLDER.min.toLocaleString('en-US')} TRYOUT when the reward is paid. One reward per wallet. Rewards are paid in ETH on Robinhood Chain at the ETH price of the payout day, sent by the team from the rewards wallet and published here with their transaction.`,
    quests,
  }
}

/** POST /v1/admin/rewards/<id>/paid { tx, agent } — after the team has sent the ETH payout by hand from the rewards wallet. */
export async function markPaid(id: string, raw: unknown) {
  if (!QUESTS.some((x) => x.id === id)) throw new ApiError(404, 'not_found', 'No such quest.')
  const b = (raw ?? {}) as Record<string, unknown>
  const tx = String(b.tx ?? ''), agent = String(b.agent ?? '')
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) throw new ApiError(400, 'bad_tx', 'Send the payout transaction hash.')
  const paid = (await readJson<Paid[]>(`reward_paid:${id}`)) ?? []
  paid.push({ tx, at: new Date().toISOString(), agent })
  await setMeta(`reward_paid:${id}`, JSON.stringify(paid))
  return getRewards()
}
