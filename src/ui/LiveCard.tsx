import { useEffect, useState } from 'react'
import type { Data, HostConfig } from '../engine/types'
import { store } from './store'
import { Btn, Card, Field, Pill, copy, inputCls } from './kit'

interface Health { ok: boolean; storage: 'redis' | 'memory'; twilioSignatureCheck: boolean; smsSending: boolean; adminConfigured: boolean }
interface Hooks { voice: string; status: string }
const LS = 'lc.live.v1'
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)

export function LiveCard({ cfg }: { cfg: HostConfig }) {
  const saved = (() => { try { return JSON.parse(localStorage.getItem(LS) ?? '{}') as { url?: string; venue?: string; number?: string } } catch { return {} } })()
  const [url, setUrl] = useState(saved.url ?? location.origin)
  const [venue, setVenue] = useState(saved.venue ?? slug(cfg.businessName))
  const [number, setNumber] = useState(saved.number ?? '')
  const [token, setToken] = useState(() => sessionStorage.getItem('lc.admin') ?? '')
  const [health, setHealth] = useState<Health | null>(null)
  const [hooks, setHooks] = useState<Hooks | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')

  useEffect(() => { localStorage.setItem(LS, JSON.stringify({ url, venue, number })) }, [url, venue, number])
  useEffect(() => { sessionStorage.setItem('lc.admin', token) }, [token])
  const base = url.replace(/\/$/, '')
  const api = async (path: string, init?: RequestInit) => {
    const r = await fetch(`${base}${path}`, { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error((j as { error?: string }).error ?? `Server answered ${r.status}`)
    return j
  }
  const run = async (f: () => Promise<void>) => { setBusy(true); setMsg(null); try { await f() } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Request failed' }) } finally { setBusy(false) } }

  const check = () => run(async () => {
    const r = await fetch(`${base}/api/health`); if (!r.ok) throw new Error(`No server at ${base} (health check returned ${r.status}). Deploy first.`)
    setHealth(await r.json()); setMsg({ ok: true, text: 'Server reachable.' })
  })
  const publish = () => run(async () => {
    const j = await api(`/api/admin?t=${encodeURIComponent(venue)}`, { method: 'PUT', body: JSON.stringify({ config: cfg, number: number || undefined }) }) as { hooks: Hooks }
    setHooks(j.hooks); setMsg({ ok: true, text: `Published "${cfg.businessName}" as ${venue}.` })
  })
  const pull = () => run(async () => {
    const j = await api(`/api/admin?t=${encodeURIComponent(venue)}`) as { data: Data; hooks: Hooks }
    setHooks(j.hooks)
    if (!confirm(`Replace the Inbox here with live data from the server? (${j.data.reservations.length} reservations, ${j.data.orders.length} orders, ${j.data.calls.length} calls)`)) return
    store.replace(j.data); setMsg({ ok: true, text: 'Inbox now shows live data from your server.' })
  })
  const doCopy = async (k: string, t: string) => { if (await copy(t)) { setCopied(k); setTimeout(() => setCopied(''), 1500) } }

  return (
    <Card title="Go live: publish to your server" hint="Sends this venue's setup to your deployed server so a real Twilio number can answer with it. Calls then show up in Inbox.">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Server address" id="lv1" hint="Where you deployed this app, e.g. https://my-host.vercel.app"><input id="lv1" className={inputCls} value={url} onChange={e => setUrl(e.target.value)} /></Field>
        <Field label="Admin token" id="lv2" hint="The ADMIN_TOKEN you set on the server. Kept for this tab only."><input id="lv2" type="password" autoComplete="off" className={inputCls} value={token} onChange={e => setToken(e.target.value)} /></Field>
        <Field label="Venue ID" id="lv3" hint="Lowercase letters, numbers, dashes."><input id="lv3" className={inputCls} value={venue} onChange={e => setVenue(slug(e.target.value))} /></Field>
        <Field label="Twilio number for this venue" id="lv4" hint="Optional. e.g. +19515550100. Lets Twilio find the venue by the number dialed."><input id="lv4" inputMode="tel" className={inputCls} value={number} onChange={e => setNumber(e.target.value)} /></Field>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Btn disabled={busy} onClick={() => void check()}>Check server</Btn>
        <Btn tone="primary" disabled={busy || !token || venue.length < 3 || !cfg.businessName} onClick={() => void publish()}>Publish this venue</Btn>
        <Btn disabled={busy || !token || venue.length < 3} onClick={() => void pull()}>Load live data into Inbox</Btn>
        {msg && <span role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</span>}
      </div>
      {health && <div className="mt-3 flex flex-wrap gap-2 text-sm">
        <Pill tone={health.storage === 'redis' ? 'green' : 'red'}>{health.storage === 'redis' ? 'Database connected' : 'No database (data will be lost)'}</Pill>
        <Pill tone={health.adminConfigured ? 'green' : 'red'}>{health.adminConfigured ? 'Admin token set' : 'ADMIN_TOKEN missing'}</Pill>
        <Pill tone={health.twilioSignatureCheck ? 'green' : 'red'}>{health.twilioSignatureCheck ? 'Twilio calls verified' : 'TWILIO_AUTH_TOKEN missing'}</Pill>
        <Pill tone={health.smsSending ? 'green' : 'amber'}>{health.smsSending ? 'Texting enabled' : 'Texting off (logged only)'}</Pill>
      </div>}
      {hooks && <div className="mt-4 rounded-xl bg-stone-50 p-3 text-sm">
        <p className="mb-2 font-medium">Paste these into your Twilio number (Voice configuration):</p>
        {([['voice', 'A call comes in → Webhook, HTTP POST', hooks.voice], ['status', 'Call status changes (Status callback URL)', hooks.status]] as const).map(([k, l, v]) => (
          <div key={k} className="mb-2 flex flex-wrap items-center gap-2"><span className="w-full text-xs text-stone-500">{l}</span><code className="flex-1 break-all rounded bg-white px-2 py-1 text-xs">{v}</code><Btn small onClick={() => void doCopy(k, v)}>{copied === k ? 'Copied' : 'Copy'}</Btn></div>
        ))}
      </div>}
    </Card>
  )
}
