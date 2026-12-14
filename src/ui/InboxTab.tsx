import { useState } from 'react'
import type { HostConfig } from '../engine/types'
import { clock, dateLabel, nowInTz } from '../engine/time'
import { fmtPhone } from '../engine/parse'
import { store, useData } from './store'
import { Btn, Card, Pill, Stat, fmtMoney } from './kit'

const OUTCOME: Record<string, { label: string; tone: 'green' | 'blue' | 'amber' | 'red' | 'stone' }> = {
  reservation: { label: 'Reservation', tone: 'green' }, order: { label: 'Order', tone: 'green' }, message: { label: 'Message', tone: 'amber' },
  transfer: { label: 'Transferred', tone: 'blue' }, info: { label: 'Answered', tone: 'stone' }, abandoned: { label: 'Dropped', tone: 'red' },
}

export function InboxTab({ cfg }: { cfg: HostConfig }) {
  const d = useData()
  const [open, setOpen] = useState<string | null>(null)
  const today = nowInTz(cfg.timezone).date
  const upcoming = d.reservations.filter(r => r.status === 'confirmed').sort((a, b) => a.date.localeCompare(b.date) || a.time - b.time)
  const byDate = upcoming.reduce<Record<string, typeof upcoming>>((m, r) => ((m[r.date] ??= []).push(r), m), {})
  const captured = d.calls.reduce((s, c) => s + c.value, 0)
  const booked = upcoming.reduce((s, r) => s + r.party, 0)
  const unread = d.messages.filter(m => !m.handled).length
  const act = (f: () => void) => { f(); store.emit() }

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Calls handled" value={d.calls.length} sub={`${d.calls.filter(c => c.outcome === 'abandoned').length} dropped`} />
        <Stat label="Covers booked" value={booked} sub={`${upcoming.length} reservations`} />
        <Stat label="Takeout orders" value={d.orders.length} sub={fmtMoney(d.orders.reduce((s, o) => s + o.total, 0))} />
        <Stat label="Revenue captured" value={fmtMoney(captured)} sub={unread ? `${unread} message${unread > 1 ? 's' : ''} waiting` : 'est. from calls'} />
      </div>

      <Card title="Reservations" right={<Btn small tone="danger" onClick={() => { if (confirm('Delete all test data (reservations, orders, messages, calls)?')) { store.replace({ reservations: [], orders: [], messages: [], calls: [] }) } }}>Clear all test data</Btn>}>
        {!upcoming.length ? <p className="text-sm text-stone-500">No reservations yet. Run a test call and book a table.</p> : Object.entries(byDate).map(([date, rs]) => (
          <div key={date} className="mb-4 last:mb-0">
            <h3 className="mb-1 text-sm font-semibold text-stone-600">{dateLabel(date, today)} <span className="font-normal text-stone-400">· {rs.reduce((s, r) => s + r.party, 0)} covers</span></h3>
            <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">
              {rs.map(r => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm">
                  <span className="w-20 font-semibold tabular-nums">{clock(r.time)}</span>
                  <span className="w-10 text-stone-600">×{r.party}</span>
                  <span className="min-w-28 flex-1 font-medium">{r.name}</span>
                  <a className="text-amber-700 underline" href={`tel:${r.phone}`}>{fmtPhone(r.phone)}</a>
                  <span className="text-stone-400">#{r.code}</span>
                  {r.notes && <Pill tone="amber">{r.notes}</Pill>}
                  <Btn small tone="danger" onClick={() => act(() => { r.status = 'cancelled' })}>Cancel</Btn>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Card>

      <div className="grid gap-5 md:grid-cols-2">
        <Card title="Takeout orders">
          {!d.orders.length ? <p className="text-sm text-stone-500">None yet.</p> : <ul className="space-y-2">{[...d.orders].reverse().map(o => (
            <li key={o.id} className={`rounded-xl border p-3 text-sm ${o.status === 'done' ? 'border-stone-200 opacity-60' : 'border-amber-200 bg-amber-50/50'}`}>
              <div className="flex items-center justify-between"><b>#{o.code} · {o.name}</b><span className="tabular-nums">{fmtMoney(o.total)}</span></div>
              <div className="text-stone-600">Pickup {clock(o.pickup)} · <a className="underline" href={`tel:${o.phone}`}>{fmtPhone(o.phone)}</a></div>
              <ul className="mt-1 list-disc pl-5">{o.items.map((i, k) => <li key={k}>{i.qty}× {i.name}{i.notes && <em className="text-stone-500"> ({i.notes})</em>}</li>)}</ul>
              {o.notes.includes('ALLERGY') && <div className="mt-1"><Pill tone="red">Allergy mentioned</Pill></div>}
              {o.status === 'new' && <Btn small className="mt-2" onClick={() => act(() => { o.status = 'done' })}>Mark picked up</Btn>}
            </li>))}</ul>}
        </Card>
        <Card title="Messages for the manager">
          {!d.messages.length ? <p className="text-sm text-stone-500">None yet.</p> : <ul className="space-y-2">{[...d.messages].reverse().map(m => (
            <li key={m.id} className={`rounded-xl border p-3 text-sm ${m.handled ? 'border-stone-200 opacity-60' : 'border-amber-200 bg-amber-50/50'}`}>
              <div className="flex items-center justify-between"><b>{m.name}</b><Pill tone={m.kind === 'large_party' ? 'blue' : 'amber'}>{m.kind.replace('_', ' ')}</Pill></div>
              <a className="text-amber-700 underline" href={`tel:${m.phone}`}>{fmtPhone(m.phone)}</a>
              <p className="mt-1 text-stone-700">{m.body || '(no details)'}</p>
              {!m.handled && <Btn small className="mt-2" onClick={() => act(() => { m.handled = true })}>Mark handled</Btn>}
            </li>))}</ul>}
        </Card>
      </div>

      <Card title="Call log">
        {!d.calls.length ? <p className="text-sm text-stone-500">Test calls show up here with full transcripts.</p> : <ul className="divide-y divide-stone-100">{d.calls.map(c => (
          <li key={c.id} className="py-2 text-sm">
            <button className="flex w-full items-center gap-3 text-left" aria-expanded={open === c.id} onClick={() => setOpen(open === c.id ? null : c.id)}>
              <span className="w-40 text-stone-500">{new Date(c.startedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
              <Pill tone={OUTCOME[c.outcome].tone}>{OUTCOME[c.outcome].label}</Pill>
              <span className="text-stone-500">{c.seconds}s · {c.transcript.filter(t => t.role === 'caller').length} turns</span>
              {c.value > 0 && <span className="ml-auto font-medium text-emerald-700">{fmtMoney(c.value)}</span>}
            </button>
            {open === c.id && <div className="mt-2 space-y-1 rounded-xl bg-stone-50 p-3">{c.transcript.map((t, i) => <p key={i}><b className={t.role === 'host' ? 'text-amber-700' : 'text-stone-700'}>{t.role === 'host' ? 'Host' : 'Caller'}:</b> {t.text}</p>)}</div>}
          </li>))}</ul>}
      </Card>
    </div>
  )
}
