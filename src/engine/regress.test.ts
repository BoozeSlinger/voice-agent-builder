import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { newData, normalizeConfig } from './defaults.js'
import { HostSession } from './session.js'
import type { Clock } from './types.js'

// Conversations that used to go wrong, found by playing scripted callers against the real Grapow menu.
const cfg = normalizeConfig(JSON.parse(readFileSync(new URL('../../prospects/grapow.json', import.meta.url), 'utf8')).config)
const TUE_NOON: Clock = { date: '2026-12-15', minutes: 12 * 60, dow: 2 }
const call = () => {
  const data = newData(); const clk = { ...TUE_NOON }
  const h = new HostSession(cfg, data, { now: () => clk, rng: () => 0.5, callerNumber: '9515550142' })
  return { h, data, say: (t: string) => h.respond(t).reply, turn: (t: string) => h.respond(t) }
}

describe('honesty and small talk', () => {
  test('admits being an AI instead of transferring', () => {
    const c = call()
    expect(c.say('are you a real person')).toMatch(/AI assistant/)
    expect(c.say('is this a robot')).toMatch(/AI assistant/)
  })
  test('hold on, can you hear me, spanish', () => {
    const c = call()
    expect(c.say('hold on one second')).toMatch(/no rush/i)
    expect(c.say('can you hear me')).toMatch(/hear you/i)
    expect(c.say('hola quiero una mesa')).toMatch(/Spanish/)
  })
  test('complaint gets an apology first', () => {
    expect(call().say('this is the worst service i want the manager')).toMatch(/so sorry/i)
  })
})

describe('reservations', () => {
  test('"reserve for six ... under Johnson" in one breath', () => {
    const r = call().say("hi I'd like to reserve for six people this Friday at 7:30 under Johnson my number is 951 555 0188 it's my wife's birthday")
    expect(r).toMatch(/table for 6 Friday.*7:30 PM.*Johnson.*5 5 5, 0 1 8 8.*birthday/)
  })
  test('corrections at the name step change the booking', () => {
    const c = call()
    c.say('table for 3 friday at 6')
    expect(c.say('actually make it 4 people')).toMatch(/room for 4 Friday at 6 PM/)
    expect(c.say('actually 8 o clock instead')).toMatch(/room for 4 Friday at 8 PM/)
    expect(c.say('actually saturday')).toMatch(/room for 4 Saturday at 8 PM/)
    c.say('Lee'); expect(c.say('make it half past six')).toMatch(/Saturday.*6:30 PM/)
  })
  test('"yes take a message" is not a name; hyphen and apostrophe names keep their caps', () => {
    const c = call()
    c.say('reservation for 15 people saturday')
    expect(c.say('yes take a message')).toMatch(/didn't catch your name/)
    c.say("O'Brien"); c.say('yes')
    expect(c.data.messages[0].name).toBe("O'Brien")
    const d = call(); d.say('table for 2 friday at 6')
    expect(d.say('Maria Garcia-Lopez')).toMatch(/calling from/)
    d.say('yes'); expect(d.say('yes')).toMatch(/Maria Garcia-Lopez/)
  })
  test('holidays resolve to a date and carry a hours caveat', () => {
    expect(call().say('are you open on christmas')).toMatch(/Normally we're open Friday.*Christmas.*holiday hours can differ/)
  })
  test('wait question, walk-ins not duplicated, hours group Sunday with Thursday', () => {
    const c = call()
    expect(c.say('is there a wait right now')).toMatch(/can't see the live wait/)
    const w = c.say('do you take walk ins'); expect(w.match(/guarantee/g)?.length).toBe(1)
    expect(c.say('what are your hours')).toMatch(/Sunday through Thursday, 11 AM to 9 PM/)
  })
})

describe('takeout', () => {
  test('notes attach to the dish already ordered, never trap the caller', () => {
    const c = call()
    c.say('i want to order food to go'); c.say('two pad thai with chicken and an order of egg rolls')
    expect(c.say('one of the pad thai is no peanuts')).toMatch(/no peanuts on the Pad Thai Chicken/)
    expect(c.say('thats it')).toMatch(/name/)
  })
  test('choice question is escapable', () => {
    const c = call()
    c.say('takeout please'); expect(c.say('a pad thai')).toMatch(/Which would you like/)
    expect(c.say('thats all')).toMatch(/skip that one/i)
  })
  test('add, set quantity, remove, running total', () => {
    const c = call()
    c.say('takeout please'); c.say('one kung pik pow')
    expect(c.say('add an egg roll')).toMatch(/Got Egg Rolls/)
    expect(c.say('actually make that two kung pik pow')).toMatch(/Updated to 2 orders of Kung Pik Pow/)
    expect(c.say('remove the egg roll')).toMatch(/took off the Egg Rolls/)
    expect(c.say('whats my total')).toMatch(/2 orders of Kung Pik Pow.*56 dollars and 55 cents/)
  })
  test('pickup time said before the name is remembered', () => {
    const c = call()
    c.say('to go order, one pad see ew beef'); c.say('thats it')
    expect(c.say('in about 10 minutes')).toMatch(/what name/i)
    c.say('Al'); expect(c.say('yes')).toMatch(/earliest I can do is 12:25 PM.*under Al/)
  })
  test('"soup" does not create a phantom question after a dish matched', () => {
    const c = call(); c.say('takeout'); 
    expect(c.say('and a large tom yum soup with shrimp')).toBe('Got Tom Yum Shrimp Large. Anything else?')
  })
})

describe('menu questions', () => {
  test('allergy and ingredient questions never promise safety or add to the cart', () => {
    const c = call()
    expect(c.say('i have a peanut allergy is the pad thai ok')).toMatch(/can't promise any dish is free of peanut/)
    c.say('takeout'); c.say('one satay chicken')
    expect(c.say('is there peanuts in the satay')).toMatch(/can't promise/)
  })
  test('prices for variants, categories, cheapest', () => {
    const c = call()
    expect(c.say('how much is the pad thai')).toMatch(/Pad Thai is 22 dollars for Chicken, Beef and Pork, 24 dollars for Shrimp, and 26 dollars/)
    expect(c.say('do you have a kids menu')).toMatch(/3 kids options.*Kids Teriyaki Chicken Bowl/)
    expect(c.say('what desserts')).toMatch(/dessert options/)
    expect(c.say('whats the cheapest thing')).toMatch(/most affordable/)
  })
  test('vegetarian lists tofu dishes honestly; "how spicy is it" keeps context', () => {
    const c = call()
    expect(c.say('do you have anything vegetarian')).toMatch(/Tofu.*can't promise how they're prepared/)
    c.say('whats in the pad gra pow'); expect(c.say('how spicy is it')).toMatch(/Pad Gra Pow.*made milder/)
  })
})
