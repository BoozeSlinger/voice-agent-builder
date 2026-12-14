import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Data, HostConfig } from '../engine/types'
import { defaultConfig, newData, normalizeConfig } from '../engine/defaults'

const DATA_KEY = 'lc.host.data.v2', CFG_KEY = 'lc.host.config.v2'
const read = <T,>(k: string): T | null => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : null } catch { return null } }
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* storage full or blocked: keep working in memory */ } }

class Store {
  data: Data
  private v = 0
  private subs = new Set<() => void>()
  constructor() { const d = read<Data>(DATA_KEY); this.data = { ...newData(), ...d } }
  emit = () => { this.v++; write(DATA_KEY, this.data); this.subs.forEach(f => f()) }
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  snapshot = () => this.v
  replace(d: Data) { this.data = { ...newData(), ...d }; this.emit() }
}
export const store = new Store()
export function useData(): Data { useSyncExternalStore(store.subscribe, store.snapshot); return store.data }

export function useConfig(): [HostConfig, (c: HostConfig | ((p: HostConfig) => HostConfig)) => void] {
  const [cfg, set] = useState<HostConfig>(() => normalizeConfig(read<HostConfig>(CFG_KEY) ?? defaultConfig()))
  useEffect(() => { write(CFG_KEY, cfg) }, [cfg])
  return [cfg, set]
}

export const FAST = typeof location !== 'undefined' && new URLSearchParams(location.search).has('fast')
