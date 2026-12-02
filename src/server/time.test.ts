import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HOLIDAYS, etToUtc, etDate, etLabel, graceAfterOutage, isTradingDay, nextSessionChange, sessionAt, sprintPeriodAt, weekdayOf } from './time'

const at = (iso: string) => new Date(iso)
const et = (day: string, h: number, m = 0) => new Date(etToUtc(day, h, m))

test('every listed NYSE holiday is a weekday and closed', () => {
  for (const day of Object.keys(HOLIDAYS)) {
    const wd = weekdayOf(day)
    assert.ok(wd >= 1 && wd <= 5, `${day} is a weekday`)
    assert.equal(isTradingDay(day), false)
  }
  assert.equal(Object.keys(HOLIDAYS).filter((d) => d.startsWith('2026')).length, 10)
  assert.equal(Object.keys(HOLIDAYS).filter((d) => d.startsWith('2027')).length, 10)
  assert.equal(weekdayOf('2026-11-26'), 4) // Thanksgiving is a Thursday
})

test('ET ↔ UTC across both DST changes', () => {
  assert.equal(new Date(etToUtc('2026-11-11', 9, 30)).toISOString(), '2026-11-11T14:30:00.000Z') // EST
  assert.equal(new Date(etToUtc('2026-10-30', 9, 30)).toISOString(), '2026-10-30T13:30:00.000Z') // EDT
  assert.equal(new Date(etToUtc('2026-03-09', 9, 30)).toISOString(), '2026-03-09T13:30:00.000Z') // day after DST starts
  assert.equal(new Date(etToUtc('2026-03-06', 9, 30)).toISOString(), '2026-03-06T14:30:00.000Z')
  assert.equal(etDate(at('2026-11-12T04:30:00Z')), '2026-11-11')
  assert.equal(etLabel(at('2026-11-11T12:50:00Z')), 'Wed 07:50 ET')
})

test('sessions: open, pre, after, overnight, weekend and holiday', () => {
  assert.equal(sessionAt(et('2026-11-11', 10)), 'open')
  assert.equal(sessionAt(et('2026-11-11', 9, 29)), 'pre')
  assert.equal(sessionAt(et('2026-11-11', 9, 30)), 'open')
  assert.equal(sessionAt(et('2026-11-11', 4)), 'pre')
  assert.equal(sessionAt(et('2026-11-11', 3, 59)), 'overnight')
  assert.equal(sessionAt(et('2026-11-11', 16)), 'after')
  assert.equal(sessionAt(et('2026-11-11', 20)), 'overnight')
  // weekend: Friday 20:00 → Sunday 20:00
  assert.equal(sessionAt(et('2026-11-13', 19, 59)), 'after')
  assert.equal(sessionAt(et('2026-11-13', 20)), 'closed')
  assert.equal(sessionAt(et('2026-11-14', 12)), 'closed')
  assert.equal(sessionAt(et('2026-11-15', 19, 59)), 'closed')
  assert.equal(sessionAt(et('2026-11-15', 20)), 'overnight')
  // Thanksgiving: closed from 20:00 the evening before to 20:00 that day
  assert.equal(sessionAt(et('2026-11-25', 19)), 'after')
  assert.equal(sessionAt(et('2026-11-25', 21)), 'closed')
  assert.equal(sessionAt(et('2026-11-26', 11)), 'closed')
  assert.equal(sessionAt(et('2026-11-26', 20, 30)), 'overnight')
  assert.equal(sessionAt(et('2026-11-27', 10)), 'open')
  // DST weekend (ends 2026-11-01): Monday 09:30 ET is 14:30 UTC
  assert.equal(sessionAt(at('2026-11-02T14:29:00Z')), 'pre')
  assert.equal(sessionAt(at('2026-11-02T14:30:00Z')), 'open')
})

test('next session change', () => {
  const n = nextSessionChange(et('2026-11-13', 18))
  assert.equal(n.id, 'closed')
  assert.equal(n.at.toISOString(), new Date(etToUtc('2026-11-13', 20)).toISOString())
  const w = nextSessionChange(et('2026-11-14', 12))
  assert.equal(w.id, 'overnight')
  assert.equal(w.at.toISOString(), new Date(etToUtc('2026-11-15', 20)).toISOString())
  const h = nextSessionChange(et('2026-11-25', 21))
  assert.equal(h.id, 'overnight')
  assert.equal(h.at.toISOString(), new Date(etToUtc('2026-11-26', 20)).toISOString())
})

test('sprints: 09:30 ET to the next session 09:30 ET, Friday to Monday, holidays skipped, across DST', () => {
  const mon = sprintPeriodAt(et('2026-11-16', 12))
  assert.equal(mon.day, '2026-11-16')
  assert.equal(mon.start.toISOString(), '2026-11-16T14:30:00.000Z')
  assert.equal(mon.end.toISOString(), '2026-11-17T14:30:00.000Z')
  // before 09:30 the previous session's sprint still runs
  assert.equal(sprintPeriodAt(et('2026-11-17', 9, 29)).day, '2026-11-16')
  assert.equal(sprintPeriodAt(et('2026-11-17', 9, 30)).day, '2026-11-17')
  // Friday's sprint ends Monday 09:30, the weekend belongs to it
  const fri = sprintPeriodAt(et('2026-11-14', 15))
  assert.equal(fri.day, '2026-11-13')
  assert.equal(fri.end.toISOString(), new Date(etToUtc('2026-11-16', 9, 30)).toISOString())
  // Wednesday before Thanksgiving runs to Friday 09:30
  const wed = sprintPeriodAt(et('2026-11-25', 10))
  assert.equal(wed.end.toISOString(), new Date(etToUtc('2026-11-27', 9, 30)).toISOString())
  assert.equal(sprintPeriodAt(et('2026-11-26', 12)).day, '2026-11-25')
  // the DST weekend: Friday opens 13:30 UTC (EDT), Monday's close of it is 14:30 UTC (EST)
  const dst = sprintPeriodAt(et('2026-10-31', 12))
  assert.equal(dst.start.toISOString(), '2026-10-30T13:30:00.000Z')
  assert.equal(dst.end.toISOString(), '2026-11-02T14:30:00.000Z')
  // Christmas 2026 is a Friday: Thursday's sprint runs to Monday the 28th
  assert.equal(sprintPeriodAt(et('2026-12-24', 10)).end.toISOString(), new Date(etToUtc('2026-12-28', 9, 30)).toISOString())
})

test('after an engine outage, expiry waits for the close of the next regular session with its last hour ahead', () => {
  // the 2026 outage ended Tue Dec 1 00:00 UTC (Mon Nov 30, 19:00 ET): grace to Tue Dec 1, 16:00 ET + 1 h
  assert.equal(graceAfterOutage(new Date('2026-12-01T00:00:00Z')).toISOString(), '2026-12-01T22:00:00.000Z')
  // back on a Saturday: Monday's close + 1 h
  assert.equal(graceAfterOutage(new Date('2026-11-28T12:00:00Z')).toISOString(), '2026-11-30T22:00:00.000Z')
  // back at 15:30 ET on a trading day: that session is nearly over, so the next one
  assert.equal(graceAfterOutage(new Date('2026-12-02T20:30:00Z')).toISOString(), '2026-12-03T22:00:00.000Z')
})
