// US Eastern time maths (DST-aware through Intl), the US equity sessions, NYSE holidays and the sprint calendar.
// Pure: no I/O, safe to import anywhere (tests included). Strings shown to users say "ET" or "UTC", never a city.

const TZ = 'America/New_York'
const DAY_MS = 86_400_000

export type EtParts = { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }
const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export function etParts(date: Date | number = new Date()): EtParts {
  const p = Object.fromEntries(fmt.formatToParts(new Date(date)).map((x) => [x.type, x.value]))
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute, second: +p.second, weekday: WD[p.weekday] }
}

const pad = (n: number) => String(n).padStart(2, '0')
/** ET calendar date, 'YYYY-MM-DD'. */
export function etDate(date: Date | number = new Date()) {
  const p = etParts(date)
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`
}
/** Calendar arithmetic on 'YYYY-MM-DD' strings (no time zone involved). */
export function addDays(day: string, n: number) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10)
}
export function weekdayOf(day: string) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** UTC instant (ms) of an ET wall-clock time on a calendar day. */
export function etToUtc(day: string, hour: number, minute = 0) {
  const [y, m, d] = day.split('-').map(Number)
  const target = Date.UTC(y, m - 1, d, hour, minute)
  let guess = target + 5 * 3600_000
  for (let i = 0; i < 3; i++) {
    const p = etParts(guess)
    guess += target - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  }
  return guess
}

// NYSE full-day closures. Early closes (13:00 ET) are treated as normal days.
export const HOLIDAYS: Record<string, string> = {
  '2026-01-01': "New Year's Day", '2026-01-19': 'Martin Luther King Jr. Day', '2026-02-16': "Washington's Birthday",
  '2026-04-03': 'Good Friday', '2026-05-25': 'Memorial Day', '2026-06-19': 'Juneteenth', '2026-07-03': 'Independence Day (observed)',
  '2026-09-07': 'Labor Day', '2026-11-26': 'Thanksgiving Day', '2026-12-25': 'Christmas Day',
  '2027-01-01': "New Year's Day", '2027-01-18': 'Martin Luther King Jr. Day', '2027-02-15': "Washington's Birthday",
  '2027-03-26': 'Good Friday', '2027-05-31': 'Memorial Day', '2027-06-18': 'Juneteenth (observed)', '2027-07-05': 'Independence Day (observed)',
  '2027-09-06': 'Labor Day', '2027-11-25': 'Thanksgiving Day', '2027-12-24': 'Christmas Day (observed)',
}

export function isTradingDay(day: string) {
  const wd = weekdayOf(day)
  return wd !== 0 && wd !== 6 && !HOLIDAYS[day]
}

export type SessionId = 'open' | 'pre' | 'after' | 'overnight' | 'closed'
export const SESSION_LABEL: Record<SessionId, string> = {
  open: 'Regular session (09:30–16:00 ET)',
  pre: 'Pre-market (04:00–09:30 ET)',
  after: 'After hours (16:00–20:00 ET)',
  overnight: 'Overnight (20:00–04:00 ET)',
  closed: 'Closed (weekend or US market holiday)',
}

/**
 * The trading day a moment belongs to: from 20:00 ET the overnight session already belongs to the next calendar day.
 * A session day that is a weekend or a holiday is closed end to end (from 20:00 ET the evening before to 20:00 ET).
 */
export function sessionDay(date: Date | number = new Date()) {
  const p = etParts(date)
  const today = `${p.year}-${pad(p.month)}-${pad(p.day)}`
  return p.hour >= 20 ? addDays(today, 1) : today
}

export function sessionAt(date: Date | number = new Date()): SessionId {
  if (!isTradingDay(sessionDay(date))) return 'closed'
  const p = etParts(date)
  const t = p.hour * 60 + p.minute
  if (t >= 9 * 60 + 30 && t < 16 * 60) return 'open'
  if (t >= 4 * 60 && t < 9 * 60 + 30) return 'pre'
  if (t >= 16 * 60 && t < 20 * 60) return 'after'
  return 'overnight'
}

/** The next moment the session changes, and to what. */
export function nextSessionChange(date: Date | number = new Date()): { id: SessionId; at: Date } {
  const t = new Date(date).getTime()
  const cur = sessionAt(t)
  const today = etDate(t)
  for (let i = -1; i < 12; i++) {
    const day = addDays(today, i)
    for (const [h, m] of [[4, 0], [9, 30], [16, 0], [20, 0]] as const) {
      const at = etToUtc(day, h, m)
      if (at <= t) continue
      const next = sessionAt(at)
      if (next !== cur) return { id: next, at: new Date(at) }
    }
  }
  return { id: cur, at: new Date(t + DAY_MS) }
}

/** 'Wed 07:50 ET' */
export function etLabel(date: Date | number = new Date()) {
  const p = etParts(date)
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][p.weekday]} ${pad(p.hour)}:${pad(p.minute)} ET`
}

/**
 * The sprint a moment belongs to: it opens at 09:30 ET on a trading day and ends at 09:30 ET on the next trading
 * day (Friday's runs to Monday, a holiday is skipped). `day` is the ET date it opened.
 */
export function sprintPeriodAt(date: Date | number = new Date()): { day: string; start: Date; end: Date } {
  const t = new Date(date).getTime()
  let day = etDate(t)
  for (let i = 0; i < 15; i++, day = addDays(day, -1)) {
    if (!isTradingDay(day)) continue
    const start = etToUtc(day, 9, 30)
    if (start > t) continue
    let next = addDays(day, 1)
    while (!isTradingDay(next)) next = addDays(next, 1)
    return { day, start: new Date(start), end: new Date(etToUtc(next, 9, 30)) }
  }
  throw new Error('no trading day in the last 15 days')
}

export const minutesBetween = (a: Date | number, b: Date | number) => (new Date(b).getTime() - new Date(a).getTime()) / 60_000
/** Floors a moment to a bucket of `minutes` (UTC), for idempotent 10- and 15-minute rows. */
export const floorTo = (date: Date | number, minutes: number) => new Date(Math.floor(new Date(date).getTime() / (minutes * 60_000)) * minutes * 60_000)

/** After an engine outage: the close (16:00 ET) of the first regular session that still has its last hour ahead, plus an
 *  hour, so the house keep-alive trims get a full round before any challenge can expire for "no fill in 7 days". */
export function graceAfterOutage(date: Date | number = new Date()): Date {
  const t = new Date(date).getTime()
  for (let i = 0, d = etDate(t); i < 14; i++, d = addDays(d, 1)) {
    if (isTradingDay(d) && etToUtc(d, 15, 0) > t) return new Date(etToUtc(d, 16, 0) + 3600_000)
  }
  return new Date(t + 3 * 86_400_000)
}
