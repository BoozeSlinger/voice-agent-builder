export interface DayHours { open: boolean; from: string; to: string } // "HH:MM"; to <= from means past midnight

export interface HostConfig {
  businessName: string
  type: string
  address: string
  phone: string // staff line for transfers (optional)
  timezone: string
  hours: DayHours[] // index = JS weekday, 0 = Sunday
  closedDates: string[] // YYYY-MM-DD
  hoursNote: string // extra sentence appended to hours answers, e.g. bar stays open later
  knowledgeBase: string
  agentName: string
  voiceId: string
  greeting: string // optional custom greeting
  walkInPolicy: string
  capabilities: { reservations: boolean; takeout: boolean; faq: boolean }
  rules: {
    seatingCapacity: number // seats we are willing to book at once
    turnMinutes: number
    maxPartySize: number // larger parties go to a manager callback
    minLeadMinutes: number
    maxAdvanceDays: number
    lastSeatingBeforeCloseMin: number
    prepMinutes: number // takeout prep time
    taxRate: number
    avgSpendPerCover: number
    avgMissedCallsPerWeek: number
  }
}

export interface Reservation {
  id: string; code: string; name: string; phone: string; party: number
  date: string; time: number; notes: string; status: 'confirmed' | 'cancelled'; createdAt: string
}
export interface OrderItem { name: string; qty: number; price: number | null; notes: string }
export interface Order {
  id: string; code: string; name: string; phone: string; items: OrderItem[]
  subtotal: number; tax: number; total: number; date: string; pickup: number
  notes: string; status: 'new' | 'done'; createdAt: string
}
export interface Message {
  id: string; kind: 'question' | 'large_party' | 'manager' | 'callback'
  name: string; phone: string; body: string; createdAt: string; handled: boolean
}
export interface CallRecord {
  id: string; startedAt: string; seconds: number; outcome: Outcome; value: number
  transcript: { role: 'caller' | 'host'; text: string }[]
}
export type Outcome = 'reservation' | 'order' | 'message' | 'transfer' | 'info' | 'abandoned'

export interface Data { reservations: Reservation[]; orders: Order[]; messages: Message[]; calls: CallRecord[] }

export type HostEvent =
  | { type: 'reservation'; reservation: Reservation; sms: string; value: number }
  | { type: 'reservation_updated'; reservation: Reservation; sms: string }
  | { type: 'reservation_cancelled'; reservation: Reservation }
  | { type: 'order'; order: Order; sms: string; value: number }
  | { type: 'message'; message: Message }
  | { type: 'transfer'; number: string }

export interface Clock { date: string; minutes: number; dow: number }
