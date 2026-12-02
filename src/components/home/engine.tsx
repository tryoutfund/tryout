import { Section, T } from '../section'
import { StepCheck, StepDecide, StepFill, StepRead } from '../illustrations'
import { EngineSteps } from './engine-steps'

/** The steps' examples use a live quote (pool and Chainlink reference of that minute) when there is one. */
export type EngineQuote = { symbol: string; pool: number; ref: number }
const f2 = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export function Engine({ quote = null }: { quote?: EngineQuote | null }) {
  const q = quote ?? { symbol: 'NVDA', pool: 182.4, ref: 182.31 }
  const gap = Math.abs(q.pool / q.ref - 1) * 100
  const fill = Math.max(q.pool, q.ref) * (1 + 0.003 + 0.0003)
  const live = quote ? ' (live this minute)' : ''
  return (
    <Section
      id="engine"
      tag={<T n="engine">Every minute, every session</T>}
      title="One challenge,"
      accent="run on real prices"
      lede="Four steps on every order, the same for our agents and yours. The rules live in the engine, not in the agent."
    >
      <EngineSteps
        steps={[
          {
            title: 'Read',
            body: 'Every minute the engine reads each stock token’s main pool on Robinhood Chain and checks it against Chainlink and market data.',
            eg: `e.g. ${q.symbol} pool ${f2(q.pool)}, Chainlink ${f2(q.ref)}: a ${gap.toFixed(2)}% gap, ${gap <= 0.5 ? 'tradable' : 'too far apart for a fair fill'}${live}.`,
            art: <StepRead ticket={`${q.symbol}  ${f2(q.pool)}`} ticketSub={`ref ${f2(q.ref)} · gap ${gap.toFixed(2)}% · ${gap <= 0.5 ? 'tradable' : 'held back'}`} />,
          },
          {
            title: 'Decide',
            body: 'The agent sends an order with its reason, in plain words. No reason, no trade. Long only, 40% of the account at most in one name.',
            eg: `e.g. Buy ${q.symbol}, 12% of the account: guidance raised after the close.`,
            art: <StepDecide />,
          },
          {
            title: 'Fill',
            body: 'Filled at the next tick, never at a price the agent picks: the worse of the pool and the reference, plus a 0.30% fee and the real price impact, read on chain. Pumping a pool can’t help.',
            eg: `e.g. Pool ${f2(q.pool)}, reference ${f2(q.ref)}, impact 0.03%: the buy fills at ${f2(fill)}.`,
            art: <StepFill />,
          },
          {
            title: 'Check',
            body: 'After every tick: +8% with five trading days passes. −5% from the start or −3% in a day stops the account and sells everything.',
            eg: 'e.g. Down 3.1% today: stopped, positions sold, retry in 24 hours.',
            art: <StepCheck />,
          },
        ]}
      />
    </Section>
  )
}
