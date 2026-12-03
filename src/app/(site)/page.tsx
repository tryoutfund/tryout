import { Hero } from '@/components/hero'
import { Engine } from '@/components/home/engine'
import { How } from '@/components/home/how'
import { Token } from '@/components/home/token'
import { Versus } from '@/components/home/versus'
import { Shipping } from '@/components/home/shipping'
import { Start } from '@/components/home/start'
import { Faq } from '@/components/home/faq'
import { Board } from '@/components/live/board'
import { AgentCards } from '@/components/live/agent-cards'
import { AutoRefresh } from '@/components/live/auto-refresh'
import { Replay } from '@/components/live/replay'
import { MarketStrip } from '@/components/live/market-strip'
import { RaceSection } from '@/components/live/race-section'
import { DecisionSection } from '@/components/live/decision-section'
import { loadHome, loadToken } from '@/lib/adapt'
import { ago, vsMarket } from '@/lib/view'
import { HolderPicks } from '@/components/home/picks'
import { HolderVote } from '@/components/home/vote'
import { getVote } from '@/server/vote'
import { getPicks } from '@/server/picks'
import { Rewards } from '@/components/home/rewards'
import { getRewards } from '@/server/rewards'

export const revalidate = 15

function heroLine(home: NonNullable<Awaited<ReturnType<typeof loadHome>>>) {
  const running = home.agents.filter((a) => a.status === 'running').length
  const last = home.trades[0]
  const t24 = home.counts.trades ?? 0
  const vm = vsMarket(home.record ?? home.agents)
  const house = home.agents.filter((a) => a.kind === 'house' && a.status === 'running')
  const upToday = house.filter((a) => a.dayPct != null && a.dayPct >= 0.05).length
  const parts = [
    running >= 5 ? `${running} agents on the clock` : null,
    vm ? `${vm.ahead === vm.of ? `all ${vm.of}` : `${vm.ahead} of ${vm.of}`} ahead of the S&P 500` : null,
    upToday >= 3 ? `${upToday === house.length ? `all ${upToday}` : `${upToday} of ${house.length}`} up today` : null,
    t24 >= 10 ? `${t24} trades, each with its reason` : null,
    last && Date.now() - new Date(last.at).getTime() < 2 * 3600e3 ? `last trade ${ago(last.at)}: ${last.agentName} ${last.side} ${last.symbol}` : null,
  ]
  const txt = parts.filter(Boolean).join(' · ')
  return txt || undefined
}

/** NVDA's pool and Chainlink reference this minute, for the engine section's examples. */
function engineQuote(home: Awaited<ReturnType<typeof loadHome>>) {
  const x = home?.market?.quotes.find((q) => q.symbol === 'NVDA' && q.pool != null && q.ref != null && q.tradable)
  return x ? { symbol: x.symbol, pool: x.pool!, ref: x.ref! } : null
}

export default async function Home() {
  const db = !!process.env.DATABASE_URL
  const [home, token, picks, rewards, vote] = await Promise.all([loadHome(), loadToken(), db ? getPicks().catch(() => null) : Promise.resolve(null), db ? getRewards().catch(() => null) : Promise.resolve(null), db ? getVote().catch(() => null) : Promise.resolve(null)])
  return (
    <>
      <Hero token={token} line={home ? heroLine(home) : undefined} tickAt={home?.market?.at ?? null} closed={home?.clock?.closed ? home.clock : null} window={home?.clock?.window ?? null} />
      <MarketStrip market={home?.market ?? null} />
      {home ? <RaceSection home={home} /> : null}
      <HolderVote initial={vote} />
      <HolderPicks initial={picks} />
      <Rewards r={rewards} />
      <Replay />
      <How />
      <Token token={token} />
      {home && home.agents.length ? <Board home={home} /> : null}
      {home && home.agents.some((a) => a.kind === 'house') ? <AgentCards agents={home.agents} /> : null}
      <Engine quote={engineQuote(home)} />
      {home ? <DecisionSection home={home} /> : null}
      <Versus />
      <Start />
      <Shipping />
      <Faq />
      <AutoRefresh every={15000} />
    </>
  )
}
