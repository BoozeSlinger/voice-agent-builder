import { timingSafeEqual } from 'node:crypto'
import type { Data, HostConfig, HostEvent, Message, Order, OrderItem, Reservation } from '../src/engine/types.js'
import { newData, normalizeConfig } from '../src/engine/defaults.js'
import { checkAvailability, nearbyTimes, nextDayWithRoom } from '../src/engine/availability.js'
import { matchItems, parseMenu } from '../src/engine/kb.js'
import { cleanPhone, money, speakPhone } from '../src/engine/parse.js'
import { addDays, clock, dateLabel, nowInTz, statusAt, validYmd, windowFor } from '../src/engine/time.js'
import { K, tenantOk, type Deps } from './types.js'
import { lock, smsJobs } from './voice.js'

/**
 * Webhook for LLM voice platforms (ElevenLabs Agents, Vapi, Retell): POST /api/tools/<tool>?t=<venue>
 * Same capacity, hours and menu rules as the built-in engine, so an LLM can't double-book or invent a price.
 * Auth: Authorization: Bearer <TOOLS_TOKEN>.
 */
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
const spoken = (c: string) => c.split('').join(' ')

/** "19:30", "7:30 PM", "7pm", "noon" -> minutes since midnight. */
export function parseClock(v: unknown): number | null {
  const s = String(v ?? '').trim().toLowerCase()
  if (s === 'noon') return 720
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/)
  if (!m) return null
  let h = +m[1]; const min = +(m[2] ?? 0)
  if (min > 59 || h > 24) return null
  if (m[3]) { const pm = m[3].startsWith('p'); if (h < 1 || h > 12) return null; h = (h % 12) + (pm ? 12 : 0) }
  return h * 60 + min
}
const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
const parseDate = (v: unknown): string | null => {
  const m = String(v ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return m && validYmd(+m[1], +m[2], +m[3]) ? m[0] : null
}
const phoneOf = (v: unknown) => cleanPhone(String(v ?? '').replace(/\D/g, ''))
const str = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max)

type Args = Record<string, unknown>
interface Ctx { cfg: HostConfig; data: Data; now: ReturnType<typeof nowInTz>; events: HostEvent[]; deps: Deps; tenant: string }
type Tool = (a: Args, c: Ctx) => Record<string, unknown>

const unavailableMsg = (a: { why: string; detail?: number }, cfg: HostConfig): string => {
  switch (a.why) {
    case 'closed': return "We're closed that day."
    case 'before_open': return `We don't open until ${clock(a.detail ?? 0)} that day.`
    case 'too_late': return `Last seating is at ${clock(a.detail ?? 0)}.`
    case 'too_soon': return `We need about ${cfg.rules.minLeadMinutes} minutes notice for same-day tables.`
    case 'too_far': return `We book up to ${cfg.rules.maxAdvanceDays} days ahead.`
    case 'party_too_large': return `Parties over ${cfg.rules.maxPartySize} go to the manager: use take_message with reason large_party.`
    case 'full': return 'Fully booked at that time.'
    case 'past': return 'That time has already passed.'
    default: return 'Not available.'
  }
}

type Slot = { err: Record<string, unknown> } | { err?: undefined; date: string; time: number; party: number; avail: ReturnType<typeof checkAvailability> }
const checkSlot = (a: Args, c: Ctx): Slot => {
  const date = parseDate(a.date), time = parseClock(a.time), party = Math.round(Number(a.party_size))
  if (!date) return { err: { ok: false, error: 'date must be YYYY-MM-DD' } }
  if (time === null) return { err: { ok: false, error: 'time must be HH:MM (24 hour)' } }
  if (!Number.isFinite(party) || party < 1) return { err: { ok: false, error: 'party_size must be a positive integer' } }
  return { date, time, party, avail: checkAvailability(c.cfg, c.data, c.now, date, time, party) }
}

