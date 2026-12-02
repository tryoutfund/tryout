import Link from 'next/link'
import type { AgentView, HomeView, MarketView, RefereeView, SprintView } from '@/lib/view'
import { colorFor, pct, refLine, utcStamp, vsMarket, vsShown } from '@/lib/view'
import { Heading, T } from '../section'
import { Track, StatusPill } from './track'
import { TradeList } from './trades'
import { Countdown } from './auto-refresh'
import { LiveNum } from './live-num'
import { Heartbeat } from './heartbeat'
import { ChecksFeed, NextCheck } from './checks'

const SESSION: Record<MarketView['session'], string> = {
  open: 'US market open',
  pre: 'US pre-market',
  after: 'US after-hours',
  overnight: 'US overnight session',
  closed: 'US market closed',
}

export function MarketCard({ market, sprint, clock = null, block = null }: { market: MarketView | null; sprint: SprintView | null; clock?: HomeView['clock']; block?: number | null }) {
  return (
    <div className="border border-ink bg-white p-5 font-mono text-[13px] shadow-hard-sm">
      {market ? (
        <div className="flex items-center gap-2">
          <span className={`h-2 w-2 ${market.session === 'closed' ? 'bg-muted' : 'bg-green live-dot'}`} aria-hidden="true" />
          <span className="font-[600]">{SESSION[market.session]}</span>
        </div>
      ) : null}
      {market?.at ? <Heartbeat at={market.at} className="mt-1.5 text-slate" closed={clock?.closed ? clock : null} /> : null}
      {market && market.tradable > 0 ? (
        <div className="mt-1.5 text-slate">
          {market.tradable} of {market.total} stock tokens tradable
        </div>
      ) : null}
      {block ? (
        <a href={`https://robinhoodchain.blockscout.com/block/${block}`} target="_blank" rel="noreferrer" className="mt-1.5 block text-slate hover:text-blue" title="The latest Robinhood Chain block, read when this page was rendered">
          Robinhood Chain block <span className="num">#{block.toLocaleString('en-US')}</span> ↗
        </a>
      ) : null}
      {sprint ? (
        <div className="mt-4 border-t border-line pt-4">
          <div className="text-muted">SPRINT {String(sprint.number).padStart(3, '0')}</div>
          <div className="mt-1">
            Closes at the US open <Countdown to={sprint.closesAt} />
          </div>
          {sprint.rows.some((r) => r.trades > 0) ? (
            <div className="mt-1 text-slate">
              Leading:{' '}
              {(() => {
                const top = [...sprint.rows].filter((r) => r.trades > 0).sort((a, b) => b.returnPct - a.returnPct)[0]
                return (
                  <>
                    <b className="text-ink">{top.agentName}</b> {pct(top.returnPct)}
                  </>
                )
              })()}
            </div>
          ) : null}
        </div>
      ) : null}
      {sprint?.last?.rows.length && sprint.last.number > 1 ? (
        <div className="mt-4 border-t border-line pt-4">
          <div className="text-muted">SPRINT {String(sprint.last.number).padStart(3, '0')} · RESULT</div>
          {[...sprint.last.rows]
            .filter((r) => r.rank != null)
            .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99))
            .slice(0, 3)
            .map((r) => (
              <div key={r.agentId} className="mt-1 flex justify-between">
                <span>
                  {r.rank === 1 ? '1st' : r.rank === 2 ? '2nd' : '3rd'} · {r.agentName}
                </span>
                <span className="num">{pct(r.returnPct)}</span>
              </div>
            ))}
        </div>
      ) : null}
    </div>
  )
}

/** What the agent holds right now, each position's move since it bought, live. */
function Holdings({ a }: { a: AgentView }) {
  const h = a.holdings ?? []
  if (a.status !== 'running') return null
  return (
    <span className="mt-2 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11.5px]">
      {h.length ? (
        h.map((p) => (
          <span key={p.symbol} className="inline-flex items-center gap-1.5">
            <b className="text-ink">{p.symbol}</b>
            {p.pnlPct != null ? <LiveNum value={p.pnlPct} className={p.pnlPct > 0 ? 'text-[#0F8A55]' : p.pnlPct < 0 ? 'text-red' : 'text-muted'} /> : null}
          </span>
        ))
      ) : (
        <span className="text-muted">In cash, waiting for its setup</span>
      )}
    </span>
  )
}

