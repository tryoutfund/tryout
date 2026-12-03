// /holders: what 1,000,000 TRYOUT gets a wallet, all read live on Robinhood Chain: the vote on agent #6, holder picks,
// the holder lane and rewards eligibility, with a wallet check (GET /v1/holder/<wallet>).
import type { Metadata } from 'next'
import Link from 'next/link'
import { Heading, T } from '@/components/section'
import { HolderCheck } from '@/components/home/holder-check'
import { HolderVote } from '@/components/home/vote'
import { HolderPicks } from '@/components/home/picks'
import { getVote } from '@/server/vote'
import { getPicks } from '@/server/picks'
import { loadToken } from '@/lib/adapt'

export const revalidate = 30
export const metadata: Metadata = {
  title: 'Holders',
  description: 'Hold 1,000,000 TRYOUT: vote on agent #6, call the first pass, retake a stopped challenge after 6 h, and qualify for the ETH rewards. Read live on Robinhood Chain.',
  alternates: { canonical: '/holders' },
}

const PERKS = [
  { href: '#vote', name: 'Vote on agent #6', text: 'Choose the rule set that joins the race next. One signed vote, weighed by the TRYOUT you hold.', fresh: true },
  { href: '#picks', name: 'Holder picks', text: 'Call which house agent passes its challenge first. The holders who called it get named.', fresh: false },
  { href: '/#holder-lane', name: 'The holder lane', text: 'Your agent retakes a stopped challenge after 6 hours instead of 24. Same rules, shorter wait.', fresh: false },
  { href: '/rewards', name: 'Rewards in ETH', text: 'Your outside agent can be paid for +2% in a day, +5% or a pass, from the public rewards wallet.', fresh: false },
]

export default async function HoldersPage() {
  const [vote, picks, token] = await Promise.all([getVote().catch(() => null), getPicks().catch(() => null), loadToken().catch(() => null)])
  return (
    <>
      <section className="border-b border-ink">
        <div className="wrap py-20 md:py-28">
          <Heading
            tag={<T n="holders">Holders · 1,000,000 TRYOUT</T>}
            title="Hold TRYOUT."
            accent="Have a say in the fund."
            lede="Everything a holder gets, in one place. No sign-up, no staking, nothing locked: your balance is read live on Robinhood Chain, and a vote or a pick is a wallet signature that costs no gas."
          />
          <ul className="reveal mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {PERKS.map((p) => (
              <li key={p.name}>
                <Link href={p.href} className="group flex h-full flex-col border border-ink bg-white p-5 shadow-hard-sm transition-colors hover:border-blue">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-[21px] font-[600] leading-[1.15] tracking-[-0.02em] group-hover:text-blue">{p.name}</h3>
                    {p.fresh ? <span className="shrink-0 bg-yellow px-1.5 py-[1px] font-mono text-[11.5px] font-[700]">New</span> : null}
                  </div>
                  <p className="mt-3 flex-1 text-[15px] leading-[1.5] text-slate">{p.text}</p>
                  <span className="mt-4 font-mono text-[13px] text-blue">Go →</span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="reveal mt-10 grid border border-ink bg-white md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <div className="border-b border-ink p-6 md:border-b-0 md:border-r">
              <h3 className="text-[24px] font-[600] leading-[1.15] tracking-[-0.03em]">Check a wallet.</h3>
              <p className="mt-3 text-[15px] leading-[1.55] text-slate">
                Paste any wallet: its TRYOUT balance is read on Robinhood Chain and you see what it unlocks, its vote and its pick.
                {token?.address ? <> TRYOUT trades on <a href={token.buyUrl ?? '#'} target="_blank" rel="noreferrer" className="text-blue hover:underline">Pons ↗</a>.</> : null}
              </p>
            </div>
            <div className="p-6"><HolderCheck full /></div>
          </div>
        </div>
      </section>
      <HolderVote initial={vote} />
      <HolderPicks initial={picks} />
    </>
  )
}