const TOOLS: Record<string, Tool> = {
  get_datetime: (_a, c) => ({ ok: true, date: c.now.date, time: hhmm(c.now.minutes), weekday: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][c.now.dow], timezone: c.cfg.timezone, open_now: statusAt(c.cfg, c.now).open, message: `It is ${dateLabel(c.now.date, c.now.date)} at ${clock(c.now.minutes)} (${c.cfg.timezone}).` }),

  check_availability: (a, c) => {
    const r = checkSlot(a, c); if (r.err) return r.err
    if (r.avail.ok) return { ok: true, available: true, message: `A table for ${r.party} is available on ${dateLabel(r.date, c.now.date)} at ${clock(r.time)}.` }
    const out: Record<string, unknown> = { ok: true, available: false, reason: r.avail.why, message: unavailableMsg(r.avail, c.cfg) }
    if (r.avail.why === 'full') {
      const times = nearbyTimes(c.cfg, c.data, c.now, r.date, r.time, r.party)
      if (times.length) out.alternative_times = times.map(t => ({ time: hhmm(t), spoken: clock(t) }))
      else { const d = nextDayWithRoom(c.cfg, c.data, c.now, r.date, r.time, r.party); if (d) out.next_day = { date: d.date, times: d.times.map(t => ({ time: hhmm(t), spoken: clock(t) })) } }
    }
    return out
  },

  book_table: (a, c) => {
    const r = checkSlot(a, c); if (r.err) return r.err
    const name = str(a.name, 60), phone = phoneOf(a.phone)
    if (!name) return { ok: false, error: 'name is required' }
    if (!phone) return { ok: false, error: 'phone must be a 10 digit number' }
    const dup = c.data.reservations.find(x => x.status === 'confirmed' && x.phone === phone && x.date === r.date && x.time === r.time && x.party === r.party)
    if (dup) return { ok: true, confirmed: true, code: dup.code, spoken_code: spoken(dup.code), message: `Already booked: code ${spoken(dup.code)}.` }
    if (!r.avail.ok) return { ok: false, booked: false, reason: r.avail.why, message: unavailableMsg(r.avail, c.cfg) }
    const used = new Set(c.data.reservations.map(x => x.code)); let code = ''
    for (let i = 0; i < 60 && (!code || used.has(code)); i++) code = String(1000 + Math.floor(Math.random() * 9000))
    const res: Reservation = { id: uid(), code, name, phone, party: r.party, date: r.date, time: r.time, notes: str(a.notes, 200), status: 'confirmed', createdAt: new Date().toISOString() }
    c.data.reservations.push(res)
    const sms = `${c.cfg.businessName}: Table for ${res.party}, ${dateLabel(res.date, c.now.date).replace(/^(today|tomorrow), /, '')} at ${clock(res.time)}. Code ${res.code}. To change or cancel, call us back.`
    c.events.push({ type: 'reservation', reservation: res, sms, value: res.party * c.cfg.rules.avgSpendPerCover })
    return { ok: true, confirmed: true, code: res.code, spoken_code: spoken(res.code), message: `Booked a table for ${res.party} on ${dateLabel(res.date, c.now.date)} at ${clock(res.time)} under ${res.name}. A text confirmation is going to ${speakPhone(phone)}.` }
  },

  find_reservation: (a, c) => {
    const code = str(a.code, 8), phone = phoneOf(a.phone)
    if (!code && !phone) return { ok: false, error: 'Provide code or phone' }
    const hits = c.data.reservations.filter(x => x.status === 'confirmed' && x.date >= c.now.date && ((code && x.code === code) || (phone && x.phone === phone)))
    return { ok: true, found: hits.length > 0, reservations: hits.slice(0, 3).map(x => ({ code: x.code, name: x.name, party_size: x.party, date: x.date, time: hhmm(x.time), spoken: `a table for ${x.party}, ${dateLabel(x.date, c.now.date)} at ${clock(x.time)}, under ${x.name}` })) }
  },

  cancel_reservation: (a, c) => {
    const code = str(a.code, 8)
    const res = c.data.reservations.find(x => x.code === code && x.status === 'confirmed')
    if (!res) return { ok: false, cancelled: false, message: "I couldn't find a reservation with that code." }
    const ph = phoneOf(a.phone); if (ph && ph !== res.phone) return { ok: false, cancelled: false, message: "That phone number doesn't match the reservation." }
    res.status = 'cancelled'; c.events.push({ type: 'reservation_cancelled', reservation: res })
    return { ok: true, cancelled: true, message: `Cancelled the table for ${res.party} on ${dateLabel(res.date, c.now.date)} at ${clock(res.time)}.` }
  },

  place_takeout_order: (a, c) => {
    if (!c.cfg.capabilities.takeout) return { ok: false, error: 'Takeout is disabled for this venue.' }
    const name = str(a.name, 60), phone = phoneOf(a.phone), want = parseClock(a.pickup_time)
    const raw = Array.isArray(a.items) ? (a.items as Args[]) : []
    if (!name || !phone || want === null || !raw.length) return { ok: false, error: 'name, phone (10 digits), pickup_time (HH:MM) and items are required' }
    const menu = parseMenu(c.cfg.knowledgeBase), items: OrderItem[] = [], unknown: { name: string; options?: string[] }[] = []
    for (const it of raw) {
      const q = Math.max(1, Math.min(50, Math.round(Number(it.quantity ?? 1)) || 1)), label = str(it.name, 80)
      const m = menu.length ? matchItems(label, menu) : { matched: [], ambiguous: [], mods: [] }
      const hit = m.matched[0]?.item
      if (hit) items.push({ name: hit.name, qty: q, price: hit.price, notes: [str(it.notes, 80), ...m.mods].filter(Boolean).join(', ') })
      else if (m.ambiguous.length) unknown.push({ name: label, options: m.ambiguous[0].options.slice(0, 6).map(o => o.name) })
      else if (!menu.length) items.push({ name: label, qty: q, price: null, notes: str(it.notes, 80) })
      else unknown.push({ name: label })
    }
    if (unknown.length) return { ok: false, placed: false, reason: 'unknown_items', unknown_items: unknown, message: 'Some items are not on the menu or need a choice. Ask the caller to pick from the options.' }
    const st = statusAt(c.cfg, c.now), w = windowFor(c.cfg, c.now.date)
    if (!st.open && !(w && c.now.minutes < w.open)) return { ok: false, placed: false, reason: 'closed', message: "We're done taking pickup orders for today." }
    const base = st.open ? c.now.minutes : w!.open, earliest = Math.ceil((base + c.cfg.rules.prepMinutes) / 5) * 5
    const close = st.open ? st.closesAt! : w!.close
    if (want < earliest) return { ok: false, placed: false, reason: 'too_soon', earliest_pickup: hhmm(earliest), message: `The earliest pickup is ${clock(earliest)}.` }
    if (want > close - 10) return { ok: false, placed: false, reason: 'too_late', latest_pickup: hhmm(close - 10), message: `We stop taking pickup orders at ${clock(close - 10)}.` }
    const subtotal = Math.round(items.reduce((s, i) => s + (i.price ?? 0) * i.qty, 0) * 100) / 100
    const tax = Math.round(subtotal * c.cfg.rules.taxRate * 100) / 100, total = Math.round((subtotal + tax) * 100) / 100
    const used = new Set(c.data.orders.map(o => o.code)); let code = ''
    for (let i = 0; i < 60 && (!code || used.has(code)); i++) code = String(1000 + Math.floor(Math.random() * 9000))
    const order: Order = { id: uid(), code, name, phone, items, subtotal, tax, total, date: c.now.date, pickup: Math.ceil(want / 5) * 5, notes: str(a.notes, 200), status: 'new', createdAt: new Date().toISOString() }
    c.data.orders.push(order)
    c.events.push({ type: 'order', order, sms: `${c.cfg.businessName}: Order #${code} confirmed for pickup at ${clock(order.pickup)}. Total ${money(total)}. ${c.cfg.address}`, value: total })
    return { ok: true, placed: true, order_number: code, spoken_order_number: spoken(code), total, total_spoken: money(total), pickup: hhmm(order.pickup), message: `Order ${spoken(code)} placed for pickup at ${clock(order.pickup)}. Total ${money(total)} with tax.` }
  },

  take_message: (a, c) => {
    const name = str(a.name, 60), message = str(a.message, 600)
    if (!name || !message) return { ok: false, error: 'name and message are required' }
    const kinds: Message['kind'][] = ['question', 'large_party', 'manager', 'callback']
    const kind = kinds.includes(a.reason as Message['kind']) ? (a.reason as Message['kind']) : 'callback'
    const m: Message = { id: uid(), kind, name, phone: phoneOf(a.phone) ?? str(a.phone, 20), body: message, createdAt: new Date().toISOString(), handled: false }
    c.data.messages.push(m); c.events.push({ type: 'message', message: m })
    const st = statusAt(c.cfg, c.now)
    return { ok: true, saved: true, message: st.open ? "Message saved. The manager will call back shortly." : "Message saved. The manager will call back once we open." }
  },

  transfer_call: (_a, c) => {
    const st = statusAt(c.cfg, c.now), num = c.cfg.phone.replace(/\D/g, '')
    return { ok: true, can_transfer: st.open && !!num, open_now: st.open, transfer_number: st.open && num ? c.cfg.phone : null, message: st.open && num ? 'Transfer is available.' : 'Nobody can take a transfer right now: offer take_message instead.' }
  },
}
export const TOOL_NAMES = Object.keys(TOOLS)

