import type { Data, DayHours, HostConfig } from './types.js'

export interface Voice { id: string; label: string; agentName: string; style: string; pitch: number; rate: number; gender: 'f' | 'm' }
export const VOICES: Voice[] = [
  { id: 'friendly_f', label: 'Friendly West Coast', agentName: 'Maya', style: 'Warm, relaxed, welcoming', pitch: 1.1, rate: 1.02, gender: 'f' },
  { id: 'upbeat_m', label: 'Upbeat Sports Bar', agentName: 'Jake', style: 'Energetic, quick, enthusiastic', pitch: 1, rate: 1.12, gender: 'm' },
  { id: 'elegant_f', label: 'Elegant Lounge', agentName: 'Isabelle', style: 'Polished, soft-spoken, professional', pitch: 1.0, rate: 0.94, gender: 'f' },
  { id: 'calm_m', label: 'Calm Professional', agentName: 'Daniel', style: 'Steady, clear, efficient', pitch: 0.9, rate: 0.98, gender: 'm' },
]

export const TIMEZONES = [
  ['America/New_York', 'Eastern'], ['America/Chicago', 'Central'], ['America/Denver', 'Mountain'], ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii'],
] as const

const day = (open: boolean, from: string, to: string): DayHours => ({ open, from, to })
export const defaultHours = (): DayHours[] => Array.from({ length: 7 }, () => day(true, '11:00', '22:00'))

export function defaultConfig(): HostConfig {
  return {
    businessName: '', type: 'Bar / Pub', address: '', phone: '', timezone: 'America/Los_Angeles',
    hours: defaultHours(), closedDates: [], hoursNote: '', knowledgeBase: '', agentName: VOICES[0].agentName, voiceId: VOICES[0].id,
    greeting: '', walkInPolicy: 'Walk-ins are always welcome, though the wait can get long on weekend nights.',
    capabilities: { reservations: true, takeout: true, faq: true },
    rules: { seatingCapacity: 40, turnMinutes: 90, maxPartySize: 8, minLeadMinutes: 30, maxAdvanceDays: 60, lastSeatingBeforeCloseMin: 60, prepMinutes: 20, taxRate: 0.0775, avgSpendPerCover: 38, avgMissedCallsPerWeek: 25 },
  }
}

/** Fills gaps in configs saved by older versions so nothing crashes. */
export function normalizeConfig(c: Partial<HostConfig> | null | undefined): HostConfig {
  const d = defaultConfig()
  return { ...d, ...c, capabilities: { ...d.capabilities, ...c?.capabilities }, rules: { ...d.rules, ...c?.rules }, hours: Array.from({ length: 7 }, (_, i) => ({ ...d.hours[i], ...c?.hours?.[i] })), closedDates: c?.closedDates ?? [] }
}

export function validateConfig(c: HostConfig): string[] {
  const e: string[] = []
  if (!c.businessName.trim()) e.push('Add the business name.')
  if (!c.hours.some(h => h.open)) e.push('Mark at least one day as open.')
  if (c.capabilities.reservations && c.rules.seatingCapacity < 1) e.push('Seating capacity must be at least 1.')
  if (c.capabilities.takeout && !/\$\s*\d/.test(c.knowledgeBase)) e.push('Heads up: no prices found in the knowledge base. Takeout orders will be taken without totals.')
  return e
}

export const newData = (): Data => ({ reservations: [], orders: [], messages: [], calls: [] })

export const DEMO_CONFIG: HostConfig = {
  ...defaultConfig(),
  businessName: 'The Rusty Anchor', type: 'Bar / Pub', address: '123 Main Street, Riverside, California', phone: '',
  timezone: 'America/Los_Angeles',
  hours: [day(true, '12:00', '22:00'), day(false, '16:00', '23:00'), day(true, '16:00', '23:00'), day(true, '16:00', '23:00'), day(true, '16:00', '00:00'), day(true, '12:00', '02:00'), day(true, '12:00', '02:00')],
  knowledgeBase: `Classic Cheeseburger - $15 (cheddar, lettuce, tomato, house sauce)
Fish Tacos - $14 (beer-battered cod, slaw, lime crema)
Chicken Tacos - $13 (grilled chicken, pico, cilantro)
Truffle Fries - $9 (parmesan, garlic aioli)
Wings - $13 (a dozen, buffalo, BBQ or garlic parmesan)
Caesar Salad - $11 (add chicken for 4 dollars)
Veggie Burger - $14 (house-made black bean patty, vegan on request)
Happy Hour: Monday to Friday 4-6pm, half off draft beer and $8 well cocktails
Parking: free lot behind the building, plus street parking on Main
Dogs are welcome on the patio, not inside
Kids are welcome until 9pm, we have high chairs
Vegetarian and vegan options: veggie burger, truffle fries, caesar salad without chicken
Gluten-free buns are available for 2 dollars
Live music every Friday and Saturday starting at 9pm, no cover charge
Trivia night is Wednesday at 7pm
We accept all major credit cards and cash. There is an ATM inside
Must be 21 or older after 9pm
The patio is heated and open year round
We have 12 beers on tap and a full bar
Private events: the back room fits up to 30 people, minimum spend applies, ask the manager`,
  agentName: 'Maya', voiceId: 'friendly_f', greeting: '',
  rules: { ...defaultConfig().rules, seatingCapacity: 24, maxPartySize: 8 },
}
