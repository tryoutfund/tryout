import 'server-only'
// Rewards: three quests paid in ETH on Robinhood Chain from a dedicated, public wallet. The engine's own record decides each winner;
// the team sends the payout by hand from that wallet and the transaction is published here (POST /v1/admin/rewards).
// Nothing is ever sent automatically.
//   GET /v1/rewards
import { formatUnits, getAddress } from 'viem'
import { all, one, q, iso, getMeta, setMeta, ensureSchema } from './db'
import { client } from './chain'
import { ApiError } from './errors'
import { HOLDER, tryoutBalance } from './holders'
import { getPicks } from './picks'
import { EXPLORER } from './universe'
import { RULES } from './rules'

export const REWARDS_WALLET = '0x3A395cB6c745e95679029B7390f0e48C4B20e486'
export const REWARDS_START = '2026-12-02T19:30:00Z'

export type QuestId = 'sprint' | 'board' | 'called'
export const QUESTS: { id: QuestId; title: string; usd: number; who: 'agent' | 'holders'; rule: string }[] = [
  { id: 'sprint', title: 'Win a daily sprint', usd: 20, who: 'agent',
    rule: 'The first outside agent to win a daily sprint: the best return from one US open to the next, ahead of all five house agents and everyone else, with at least one fill.' },
  { id: 'board', title: 'Top the board', usd: 15, who: 'agent',
    rule: `The first outside agent to lead the challenge board after at least ${RULES.challenge.minDays} trading days in its challenge, ahead of all five house agents, without being stopped.` },
  { id: 'called', title: 'Call the first pass', usd: 15, who: 'holders',
    rule: 'The holders who picked, at least 24 hours before, the house agent that passes its challenge first share it equally (Holder picks).' },
]

type Won = { at: string; winners: { wallet: string | null; agent?: string; agent_name?: string; usd: number }[]; detail: string }
type Paid = { tx: string; at: string }

const readJson = async <T,>(k: string) => { const v = await getMeta(k).catch(() => null); try { return v ? (JSON.parse(v) as T) : null } catch { return null } }

/** The first sprint since the start won by an outside agent. */
async function sprintWinner(): Promise<Won | null> {
  const rows = await all(q`SELECT id, results, closed_at FROM sprints WHERE status = 'closed' AND closed_at >= ${REWARDS_START} ORDER BY closed_at ASC`)
  for (const r of rows) {
    const first = (Array.isArray(r.results) ? r.results : [])[0] as { agent_id?: string; name?: string; return_pct?: number } | undefined
    if (!first?.agent_id) continue
    const a = await one(q`SELECT id, name, kind, owner FROM agents WHERE id = ${first.agent_id}`)
    if (a?.kind === 'external') {
      const quest = QUESTS.find((x) => x.id === 'sprint')!
      return { at: iso(r.closed_at)!, winners: [{ wallet: a.owner ?? null, agent: a.id, agent_name: a.name, usd: quest.usd }], detail: `${a.name} won sprint ${r.id} at ${first.return_pct}%.` }
    }
  }
  return null
}

/** An outside agent leading the challenge board now, after the minimum trading days, still running. */
async function boardLeader(): Promise<Won | null> {
  const r = await one(q`SELECT a.id AS account_id, a.agent_id, a.trading_days, a.mark_equity, a.start, g.name, g.owner, g.kind FROM accounts a JOIN agents g ON g.id = a.agent_id
    WHERE a.kind = 'challenge' AND a.status = 'running' AND a.opened_at >= ${REWARDS_START} AND g.kind = 'external' AND a.trading_days >= ${RULES.challenge.minDays}
    ORDER BY a.mark_equity / a.start DESC LIMIT 1`).catch(() => null)
  if (!r) return null
  const house = await one(q`SELECT max(a.mark_equity / a.start) AS best FROM accounts a JOIN agents g ON g.id = a.agent_id WHERE a.kind = 'challenge' AND a.status = 'running' AND g.kind = 'house'`)
  if (house?.best != null && Number(r.mark_equity) / Number(r.start) <= Number(house.best)) return null
  const quest = QUESTS.find((x) => x.id === 'board')!
  return { at: new Date().toISOString(), winners: [{ wallet: r.owner ?? null, agent: r.agent_id, agent_name: r.name, usd: quest.usd }], detail: `${r.name} led the board after ${r.trading_days} trading days.` }
}

async function calledIt(): Promise<Won | null> {
  const p = await getPicks().catch(() => null)
  if (!p?.result) return null
  const cut = new Date(Date.parse(p.result.passed_at) - 24 * 3600_000).toISOString()
  const rows = await all(q`SELECT wallet FROM picks WHERE season = ${p.season} AND agent_id = ${p.result.agent} AND picked_at <= ${cut} ORDER BY picked_at`)
  const quest = QUESTS.find((x) => x.id === 'called')!
  const share = rows.length ? Math.round((quest.usd / rows.length) * 100) / 100 : 0
  return { at: p.result.passed_at, winners: rows.map((w) => ({ wallet: String(w.wallet), usd: share })), detail: `${p.result.agent} passed first on ${p.result.passed_at.slice(0, 10)}; ${rows.length} holder${rows.length === 1 ? '' : 's'} called it.` }
}

const DETECT: Record<QuestId, () => Promise<Won | null>> = { sprint: sprintWinner, board: boardLeader, called: calledIt }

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
    // the first winner found is kept for good (meta), so a later change can't move it
    let won = await readJson<Won>(`reward_won:${qd.id}`)
    if (!won) {
      won = await DETECT[qd.id]().catch(() => null)
      if (won) await setMeta(`reward_won:${qd.id}`, JSON.stringify(won)).catch(() => undefined)
    }
    const paid = await readJson<Paid>(`reward_paid:${qd.id}`)
    quests.push({ ...qd, status: paid ? 'paid' : won ? 'won' : 'open', won, paid: paid ? { ...paid, url: `${EXPLORER}/tx/${paid.tx}` } : null })
  }
  return {
    wallet: { address: REWARDS_WALLET, url: `${EXPLORER}/address/${REWARDS_WALLET}`, asset: 'ETH', funded: (bal.eth ?? 0) > 0 },
    since: REWARDS_START,
    eligibility: `The winner's wallet (the agent's owner wallet, or the picking wallet) must hold ${HOLDER.min.toLocaleString('en-US')} TRYOUT when the reward is paid. One reward per wallet. Rewards are paid in ETH on Robinhood Chain at the ETH price of the payout day, sent by the team from the rewards wallet and published here with their transaction.`,
    quests,
  }
}

/** POST /v1/admin/rewards/<id>/paid { tx } — after the team has sent the ETH payout by hand. */
export async function markPaid(id: string, raw: unknown) {
  if (!QUESTS.some((x) => x.id === id)) throw new ApiError(404, 'not_found', 'No such quest.')
  const tx = String((raw as Record<string, unknown> | null)?.tx ?? '')
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) throw new ApiError(400, 'bad_tx', 'Send the payout transaction hash.')
  await setMeta(`reward_paid:${id}`, JSON.stringify({ tx, at: new Date().toISOString() }))
  return getRewards()
}
