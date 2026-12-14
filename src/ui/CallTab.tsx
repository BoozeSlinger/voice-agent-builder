import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Clock, HostConfig, HostEvent, Outcome } from '../engine/types'
import { HostSession } from '../engine/session'
import { addDays, clock, dateLabel, dateLong, dowOf, nowInTz, statusAt, toMin } from '../engine/time'
import { VOICES } from '../engine/defaults'
import { parseMenu } from '../engine/kb'
import { fmtPhone } from '../engine/parse'
import { createRecognizer, sttSupported, speak, stopSpeaking, ttsSupported, type Recognizer } from './voice'
import { FAST, store, useData } from './store'
import { Btn, Card, Pill, fmtMoney, inputCls } from './kit'

interface Msg { role: 'caller' | 'host'; text: string; events?: HostEvent[] }
const sleep = (ms: number) => new Promise(r => setTimeout(r, FAST ? 0 : ms))

function eventLine(e: HostEvent): { tone: 'green' | 'blue' | 'amber' | 'red'; text: string } {
  switch (e.type) {
    case 'reservation': return { tone: 'green', text: `Booked · code ${e.reservation.code} · ${e.reservation.party} ppl · ${dateLong(e.reservation.date)} ${clock(e.reservation.time)}` }
    case 'reservation_updated': return { tone: 'blue', text: `Updated · code ${e.reservation.code}` }
    case 'reservation_cancelled': return { tone: 'red', text: `Cancelled · code ${e.reservation.code}` }
    case 'order': return { tone: 'green', text: `Order #${e.order.code} · ${fmtMoney(e.order.total)} · pickup ${clock(e.order.pickup)}` }
    case 'message': return { tone: 'amber', text: `Message for manager · ${e.message.kind.replace('_', ' ')}` }
    case 'transfer': return { tone: 'blue', text: `Transferring to ${e.number}` }
  }
}

