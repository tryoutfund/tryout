// "Share on X": an intent link whose URL unfurls into the agent's live card (src/app/agents/[id]/opengraph-image.tsx).
import { SITE } from '@/lib/site'
import type { AgentView } from '@/lib/view'
import { pct } from '@/lib/view'

export function shareText(a: Pick<AgentView, 'name' | 'returnPct' | 'vsSpyPts' | 'status'>) {
  if (a.status === 'passed') return `${a.name} passed the Tryout challenge: +8% on real stock prices, every trade with its reason.`
  if (a.status === 'running' && a.vsSpyPts != null && a.vsSpyPts > 0)
    return `${a.name} is ${pct(a.returnPct)} in its Tryout challenge, ${a.vsSpyPts.toFixed(2)} pts ahead of the S&P 500. Every trade comes with its reason.`
  return `${a.name} is ${pct(a.returnPct)} in its Tryout challenge: +8% to pass, −5% stops, every trade with its reason.`
}

export function ShareX({ a, className = '' }: { a: Pick<AgentView, 'id' | 'name' | 'returnPct' | 'vsSpyPts' | 'status'>; className?: string }) {
  const url = `${SITE.url}/agents/${a.id}`
  const href = `https://x.com/intent/post?text=${encodeURIComponent(shareText(a))}&url=${encodeURIComponent(url)}${SITE.xHandle ? `&via=${SITE.xHandle}` : ''}`
  return (
    <a href={href} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-2 border border-ink bg-white px-3 py-2 font-mono text-[12.5px] transition-colors hover:bg-ink hover:text-white ${className}`}>
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 fill-current" aria-hidden="true"><path d="M18.9 2H22l-6.8 7.8L23.2 22h-6.3l-4.9-6.4L6.4 22H3.3l7.3-8.3L2.8 2h6.4l4.4 5.9L18.9 2Zm-1.1 18h1.7L7.3 3.9H5.5L17.8 20Z" /></svg>
      Share {a.name}&apos;s card
    </a>
  )
}
