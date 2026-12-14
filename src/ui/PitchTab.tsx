import { useState } from 'react'
import type { HostConfig } from '../engine/types'
import { useData } from './store'
import { Card, Field, Stat, fmtMoney, inputCls } from './kit'

export function PitchTab({ cfg, setCfg }: { cfg: HostConfig; setCfg: (f: (p: HostConfig) => HostConfig) => void }) {
  const d = useData()
  const [rescue, setRescue] = useState(30)   // % of missed calls that would have become business
  const [party, setParty] = useState(3)      // avg party size
  const [price, setPrice] = useState(199)    // monthly price you charge
  const num = (v: string) => (Number.isFinite(+v) ? +v : 0)
  const missed = cfg.rules.avgMissedCallsPerWeek
  const perCall = cfg.rules.avgSpendPerCover * party
  const monthly = missed * 4.33 * (rescue / 100) * perCall
  const net = monthly - price
  const captured = d.calls.reduce((s, c) => s + c.value, 0)
  const rule = (k: 'avgMissedCallsPerWeek' | 'avgSpendPerCover', v: number) => setCfg(p => ({ ...p, rules: { ...p.rules, [k]: v } }))

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
      <Card title="Missed-call calculator" hint="Plug in the owner's real numbers in the meeting. Every figure here is an assumption you can change; nothing is a guaranteed result.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Calls they miss per week" id="p1" hint="Ask them; check the phone's missed-call log during a Friday rush."><input id="p1" type="number" min={0} className={inputCls} value={missed} onChange={e => rule('avgMissedCallsPerWeek', num(e.target.value))} /></Field>
          <Field label="% of missed calls that would have booked" id="p2" hint="Be conservative. Many callers hang up and try the next place."><input id="p2" type="number" min={0} max={100} className={inputCls} value={rescue} onChange={e => setRescue(num(e.target.value))} /></Field>
          <Field label="Avg spend per guest ($)" id="p3"><input id="p3" type="number" min={0} className={inputCls} value={cfg.rules.avgSpendPerCover} onChange={e => rule('avgSpendPerCover', num(e.target.value))} /></Field>
          <Field label="Avg party size" id="p4"><input id="p4" type="number" min={1} className={inputCls} value={party} onChange={e => setParty(num(e.target.value))} /></Field>
          <Field label="Your monthly price ($)" id="p5"><input id="p5" type="number" min={0} className={inputCls} value={price} onChange={e => setPrice(num(e.target.value))} /></Field>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <Stat label="Recovered per month" value={fmtMoney(Math.round(monthly))} sub={`${Math.round(missed * 4.33 * rescue / 100)} bookings × ${fmtMoney(perCall)}`} />
          <Stat label="Net after your fee" value={<span className={net >= 0 ? 'text-emerald-700' : 'text-red-700'}>{fmtMoney(Math.round(net))}</span>} sub="per month" />
          <Stat label="Return on fee" value={price ? `${(monthly / price).toFixed(1)}×` : '–'} sub={monthly > 0 && price ? `pays for itself in ~${Math.max(1, Math.ceil(price / (monthly / 30)))} days` : undefined} />
        </div>
      </Card>

      <Card title="From your test calls" hint="What the host captured during demo calls in this browser.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Test calls" value={d.calls.length} />
          <Stat label="Bookings and orders" value={d.calls.filter(c => c.outcome === 'reservation' || c.outcome === 'order').length} />
          <Stat label="Estimated revenue" value={fmtMoney(captured)} />
        </div>
      </Card>

      <Card title="Talking points">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-stone-700">
          <li>It answers on the first ring, every call, including the Friday 8 PM rush when nobody can pick up.</li>
          <li>It books against real capacity, so it never double-books and never promises a table you don't have.</li>
          <li>It takes pickup orders with modifiers and totals, and flags allergies for the kitchen instead of guessing.</li>
          <li>Anything it can't answer becomes a message with name and number, so no lead is lost.</li>
          <li>Guests get a text confirmation, which cuts no-shows.</li>
        </ul>
      </Card>
    </div>
  )
}
