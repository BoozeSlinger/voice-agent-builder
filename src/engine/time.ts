import type { Clock, DayHours, HostConfig } from './types.js'

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const pad = (n: number) => String(n).padStart(2, '0')
export const toMin = (s: string) => { const [h, m] = s.split(':').map(Number); return (h || 0) * 60 + (m || 0) }
export const fromMin = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`

const utc = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
export const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
export function addDays(s: string, n: number): string {
  const d = new Date(utc(s) + n * 86400000)
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate())
}
export const dowOf = (s: string) => new Date(utc(s)).getUTCDay()
export const diffDays = (a: string, b: string) => Math.round((utc(a) - utc(b)) / 86400000)
export const validYmd = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

/** Current wall-clock time in the business's timezone (not the browser's). */
export function nowInTz(tz: string, at: Date = new Date()): Clock {
  let parts: Record<string, string> = {}
  try {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    parts = Object.fromEntries(f.formatToParts(at).map(p => [p.type, p.value]))
  } catch {
    parts = { year: String(at.getFullYear()), month: pad(at.getMonth() + 1), day: pad(at.getDate()), hour: String(at.getHours()), minute: String(at.getMinutes()) }
  }
  const date = `${parts.year}-${parts.month}-${parts.day}`
  return { date, minutes: Number(parts.hour) * 60 + Number(parts.minute), dow: dowOf(date) }
}

/** "7 PM", "7:30 PM", "noon", "midnight" */
export function clock(min: number): string {
  const m = ((min % 1440) + 1440) % 1440
  if (m === 720) return 'noon'
  if (m === 0) return 'midnight'
  const h = Math.floor(m / 60), mm = m % 60
  return `${h % 12 || 12}${mm ? ':' + pad(mm) : ''} ${h >= 12 ? 'PM' : 'AM'}`
}

const ord = (n: number) => { const v = n % 100; return n + (['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th') }
export const dateLong = (s: string) => { const [, m, d] = s.split('-').map(Number); return `${DAY_NAMES[dowOf(s)]}, ${MONTH_NAMES[m - 1]} ${ord(d)}` }
export function dateLabel(s: string, today: string): string {
  const d = diffDays(s, today)
  if (d === 0) return `today, ${dateLong(s)}`
  if (d === 1) return `tomorrow, ${dateLong(s)}`
  return dateLong(s)
}
export function dayWord(s: string, today: string): string {
  const d = diffDays(s, today)
  return d === 0 ? 'today' : d === 1 ? 'tomorrow' : DAY_NAMES[dowOf(s)]
}

export interface Window { open: number; close: number } // close may exceed 1440 (past midnight)
export function windowFor(cfg: HostConfig, date: string): Window | null {
  if (cfg.closedDates.includes(date)) return null
  const h: DayHours | undefined = cfg.hours[dowOf(date)]
  if (!h || !h.open) return null
  const open = toMin(h.from); let close = toMin(h.to)
  if (close <= open) close += 1440
  return { open, close }
}

export interface Status { open: boolean; closesAt?: number; nextOpen?: { date: string; minutes: number } }
export function statusAt(cfg: HostConfig, now: Clock): Status {
  const w = windowFor(cfg, now.date)
  if (w && now.minutes >= w.open && now.minutes < w.close) return { open: true, closesAt: w.close }
  const prev = windowFor(cfg, addDays(now.date, -1))
  if (prev && prev.close > 1440 && now.minutes + 1440 < prev.close) return { open: true, closesAt: prev.close - 1440 }
  for (let i = 0; i < 8; i++) {
    const date = addDays(now.date, i), win = windowFor(cfg, date)
    if (win && (i > 0 || win.open > now.minutes)) return { open: false, nextOpen: { date, minutes: win.open } }
  }
  return { open: false }
}

const rangeText = (h: DayHours | undefined) => (!h || !h.open ? 'closed' : `${clock(toMin(h.from))} to ${clock(toMin(h.to))}`)
const joinList = (a: string[]) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1])

/** "Monday through Thursday, 4 PM to midnight; Friday and Saturday, 4 PM to 2 AM; closed Sunday" */
export function describeHours(cfg: HostConfig): string {
  const order = [1, 2, 3, 4, 5, 6, 0]
  const groups: { days: number[]; text: string }[] = []
  for (const d of order) {
    const text = rangeText(cfg.hours[d]), last = groups[groups.length - 1]
    if (last && last.text === text) last.days.push(d); else groups.push({ days: [d], text })
  }
  // Sunday sits at the end of the Mon..Sun order; if it matches Monday's group, fold it in ("Sunday through Thursday").
  const lastG = groups[groups.length - 1]
  if (groups.length > 1 && lastG.days.length === 1 && lastG.days[0] === 0 && groups[0].text === lastG.text && groups[0].days[0] === 1) { groups[0].days.unshift(0); groups.pop() }
  const dayText = (days: number[]) => days.length === 1 ? DAY_NAMES[days[0]] : days.length === 2 ? `${DAY_NAMES[days[0]]} and ${DAY_NAMES[days[1]]}` : `${DAY_NAMES[days[0]]} through ${DAY_NAMES[days[days.length - 1]]}`
  const open = groups.filter(g => g.text !== 'closed').map(g => `${dayText(g.days)}, ${g.text}`)
  const closed = groups.filter(g => g.text === 'closed').flatMap(g => g.days).map(d => DAY_NAMES[d])
  if (!open.length) return 'We are not currently open on a regular schedule'
  return open.join('; ') + (closed.length ? `; closed ${joinList(closed)}` : '')
}

export function listTimes(mins: number[]): string { return joinList(mins.map(clock)) }
export { joinList }
