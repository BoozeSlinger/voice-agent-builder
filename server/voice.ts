import type { CallRecord, Data, HostConfig, HostEvent } from '../src/engine/types.js'
import { HostSession } from '../src/engine/session.js'
import { VOICES, newData, normalizeConfig } from '../src/engine/defaults.js'
import { nowInTz } from '../src/engine/time.js'
import { parseMenu } from '../src/engine/kb.js'
import { K, tenantOk, type CallState, type Deps } from './types.js'
import { POLLY, sendSms, toE164, twiml, validSignature } from './twilio.js'

const text = (body: string, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
const xmlRes = (body: string) => new Response(body, { status: 200, headers: { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' } })

/** The URL Twilio actually requested (needed for signature checks behind Vercel's proxy). */
export function publicUrl(req: Request, env: Deps['env']): string {
  const u = new URL(req.url)
  const base = env.PUBLIC_BASE_URL?.replace(/\/$/, '')
  if (base) return base + u.pathname + u.search
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? u.host
  const proto = req.headers.get('x-forwarded-proto')?.split(',')[0] ?? u.protocol.replace(':', '')
  return `${proto}://${host}${u.pathname}${u.search}`
}

async function parseTwilio(req: Request, deps: Deps): Promise<{ params: Record<string, string> } | { error: Response }> {
  const raw = await req.text()
  const params = Object.fromEntries(new URLSearchParams(raw)) as Record<string, string>
  const token = deps.env.TWILIO_AUTH_TOKEN
  if (deps.env.ALLOW_UNSIGNED === '1') return { params }
  if (!token) return { error: text('Server is missing TWILIO_AUTH_TOKEN. Set it, or ALLOW_UNSIGNED=1 for local testing only.', 500) }
  if (!validSignature(token, publicUrl(req, deps.env), params, req.headers.get('x-twilio-signature'))) return { error: text('Invalid Twilio signature', 403) }
  return { params }
}

export async function lock(deps: Deps, tenant: string): Promise<() => Promise<void>> {
  const key = K.lock(tenant)
  for (let i = 0; i < 30; i++) {
    if (await deps.kv.set(key, 1, { ex: 8, nx: true })) return () => deps.kv.del(key)
    await new Promise(r => setTimeout(r, 100))
  }
  return async () => {} // proceed rather than drop the caller's turn
}

async function resolveTenant(req: Request, params: Record<string, string>, deps: Deps): Promise<string | null> {
  const q = new URL(req.url).searchParams.get('t')
  if (q) return tenantOk(q) ? q : null
  const to = toE164(params.To ?? '')
  return to ? deps.kv.get<string>(K.num(to)) : null
}

const hintsFor = (cfg: HostConfig) => {
  const base = ['reservation', 'table for', 'party of', 'takeout', 'pickup', 'cancel', 'manager', 'tonight', 'tomorrow', 'Friday', 'Saturday']
  // One hint per dish, not per protein/size variant, so a long menu still fits Twilio's ~500 character limit.
  const dishes = [...new Set(parseMenu(cfg.knowledgeBase).map(m => m.name.replace(/\s+(Chicken|Beef|Pork|Shrimp|Combo|Tofu|Small|Large|Seafood)$/i, '').trim()))]
  let out = base.join(', ')
  // Sample across the whole menu (every 3rd dish first) so no single category hogs the budget.
  const ordered = [...dishes.filter((_, i) => i % 3 === 0), ...dishes.filter((_, i) => i % 3 !== 0)]
  for (const n of ordered) { if (out.length + n.length + 2 > 480) break; out += ', ' + n }
  return out
}

export function finalizeCall(call: CallState, state: CallState['state'], hangup: boolean, now = new Date()): CallRecord {
  const outcome = hangup && state.flow && !state.ended ? 'abandoned' : state.outcome
  return { id: Math.random().toString(36).slice(2), startedAt: call.startedAt, seconds: Math.max(1, Math.round((now.getTime() - new Date(call.startedAt).getTime()) / 1000)), outcome, value: state.value, transcript: call.transcript.slice(-60) }
}

const pushCall = (data: Data, rec: CallRecord) => { data.calls.unshift(rec); data.calls.length = Math.min(data.calls.length, 100) }

export function smsJobs(deps: Deps, cfg: HostConfig, params: Record<string, string>, events: HostEvent[]): Promise<unknown>[] {
  const from = deps.env.TWILIO_SMS_FROM ?? params.To ?? ''
  const mgr = toE164(cfg.phone)
  const jobs: Promise<unknown>[] = []
  for (const e of events) {
    if ((e.type === 'reservation' || e.type === 'reservation_updated') && toE164(e.reservation.phone)) jobs.push(sendSms(deps.env, deps.fetch, toE164(e.reservation.phone)!, from, e.sms))
    if (e.type === 'order') {
      if (toE164(e.order.phone)) jobs.push(sendSms(deps.env, deps.fetch, toE164(e.order.phone)!, from, e.sms))
      if (mgr) jobs.push(sendSms(deps.env, deps.fetch, mgr, from, `New pickup order #${e.order.code}: ${e.order.items.map(i => `${i.qty}x ${i.name}`).join(', ')}. ${e.order.name} ${e.order.phone}`))
    }
    if (e.type === 'message' && mgr) jobs.push(sendSms(deps.env, deps.fetch, mgr, from, `${cfg.businessName} AI host message (${e.message.kind}) from ${e.message.name} ${e.message.phone}: ${e.message.body}`.slice(0, 300)))
  }
  return jobs
}

/** Twilio webhook: one call turn per request. State lives in KV so any serverless instance can answer. */
export async function handleVoice(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return text('Method not allowed', 405)
  const parsed = await parseTwilio(req, deps)
  if ('error' in parsed) return parsed.error
  const { params } = parsed
  const sid = params.CallSid
  if (!sid) return text('Missing CallSid', 400)

  const tenant = await resolveTenant(req, params, deps)
  const cfgRaw = tenant ? await deps.kv.get<HostConfig>(K.config(tenant)) : null
  if (!tenant || !cfgRaw) return xmlRes(twiml({ say: "Sorry, this number isn't set up yet. Goodbye.", voice: POLLY.friendly_f, end: 'hangup' }))
  const cfg = normalizeConfig(cfgRaw)
  const voice = POLLY[cfg.voiceId] ?? POLLY[VOICES[0].id]
  const action = publicUrl(req, deps.env).replace(/&?SpeechResult=[^&]*/g, '')

  const unlock = await lock(deps, tenant)
  try {
    const data: Data = { ...newData(), ...(await deps.kv.get<Data>(K.data(tenant))) }
    const saved = await deps.kv.get<CallState>(K.call(sid))
    const host = new HostSession(cfg, data, { now: () => nowInTz(cfg.timezone, deps.now?.()), callerNumber: params.From ?? '' })
    let call: CallState
    let reply: string, events: HostEvent[] = [], ended = false

    if (!saved) {
      reply = host.greeting()
      call = { tenant, from: params.From ?? '', to: params.To ?? '', startedAt: (deps.now?.() ?? new Date()).toISOString(), state: host.s, transcript: [{ role: 'host', text: reply }] }
    } else {
      host.s = saved.state; call = saved
      let said = (params.SpeechResult ?? '').trim()
      if (said && params.Confidence && Number(params.Confidence) < 0.2) said = '' // treat garbled audio as silence
      const turn = host.respond(said)
      reply = turn.reply; events = turn.events; ended = turn.ended
      if (said) call.transcript.push({ role: 'caller', text: said })
      call.transcript.push({ role: 'host', text: reply })
      call.state = host.s
    }

    const transfer = events.find((e): e is Extract<HostEvent, { type: 'transfer' }> => e.type === 'transfer')
    if (ended) { pushCall(data, finalizeCall(call, host.s, false, deps.now?.())); await deps.kv.del(K.call(sid)) }
    else await deps.kv.set(K.call(sid), call, { ex: 3600 })
    if (events.length || ended) await deps.kv.set(K.data(tenant), data)

    const jobs = smsJobs(deps, cfg, params, events)
    if (jobs.length) deps.defer(Promise.allSettled(jobs))

    if (transfer) { const n = toE164(transfer.number); if (n) return xmlRes(twiml({ say: reply, voice, end: { dial: n } })) }
    if (ended) return xmlRes(twiml({ say: reply, voice, end: 'hangup' }))
    return xmlRes(twiml({ say: reply, voice, action, hints: hintsFor(cfg) }))
  } finally { await unlock() }
}

/** Twilio status callback: closes out calls where the caller hung up mid-conversation. */
export async function handleStatus(req: Request, deps: Deps): Promise<Response> {
  if (req.method !== 'POST') return text('Method not allowed', 405)
  const parsed = await parseTwilio(req, deps)
  if ('error' in parsed) return parsed.error
  const sid = parsed.params.CallSid
  const call = sid ? await deps.kv.get<CallState>(K.call(sid)) : null
  if (call && /completed|busy|no-answer|failed|canceled/.test(parsed.params.CallStatus ?? 'completed')) {
    const unlock = await lock(deps, call.tenant)
    try {
      const data: Data = { ...newData(), ...(await deps.kv.get<Data>(K.data(call.tenant))) }
      pushCall(data, finalizeCall(call, call.state, true, deps.now?.()))
      await deps.kv.set(K.data(call.tenant), data); await deps.kv.del(K.call(sid))
    } finally { await unlock() }
  }
  return xmlRes('<?xml version="1.0" encoding="UTF-8"?><Response/>')
}
