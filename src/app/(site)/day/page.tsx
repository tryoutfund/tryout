// /day: the latest US trading day's report (src/server/daily.ts). Re-read every 60 seconds.
import type { Metadata } from 'next'
import { DayReportView, dayLabel } from '@/components/day-report'
import { getDay } from '@/server/daily'

export const revalidate = 60
export async function generateMetadata(): Promise<Metadata> {
  const r = await getDay().catch(() => null)
  return { title: r ? `Day report · ${dayLabel(r.day)}` : 'Day report', description: 'What each Tryout house agent did today: its move against the S&P 500, every trade with its reason, its rounds and last note.', alternates: { canonical: '/day' } }
}
export default async function DayPage() {
  const r = await getDay().catch(() => null)
  return r ? <DayReportView r={r} /> : <section className="wrap py-24 font-mono text-[14px] text-slate">The report could not be built right now. Try again in a minute.</section>
}
