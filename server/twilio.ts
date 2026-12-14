import { createHmac, timingSafeEqual } from 'node:crypto'

/** Twilio request signature: base64(HMAC-SHA1(authToken, url + sorted(key+value))). */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map(k => k + params[k]).join('')
  return createHmac('sha1', authToken).update(data).digest('base64')
}
export function validSignature(authToken: string, url: string, params: Record<string, string>, header: string | null): boolean {
  if (!header) return false
  const a = Buffer.from(twilioSignature(authToken, url, params)), b = Buffer.from(header)
  return a.length === b.length && timingSafeEqual(a, b)
}

export const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

// Amazon Polly neural voices available in Twilio <Say>. Persona ids match src/engine/defaults.ts VOICES.
export const POLLY: Record<string, string> = { friendly_f: 'Polly.Joanna-Neural', upbeat_m: 'Polly.Matthew-Neural', elegant_f: 'Polly.Kendra-Neural', calm_m: 'Polly.Joey-Neural' }

export interface TwimlOpts { say: string; voice: string; action?: string; hints?: string; end?: 'hangup' | { dial: string } }
export function twiml(o: TwimlOpts): string {
  const say = `<Say voice="${xml(o.voice)}" language="en-US">${xml(o.say)}</Say>`
  if (o.end === 'hangup') return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}<Hangup/></Response>`
  if (o.end) return `<?xml version="1.0" encoding="UTF-8"?><Response>${say}<Dial>${xml(o.end.dial)}</Dial></Response>`
  // <Say> inside <Gather> lets callers interrupt the host mid-sentence (barge-in).
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" action="${xml(o.action ?? '')}" method="POST" language="en-US" speechModel="phone_call" enhanced="true" speechTimeout="auto" timeout="6" actionOnEmptyResult="true"${o.hints ? ` hints="${xml(o.hints)}"` : ''}>${say}</Gather></Response>`
}

/** +1XXXXXXXXXX from any US-looking input; null if it can't be one. */
export function toE164(raw: string): string | null {
  const d = raw.replace(/\D/g, '')
  if (d.length === 10) return `+1${d}`
  if (d.length === 11 && d.startsWith('1')) return `+${d}`
  return null
}

export async function sendSms(env: Record<string, string | undefined>, f: typeof fetch, to: string, from: string, body: string): Promise<'sent' | 'mock' | 'error'> {
  const sid = env.TWILIO_ACCOUNT_SID, token = env.TWILIO_AUTH_TOKEN
  if (!sid || !token) { console.log(`[sms:mock] to=${to} body=${body}`); return 'mock' }
  try {
    const r = await f(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: from, Body: body }).toString(),
    })
    if (!r.ok) console.error(`[sms] Twilio ${r.status}: ${(await r.text()).slice(0, 200)}`)
    return r.ok ? 'sent' : 'error'
  } catch (e) { console.error('[sms] failed', e); return 'error' }
}
