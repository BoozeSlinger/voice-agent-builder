import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { newData, normalizeConfig } from './defaults.js'
import { HostSession } from './session.js'
import { parseMenu } from './kb.js'
import type { Clock } from './types.js'

// Real prospect config scraped from the venue's public site. Guards the menu parser against a real-world menu.
const file = JSON.parse(readFileSync(new URL('../../prospects/grapow.json', import.meta.url), 'utf8'))
const cfg = normalizeConfig(file.config)
const TUE_NOON: Clock = { date: '2026-12-15', minutes: 12 * 60, dow: 2 }

const call = (now: Clock = TUE_NOON, caller = '9515550142') => {
  const data = newData(); const clk = { ...now }
  const h = new HostSession(cfg, data, { now: () => clk, rng: () => 0.5, callerNumber: caller })
  return { h, data, say: (t: string) => h.respond(t).reply }
}

describe('Grapow (real menu)', () => {
  test('parses the whole priced menu', () => {
    const m = parseMenu(cfg.knowledgeBase)
    expect(m.length).toBeGreaterThan(200)
    expect(m.find(x => x.name === 'Pad Thai Shrimp')?.price).toBe(24)
    expect(m.find(x => x.name === 'Satay Chicken')?.price).toBe(15)
    expect(m.some(x => /happy hour|prices subject|food allergies/i.test(x.name))).toBe(false)
  })
  test('hours: kitchen vs bar', () => {
    const c = call()
    expect(c.say('what time do you close tonight')).toMatch(/9 PM.*bar stays open later.*midnight/)
    expect(c.say('are you open friday night')).toMatch(/11 AM to 10 PM/)
  })
  test('happy hour and allergy questions answered from the site facts', () => {
    const c = call()
    expect(c.say("what's your happy hour")).toMatch(/3 to 6 PM.*9 PM/)
    expect(c.say('i have a shellfish allergy, can you help')).toMatch(/allerg/i)
  })
  test('takeout: protein variants, qty, totals', () => {
    const c = call()
    c.say("hi i'd like to place a takeout order")
    expect(c.say('two pad thai with chicken and one satay chicken')).toMatch(/2 orders of Pad Thai Chicken/)
    expect(c.say('and a pad see aew')).toMatch(/Pad See Aew Chicken.*Pad See Aew Beef|which/i)
    expect(c.say('with shrimp')).toMatch(/Pad See Aew Shrimp/)
    c.say("that's all"); c.say('Mike'); c.say('yes'); c.say('yes')
    const sum = c.say('yes')
    expect(c.data.orders).toHaveLength(1)
    const o = c.data.orders[0]
    expect(o.subtotal).toBe(2 * 22 + 15 + 24)
    expect(o.total).toBe(Math.round(o.subtotal * 1.0875 * 100) / 100)
    expect(sum).toMatch(/order is in/)
  })
  test('books a table on a Friday evening', () => {
    const c = call()
    c.say('table for 5 this friday at 7'); c.say('Dana Lee'); c.say('yes'); expect(c.say('yes')).toMatch(/all set/)
    expect(c.data.reservations[0]).toMatchObject({ party: 5, date: '2026-12-18', time: 19 * 60 })
  })
  test('restaurant closes at 9 on Tuesday: 8:30 PM is past last seating', () => {
    const c = call(); expect(c.say('table for 2 tonight at 8:30')).toMatch(/last seating today is at 8 PM/)
  })
})
