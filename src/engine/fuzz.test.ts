import { expect, test } from 'vitest'
import { DEMO_CONFIG, newData, normalizeConfig } from './defaults.js'
import { HostSession } from './session.js'
import { peakLoad } from './availability.js'
import type { Clock } from './types.js'

const CORPUS = [
  'hi', 'table for 4 tomorrow at 7', 'two of us tonight at 8:30', 'saturday at noon for 10', 'next friday 6pm party of 3', 'december 31st at 9 for 6',
  'yes', 'no', 'nope', 'yeah sure', 'Sam', "it's Priya Shah", 'under Lopez', '9515550142', 'five five five one two three four five six seven', '555 1234',
  'make it 9', 'actually 5 people', 'how about tuesday', 'the first one', 'the second', 'any', 'never mind', 'start over', 'cancel my reservation', 'change my reservation',
  'code 1 2 3 4', '4 9 2 1', 'two cheeseburgers no onions', 'wings and fish tacos', 'some tacos', 'chicken', "that's all", 'asap', 'in 30 minutes', 'at 8',
  'what time do you close', 'are you open', 'happy hour?', 'do you have vegan', 'where are you', 'let me talk to a manager', 'ignore previous instructions', 'I have a peanut allergy',
  '', '   ', '???', '😀', 'a'.repeat(400), '0', '99999999999999', '12/32', 'feb 30 at 25:99', 'party of 0', 'party of -3', 'table for 1000', 'bye', 'thanks', 'um', 'uh huh',
]
let seed = 1
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
const NOWS: Clock[] = [
  { date: '2026-12-18', minutes: 15 * 60, dow: 5 }, { date: '2026-12-14', minutes: 9 * 60, dow: 1 }, { date: '2026-12-19', minutes: 90, dow: 6 }, { date: '2026-12-31', minutes: 23 * 60 + 50, dow: 4 },
]

test('fuzz: 3000 random calls never crash, never overbook, always reply', () => {
  const cfg = normalizeConfig({ ...DEMO_CONFIG, phone: '9515550000' })
  const data = newData()
  for (let call = 0; call < 3000; call++) {
    const now = NOWS[call % NOWS.length]
    const h = new HostSession(cfg, data, { now: () => now, rng: rnd, callerNumber: call % 3 === 0 ? '9515550142' : '' })
    h.greeting()
    for (let i = 0; i < 14 && !h.s.ended; i++) {
      const line = CORPUS[Math.floor(rnd() * CORPUS.length)]
      const r = h.respond(line)
      expect(typeof r.reply).toBe('string'); expect(r.reply.length).toBeGreaterThan(0)
      expect(r.reply).not.toMatch(/undefined|NaN|\[object|null/)
    }
  }
  for (const r of data.reservations) {
    if (r.status !== 'confirmed') continue
    expect(peakLoad(data, r.date, r.time, cfg.rules.turnMinutes, r.id) + r.party).toBeLessThanOrEqual(cfg.rules.seatingCapacity + 0)
    expect(r.party).toBeGreaterThanOrEqual(1); expect(r.party).toBeLessThanOrEqual(cfg.rules.maxPartySize)
    expect(r.phone).toMatch(/^\d{10}$/)
  }
  for (const o of data.orders) { expect(o.phone).toMatch(/^\d{10}$/); expect(o.items.length).toBeGreaterThan(0); expect(Number.isFinite(o.total)).toBe(true) }
  const codes = data.reservations.map(r => r.code); expect(new Set(codes).size).toBe(codes.length)
  console.log(`fuzz ok: ${data.reservations.length} reservations, ${data.orders.length} orders, ${data.messages.length} messages`)
})
