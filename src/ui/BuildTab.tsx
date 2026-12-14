import { useMemo } from 'react'
import type { HostConfig } from '../engine/types'
import { DAY_NAMES, describeHours } from '../engine/time'
import { DEMO_CONFIG, TIMEZONES, VOICES, defaultConfig, validateConfig } from '../engine/defaults'
import { parseMenu } from '../engine/kb'
import { speak, ttsSupported } from './voice'
import { Btn, Card, Field, Pill, inputCls } from './kit'

type Props = { cfg: HostConfig; setCfg: (f: (p: HostConfig) => HostConfig) => void; goTest: () => void }
const ORDER = [1, 2, 3, 4, 5, 6, 0]

export function BuildTab({ cfg, setCfg, goTest }: Props) {
  const set = <K extends keyof HostConfig>(k: K, v: HostConfig[K]) => setCfg(p => ({ ...p, [k]: v }))
  const rule = (k: keyof HostConfig['rules'], v: number) => setCfg(p => ({ ...p, rules: { ...p.rules, [k]: Number.isFinite(v) ? v : 0 } }))
  const menu = useMemo(() => parseMenu(cfg.knowledgeBase), [cfg.knowledgeBase])
  const issues = validateConfig(cfg)
  const blocking = issues.filter(i => !i.startsWith('Heads up'))

  return (
    <div className="mx-auto grid max-w-5xl gap-5 px-4 py-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-5">
        <Card title="Business" right={<Btn small onClick={() => setCfg(() => DEMO_CONFIG)}>Load demo bar</Btn>}
          hint="Everything the host says about your place comes from here.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Business name" id="bn"><input id="bn" className={inputCls} placeholder="The Rusty Anchor" value={cfg.businessName} onChange={e => set('businessName', e.target.value)} /></Field>
            <Field label="Type" id="bt">
              <select id="bt" className={inputCls} value={cfg.type} onChange={e => set('type', e.target.value)}>
                {['Bar / Pub', 'Restaurant', 'Cafe', 'Brewery', 'Nightclub', 'Wine bar', 'Cocktail lounge'].map(o => <option key={o}>{o}</option>)}
              </select>
            </Field>
            <div className="sm:col-span-2"><Field label="Address" id="ad" hint="Read aloud when callers ask where you are."><input id="ad" className={inputCls} placeholder="123 Main Street, Riverside, California" value={cfg.address} onChange={e => set('address', e.target.value)} /></Field></div>
            <Field label="Staff phone for live transfers" id="ph" hint="Optional. Callers who insist on a human are transferred here while you're open."><input id="ph" inputMode="tel" className={inputCls} placeholder="(951) 555-0100" value={cfg.phone} onChange={e => set('phone', e.target.value)} /></Field>
            <Field label="Time zone" id="tz">
              <select id="tz" className={inputCls} value={cfg.timezone} onChange={e => set('timezone', e.target.value)}>{TIMEZONES.map(([v, l]) => <option key={v} value={v}>{l} ({v.split('/')[1].replace('_', ' ')})</option>)}</select>
            </Field>
          </div>
        </Card>

        <Card title="Hours" hint={<>The host reads this to callers: <em>{describeHours(cfg)}</em></>}
          right={<Btn small onClick={() => setCfg(p => { const src = p.hours[ORDER.find(d => p.hours[d].open) ?? 1]; return { ...p, hours: p.hours.map(() => ({ ...src })) } })}>Copy first open day to all</Btn>}>
          <div className="space-y-2">
            {ORDER.map(d => {
              const h = cfg.hours[d]; const upd = (patch: Partial<typeof h>) => setCfg(p => ({ ...p, hours: p.hours.map((x, i) => (i === d ? { ...x, ...patch } : x)) }))
              return (
                <div key={d} className="flex flex-wrap items-center gap-3">
                  <label className="flex w-28 items-center gap-2 text-sm font-medium"><input type="checkbox" checked={h.open} onChange={e => upd({ open: e.target.checked })} className="size-4 accent-amber-600" />{DAY_NAMES[d]}</label>
                  {h.open ? (<>
                    <input aria-label={`${DAY_NAMES[d]} opens`} type="time" className={inputCls + ' !w-32'} value={h.from} onChange={e => upd({ from: e.target.value })} />
                    <span className="text-stone-400">to</span>
                    <input aria-label={`${DAY_NAMES[d]} closes`} type="time" className={inputCls + ' !w-32'} value={h.to} onChange={e => upd({ to: e.target.value })} />
                    {h.to <= h.from && <Pill tone="blue">closes after midnight</Pill>}
                  </>) : <span className="text-sm text-stone-400">Closed</span>}
                </div>
              )
            })}
          </div>
          <div className="mt-4"><Field label="Hours note (optional)" id="hn" hint="Said after the hours, e.g. 'The bar stays open until midnight.'"><input id="hn" className={inputCls} value={cfg.hoursNote} onChange={e => set('hoursNote', e.target.value)} /></Field></div>
          <div className="mt-4"><Field label="Holiday closures" id="cd" hint="Dates as YYYY-MM-DD, comma separated. e.g. 2026-12-25, 2027-01-01">
            <input id="cd" className={inputCls} value={cfg.closedDates.join(', ')} onChange={e => set('closedDates', e.target.value.split(/[,\s]+/).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x)))} />
          </Field></div>
        </Card>

        <Card title="Knowledge base" hint="Paste your menu, specials, policies and FAQs. One fact per line. Put prices as $15 so takeout orders can be priced.">
          <textarea aria-label="Knowledge base" className={inputCls + ' h-64 font-mono text-xs'} value={cfg.knowledgeBase} onChange={e => set('knowledgeBase', e.target.value)}
            placeholder={'Classic Cheeseburger - $15 (cheddar, lettuce, tomato)\nHappy Hour: Mon-Fri 4-6pm, half off drafts\nDogs are welcome on the patio\nParking: free lot behind the building'} />
          <div className="mt-3 text-sm">
            {menu.length ? (<div><span className="font-medium">{menu.length} orderable items detected:</span>{' '}<span className="text-stone-600">{menu.map(m => `${m.name} $${m.price}`).join(' · ')}</span></div>)
              : <span className="text-stone-500">No priced menu items detected yet (looking for lines like “Burger - $15”).</span>}
          </div>
        </Card>

        <Card title="What the host can do">
          <div className="grid gap-3 sm:grid-cols-3">
            {([['reservations', 'Take reservations'], ['takeout', 'Takeout orders'], ['faq', 'Answer questions']] as const).map(([k, l]) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 rounded-lg border border-stone-200 p-3 text-sm hover:bg-stone-50">
                <input type="checkbox" className="size-4 accent-amber-600" checked={cfg.capabilities[k]} onChange={e => setCfg(p => ({ ...p, capabilities: { ...p.capabilities, [k]: e.target.checked } }))} />{l}
              </label>
            ))}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Seats available to book" id="r1" hint="Covers at once, not total seats."><input id="r1" type="number" min={1} className={inputCls} value={cfg.rules.seatingCapacity} onChange={e => rule('seatingCapacity', +e.target.value)} /></Field>
            <Field label="Table time (min)" id="r2" hint="How long a party holds a table."><input id="r2" type="number" min={30} step={15} className={inputCls} value={cfg.rules.turnMinutes} onChange={e => rule('turnMinutes', +e.target.value)} /></Field>
            <Field label="Largest party" id="r3" hint="Bigger groups go to the manager."><input id="r3" type="number" min={1} className={inputCls} value={cfg.rules.maxPartySize} onChange={e => rule('maxPartySize', +e.target.value)} /></Field>
            <Field label="Same-day notice (min)" id="r4"><input id="r4" type="number" min={0} step={15} className={inputCls} value={cfg.rules.minLeadMinutes} onChange={e => rule('minLeadMinutes', +e.target.value)} /></Field>
            <Field label="Last seating before close (min)" id="r5"><input id="r5" type="number" min={0} step={15} className={inputCls} value={cfg.rules.lastSeatingBeforeCloseMin} onChange={e => rule('lastSeatingBeforeCloseMin', +e.target.value)} /></Field>
            <Field label="Takeout prep (min)" id="r6"><input id="r6" type="number" min={5} step={5} className={inputCls} value={cfg.rules.prepMinutes} onChange={e => rule('prepMinutes', +e.target.value)} /></Field>
            <Field label="Sales tax %" id="r7"><input id="r7" type="number" min={0} step={0.25} className={inputCls} value={+(cfg.rules.taxRate * 100).toFixed(3)} onChange={e => rule('taxRate', +e.target.value / 100)} /></Field>
          </div>
          <div className="mt-4"><Field label="Walk-in message" id="wi" hint="What the host says when someone asks about walk-ins or wait times."><input id="wi" className={inputCls} value={cfg.walkInPolicy} onChange={e => set('walkInPolicy', e.target.value)} /></Field></div>
        </Card>

        <Card title="Voice & greeting">
          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Voice persona">
            {VOICES.map(v => (
              <div key={v.id} className={`flex items-start gap-3 rounded-xl border-2 p-3 ${cfg.voiceId === v.id ? 'border-amber-600 bg-amber-50' : 'border-stone-200'}`}>
                <button role="radio" aria-checked={cfg.voiceId === v.id} className="flex-1 text-left" onClick={() => setCfg(p => ({ ...p, voiceId: v.id, agentName: v.agentName }))}>
                  <div className="font-semibold">{v.agentName} <span className="font-normal text-stone-500">· {v.label}</span></div>
                  <div className="text-sm text-stone-600">{v.style}</div>
                </button>
                {ttsSupported && <Btn small aria-label={`Preview ${v.agentName}`} onClick={() => speak(`Thanks for calling ${cfg.businessName || 'the restaurant'}, this is ${v.agentName}, the virtual host. How can I help you?`, v)}>Play</Btn>}
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Host name" id="an"><input id="an" className={inputCls} value={cfg.agentName} onChange={e => set('agentName', e.target.value)} /></Field>
            <Field label="Custom greeting (optional)" id="gr" hint="Leave blank for the default. Keep the AI disclosure; some states require it."><input id="gr" className={inputCls} value={cfg.greeting} onChange={e => set('greeting', e.target.value)} placeholder={`Thanks for calling ${cfg.businessName || '…'}, this is ${cfg.agentName}, the virtual host.`} /></Field>
          </div>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-4 lg:self-start">
        <Card title="Ready to test?">
          {blocking.length === 0 ? <p className="text-sm text-emerald-700">Setup looks good.</p> : <ul className="list-disc pl-5 text-sm text-red-700">{blocking.map(i => <li key={i}>{i}</li>)}</ul>}
          {issues.filter(i => i.startsWith('Heads up')).map(i => <p key={i} className="mt-2 text-sm text-amber-700">{i}</p>)}
          <Btn tone="primary" className="mt-4 w-full" disabled={blocking.length > 0} onClick={goTest}>Test a call</Btn>
          <Btn className="mt-2 w-full" onClick={() => { if (confirm('Clear all fields and start over?')) setCfg(() => defaultConfig()) }}>Start over</Btn>
        </Card>
      </aside>
    </div>
  )
}
