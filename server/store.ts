/** Tiny key-value layer. Memory for dev/tests, Upstash Redis (REST) in production. No SDK needed. */
export interface KV {
  get<T>(key: string): Promise<T | null>
  set(key: string, value: unknown, opts?: { ex?: number; nx?: boolean }): Promise<boolean>
  del(key: string): Promise<void>
}

export function memoryKV(): KV {
  const m = new Map<string, { v: string; exp: number }>()
  const live = (k: string) => { const e = m.get(k); if (!e) return null; if (e.exp && e.exp < Date.now()) { m.delete(k); return null } return e }
  return {
    async get<T>(k: string) { const e = live(k); return e ? (JSON.parse(e.v) as T) : null },
    async set(k, v, o) { if (o?.nx && live(k)) return false; m.set(k, { v: JSON.stringify(v), exp: o?.ex ? Date.now() + o.ex * 1000 : 0 }); return true },
    async del(k) { m.delete(k) },
  }
}

export function upstashKV(url: string, token: string, f: typeof fetch = fetch): KV {
  const cmd = async (...args: (string | number)[]) => {
    const r = await f(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) })
    if (!r.ok) throw new Error(`Redis ${r.status}`)
    const j = (await r.json()) as { result?: unknown; error?: string }
    if (j.error) throw new Error(`Redis: ${j.error}`)
    return j.result
  }
  return {
    async get<T>(k: string) { const r = await cmd('GET', k); return typeof r === 'string' ? (JSON.parse(r) as T) : null },
    async set(k, v, o) {
      const args: (string | number)[] = ['SET', k, JSON.stringify(v)]
      if (o?.ex) args.push('EX', o.ex)
      if (o?.nx) args.push('NX')
      return (await cmd(...args)) === 'OK'
    },
    async del(k) { await cmd('DEL', k) },
  }
}

type Env = Record<string, string | undefined>
export function kvFromEnv(env: Env): { kv: KV; kind: 'redis' | 'memory' } {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL, token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN
  if (url && token) return { kv: upstashKV(url, token), kind: 'redis' }
  const g = globalThis as { __lcMemoryKV?: KV }
  return { kv: (g.__lcMemoryKV ??= memoryKV()), kind: 'memory' }
}
