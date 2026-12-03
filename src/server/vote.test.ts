// The holder vote on agent #6: weights, the share threshold, the frozen result and the guards (no chain: with no token
// address set, each vote weighs the balance it signed with).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { memoryDb } from './testkit'
import { ensureSchema, run, q } from './db'
import { getVote, postVote } from './vote'
import { VOTE } from '@/lib/vote'

const during = new Date('2026-12-04T12:00:00Z')
const after = new Date('2026-12-04T21:00:01Z')
const add = (w: string, option: string, balance: number) =>
  run(q`INSERT INTO votes (vote, wallet, option, balance, signature, voted_at) VALUES (${VOTE.id}, ${w}, ${option}, ${balance}, '0x00', ${during.toISOString()})`)

test('vote: weighed by TRYOUT held, shares from three wallets, result frozen at the close', async () => {
  await memoryDb(); await ensureSchema()
  await add('0x' + '1'.repeat(40), 'dip', 2_000_000)
  await add('0x' + '2'.repeat(40), 'calm', 1_000_000)
  await add('0x' + '3'.repeat(40), 'seven', 500_000) // under the minimum: on record, not counted
  let v = await getVote(null, during)
  assert.equal(v.open, true)
  assert.equal(v.voters, 2)
  assert.equal(v.share_pct, null)
  await add('0x' + '4'.repeat(40), 'seven', 1_500_000)
  v = await getVote('0x' + '3'.repeat(40), during)
  assert.equal(v.voters, 3)
  assert.deepEqual(v.share_pct, { dip: 44.4, calm: 22.2, seven: 33.3 })
  assert.equal(v.mine?.option, 'seven')
  assert.equal(v.mine?.counted, false)
  assert.equal(v.result, null)
  v = await getVote(null, after)
  assert.equal(v.open, false)
  assert.equal(v.result?.option, 'dip')
  assert.equal(v.result?.share_pct, 44.4)
  // frozen: a later change in the table doesn't move it
  await add('0x' + '5'.repeat(40), 'calm', 9_000_000)
  v = await getVote(null, after)
  assert.equal(v.result?.option, 'dip')
})

test('vote: guards before any signature check', async () => {
  await memoryDb(); await ensureSchema()
  const body = { wallet: '0x' + '1'.repeat(40), option: 'dip', time: during.toISOString(), signature: '0xabc' }
  await assert.rejects(postVote({ ...body, option: 'moon' }, during), /Vote for one of/)
  await assert.rejects(postVote({ ...body, wallet: 'nope' }, during), /Not a wallet/)
  await assert.rejects(postVote(body, after), /closed/)
  await assert.rejects(postVote(body, new Date('2026-12-03T08:00:00Z')), /not open/)
  await assert.rejects(postVote({ ...body, time: '2026-12-04T11:00:00Z' }, during), /within 10 minutes/)
})
