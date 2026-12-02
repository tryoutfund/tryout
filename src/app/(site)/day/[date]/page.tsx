// /day/YYYY-MM-DD: one past US trading day's report.
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { DayReportView, dayLabel } from '@/components/day-report'
import { getDay } from '@/server/daily'

export const revalidate = 300
type P = { params: Promise<{ date: string }> }
export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { date } = await params
  return { title: /^\d{4}-\d{2}-\d{2}$/.test(date) ? `Day report · ${dayLabel(date)}` : 'Day report', alternates: { canonical: `/day/${date}` } }
}
export default async function DayDatePage({ params }: P) {
  const { date } = await params
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2026-11-13') notFound()
  const r = await getDay(date).catch(() => null)
  return r ? <DayReportView r={r} /> : notFound()
}
