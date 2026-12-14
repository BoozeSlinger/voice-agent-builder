import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { createHmac } from 'node:crypto'
import { memoryKV } from './store.js'
import { handleAdmin, handleHealth } from './admin.js'
import { handleStatus, handleVoice } from './voice.js'
import { twilioSignature, twiml, toE164 } from './twilio.js'
import type { Deps } from './types.js'
import type { Data } from '../src/engine/types.js'

const GRAPOW = JSON.parse(readFileSync(new URL('../prospects/grapow.json', import.meta.url), 'utf8')).config
const BASE = 'https://host.example.com', TOKEN = 'twilio-auth-token', ADMIN = 'admin-token-123456'
// Tuesday 2026-12-15, 12:00 PM Pacific
const NOW = new Date('2026-12-15T20:00:00Z')

function setup(envExtra: Record<string, string> = {}) {
  const sms: { to: string; from: string; body: string }[] = []
  const deferred: Promise<unknown>[] = []
  const deps: Deps = {
    kv: memoryKV(), now: () => NOW,
    env: { TWILIO_AUTH_TOKEN: TOKEN, TWILIO_ACCOUNT_SID: 'ACtest', ADMIN_TOKEN: ADMIN, PUBLIC_BASE_URL: BASE, ...envExtra },
    fetch: (async (_u: unknown, init?: RequestInit) => { const p = new URLSearchParams(String(init?.body)); sms.push({ to: p.get('To')!, from: p.get('From')!, body: p.get('Body')! }); return new Response('{}', { status: 201 }) }) as typeof fetch,
    defer: p => { deferred.push(p) },
  }
  const admin = (method: string, t: string | null, body?: unknown, token = ADMIN) =>
    handleAdmin(new Request(`${BASE}/api/admin${t ? `?t=${t}` : ''}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), deps)
  const twilioReq = (path: string, params: Record<string, string>, sign = true) => {
    const url = `${BASE}${path}`
    return new Request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...(sign ? { 'x-twilio-signature': twilioSignature(TOKEN, url, params) } : {}) }, body: new URLSearchParams(params).toString() })
  }
  const call = (sid: string, from = '+19515550142', to = '+19515550100') => {
    let first = true
    return async (speech?: string, path = '/api/voice?t=grapow') => {
      const params: Record<string, string> = { CallSid: sid, From: from, To: to, ...(speech !== undefined && !first ? { SpeechResult: speech, Confidence: '0.9' } : {}) }
      first = false
      const res = await handleVoice(twilioReq(path, params), deps)
      const xml = await res.text()
      return { res, xml, say: (xml.match(/<Say[^>]*>(.*?)<\/Say>/)?.[1] ?? '').replace(/&apos;/g, "'").replace(/&amp;/g, '&'), gather: xml.includes('<Gather'), hangup: xml.includes('<Hangup/>') }
    }
  }
  const data = async () => (await deps.kv.get<Data>('t:grapow:data')) ?? { reservations: [], orders: [], messages: [], calls: [] }
  return { deps, admin, twilioReq, call, sms, deferred, data, flush: () => Promise.all(deferred) }
}
const published = async (envExtra: Record<string, string> = {}) => { const s = setup(envExtra); const r = await s.admin('PUT', 'grapow', { config: GRAPOW, number: '(951) 555-0100' }); expect(r.status).toBe(200); return s }

describe('twilio helpers', () => {
  test('signature algorithm matches Twilio documented test vector', () => {
    const sig = twilioSignature('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', { CallSid: 'CA1234567890ABCDE', Caller: '+14158675310', Digits: '1234', From: '+14158675310', To: '+18005551212' })
    expect(sig).toBe('GvWf1cFY/Q7PnoempGyD5oXAezc=')
    const manual = createHmac('sha1', '12345').update('https://mycompany.com/myapp.php?foo=1&bar=2CallSidCA1234567890ABCDECaller+14158675310Digits1234From+14158675310To+18005551212').digest('base64')
    expect(sig).toBe(manual)
  })
  test('E.164 and XML escaping', () => {
    expect(toE164('(951) 555-0100')).toBe('+19515550100'); expect(toE164('1-951-555-0100')).toBe('+19515550100'); expect(toE164('555')).toBeNull()
    expect(twiml({ say: `It's <b> & "quoted"`, voice: 'v', action: '/a?x=1&y=2' })).toContain('It&apos;s &lt;b&gt; &amp; &quot;quoted&quot;')
  })
})

