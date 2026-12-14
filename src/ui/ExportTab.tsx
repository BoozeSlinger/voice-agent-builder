import { useMemo, useRef, useState } from 'react'
import type { HostConfig } from '../engine/types'
import { buildAgentSpec } from '../engine/prompt'
import { normalizeConfig } from '../engine/defaults'
import { store, useData } from './store'
import { Btn, Card, copy, download } from './kit'

export function ExportTab({ cfg, setCfg }: { cfg: HostConfig; setCfg: (c: HostConfig) => void }) {
  const d = useData()
  const spec = useMemo(() => buildAgentSpec(cfg), [cfg])
  const [view, setView] = useState<'prompt' | 'tools' | 'json'>('prompt')
  const [copied, setCopied] = useState('')
  const [err, setErr] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const text = view === 'prompt' ? spec.system_prompt : view === 'tools' ? JSON.stringify(spec.tools, null, 2) : JSON.stringify(spec, null, 2)
  const slug = (cfg.businessName || 'host').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

  const doCopy = async () => { setCopied((await copy(text)) ? 'Copied' : 'Copy failed. Select the text manually.'); setTimeout(() => setCopied(''), 2000) }
  const onImport = async (f?: File) => {
    if (!f) return; setErr('')
    try {
      const j = JSON.parse(await f.text())
      if (!j || typeof j !== 'object' || !j.config) throw new Error('This is not a backup from this tool.')
      setCfg(normalizeConfig(j.config)); if (j.data) store.replace(j.data)
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not read that file.') }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <Card title="Production prompt & tools" hint="This is what you paste into a voice platform (Vapi, Retell, ElevenLabs, Twilio ConversationRelay). Same rules the test call just followed."
        right={<div className="flex gap-2"><Btn small onClick={() => void doCopy()}>{copied || 'Copy'}</Btn><Btn small onClick={() => download(`${slug}-agent.json`, JSON.stringify(spec, null, 2))}>Download spec</Btn></div>}>
        <div className="mb-3 flex gap-2" role="tablist">{(['prompt', 'tools', 'json'] as const).map(v => <Btn key={v} small tone={view === v ? 'dark' : 'ghost'} role="tab" aria-selected={view === v} onClick={() => setView(v)}>{{ prompt: 'System prompt', tools: 'Tools', json: 'Full spec' }[v]}</Btn>)}</div>
        <pre className="max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-xl bg-stone-900 p-4 text-xs leading-relaxed text-stone-100" tabIndex={0}>{text}</pre>
      </Card>

      <Card title="Going live checklist">
        <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-700">
          <li><b>Phone number:</b> buy a number in Twilio (or use the platform's), then forward the venue's line to it when no one picks up.</li>
          <li><b>Voice platform:</b> create an assistant, paste the system prompt, and set the first message from the spec.</li>
          <li><b>Tools:</b> point each tool in the Tools tab at a small webhook that runs the same availability and booking rules as this tool (the logic lives in <code>src/engine</code>).</li>
          <li><b>Texts:</b> send the confirmation SMS from the <code>book_table</code> and <code>place_takeout_order</code> webhooks.</li>
          <li><b>Staff alerts:</b> email or text the manager when a message or large-party request comes in.</li>
          <li><b>Rehearse:</b> run the demo calls here at different simulated times before the first live call.</li>
        </ol>
      </Card>

      <Card title="Backup & restore" hint="Everything lives in this browser. Download a backup before clearing browser data.">
        <div className="flex flex-wrap items-center gap-2">
          <Btn onClick={() => download(`${slug}-backup.json`, JSON.stringify({ config: cfg, data: d }, null, 2))}>Download backup</Btn>
          <Btn onClick={() => file.current?.click()}>Restore from file</Btn>
          <input ref={file} type="file" accept="application/json" className="hidden" aria-label="Restore backup file" onChange={e => { void onImport(e.target.files?.[0]); e.target.value = '' }} />
          {err && <span className="text-sm text-red-700" role="alert">{err}</span>}
        </div>
      </Card>
    </div>
  )
}