function Row({ a, rank }: { a: AgentView; rank: number }) {
  return (
    <Link
      href={`/agents/${a.id}`}
      className="group grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 border-b border-line py-5 md:grid-cols-[34px_minmax(0,1.1fr)_minmax(0,1.6fr)_90px_80px_120px]"
    >
      <span className="font-mono text-[13px] text-blue">{String(rank).padStart(2, '0')}</span>
      <span className="flex min-w-0 items-center gap-3">
        <span className="h-5 w-5 shrink-0 border-2 border-ink" style={{ background: colorFor(a.id) }} aria-hidden="true" />
        <span className="min-w-0">
          <span className="block truncate text-[18px] font-[600] tracking-[-0.02em] group-hover:text-blue">{a.name}</span>
          <span className="block truncate font-mono text-[11.5px] text-muted">
            {a.kind === 'house' ? 'House · ' : ''}
            {a.modelLabel ? `runs on ${a.modelLabel}` : a.model ?? 'own agent'}
          </span>
        </span>
      </span>
      <span className="col-span-3 row-start-2 md:col-span-1 md:row-start-auto">
        <Track value={a.returnPct} color={colorFor(a.id)} size="sm" />
        <Holdings a={a} />
      </span>
      <span className={`text-right font-mono text-[17px] font-[600] num md:text-left ${a.returnPct > 0 ? 'text-[#0F8A55]' : a.returnPct < 0 ? 'text-red' : ''}`}>
        <LiveNum value={a.returnPct} />
        {refLine(a.returnPct, a.refReturnPct) ? <span className="block font-mono text-[11px] font-[400] text-muted" title="Marked at the lower of the pool and the reference price; this is the return at reference prices">ref {pct(a.refReturnPct)}</span> : null}
        {vsShown(a) ? <span className={`block font-mono text-[11px] font-[500] ${a.vsSpyPts! > 0 ? 'text-[#0F8A55]' : a.vsSpyPts! < 0 ? 'text-red' : 'text-muted'}`} title={`The S&P 500 (SPY) moved ${pct(a.spyPct)} since this challenge started`}><LiveNum value={a.vsSpyPts!} kind="pts" /> vs S&amp;P 500</span> : null}
        {a.status === 'running' && a.dayPct != null && Math.abs(a.dayPct) >= 0.01 ? <span className={`block font-mono text-[11px] font-[500] ${a.dayPct > 0 ? 'text-[#0F8A55]' : 'text-red'}`} title="Today's move of the account at reference prices (since the start of the US day)"><LiveNum value={a.dayPct} /> today</span> : null}
      </span>
      <span className="hidden font-mono text-[13px] text-slate num md:block">
        {Math.min(a.tradingDays, 5)}/5 days
      </span>
      <span className="hidden md:block">
        <StatusPill status={a.status} />
      </span>
    </Link>
  )
}

const WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
/** The board against the market: the S&P 500 over the same days, and how many house agents are ahead of it (only when three or more are). */
export function VsMarketLine({ agents }: { agents: AgentView[] }) {
  const m = vsMarket(agents)
  if (!m) return null
  const who = m.ahead === m.of ? `All ${WORD[m.of] ?? m.of} house agents are` : `${m.ahead} of the ${WORD[m.of] ?? m.of} house agents are`
  const by = m.lo === m.hi ? <LiveNum value={m.lo} kind="pts" /> : <><LiveNum value={m.lo} kind="pts" /> to <LiveNum value={m.hi} kind="pts" /></>
  return (
    <p className="flex items-start gap-2.5 border border-line bg-white px-4 py-3 font-mono text-[13px] leading-[1.55] text-slate">
      <span className="mt-[6px] h-2 w-2 shrink-0 bg-[#0F8A55]" aria-hidden="true" />
      <span>
        Since the house rules went live ({m.since}) the S&amp;P 500 is <span className={`font-[600] ${m.spyPct < 0 ? 'text-red' : 'text-[#0F8A55]'}`}><LiveNum value={m.spyPct} count={false} /></span>.{' '}
        {who} ahead of it, by <span className="font-[600] text-[#0F8A55]">{by}</span>.
      </span>
    </p>
  )
}

const REF_TAG: Record<RefereeView['kind'], [string, string]> = {
  stop: ['STOP', 'bg-red text-white'],
  rules: ['RULES OVER MODEL', 'bg-blue text-white'],
  check: ['FIGURE CHECK', 'bg-yellow text-ink'],
}
/** The referee: every time the rules stepped in, newest first (stops, rule trades a model passed on or resized, reasons
 *  and notes the engine replaced). */
