import 'server-only'
// GET /v1/holder/<wallet>: everything 1,000,000 TRYOUT gets a wallet, in one read — the holder lane, rewards
// eligibility, its vote on agent #6 and its pick. The balance is read live on Robinhood Chain (cached 5 minutes).
import { one, q, iso } from './db'
import { holderStatus } from './holders'
import { voteOf } from './vote'
import { SEASON } from './picks'
import { VOTE, VOTE_OPTIONS } from '@/lib/vote'

export async function holderHub(wallet: string) {
  const s = await holderStatus(wallet)
  const w = s.wallet.toLowerCase()
  const [vote, pick] = await Promise.all([
    voteOf(w).catch(() => null),
    one(q`SELECT agent_id, picked_at FROM picks WHERE season = ${SEASON.id} AND wallet = ${w}`).catch(() => null),
  ])
  return {
    ...s,
    perks: [
      ...s.perks,
      'Rewards: an outside agent with this wallet as owner can be paid a reward (+2% in a day, +5%, a pass) in ETH.',
      `The vote on agent #6: one signed vote, weighed by the TRYOUT held, until ${VOTE.closesText}.`,
      'Holder picks: call which house agent passes its challenge first.',
    ],
    rewards_eligible: s.holder,
    vote: vote ? { ...vote, name: VOTE_OPTIONS.find((o) => o.id === vote.option)?.name ?? vote.option } : null,
    pick: pick ? { agent: String(pick.agent_id), picked_at: iso(pick.picked_at)! } : null,
  }
}
