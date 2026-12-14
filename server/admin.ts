import { timingSafeEqual } from 'node:crypto'
import type { Data, HostConfig } from '../src/engine/types.js'
import { newData, normalizeConfig } from '../src/engine/defaults.js'
import { K, tenantOk, type Deps } from './types.js'
import { toE164 } from './twilio.js'
import { kvFromEnv } from './store.js'

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y) }

/** Owner API used by the builder UI: publish a venue's config, read live reservations/orders/messages. */
export async function handleAdmin(req: Request, deps: Deps): Promise<Response> {
  const expected = deps.env.ADMIN_TOKEN
  if (!expected || expected.length < 12) return json({ error: 'Server is missing ADMIN_TOKEN (min 12 characters).' }, 503)
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!given || !safeEq(given, expected)) return json({ error: 'Unauthorized' }, 401)

  const url = new URL(req.url), t = url.searchParams.get('t')
  if (!tenantOk(t)) return json({ error: 'Pass ?t=<venue-id> (3-40 chars: lowercase letters, numbers, dashes).' }, 400)
  const base = (deps.env.PUBLIC_BASE_URL?.replace(/\/$/, '')) ?? `${req.headers.get('x-forwarded-proto')?.split(',')[0] ?? 'https'}://${req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? url.host}`
  const hooks = { voice: `${base}/api/voice?t=${t}`, status: `${base}/api/status` }

  if (req.method === 'GET') {
    const config = await deps.kv.get<HostConfig>(K.config(t))
    if (!config) return json({ error: 'Venue not found. Publish a config first.' }, 404)
    return json({ config, data: { ...newData(), ...(await deps.kv.get<Data>(K.data(t))) }, number: await deps.kv.get<string>(K.number(t)), hooks })
  }
  if (req.method === 'PUT') {
    let body: { config?: unknown; number?: string }
    try { body = await req.json() } catch { return json({ error: 'Body must be JSON: { config, number? }' }, 400) }
    if (!body.config || typeof body.config !== 'object') return json({ error: 'Missing config' }, 400)
    const config = normalizeConfig(body.config as Partial<HostConfig>)
    if (!config.businessName.trim()) return json({ error: 'Config needs a business name.' }, 400)
    if (JSON.stringify(config).length > 400_000) return json({ error: 'Config too large.' }, 413)
    let number: string | null = null
    if (body.number) {
      number = toE164(body.number)
      if (!number) return json({ error: 'Number must be a US phone number like +19515550100.' }, 400)
      const owner = await deps.kv.get<string>(K.num(number))
      if (owner && owner !== t) return json({ error: `That number is already assigned to "${owner}".` }, 409)
      const prev = await deps.kv.get<string>(K.number(t)); if (prev && prev !== number) await deps.kv.del(K.num(prev))
      await deps.kv.set(K.num(number), t); await deps.kv.set(K.number(t), number)
    }
    await deps.kv.set(K.config(t), config)
    return json({ ok: true, venue: t, number: number ?? (await deps.kv.get<string>(K.number(t))), hooks })
  }
  if (req.method === 'DELETE' && url.searchParams.get('what') === 'data') {
    await deps.kv.set(K.data(t), newData()); return json({ ok: true })
  }
  return json({ error: 'Method not allowed' }, 405)
}

export async function handleHealth(deps: Deps): Promise<Response> {
  const { kind } = kvFromEnv(deps.env)
  return json({
    ok: true, storage: kind, // 'memory' means data is lost between requests in production
    twilioSignatureCheck: !!deps.env.TWILIO_AUTH_TOKEN, smsSending: !!(deps.env.TWILIO_ACCOUNT_SID && deps.env.TWILIO_AUTH_TOKEN), adminConfigured: (deps.env.ADMIN_TOKEN?.length ?? 0) >= 12,
  })
}
