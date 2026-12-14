import type { HostConfig, Data, Outcome } from '../src/engine/types.js'
import type { State } from '../src/engine/session.js'
import type { KV } from './store.js'

export interface Deps {
  kv: KV
  env: Record<string, string | undefined>
  fetch: typeof fetch
  /** Run slow side effects (SMS) after the response is sent. Tests pass a collector. */
  defer: (p: Promise<unknown>) => void
  now?: () => Date
}
export interface CallState { tenant: string; from: string; to: string; startedAt: string; state: State; transcript: { role: 'caller' | 'host'; text: string }[] }
export interface TenantRecord { config: HostConfig; data: Data; number: string | null }
export type { Outcome }
export const tenantOk = (id: string | null): id is string => !!id && /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(id)
export const K = { config: (t: string) => `t:${t}:config`, data: (t: string) => `t:${t}:data`, lock: (t: string) => `t:${t}:lock`, number: (t: string) => `t:${t}:number`, num: (e164: string) => `num:${e164}`, call: (sid: string) => `call:${sid}` }
