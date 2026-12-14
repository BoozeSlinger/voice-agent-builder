import { useState } from 'react'
import { useConfig, useData } from './store'
import { BuildTab } from './BuildTab'
import { CallTab } from './CallTab'
import { InboxTab } from './InboxTab'
import { PitchTab } from './PitchTab'
import { ExportTab } from './ExportTab'

const TABS = [['build', 'Build'], ['call', 'Test call'], ['inbox', 'Inbox'], ['pitch', 'Pitch'], ['export', 'Export']] as const
type Tab = typeof TABS[number][0]

export function App() {
  const [tab, setTab] = useState<Tab>('build')
  const [cfg, setCfg] = useConfig()
  const d = useData()
  const badge = d.messages.filter(m => !m.handled).length
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 border-b border-stone-800 bg-stone-900 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
          <div className="whitespace-nowrap text-lg font-bold tracking-tight">Last Call <span className="font-normal text-amber-400">· AI Host</span></div>
          <nav aria-label="Sections" className="flex w-full gap-1 overflow-x-auto sm:w-auto">
            {TABS.map(([id, label]) => (
              <button key={id} onClick={() => setTab(id)} aria-current={tab === id ? 'page' : undefined}
                className={`relative shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium transition ${tab === id ? 'bg-amber-600 text-white' : 'text-stone-300 hover:bg-stone-800'}`}>
                {label}{id === 'inbox' && badge > 0 && <span className="ml-1.5 rounded-full bg-red-600 px-1.5 text-xs">{badge}</span>}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main>
        {tab === 'build' && <BuildTab cfg={cfg} setCfg={setCfg} goTest={() => setTab('call')} />}
        {tab === 'call' && <CallTab cfg={cfg} />}
        {tab === 'inbox' && <InboxTab cfg={cfg} />}
        {tab === 'pitch' && <PitchTab cfg={cfg} setCfg={setCfg} />}
        {tab === 'export' && <ExportTab cfg={cfg} setCfg={c => setCfg(c)} />}
      </main>
    </div>
  )
}