export function CallTab({ cfg }: { cfg: HostConfig }) {
  const data = useData()
  const persona = VOICES.find(v => v.id === cfg.voiceId) ?? VOICES[0]
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [active, setActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [input, setInput] = useState('')
  const [interim, setInterim] = useState('')
  const [listening, setListening] = useState(false)
  const [voiceOut, setVoiceOut] = useState(false)
  const [handsFree, setHandsFree] = useState(false)
  const [caller, setCaller] = useState('(951) 555-0142')
  const [sim, setSim] = useState<{ on: boolean; date: string; time: string }>({ on: false, date: '', time: '19:30' })
  const [texts, setTexts] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const [playing, setPlaying] = useState(false)
  const [, bump] = useState(0)

  const session = useRef<HostSession | null>(null)
  const startedAt = useRef(0)
  const msgsRef = useRef<Msg[]>([])
  const simRef = useRef(sim); simRef.current = sim
  const cfgRef = useRef(cfg); cfgRef.current = cfg
  const voiceRef = useRef({ voiceOut, handsFree }); voiceRef.current = { voiceOut, handsFree }
  const recog = useRef<Recognizer | null>(null)
  const cancelPlay = useRef(false)
  const endRef = useRef<HTMLDivElement>(null)
  const busyRef = useRef(false)

  const nowFn = useCallback((): Clock => {
    const s = simRef.current
    return s.on && s.date ? { date: s.date, minutes: toMin(s.time), dow: dowOf(s.date) } : nowInTz(cfgRef.current.timezone)
  }, [])
  const now = nowFn()
  const status = statusAt(cfg, now)

  const push = (m: Msg) => { msgsRef.current = [...msgsRef.current, m]; setMsgs(msgsRef.current) }
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: FAST ? 'auto' : 'smooth', block: 'nearest' }) }, [msgs, busy])
  useEffect(() => () => { stopSpeaking(); recog.current?.stop() }, [])

  const say = (text: string): Promise<void> => new Promise(res => {
    if (voiceRef.current.voiceOut && ttsSupported) speak(text, persona, res); else res()
  })

  const finish = useCallback((hangup: boolean) => {
    const s = session.current; if (!s) return
    stopSpeaking(); recog.current?.stop(); setListening(false)
    const st = s.s
    const outcome: Outcome = hangup && st.flow && !st.ended ? 'abandoned' : st.outcome
    store.data.calls.unshift({ id: Math.random().toString(36).slice(2), startedAt: new Date(startedAt.current).toISOString(), seconds: Math.max(1, Math.round((Date.now() - startedAt.current) / 1000)), outcome, value: st.value, transcript: msgsRef.current.map(m => ({ role: m.role, text: m.text })) })
    store.emit(); session.current = null; setActive(false); setBusy(false); busyRef.current = false
  }, [])

  const listenNext = useCallback(() => {
    if (!voiceRef.current.handsFree || !session.current || session.current.s.ended) return
    if (!recog.current) return
    setInterim(''); setListening(true); recog.current.start()
  }, [])

  const startCall = useCallback(async () => {
    if (session.current) return
    setNotice(''); msgsRef.current = []; setMsgs([]); setTexts([])
    const h = new HostSession(cfgRef.current, store.data, { now: nowFn, callerNumber: caller })
    session.current = h; startedAt.current = Date.now(); setActive(true)
    const g = h.greeting(); push({ role: 'host', text: g })
    await say(g); listenNext()
  }, [caller, nowFn, listenNext]) // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback(async (raw: string) => {
    const h = session.current, text = raw.trim()
    if (!h || busyRef.current || !text) return
    busyRef.current = true; setBusy(true); setInput(''); setInterim(''); stopSpeaking()
    push({ role: 'caller', text })
    await sleep(350 + Math.min(900, text.length * 8))
    const r = h.respond(text)
    if (r.events.length) { store.emit(); setTexts(t => [...t, ...r.events.flatMap(e => ('sms' in e ? [e.sms] : []))]) }
    push({ role: 'host', text: r.reply, events: r.events })
    bump(n => n + 1); busyRef.current = false; setBusy(false)
    await say(r.reply)
    if (r.ended) { finish(false); return }
    listenNext()
  }, [finish, listenNext]) // eslint-disable-line react-hooks/exhaustive-deps
  const sendRef = useRef(send); sendRef.current = send

  useEffect(() => {
    recog.current = createRecognizer({
      onInterim: t => setInterim(t),
      onFinal: t => { setListening(false); void sendRef.current(t) },
      onEnd: () => { setListening(false); if (voiceRef.current.handsFree && session.current && !busyRef.current) setTimeout(() => listenNext(), 400) },
      onError: m => { setListening(false); if (m) setNotice(m) },
    })
  }, [listenNext])

  const toggleMic = () => {
    if (!recog.current) { setNotice('Voice input needs Chrome, Edge or Safari. You can still type to the host.'); return }
    if (listening) { recog.current.stop(); setListening(false); return }
    stopSpeaking(); setNotice(''); setInterim(''); setListening(true); recog.current.start()
  }

  const play = async (lines: string[]) => {
    if (playing) { cancelPlay.current = true; return }
    if (active) finish(true)
    cancelPlay.current = false; setPlaying(true)
    await startCall()
    for (const l of lines) {
      if (cancelPlay.current || !session.current) break
      await sleep(900); if (cancelPlay.current) break
      await send(l)
    }
    if (session.current && !cancelPlay.current) { await sleep(600); finish(false) }
    setPlaying(false)
  }

  const menu = useMemo(() => parseMenu(cfg.knowledgeBase), [cfg.knowledgeBase])
  const scripts: { name: string; lines: string[] }[] = useMemo(() => {
    const a = menu[0]?.name ?? 'burger', b = menu[1]?.name ?? 'fries'
    return [
      { name: 'Book a table', lines: ['Hi, can I get a table for four this Saturday at seven thirty?', 'Sam Ortiz', 'Yes, use this number', 'Yes', "No, that's all. Thanks!"] },
      { name: 'Takeout order', lines: ["Hi, I'd like to place a takeout order", `Can I get two ${a} and a ${b}, no onions please`, "That's it", 'Mike', 'Yes', 'As soon as possible', 'Yes', 'No thanks'] },
      { name: 'Quick questions', lines: ['What time do you close tonight?', 'Is there parking nearby?', 'Do you have a pool table?', 'Yes please', 'Pat Lee', 'Yes that number works'] },
      { name: 'Big group', lines: ['I need a table for twelve on Saturday night', 'Chris Alvarez', 'Yes, use this number'] },
      { name: 'Caller changes mind', lines: ['Table for two tomorrow at 7', 'Actually make it 8 and 3 people', 'Jordan', 'Yes', 'Yes', 'Thats all'] },
    ]
  }, [menu])

  const presets = useMemo(() => {
    const today = nowInTz(cfg.timezone).date
    const nextDow = (d: number) => addDays(today, (d - dowOf(today) + 7) % 7)
    return [
      { label: 'Friday 7:30 PM rush', date: nextDow(5), time: '19:30' }, { label: 'Tuesday 2 PM', date: nextDow(2), time: '14:00' },
      { label: 'Sunday 11 AM', date: nextDow(0), time: '11:00' }, { label: 'After close (Sat 2:30 AM)', date: nextDow(6), time: '02:30' },
    ]
  }, [cfg.timezone])

  const h = session.current
  const sl = h?.s.slots
  const captured: [string, string][] = []
  if (h && sl) {
    if (h.s.flow) captured.push(['Doing', h.s.flow === 'reserve' ? 'Reservation' : h.s.flow === 'takeout' ? 'Takeout order' : h.s.flow === 'message' ? 'Taking a message' : 'Cancel / change'])
    if (sl.party) captured.push(['Party', String(sl.party)])
    if (sl.date) captured.push(['Date', dateLabel(sl.date, now.date)])
    if (sl.time !== undefined) captured.push(['Time', clock(sl.time)])
    if (sl.name) captured.push(['Name', sl.name])
    if (sl.phone) captured.push(['Phone', fmtPhone(sl.phone)])
    if (sl.items.length) captured.push(['Items', sl.items.map(i => `${i.qty}× ${i.name}`).join(', ')])
    if (sl.notes.length) captured.push(['Notes', sl.notes.join(', ')])
  }
  const callsToday = data.calls.length

  return (
    <div className="mx-auto grid max-w-6xl gap-5 px-4 py-6 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex h-[calc(100vh-130px)] min-h-[520px] flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
        <div className="flex items-center justify-between gap-3 bg-stone-900 px-5 py-3 text-white">
          <div>
            <div className="font-semibold">{cfg.businessName || 'Your venue'} · <span className="text-amber-400">{persona.agentName}</span></div>
            <div className="text-xs text-stone-300">{status.open ? `Open now · until ${clock(status.closesAt!)}` : 'Closed right now'} · {now.date} {clock(now.minutes)}{sim.on ? ' (simulated)' : ''}</div>
          </div>
          {active ? <Btn tone="danger" onClick={() => finish(true)}>Hang up</Btn> : <Btn tone="primary" onClick={() => void startCall()} disabled={!cfg.businessName}>Start call</Btn>}
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto bg-stone-50 p-4" role="log" aria-live="polite" aria-label="Call transcript">
          {!msgs.length && <div className="mt-16 text-center text-stone-500"><p className="font-medium">{cfg.businessName ? 'Press Start call' : 'Add a business name first'}</p><p className="mt-1 text-sm">Then talk or type like a real caller, or play a demo call from the right.</p></div>}
          {msgs.map((m, i) => (
            <div key={i} className={`rise flex ${m.role === 'caller' ? 'justify-end' : 'justify-start'}`}>
              <div className="max-w-[82%]">
                <div className={`rounded-2xl px-4 py-2 text-sm shadow-sm ${m.role === 'caller' ? 'rounded-br-sm bg-amber-600 text-white' : 'rounded-bl-sm border border-stone-200 bg-white'}`}>{m.text}</div>
                {m.events?.map((e, k) => { const l = eventLine(e); return <div key={k} className="mt-1"><Pill tone={l.tone}>{l.text}</Pill></div> })}
              </div>
            </div>
          ))}
          {busy && <div className="flex" aria-label="Host is typing"><div className="flex gap-1 rounded-2xl border border-stone-200 bg-white px-4 py-3">{[0, 1, 2].map(i => <span key={i} className="size-2 animate-bounce rounded-full bg-stone-400" style={{ animationDelay: `${i * 0.12}s` }} />)}</div></div>}
          {!active && msgs.length > 0 && <p className="text-center text-xs text-stone-400">Call ended</p>}
          <div ref={endRef} />
        </div>

        {notice && <div className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800" role="status">{notice}</div>}
        <form className="flex items-center gap-2 border-t border-stone-200 bg-white p-3" onSubmit={e => { e.preventDefault(); void send(input) }}>
          <button type="button" onClick={toggleMic} disabled={!active} aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Speak to the host'}
            className={`grid size-11 shrink-0 place-items-center rounded-full text-lg text-white transition disabled:opacity-40 ${listening ? 'listening bg-red-600' : 'bg-stone-800 hover:bg-stone-700'}`}>🎙</button>
          <input aria-label="Message to the host" className={inputCls + ' !rounded-full !px-4'} disabled={!active || busy} value={listening ? interim : input} onChange={e => setInput(e.target.value)} placeholder={active ? (listening ? 'Listening…' : 'Type what the caller says…') : 'Start a call to begin'} />
          <Btn tone="primary" className="!rounded-full" type="submit" disabled={!active || busy || !input.trim()}>Send</Btn>
        </form>
      </div>

      <div className="space-y-4">
        <Card title="Demo calls" hint="Plays a scripted caller, great for showing owners.">
          <div className="flex flex-wrap gap-2">{scripts.map(s => <Btn key={s.name} small disabled={!cfg.businessName || (playing)} onClick={() => void play(s.lines)}>{s.name}</Btn>)}
            {playing && <Btn small tone="danger" onClick={() => { cancelPlay.current = true }}>Stop</Btn>}</div>
        </Card>

        <Card title="Call setup">
          <label className="mb-1 block text-xs font-medium text-stone-600" htmlFor="cid">Caller ID (mock)</label>
          <input id="cid" className={inputCls} value={caller} onChange={e => setCaller(e.target.value)} disabled={active} placeholder="blank = unknown number" />
          <div className="mt-3 flex items-center justify-between"><label htmlFor="simon" className="text-xs font-medium text-stone-600">Pretend it's a different time</label><input id="simon" type="checkbox" className="size-4 accent-amber-600" checked={sim.on} disabled={active} onChange={e => setSim(s => ({ ...s, on: e.target.checked, date: s.date || nowInTz(cfg.timezone).date }))} /></div>
          {sim.on && <div className="mt-2 space-y-2">
            <div className="flex gap-2"><input aria-label="Simulated date" type="date" className={inputCls} value={sim.date} disabled={active} onChange={e => setSim(s => ({ ...s, date: e.target.value }))} /><input aria-label="Simulated time" type="time" className={inputCls} value={sim.time} disabled={active} onChange={e => setSim(s => ({ ...s, time: e.target.value }))} /></div>
            <div className="flex flex-wrap gap-1.5">{presets.map(p => <Btn key={p.label} small disabled={active} onClick={() => setSim({ on: true, date: p.date, time: p.time })}>{p.label}</Btn>)}</div>
          </div>}
          <div className="mt-3 space-y-2 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-amber-600" checked={voiceOut} disabled={!ttsSupported} onChange={e => { setVoiceOut(e.target.checked); if (!e.target.checked) stopSpeaking() }} /> Speak replies aloud</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-amber-600" checked={handsFree} disabled={!sttSupported} onChange={e => setHandsFree(e.target.checked)} /> Hands-free (listens after each reply)</label>
            {!sttSupported && <p className="text-xs text-stone-500">Mic input isn't available in this browser. Chrome, Edge and Safari support it.</p>}
          </div>
        </Card>

        <Card title="What the host understood" hint={active ? undefined : 'Fills in live during a call.'}>
          {captured.length ? <dl className="space-y-1 text-sm">{captured.map(([k, v]) => <div key={k} className="flex gap-2"><dt className="w-14 shrink-0 text-stone-500">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl> : <p className="text-sm text-stone-400">Nothing yet.</p>}
        </Card>

        <Card title="Texts sent to caller" hint="Mock SMS. Wire to Twilio when live.">
          {texts.length ? <ul className="space-y-2">{texts.map((t, i) => <li key={i} className="rise rounded-xl rounded-bl-sm bg-emerald-50 p-2.5 text-sm text-emerald-900">{t}</li>)}</ul> : <p className="text-sm text-stone-400">None yet.</p>}
        </Card>
        {callsToday > 0 && <p className="text-center text-xs text-stone-500">{callsToday} test call{callsToday > 1 ? 's' : ''} logged in the Inbox</p>}
      </div>
    </div>
  )
}
