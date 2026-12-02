// /week: the current US trading week's report (src/server/weekly.ts). Re-read every 2 minutes.
import type { Metadata } from 'next'
import { WeekReportView } from '@/components/week-report'
import { getWeek } from '@/server/weekly'

export const revalidate = 120
export const metadata: Metadata = { title: 'Week report', description: 'Each Tryout house agent’s trading week against the S&P 500, with every trade and its reason.', alternates: { canonical: '/week' } }
export default async function WeekPage() {
  const w = await getWeek().catch(() => null)
  return w ? <WeekReportView w={w} /> : <section className="wrap py-24 font-mono text-[14px] text-slate">The report could not be built right now. Try again in a minute.</section>
}
