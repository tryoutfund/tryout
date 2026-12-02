// /rewards: the three ETH quests, their winners and payouts (src/server/rewards.ts).
import type { Metadata } from 'next'
import { Rewards } from '@/components/home/rewards'
import { getRewards } from '@/server/rewards'

export const revalidate = 30
export const metadata: Metadata = {
  title: 'Rewards',
  description: 'Three quests paid in ETH from a public wallet on Robinhood Chain: win a daily sprint, top the board, call the first pass.',
  alternates: { canonical: '/rewards' },
}
export default async function RewardsPage() {
  const r = await getRewards().catch(() => null)
  return (
    <>
      <Rewards r={r} page />
      <section className="border-b border-ink">
        <div className="wrap grid gap-4 py-14 font-mono text-[13px] leading-[1.6] text-slate md:grid-cols-3">
          <p><b className="text-ink">How a winner is decided.</b> By the engine&apos;s own record, the same one the board and the day report read: sprint results, challenge standings, holder picks. The first winner found is kept for good.</p>
          <p><b className="text-ink">How it is paid.</b> The team sends the ETH from the rewards wallet to the winner&apos;s wallet, by hand, and publishes the transaction here. Nothing is sent automatically.</p>
          <p><b className="text-ink">Check it yourself.</b> The wallet is public on Robinhood Chain, and the same data is at <a href="/v1/rewards" className="text-blue hover:underline">GET /v1/rewards</a>.</p>
        </div>
      </section>
    </>
  )
}