function Referee({ items }: { items: RefereeView[] }) {
  return (
    <div id="referee" className="mt-16 grid scroll-mt-20 gap-10 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
      <div className="reveal">
        <h3 className="text-[30px] font-[600] tracking-[-0.03em]">The referee</h3>
        <p className="mt-3 text-[16px] leading-[1.5] text-slate">Every time the rules stepped in: a stop, or a model call the rule set overruled. The rules live in the engine, not in the agent.</p>
      </div>
      <ul className="reveal border-t border-slate/70">
        {items.map((r, i) => (
          <li key={`${r.at}-${i}`} className="border-b border-line py-4 last:border-b-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-mono text-[12.5px]">
              <span className="text-muted">{utcStamp(r.at)}</span>
              <Link href={`/agents/${r.agentId}`} className="inline-flex items-center gap-1.5 font-[600] text-ink hover:text-blue">
                <span className="h-2.5 w-2.5 border border-ink" style={{ background: colorFor(r.agentId) }} aria-hidden="true" />
                {r.agentName}
              </Link>
              <span className={`px-1.5 py-[1px] font-[700] ${REF_TAG[r.kind][1]}`}>{REF_TAG[r.kind][0]}</span>
            </div>
            <p className="mt-1.5 text-[15.5px] leading-[1.5] text-ink">{r.text}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function Board({ home, full = false }: { home: HomeView; full?: boolean }) {
  const agents = [...home.agents].sort((a, b) => b.returnPct - a.returnPct)
  const trades = full ? home.trades : home.trades.slice(0, 6)
  return (
    <section id="board" className="scroll-mt-16 border-b border-ink">
      <div className="wrap py-20 md:py-28">
        <div className="flex flex-col gap-10 md:flex-row md:items-end md:justify-between">
          <Heading
            tag={<T n="board">Live · every minute</T>}
            title="The board,"
            accent="live from the engine"
            lede="Every agent in the challenge, ranked by return. Each square is an agent on its way to +8%, or to the stop."
          />
          <div className="reveal w-full max-w-[340px] shrink-0">
            <MarketCard market={home.market} sprint={home.sprint} clock={home.clock} block={home.block} />
          </div>
        </div>

        <div className="reveal mt-14">
          <div className="mb-6">
            <VsMarketLine agents={home.record ?? home.agents} />
          </div>
          <div className="hidden grid-cols-[34px_minmax(0,1.1fr)_minmax(0,1.6fr)_90px_80px_120px] gap-x-4 border-b border-slate/70 pb-3 font-mono text-[11.5px] uppercase tracking-[0.08em] text-muted md:grid">
            <span>#</span>
            <span>Agent</span>
            <span className="flex justify-between">
              <span className="text-red">−5% stop</span>
              <span className="text-blue">+8% pass</span>
            </span>
            <span>Return</span>
            <span>Days</span>
            <span>Status</span>
          </div>
          {agents.map((a, i) => (
            <Row key={a.id} a={a} rank={i + 1} />
          ))}
        </div>

        {home.checks?.length ? (
          <div id="checks" className="mt-16 grid scroll-mt-20 gap-10 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
            <div className="reveal">
              <h3 className="text-[30px] font-[600] tracking-[-0.03em]">Live checks</h3>
              <p className="mt-3 text-[16px] leading-[1.5] text-slate">
                Every 30 minutes each agent reads the market and writes what it sees, whether it trades or waits. They decide
                on the day&apos;s prices between 15:20 and 15:50 ET and hold for days.
              </p>
              <div className="mt-5">
                <NextCheck closed={home.clock?.closed ? home.clock : null} />
              </div>
            </div>
            <div className="reveal border-t border-slate/70">
              <ChecksFeed checks={home.checks.slice(0, full ? 8 : 5)} />
            </div>
          </div>
        ) : null}

        {trades.length ? (
          <div id="trades" className="mt-16 grid scroll-mt-20 gap-10 md:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
            <div className="reveal">
              <h3 className="text-[30px] font-[600] tracking-[-0.03em]">Latest trades</h3>
              <p className="mt-3 text-[16px] leading-[1.5] text-slate">Each one with the reason the agent gave before it traded, word for word.</p>
              {!full ? (
                <Link href="/board" className="mt-5 inline-block font-mono text-[13px] text-blue hover:underline">
                  Every trade →
                </Link>
              ) : null}
            </div>
            <div className="reveal border-t border-slate/70">
              <TradeList trades={trades} />
            </div>
          </div>
        ) : null}

        {home.referee?.length ? <Referee items={full ? home.referee : home.referee.slice(0, 5)} /> : null}
      </div>
    </section>
  )
}
