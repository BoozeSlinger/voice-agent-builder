import type { Clock, Data, HostConfig } from './types.js'
import { addDays, diffDays, windowFor } from './time.js'

export type Why = 'closed' | 'before_open' | 'too_late' | 'too_soon' | 'too_far' | 'party_too_large' | 'full' | 'past' | 'bad_party'
export type Avail = { ok: true } | { ok: false; why: Why; detail?: number }

const SAMPLE = 15
export function loadAt(data: Data, date: string, t: number, turn: number, ignoreId?: string): number {
  return data.reservations
    .filter(r => r.status === 'confirmed' && r.date === date && r.id !== ignoreId && r.time < t + turn && t < r.time + turn)
    .reduce((s, r) => s + r.party, 0)
}

/** Peak covers already seated at any point during a new party's stay. */
export function peakLoad(data: Data, date: string, start: number, turn: number, ignoreId?: string): number {
  let peak = 0
  for (let t = start; t < start + turn; t += SAMPLE) {
    const load = data.reservations
      .filter(r => r.status === 'confirmed' && r.date === date && r.id !== ignoreId && r.time <= t && t < r.time + turn)
      .reduce((s, r) => s + r.party, 0)
    peak = Math.max(peak, load)
  }
  return peak
}

export function checkAvailability(cfg: HostConfig, data: Data, now: Clock, date: string, time: number, party: number, ignoreId?: string): Avail {
  const R = cfg.rules
  if (!Number.isFinite(party) || party < 1) return { ok: false, why: 'bad_party' }
  if (party > R.maxPartySize) return { ok: false, why: 'party_too_large', detail: R.maxPartySize }
  if (diffDays(date, now.date) < 0) return { ok: false, why: 'past' }
  if (diffDays(date, now.date) > R.maxAdvanceDays) return { ok: false, why: 'too_far', detail: R.maxAdvanceDays }
  const w = windowFor(cfg, date)
  if (!w) return { ok: false, why: 'closed' }
  if (time < w.open) return { ok: false, why: 'before_open', detail: w.open }
  if (time > w.close - R.lastSeatingBeforeCloseMin) return { ok: false, why: 'too_late', detail: w.close - R.lastSeatingBeforeCloseMin }
  if (date === now.date && time < now.minutes + R.minLeadMinutes) return { ok: false, why: 'too_soon', detail: R.minLeadMinutes }
  if (peakLoad(data, date, time, R.turnMinutes, ignoreId) + party > R.seatingCapacity) return { ok: false, why: 'full' }
  return { ok: true }
}

/** Nearest open slots on the same day (30-min steps, up to 2 hours either side). */
export function nearbyTimes(cfg: HostConfig, data: Data, now: Clock, date: string, time: number, party: number, ignoreId?: string): number[] {
  const out: number[] = []
  for (const off of [-30, 30, -60, 60, -90, 90, -120, 120]) {
    const t = Math.round((time + off) / 30) * 30
    if (!out.includes(t) && checkAvailability(cfg, data, now, date, t, party, ignoreId).ok) out.push(t)
    if (out.length === 3) break
  }
  return out.sort((a, b) => a - b)
}

/** First day (after `date`) with seats near the requested time. */
export function nextDayWithRoom(cfg: HostConfig, data: Data, now: Clock, date: string, time: number, party: number, ignoreId?: string): { date: string; times: number[] } | null {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(date, i)
    const times = nearbyTimes(cfg, data, now, d, time, party, ignoreId)
    const exact = checkAvailability(cfg, data, now, d, time, party, ignoreId).ok ? [time] : []
    const all = [...new Set([...exact, ...times])].sort((a, b) => a - b).slice(0, 3)
    if (all.length) return { date: d, times: all }
  }
  return null
}
