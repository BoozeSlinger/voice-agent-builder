import { waitUntil } from '@vercel/functions'
import { kvFromEnv } from './store.js'
import type { Deps } from './types.js'

export function getDeps(): Deps {
  const env = process.env as Record<string, string | undefined>
  return { kv: kvFromEnv(env).kv, env, fetch, defer: p => { try { waitUntil(p) } catch { void p } } }
}
