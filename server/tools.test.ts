import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { memoryKV } from './store.js'
import { handleAdmin } from './admin.js'
import { handleTools, parseClock } from './tools.js'
import type { Deps } from './types.js'
import type { Data } from '../src/engine/types.js'

const GRAPOW = JSON.parse(readFileSync(new URL('../prospects/grapow.json', import.meta.url), 'utf8')).config
const BASE = 'https://host.example.com', ADMIN = 'admin-token-123456', TOOLS = 'tools-token-123456'
const NOW = new Date('2026-12-15T20:00:00Z') // Tuesday 12:00 PM Pacific

async function setup(env: Record<string, string> = {}, cfg: unknown = GRAPOW) {
  const sms: { to: string; body: string }[] = [], deferred: Promise<unknown>[] = []
  const deps: Deps = {
    kv: memoryKV(), now: () => NOW,
    env: { ADMIN_TOKEN: ADMIN, TOOLS_TOKEN: TOOLS, TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'x', TWILIO_SMS_FROM: '+19515550100', ...env },
    fetch: (async (_u: unknown, init?: RequestInit) => { const p = new URLSearchParams(String(init?.body)); sms.push({ to: p.get('To')!, body: p.get('Body')! }); return new Response('{}', { status: 201 }) }) as typeof fetch,
    defer: p => { deferred.push(p) },
  }
  const put = await handleAdmin(new Request(`${BASE}/api/admin?t=grapow`, { method: 'PUT', headers: { authorization: `Bearer ${ADMIN}`, 'content-type': 'application/json' }, body: JSON.stringify({ config: cfg, number: '(951) 555-0100' }) }), deps)
  expect(put.status).toBe(200)
  const tool = async (name: string, args: unknown = {}, token: string | null = TOOLS, t = 'grapow') => {
    const res = await handleTools(new Request(`${BASE}/api/tools/${name}?t=${t}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(args) }), deps)
    return { status: res.status, body: (await res.json()) as Record<string, any> }
  }
  const data = async () => (await deps.kv.get<Data>('t:grapow:data')) ?? { reservations: [], orders: [], messages: [], calls: [] }
  return { deps, tool, sms, data, flush: () => Promise.all(deferred) }
}

describe('tools webhook: access', () => {
  test('refuses when TOOLS_TOKEN is unset, missing or wrong', async () => {
    const s = await setup({ TOOLS_TOKEN: '' })
    expect((await s.tool('get_datetime')).status).toBe(503)
    const t = await setup()
    expect((await t.tool('get_datetime', {}, null)).status).toBe(401)
    expect((await t.tool('get_datetime', {}, 'nope-nope-nope-1')).status).toBe(401)
    expect((await t.tool('get_datetime')).status).toBe(200)
  })
  test('unknown tool and unpublished venue', async () => {
    const s = await setup()
    expect((await s.tool('drop_database')).status).toBe(404)
    expect((await s.tool('get_datetime', {}, TOOLS, 'nowhere')).status).toBe(404)
  })
  test('clock parsing', () => {
    expect([parseClock('19:30'), parseClock('7:30 PM'), parseClock('7pm'), parseClock('noon'), parseClock('25:00'), parseClock('x')]).toEqual([1170, 1170, 1140, 720, null, null])
  })
})

describe('tools webhook: reservations', () => {
  test('get_datetime reports the venue clock', async () => {
    const r = (await (await setup()).tool('get_datetime')).body
    expect(r).toMatchObject({ date: '2026-12-15', time: '12:00', weekday: 'Tuesday', open_now: true })
  })
  test('check, book (text goes out), duplicate is idempotent, find, cancel', async () => {
    const s = await setup()
    expect((await s.tool('check_availability', { date: '2026-12-16', time: '19:00', party_size: 4 })).body.available).toBe(true)
    const b = await s.tool('book_table', { date: '2026-12-16', time: '19:00', party_size: 4, name: 'Marcus Hill', phone: '951-555-0142', notes: 'birthday' })
    expect(b.body).toMatchObject({ ok: true, confirmed: true })
    await s.flush()
    expect(s.sms.find(m => m.to === '+19515550142')?.body).toMatch(/Table for 4.*7 PM.*Code \d{4}/)
    expect((await s.tool('book_table', { date: '2026-12-16', time: '19:00', party_size: 4, name: 'Marcus Hill', phone: '9515550142' })).body.code).toBe(b.body.code)
    expect((await s.data()).reservations).toHaveLength(1)
    expect((await s.tool('find_reservation', { phone: '9515550142' })).body.reservations[0].spoken).toMatch(/table for 4, tomorrow.*7 PM.*Marcus Hill/)
    expect((await s.tool('cancel_reservation', { code: b.body.code, phone: '9999999999' })).body.cancelled).toBe(false)
    expect((await s.tool('cancel_reservation', { code: b.body.code })).body.cancelled).toBe(true)
    expect((await s.tool('find_reservation', { code: b.body.code })).body.found).toBe(false)
  })
  test('rules hold for an LLM too: too late, too many, bad input, past', async () => {
    const s = await setup()
    expect((await s.tool('check_availability', { date: '2026-12-16', time: '21:30', party_size: 2 })).body).toMatchObject({ available: false, reason: 'too_late' })
    expect((await s.tool('check_availability', { date: '2026-12-16', time: '19:00', party_size: 20 })).body).toMatchObject({ available: false, reason: 'party_too_large' })
    expect((await s.tool('book_table', { date: '2026-12-16', time: '19:00', party_size: 20, name: 'A', phone: '9515550142' })).body.booked).toBe(false)
    expect((await s.tool('book_table', { date: 'tomorrow', time: '19:00', party_size: 2, name: 'A', phone: '9515550142' })).body.error).toMatch(/YYYY-MM-DD/)
    expect((await s.tool('book_table', { date: '2026-12-16', time: '19:00', party_size: 2, name: 'A', phone: '123' })).body.error).toMatch(/10 digit/)
    expect((await s.tool('check_availability', { date: '2026-12-14', time: '19:00', party_size: 2 })).body.available).toBe(false)
  })
  test('simultaneous bookings cannot exceed capacity', async () => {
    const s = await setup()
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => s.tool('book_table', { date: '2026-12-17', time: '19:00', party_size: 8, name: `Guest ${i}`, phone: `95155501${String(i).padStart(2, '0')}` })))
    const ok = results.filter(r => r.body.confirmed).length
    expect(ok).toBe(5) // 40 seats / 8
    const full = results.find(r => !r.body.confirmed)!
    expect(full.body.reason).toBe('full')
    const alt = (await s.tool('check_availability', { date: '2026-12-17', time: '19:00', party_size: 8 })).body
    expect(alt.available).toBe(false)
    expect(alt.alternative_times ?? [alt.next_day]).toBeTruthy()
  })
})

describe('tools webhook: takeout, messages, transfer', () => {
  test('order priced from the menu with tax; texts guest', async () => {
    const s = await setup()
    const r = await s.tool('place_takeout_order', { name: 'Sam', phone: '9515550177', pickup_time: '12:45', items: [{ name: 'Pad See Aew Beef', quantity: 2, notes: 'no peanuts' }, { name: 'egg rolls', quantity: 1 }] })
    expect(r.body).toMatchObject({ ok: true, placed: true, pickup: '12:45' })
    expect(r.body.total).toBeCloseTo((2 * 22 + 12) * 1.0875, 2)
    await s.flush()
    expect(s.sms.some(m => m.to === '+19515550177' && /pickup at 12:45 PM/.test(m.body))).toBe(true)
    expect((await s.data()).orders[0].items[0]).toMatchObject({ qty: 2, price: 22, notes: expect.stringContaining('peanuts') })
  })
  test('unknown, ambiguous and too-soon orders are rejected with guidance', async () => {
    const s = await setup()
    const bad = await s.tool('place_takeout_order', { name: 'Sam', phone: '9515550177', pickup_time: '13:00', items: [{ name: 'lobster thermidor', quantity: 1 }, { name: 'pad thai', quantity: 1 }] })
    expect(bad.body.reason).toBe('unknown_items')
    expect(bad.body.unknown_items.find((u: any) => u.name === 'pad thai').options.length).toBeGreaterThan(1)
    const soon = await s.tool('place_takeout_order', { name: 'Sam', phone: '9515550177', pickup_time: '12:10', items: [{ name: 'Satay Chicken', quantity: 1 }] })
    expect(soon.body).toMatchObject({ reason: 'too_soon', earliest_pickup: '12:25' })
    expect((await s.data()).orders).toHaveLength(0)
  })
  test('messages reach the manager by text; transfer is refused without a staff number', async () => {
    const s = await setup({}, { ...GRAPOW, phone: '(951) 555-0999' })
    expect((await s.tool('take_message', { name: 'Kim', phone: '9515550188', message: 'Party of 20 next Saturday', reason: 'large_party' })).body.saved).toBe(true)
    await s.flush()
    expect(s.sms.some(m => m.to === '+19515550999' && /Party of 20/.test(m.body))).toBe(true)
    expect((await s.tool('transfer_call')).body).toMatchObject({ can_transfer: true })
    const none = await setup()
    expect((await none.tool('transfer_call')).body).toMatchObject({ can_transfer: false, transfer_number: null })
  })
})