describe('admin API', () => {
  test('needs a configured, correct bearer token', async () => {
    expect((await setup({ ADMIN_TOKEN: '' }).admin('GET', 'grapow')).status).toBe(503)
    expect((await setup().admin('GET', 'grapow', undefined, 'wrong-token-xxxxx')).status).toBe(401)
  })
  test('publish, read back, number conflicts, validation', async () => {
    const s = await published()
    const got = await (await s.admin('GET', 'grapow')).json()
    expect(got.config.businessName).toBe('Grapow Restaurant'); expect(got.number).toBe('+19515550100'); expect(got.hooks.voice).toBe(`${BASE}/api/voice?t=grapow`)
    expect((await s.admin('PUT', 'other-bar', { config: GRAPOW, number: '9515550100' })).status).toBe(409)
    expect((await s.admin('PUT', 'x', { config: GRAPOW })).status).toBe(400) // bad id
    expect((await s.admin('PUT', 'bad-number', { config: GRAPOW, number: '123' })).status).toBe(400)
    expect((await s.admin('PUT', 'no-name', { config: { ...GRAPOW, businessName: ' ' } })).status).toBe(400)
    expect((await s.admin('GET', 'missing-venue')).status).toBe(404)
  })
  test('health reports storage mode', async () => { const j = await (await handleHealth(setup().deps)).json(); expect(j).toMatchObject({ ok: true, storage: 'memory', twilioSignatureCheck: true, adminConfigured: true }) })
})

