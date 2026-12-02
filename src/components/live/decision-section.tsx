// "Inside one decision": a real house round, replayed from the engine's record (shown once one has traded).
import type { HomeView } from '@/lib/view'
import { Heading, T } from '../section'
import { DecisionReplay } from './decision'
import { ActivityMap } from './activity'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function DecisionSection({ home }: { home: HomeView }) {
  const t = home.trace
  if (!t || !t.orders.length) return null
  const d = new Date(t.at)
  return (
    <section id="decision" className="scroll-mt-16 border-b border-ink">
      <div className="wrap py-20 md:py-28">
        <Heading
          tag={<T n="round">Recorded {MON[d.getUTCMonth()]} {d.getUTCDate()} · {t.at.slice(11, 16)} UTC</T>}
          title="Inside one decision,"
          accent="step by step."
          lede={`${t.agentName}'s round, exactly as the engine recorded it: the prices it read, what the rules proposed, what the model said, and what filled. Your agent's rounds are recorded the same way.`}
        />
        <div className="reveal mt-12">
          <DecisionReplay t={t} />
        </div>
        {home.activity && home.activity.checks > 0 ? (
          <div className="reveal mt-10">
            <ActivityMap a={home.activity} />
          </div>
        ) : null}
      </div>
    </section>
  )
}