export async function handleTools(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const expected = deps.env.TOOLS_TOKEN
  if (!expected || expected.length < 12) return json({ error: 'Server is missing TOOLS_TOKEN (min 12 characters).' }, 503)
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '') || (req.headers.get('x-tools-token') ?? '')
  if (!given || !safeEq(given, expected)) return json({ error: 'Unauthorized' }, 401)

  const url = new URL(req.url), tool = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? ''), t = url.searchParams.get('t')
  if (!tenantOk(t)) return json({ error: 'Pass ?t=<venue-id>' }, 400)
  const fn = TOOLS[tool]; if (!fn) return json({ error: `Unknown tool. Use one of: ${TOOL_NAMES.join(', ')}` }, 404)
  let args: Args = {}
  try { const b = await req.text(); if (b.trim()) args = JSON.parse(b) } catch { return json({ error: 'Body must be JSON' }, 400) }
  const cfgRaw = await deps.kv.get<HostConfig>(K.config(t))
  if (!cfgRaw) return json({ error: 'Venue not published yet.' }, 404)
  const cfg = normalizeConfig(cfgRaw)

  const unlock = await lock(deps, t)
  try {
    const data: Data = { ...newData(), ...(await deps.kv.get<Data>(K.data(t))) }
    const events: HostEvent[] = []
    const out = fn(args, { cfg, data, now: nowInTz(cfg.timezone, deps.now?.()), events, deps, tenant: t })
    if (events.length) {
      await deps.kv.set(K.data(t), data)
      const number = (await deps.kv.get<string>(K.number(t))) ?? ''
      const jobs = smsJobs(deps, cfg, { To: number }, events)
      if (jobs.length) deps.defer(Promise.allSettled(jobs))
    }
    return json(out)
  } finally { await unlock() }
}
export { addDays }
