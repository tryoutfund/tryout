import 'server-only'
// The holder vote on agent #6: TRYOUT holders choose the next house agent's rule set. A vote is a wallet signature
// (personal_sign, no gas) over a fixed message; the wallet must hold HOLDER.min TRYOUT when it signs. One vote per
// wallet, changeable until the close. Each vote weighs the TRYOUT its wallet holds, read live on Robinhood Chain, and
// counts only while that wallet still holds HOLDER.min: moving the tokens to a second wallet doesn't vote twice.
// The result is frozen in meta at the first read after the close.
//   GET  /v1/vote[?wallet=0x…]   shares, the result once closed, and the wallet's own vote
//   POST /v1/vote                { wallet, option, time, signature }
import { getAddress, isAddress } from 'viem'
import { all, one, run, q, iso, ensureSchema, getMeta, setMeta } from './db'
import { client } from './chain'
import { ApiError } from './errors'
import { HOLDER, tryoutBalance } from './holders'
import { VOTE, VOTE_IDS, VOTE_OPTIONS, voteMessage, type VoteView } from '@/lib/vote'

const RESULT_KEY = `vote_result:${VOTE.id}`
const r1 = (x: number) => Math.round(x * 10) / 10

type Tally = { voters: number; weight: Record<string, number>; total: number; counted: Map<string, number | null> }

/** Every vote, weighed by its wallet's live TRYOUT balance (the signed balance when the chain can't be read). */
async function tally(): Promise<Tally> {
  const rows = await all(q`SELECT wallet, option, balance FROM votes WHERE vote = ${VOTE.id}`)
  const live = await Promise.all(rows.map((r) => tryoutBalance(String(r.wallet))))
  const weight = Object.fromEntries(VOTE_IDS.map((id) => [id, 0]))
  const counted = new Map<string, number | null>()
  let voters = 0, total = 0
  rows.forEach((r, i) => {
    const bal = live[i] ?? (r.balance == null ? null : Number(r.balance))
    counted.set(String(r.wallet), bal)
    if (bal == null || bal < HOLDER.min || !(String(r.option) in weight)) return
    weight[String(r.option)] += bal; total += bal; voters++
  })
  return { voters, weight, total, counted }
}

const sharesOf = (t: Tally) => (t.total > 0 ? Object.fromEntries(VOTE_IDS.map((id) => [id, r1((t.weight[id] / t.total) * 100)])) : null)

/** The frozen result, computing and storing it at the first read after the close. Ties go to the earliest option listed. */
async function resultAfterClose(now: Date, t: Tally): Promise<VoteView['result']> {
  if (now.getTime() < Date.parse(VOTE.closes)) return null
  const saved = await getMeta(RESULT_KEY)
  if (saved) return JSON.parse(saved)
  if (!t.total) return null
  const best = VOTE_IDS.reduce((a, b) => (t.weight[b] > t.weight[a] ? b : a))
  const result = { option: best, share_pct: r1((t.weight[best] / t.total) * 100), voters: t.voters, closed_at: VOTE.closes }
  await setMeta(RESULT_KEY, JSON.stringify(result))
  return result
}

export async function getVote(wallet?: string | null, now = new Date()): Promise<VoteView> {
  await ensureSchema()
  const t = await tally()
  const result = await resultAfterClose(now, t)
  let mine: VoteView['mine'] = null
  if (wallet && isAddress(wallet, { strict: false })) {
    const w = wallet.toLowerCase()
    const m = await one(q`SELECT option, voted_at FROM votes WHERE vote = ${VOTE.id} AND wallet = ${w}`)
    if (m) {
      const bal = t.counted.get(w) ?? null
      mine = { option: String(m.option), voted_at: iso(m.voted_at)!, counted: bal != null && bal >= HOLDER.min, balance: bal == null ? null : Math.floor(bal) }
    }
  }
  return {
    id: VOTE.id, question: VOTE.question, opens: VOTE.opens, closes: VOTE.closes, closes_text: VOTE.closesText, joins_text: VOTE.joinsText,
    open: now.getTime() >= Date.parse(VOTE.opens) && now.getTime() < Date.parse(VOTE.closes),
    rules: `Hold ${HOLDER.min.toLocaleString('en-US')} TRYOUT and sign once with your wallet (no gas, nothing moves). One vote per wallet, changeable until ${VOTE.closesText}. Each vote weighs the TRYOUT its wallet holds, read live on Robinhood Chain, and counts only while the wallet holds ${HOLDER.min.toLocaleString('en-US')}. The winner joins the race as agent #6 on ${VOTE.joinsText}, its rules published before its first trade.`,
    options: VOTE_OPTIONS,
    voters: t.voters,
    share_pct: t.voters >= VOTE.showAt ? sharesOf(t) : null,
    result,
    mine,
  }
}

export async function postVote(raw: unknown, now = new Date()) {
  await ensureSchema()
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const wallet = String(b.wallet ?? ''), option = String(b.option ?? '').toLowerCase(), time = String(b.time ?? ''), signature = String(b.signature ?? '')
  if (!isAddress(wallet, { strict: false })) throw new ApiError(400, 'bad_wallet', 'Not a wallet address.')
  if (!VOTE_IDS.includes(option)) throw new ApiError(400, 'bad_option', `Vote for one of: ${VOTE_IDS.join(', ')}.`)
  if (now.getTime() < Date.parse(VOTE.opens)) throw new ApiError(409, 'not_open', 'The vote is not open yet.')
  if (now.getTime() >= Date.parse(VOTE.closes)) throw new ApiError(409, 'closed', 'The vote is closed.')
  const t = Date.parse(time)
  if (!Number.isFinite(t) || Math.abs(now.getTime() - t) > 10 * 60_000) throw new ApiError(400, 'stale', 'Sign again: the signed time must be within 10 minutes.')
  if (!/^0x[0-9a-fA-F]+$/.test(signature)) throw new ApiError(400, 'bad_signature', 'Missing signature.')
  const ok = await client.verifyMessage({ address: getAddress(wallet.toLowerCase()), message: voteMessage(option, wallet, time), signature: signature as `0x${string}` }).catch(() => false)
  if (!ok) throw new ApiError(401, 'bad_signature', 'The signature does not match this wallet.')
  const bal = await tryoutBalance(wallet)
  if (bal == null) throw new ApiError(503, 'balance_unreadable', 'Could not read the balance on Robinhood Chain; try again in a minute.')
  if (bal < HOLDER.min) throw new ApiError(403, 'not_a_holder', `The vote is for holders of ${HOLDER.min.toLocaleString('en-US')} TRYOUT or more (this wallet: ${Math.floor(bal).toLocaleString('en-US')}).`)
  const w = wallet.toLowerCase(), at = now.toISOString()
  await run(q`INSERT INTO votes (vote, wallet, option, balance, signature, voted_at) VALUES (${VOTE.id}, ${w}, ${option}, ${bal}, ${signature}, ${at})
    ON CONFLICT (vote, wallet) DO UPDATE SET option = EXCLUDED.option, balance = EXCLUDED.balance, signature = EXCLUDED.signature, voted_at = EXCLUDED.voted_at`)
  return getVote(wallet, now)
}

/** The wallet's vote, for the holder check (no live tally). */
export async function voteOf(wallet: string) {
  const m = await one(q`SELECT option, voted_at FROM votes WHERE vote = ${VOTE.id} AND wallet = ${wallet.toLowerCase()}`)
  return m ? { option: String(m.option), voted_at: iso(m.voted_at)! } : null
}