describe('voice webhook', () => {
  test('rejects unsigned and wrongly signed requests; refuses to run with no auth token', async () => {
    const s = await published()
    expect((await handleVoice(s.twilioReq('/api/voice?t=grapow', { CallSid: 'CA1', From: '+1', To: '+1' }, false), s.deps)).status).toBe(403)
    const bad = s.twilioReq('/api/voice?t=grapow', { CallSid: 'CA1' }); expect((await handleVoice(new Request(bad.url, { method: 'POST', headers: { 'x-twilio-signature': 'nope' }, body: 'CallSid=CA1' }), s.deps)).status).toBe(403)
    const open = setup({ TWILIO_AUTH_TOKEN: '' }); expect((await handleVoice(open.twilioReq('/api/voice?t=grapow', { CallSid: 'CA1' }, false), open.deps)).status).toBe(500)
    const dev = setup({ TWILIO_AUTH_TOKEN: '', ALLOW_UNSIGNED: '1' }); await dev.admin('PUT', 'grapow', { config: GRAPOW }); expect((await handleVoice(dev.twilioReq('/api/voice?t=grapow', { CallSid: 'CA1' }, false), dev.deps)).status).toBe(200)
  })
  test('first request greets with Gather + Polly voice + menu hints', async () => {
    const s = await published(); const c = s.call('CAgreet')
    const r = await c()
    expect(r.res.headers.get('content-type')).toMatch(/text\/xml/)
    expect(r.say).toMatch(/Thanks for calling Grapow Restaurant, this is Maya, the virtual host/)
    expect(r.xml).toMatch(/voice="Polly\.Joanna-Neural"/); expect(r.xml).toMatch(/actionOnEmptyResult="true"/); const hints = r.xml.match(/hints="([^"]*)"/)![1]; expect(hints.length).toBeLessThanOrEqual(500); expect(hints).toMatch(/reservation/); expect(hints).toMatch(/Curry|Noodle|Pad|Rice|Soup|Roll/)
    expect(r.xml).toContain('action="https://host.example.com/api/voice?t=grapow"')
  })
  test('resolves the venue from the dialed number when no ?t is given', async () => {
    const s = await published(); expect((await s.call('CAnum')(undefined, '/api/voice')).say).toMatch(/Grapow/)
    expect((await s.call('CAnum2', '+1', '+19998887777')(undefined, '/api/voice')).say).toMatch(/isn't set up/)
  })
  test('full booking call over several webhook turns, state persisted between turns', async () => {
    const s = await published(); const c = s.call('CAbook')
    await c()
    expect((await c('I need a table for four tomorrow at seven')).say).toMatch(/name/)
    expect((await c('Dana Reyes')).say).toMatch(/calling from, ending in 0 1 4 2/)
    expect((await c('yes')).say).toMatch(/table for 4 tomorrow, Wednesday, December 16th at 7 PM, under Dana Reyes/)
    const done = await c('yes')
    expect(done.say).toMatch(/all set, Dana Reyes/); expect(done.gather).toBe(true)
    const bye = await c('no thanks'); expect(bye.hangup).toBe(true); expect(bye.say).toMatch(/Goodbye/)
    await s.flush()
    const d = await s.data()
    expect(d.reservations).toHaveLength(1); expect(d.reservations[0]).toMatchObject({ party: 4, date: '2026-12-16', time: 19 * 60, phone: '9515550142' })
    expect(d.calls[0]).toMatchObject({ outcome: 'reservation' }); expect(d.calls[0].transcript.length).toBeGreaterThan(6)
    expect(s.sms).toHaveLength(1); expect(s.sms[0]).toMatchObject({ to: '+19515550142', from: '+19515550100' }); expect(s.sms[0].body).toMatch(/Table for 4.*Code \d{4}/)
  })
  test('takeout call prices the real menu, texts guest and manager', async () => {
    const cfg = { ...GRAPOW, phone: '(951) 555-0999' }
    const s = setup(); await s.admin('PUT', 'grapow', { config: cfg, number: '+19515550100' }); const c = s.call('CAorder')
    await c(); await c('I want to order takeout, two pad thai with shrimp and a satay chicken')
    await c("that's all"); await c('Mike'); await c('yes'); await c('yes')
    const sum = await c('yes'); expect(sum.say).toMatch(/order is in, Mike/)
    await s.flush(); const d = await s.data()
    expect(d.orders[0].subtotal).toBe(2 * 24 + 15)
    expect(s.sms.map(m => m.to).sort()).toEqual(['+19515550142', '+19515550999'])
    expect(s.sms.find(m => m.to === '+19515550999')!.body).toMatch(/2x Pad Thai Shrimp.*Satay Chicken/)
  })
  test('hang-up mid-booking is logged as abandoned by the status callback, and nothing is booked', async () => {
    const s = await published(); const c = s.call('CAdrop')
    await c(); await c('table for 2 tomorrow at 8')
    const st = await handleStatus(s.twilioReq('/api/status', { CallSid: 'CAdrop', CallStatus: 'completed' }), s.deps)
    expect(st.status).toBe(200)
    const d = await s.data(); expect(d.calls[0].outcome).toBe('abandoned'); expect(d.reservations).toHaveLength(0)
    expect(await s.deps.kv.get('call:CAdrop')).toBeNull()
    expect((await handleStatus(s.twilioReq('/api/status', { CallSid: 'CAdrop', CallStatus: 'completed' }), s.deps)).status).toBe(200) // idempotent
  })
  test('silence and garbled audio re-prompt instead of crashing', async () => {
    const s = await published(); const c = s.call('CAsil'); await c()
    expect((await c('')).say).toMatch(/didn't catch/)
    const garbled = s.twilioReq('/api/voice?t=grapow', { CallSid: 'CAsil', From: '+19515550142', To: '+19515550100', SpeechResult: 'table for fifty', Confidence: '0.05' })
    expect(await (await handleVoice(garbled, s.deps)).text()).toMatch(/louder/)
  })
  test('transfer to staff dials the venue phone', async () => {
    const s = setup(); await s.admin('PUT', 'grapow', { config: { ...GRAPOW, phone: '(951) 555-0999' }, number: '+19515550100' }); const c = s.call('CAxfer'); await c()
    const r = await c('let me talk to a manager'); expect(r.xml).toContain('<Dial>+19515550999</Dial>')
  })
  test('two callers racing for the last table: exactly one gets it', async () => {
    const s = setup(); await s.admin('PUT', 'grapow', { config: { ...GRAPOW, rules: { ...GRAPOW.rules, seatingCapacity: 4 } }, number: '+19515550100' })
    const a = s.call('CAa', '+19515550001'), b = s.call('CAb', '+19515550002')
    for (const [c, n] of [[a, 'Ann'], [b, 'Bob']] as const) { await c(); await c('table for 4 tomorrow at 7'); await c(n); await c('yes'); }
    const [ra, rb] = await Promise.all([a('yes'), b('yes')])
    const wins = [ra, rb].filter(r => /all set/.test(r.say)).length
    expect(wins).toBe(1); expect((await s.data()).reservations).toHaveLength(1)
    expect([ra, rb].find(r => !/all set/.test(r.say))!.say).toMatch(/fully booked|I have/)
  })
  test('callers on different venues are isolated', async () => {
    const s = await published(); await s.admin('PUT', 'other-bar', { config: { ...GRAPOW, businessName: 'Other Bar' }, number: '+19515550200' })
    const c = s.call('CAiso', '+19515550142', '+19515550200'); const P = '/api/voice'; await c(undefined, P); await c('table for 2 tomorrow at 7', P); await c('Zed', P); await c('yes', P); await c('yes', P)
    expect((await s.deps.kv.get<Data>('t:other-bar:data'))!.reservations).toHaveLength(1); expect((await s.data()).reservations).toHaveLength(0)
  })
})

describe('redis (Upstash REST) storage adapter', () => {
  test('speaks the REST command protocol and honours NX/EX', async () => {
    const { upstashKV } = await import('./store.js')
    const calls: unknown[][] = []; const mem = new Map<string, string>()
    const f = (async (_u: string, init: RequestInit) => {
      const a = JSON.parse(String(init.body)) as (string | number)[]; calls.push(a)
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
      if (a[0] === 'GET') return Response.json({ result: mem.get(String(a[1])) ?? null })
      if (a[0] === 'SET') { if (a.includes('NX') && mem.has(String(a[1]))) return Response.json({ result: null }); mem.set(String(a[1]), String(a[2])); return Response.json({ result: 'OK' }) }
      if (a[0] === 'DEL') { mem.delete(String(a[1])); return Response.json({ result: 1 }) }
      return Response.json({ error: 'ERR unknown' })
    }) as unknown as typeof fetch
    const kv = upstashKV('https://x.upstash.io', 'tok', f)
    expect(await kv.set('k', { a: 1 }, { ex: 5, nx: true })).toBe(true)
    expect(calls[0]).toEqual(['SET', 'k', '{"a":1}', 'EX', 5, 'NX'])
    expect(await kv.set('k', { a: 2 }, { nx: true })).toBe(false)
    expect(await kv.get('k')).toEqual({ a: 1 }); expect(await kv.get('missing')).toBeNull()
    await kv.del('k'); expect(await kv.get('k')).toBeNull()
  })
})
