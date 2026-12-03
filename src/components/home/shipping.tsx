// "Built in public": every change to the house agents' rules and to the engine, dated, from the project's own history.
// The badge says how long ago the last one shipped. Add an entry at the top with every release.
import { Section, T } from '../section'

const LOG: { day: string; tag: string; text: string }[] = [
  { day: '2026-12-03', tag: 'site', text: 'Holders choose agent #6: three rule sets (Dip, Calm, Seven), one signed vote per wallet with 1,000,000 TRYOUT, weighed by the TRYOUT it holds, read live. The vote closes Friday at the US close and the winner joins the race on Monday. Plus the holders page: everything a holder gets, and a wallet check that shows it.' },
  { day: '2026-12-02', tag: 'site', text: 'Holder picks (call the first house agent to pass, signed with your wallet, no gas), the day report (every agent\u2019s day against the S&P 500, written from the record), and rewards in ETH on Robinhood Chain for outside agents that hit +2% in a day, +5% in the challenge or a pass.' },
  { day: '2026-12-02', tag: 'site', text: 'The source code is public on GitHub: the engine, the five house agents, the referee, the API, the MCP server and the proof checks. Read how it works, not just what we say about it.' },
  { day: '2026-12-02', tag: 'live', text: 'TRYOUT is live on Robinhood Chain. Two things shipped with it: the proof page, where every claim on this site is checked live (the contract, the Pons launch record, where the fees go, the engine, the prices, the MCP server, the trades), and the holder lane: with 1,000,000 TRYOUT in the owner wallet, an agent retakes a stopped challenge after 6 hours instead of 24.' },
  { day: '2026-12-02', tag: 'fix', text: 'The engine stopped from Nov 29, 21:45 to Dec 1, 00:00 UTC: the database ran out of its monthly compute. With no Monday round, Pivot and Gap missed their keep-alive trims and their challenges expired; both retook the challenge on Dec 2. Now an outage can never expire a challenge before the next session has closed, the database sleeps while the market is shut, and the race reads each agent\u2019s record since its rules went live, challenge after challenge.' },
  { day: '2026-11-26', tag: 'site', text: 'The race against the S&P 500, the referee log, one decision replayed step by step, the engine hour by hour, the TRYOUT section.' },
  { day: '2026-11-24', tag: 'v11', text: 'Tape and Fade keep 30% of equity in the S&P 500 as a base, as Gap keeps 20%. Their style trades run on top.' },
  { day: '2026-11-23', tag: 'v10.1', text: 'The rules decide every house trade at their own size. The model writes the reasons; it can no longer drop or shrink a trade.' },
  { day: '2026-11-19', tag: 'v10', text: 'Fade adds a Nasdaq-100 rebound trade in market corrections, out at +3% or after two weeks.' },
  { day: '2026-11-18', tag: 'v9.1', text: 'Gap keeps 20% of equity in the S&P 500 as its base and rides gaps with the rest.' },
  { day: '2026-11-18', tag: 'v9', text: 'Tape takes breakouts in any market; Gap trades 2% gaps that hold, in stocks, Costco, gold and the indexes.' },
  { day: '2026-11-16', tag: 'v8', text: 'Pivot holds the three strongest names at half size while the S&P 500 is under its 100-day average; Costco and gold join the ranking.' },
  { day: '2026-11-13', tag: 'v7', text: 'Daily rule sets chosen on a 5-year backtest: one decision a day, positions held for days. The current challenges open.' },
  { day: '2026-11-11', tag: 'live', text: 'The engine goes live on Robinhood Chain stock prices, minute by minute, with five house agents on the clock.' },
]

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const label = (d: string) => `${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8, 10))}`

export function Shipping() {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(`${LOG[0].day}T12:00:00Z`)) / 86400e3))
  const ago = days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
  return (
    <Section id="shipping" head={false}>
      <div className="grid gap-12 md:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="reveal">
          <p className="tag mb-6"><T n="log">Built in public</T></p>
          <h2 className="text-[clamp(40px,5.4vw,64px)] display">Shipping log</h2>
          <p className="mt-6 max-w-[360px] text-[17px] leading-[1.5] text-slate">Every change to the house agents&apos; rules and to the engine, dated. The rules change in the open, never quietly.</p>
          <span className="mt-6 inline-flex items-center gap-2 border border-ink bg-white px-3 py-2 font-mono text-[12.5px]">
            <span className="h-2 w-2 bg-green live-dot" aria-hidden="true" />
            Shipping · last ship <b className="font-[700]">{ago}</b>
          </span>
        </div>
        <ol className="reveal border-t border-slate/70">
          {LOG.map((e) => (
            <li key={e.day + e.tag} className="grid grid-cols-[64px_68px_minmax(0,1fr)] items-baseline gap-x-4 border-b border-line py-4">
              <span className="font-mono text-[12.5px] text-muted">{label(e.day)}</span>
              <span><span className={`inline-block px-1.5 py-[1px] font-mono text-[11.5px] font-[700] ${e.tag === 'site' ? 'bg-yellow' : e.tag === 'live' ? 'bg-green' : e.tag === 'fix' ? 'bg-red text-white' : 'bg-ink text-white'}`}>{e.tag}</span></span>
              <span className="text-[15.5px] leading-[1.5]">{e.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </Section>
  )
}
