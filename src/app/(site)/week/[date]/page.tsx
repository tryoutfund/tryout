// /week/YYYY-MM-DD: the report of the US trading week that contains this day.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { WeekReportView } from '@/components/week-report'
import { getWeek } from '@/server/weekly'

export const revalidate = 600
type P = { params: Promise<{ date: string }> }
export async function generateMetadata({ params }: P): Promise<Metadata> { const { date } = await params; return { title: 'Week report', alternates: { canonical: `/week/${date}` } } }
export default async function WeekDatePage({ params }: P) {
  const { date } = await params
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2026-11-16') notFound()
  const w = await getWeek(date).catch(() => null)
  return w ? <WeekReportView w={w} /> : notFound()
}
