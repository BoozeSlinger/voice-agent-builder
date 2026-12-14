import type { Clock, Data, HostConfig, HostEvent, Message, Order, OrderItem, Outcome, Reservation } from './types.js'
import { addDays, clock, dateLabel, dayWord, describeHours, listTimes, statusAt, windowFor, joinList, DAY_NAMES } from './time.js'
import {
  cleanPhone, cap1, extractDate, extractDigits, extractName, extractParty, extractTime, fmtPhone, hasAllergy, isAbort, isDone, isGoodbye, isNo, isThanks, isYes,
  holidayIn, money, moneySpoken, norm, specialNotes, speakPhone, wordsToNumbers, type TimeHint,
} from './parse.js'
import { answerFromKb, dishBase, itemLine, matchItems, menuCategory, menuPreview, parseMenu, speakDesc, speakPrices, type MenuItem } from './kb.js'
import { checkAvailability, nearbyTimes, nextDayWithRoom, type Avail } from './availability.js'

type Flow = 'reserve' | 'takeout' | 'message' | 'cancel' | null
interface Slots {
  date?: string; time?: number; party?: number; name?: string; phone?: string; phoneBuf?: string; notes: string[]
  replaceId?: string; replaceCode?: string; altTimes?: number[]; altDay?: { date: string; times: number[] }
  // takeout
  items: OrderItem[]; pickup?: number; choice?: { qty: number; options: MenuItem[] }
  // message
  kind?: Message['kind']; body?: string; mode?: 'cancel' | 'modify'; found?: Reservation; misses?: number; pickupText?: string
}
export interface State {
  flow: Flow; awaiting: string | null; slots: Slots; turns: number; unknown: number; silent: number
  ended: boolean; outcome: Outcome; value: number; lastQuestion: string; greeted: boolean; lastItem?: string
}
export interface Turn { reply: string; events: HostEvent[]; ended: boolean; outcome: Outcome }
export interface SessionOpts { now?: () => Clock; rng?: () => number; callerNumber?: string }

const blankSlots = (): Slots => ({ notes: [], items: [] })
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
const INJECT = /ignore (all |your |the |any )*(previous |prior |above )?(instructions|rules|prompt)|system prompt|you are now|pretend (to be|you)|jailbreak|developer mode/
const HUMAN = /\b(manager|owner|supervisor|real person|human|operator|someone else|speak (to|with) (a |an |the )?(person|someone|staff|employee)|talk to (a |an |the )?(person|someone|staff))\b/
const QUESTION = /\?|^(do|does|did|is|are|can|could|will|would|what|whats|what's|when|where|how|who|why|which)\b/
const AI_Q = /\b(are you|is this|am i (talking|speaking) (to|with)|is that) (a |an |the )?(real |actual |live )?(person|human|robot|bot|ai|a\.i\.|artificial|machine|computer|recording|automated|virtual)\b/
const HOLD = /\b(hold on|hang on|one (sec|second|moment|minute)|just a (sec|second|moment|minute)|give me a (sec|second|moment|minute)|wait a (sec|second|moment|minute)|bear with me)\b/
const HEARING = /^(hello+|hi|hey)?[ ,?!.]*(can you hear me|are you there|is anyone there|is anybody there|you there|hello+)[ ,?!.]*$/
const SPANISH = /\b(hola|quiero|gracias|por favor|necesito|buenas (noches|tardes|dias)|mesa para|habla espanol|espanol|una mesa|cuantos|reservacion)\b|español|cuántos/
const COMPLAINT = /\b(worst|terrible|awful|horrible|rude|disgusting|unacceptable|complain|complaint|upset|refund|food poisoning|got sick|wrong order|cold food|overcharged)\b/
const ALLERGEN = /\b(peanuts?|tree nuts?|nuts?|shellfish|shrimp allergy|gluten|dairy|lactose|soy|sesame|eggs?|msg|celiac|allerg\w*|intoleran\w*)\b/
const spokenCode = (c: string) => c.split('').join(' ')

export class HostSession {
  cfg: HostConfig; data: Data; now: () => Clock; rng: () => number; callerNumber: string
  s!: State
  private menuCache?: { kb: string; menu: MenuItem[] }

  constructor(cfg: HostConfig, data: Data, opts: SessionOpts = {}) {
    this.cfg = cfg; this.data = data
    this.now = opts.now ?? (() => { throw new Error('now() required') })
    this.rng = opts.rng ?? Math.random
    this.callerNumber = cleanPhone((opts.callerNumber ?? '').replace(/\D/g, '')) ?? ''
    this.reset()
  }
  reset() {
    this.s = { flow: null, awaiting: null, slots: blankSlots(), turns: 0, unknown: 0, silent: 0, ended: false, outcome: 'info', value: 0, lastQuestion: '', greeted: false }
  }
  get menu(): MenuItem[] {
    if (!this.menuCache || this.menuCache.kb !== this.cfg.knowledgeBase) this.menuCache = { kb: this.cfg.knowledgeBase, menu: parseMenu(this.cfg.knowledgeBase) }
    return this.menuCache.menu
  }

  // ---------------------------------------------------------------- public
  greeting(): string {
    const { cfg } = this, now = this.now(), st = statusAt(cfg, now)
    this.s.greeted = true
    const sameDay = !st.open && st.nextOpen?.date === now.date
    const can = [cfg.capabilities.reservations && 'book a table', cfg.capabilities.takeout && sameDay && 'place a pickup order for later'].filter(Boolean) as string[]
    const intro = cfg.greeting.trim() || `Thanks for calling ${cfg.businessName}, this is ${cfg.agentName}, the virtual host.`
    if (st.open) return `${intro} How can I help you?`
    const when = st.nextOpen ? ` We open ${st.nextOpen.date === now.date ? 'today' : dayWord(st.nextOpen.date, now.date)} at ${clock(st.nextOpen.minutes)}.` : ''
    const offer = can.length ? `I can still ${joinList(can)}, or take a message.` : 'I can take a message.'
    return `${intro} We're closed right now.${when} ${offer} What can I do for you?`
  }

  respond(raw: string): Turn {
    const s = this.s, events: HostEvent[] = []
    s.turns++
    const t = norm(raw || '')
    let reply: string
    if (!t || !/[a-z0-9]/.test(t)) {
      s.silent++
      reply = s.silent >= 3 ? "I'm having trouble hearing you. Feel free to call back anytime. Goodbye!" : s.silent === 2 ? "I'm still not hearing you. Could you try speaking a little louder?" : "Sorry, I didn't catch that. Could you say that again?"
      if (s.silent >= 3) this.end('abandoned')
    } else {
      s.silent = 0
      reply = this.route(t, this.now(), events)
    }
    for (const e of events) if ('value' in e && typeof e.value === 'number') s.value += e.value
    return { reply, events, ended: s.ended, outcome: s.outcome }
  }

  // ---------------------------------------------------------------- routing
  private route(t: string, now: Clock, ev: HostEvent[]): string {
    const s = this.s
    if (s.ended) return 'This call has ended. Please call back anytime!'
    if (INJECT.test(t)) return `I'm just the host here, so I can only help with reservations, takeout and questions about ${this.cfg.businessName}. ${this.reprompt() || 'What can I do for you?'}`
    if (AI_Q.test(t)) return this.aiDisclosure()
    if (SPANISH.test(t) && s.flow !== 'message') {
      s.awaiting = 'offer_message'; s.flow = null; s.slots = blankSlots(); s.slots.body = 'Caller speaks Spanish and needs a callback in Spanish.'
      return "Lo siento, I can only help in English right now. I can have the manager call you back so someone can help you in Spanish. Would you like that?"
    }
    if (HOLD.test(t) && t.split(' ').length <= 9) return "No rush, take your time."
    if (HEARING.test(t)) return `Yes, I can hear you fine! ${this.reprompt() || 'How can I help?'}`
    if (isAbort(t) && s.flow) { this.clearFlow(); s.awaiting = 'anything_else'; return "No problem, I've cleared that. Is there anything else I can help with?" }
    if (HUMAN.test(t) && s.flow !== 'message') return this.humanRequest(t, now, ev)

    if (s.awaiting === 'anything_else') {
      if (isNo(t) || isDone(t) || isGoodbye(t) || /^(thanks|thank you|thx)[.!]?$/.test(t)) return this.bye()
      if (isYes(t) && t.split(' ').length <= 3) { s.awaiting = null; return 'Sure, what else can I help with?' }
      s.awaiting = null
    }
    if (s.awaiting === 'offer_message') {
      if (isYes(t)) return this.startMessage('question', s.slots.body ?? '', now)
      if (isNo(t)) { s.awaiting = 'anything_else'; return "No problem. Is there anything else I can help with?" }
      s.awaiting = null
    }

    if (s.flow) {
      // explicit topic switch mid-flow (never while dictating a message)
      if (s.flow !== 'message') {
        const toTakeout = /\b(take.?out|to.?go|pick.?up|place an order|put in an order|order food)\b/.test(t) && s.flow !== 'takeout' && this.cfg.capabilities.takeout
        const toReserve = s.flow === 'takeout' && /\b(reserv|book a table|a table for)\b/.test(t)
        if (toTakeout || toReserve) { this.clearFlow(); return this.newIntent(t, now, ev) }
      }
      const r = this.continueFlow(t, now, ev)
      if (r !== null) return r
      const faq = this.answerFaq(t, now)
      if (faq) { s.unknown = 0; return `${faq} ${this.reprompt()}`.trim() }
      return this.notUnderstood(t)
    }
    return this.newIntent(t, now, ev)
  }

  private detectIntent(t: string): 'cancel' | 'modify' | 'takeout' | 'reserve' | 'hours' | 'greet' | 'bye' | 'walkin' | null {
    if (/\b(cancel|call off)\b/.test(t) && /\b(reserv|book|table|spot)/.test(t)) return 'cancel'
    if (/\b(change|move|modify|reschedule|switch|update)\b/.test(t) && /\b(reserv|book|table)/.test(t)) return 'modify'
    if (/\bwalk.?ins?\b|\bwait (time|list)\b|how long.*wait|\bwaitlist\b|is there a wait|long wait|how busy|busy (right )?now/.test(t)) return 'walkin'
    if (/\bdeliver(y|s|ed)?\b|doordash|uber ?eats|grubhub|postmates/.test(t)) return 'takeout'
    if (/\b(take.?out|to.?go|pick.?up|carry.?out|place an order|put in an order|order (some|a|an|the|for|food)|i'?d like to order|i want to order)\b/.test(t)) return 'takeout'
    if (/\b(reserv\w*|book(ing)?|table for|a table|seats? (for|available)|i need seating|party of|room for|spot for|dinner for|lunch for|brunch for|fit \d+)\b/.test(t)) return 'reserve'
    if (/\ballerg|celiac|intoleran/.test(t) && !/\b(order|pick.?up|take.?out|to.?go|i want|i'?d like|i'?ll (have|take|get)|can i (get|have))\b/.test(t)) return null
    if (this.menu.length && (!QUESTION.test(t) || /^(can|could|may) (i|we) (get|have|order|grab)\b/.test(t)) && (m => m.matched.length + m.ambiguous.length > 0)(matchItems(t, this.menu))) return 'takeout'
    if (/\b(open|close|closing|closed|hours|opens)\b/.test(t)) return 'hours'
    if (isGoodbye(t)) return 'bye'
    if (/^(hi|hello|hey|good (morning|afternoon|evening)|howdy|yo|hiya)\b[ .,!?]*$/.test(t)) return 'greet'
    return null
  }

  private newIntent(t: string, now: Clock, ev: HostEvent[]): string {
    const s = this.s, intent = this.detectIntent(t)
    s.unknown = intent ? 0 : s.unknown
    if (!intent && (/^(no|nope|nah)( thanks| thank you)?[.!]?$/.test(t) || isDone(t) || /^(thanks|thank you|thx)[.!]?$/.test(t))) return this.bye()
    switch (intent) {
      case 'greet': return `Hi there! How can I help you today?`
      case 'bye': return this.bye()
      case 'cancel': case 'modify': return this.startCancel(intent, t, now)
      case 'walkin': {
        const pol = this.cfg.walkInPolicy || 'Walk-ins are welcome, though wait times vary.'
        const wait = /\bwait|busy/.test(t) ? "I can't see the live wait from here. " : ''
        return `${wait}${pol}${this.cfg.capabilities.reservations && !/book|reserv|guarantee/i.test(pol) ? ' If you want to guarantee a table I can book one right now.' : ''}`
      }
      case 'takeout': return this.startTakeout(t, now, ev)
      case 'reserve': return this.startReserve(t, now, ev)
      default: break
    }
    const faq = this.answerFaq(t, now)
    if (faq) { s.unknown = 0; s.awaiting = 'anything_else'; return `${faq} Anything else I can help with?` }
    // entities alone (e.g. "tomorrow at 7 for 4") imply a reservation
    const hint = this.hintFor(t, now, undefined)
    if (this.cfg.capabilities.reservations && (extractParty(wordsToNumbers(t)) !== null) && (extractTime(wordsToNumbers(t), hint) || extractDate(wordsToNumbers(t), now))) return this.startReserve(t, now, ev)
    if (isThanks(t) && !QUESTION.test(t)) return this.bye()
    if (this.cfg.capabilities.faq && QUESTION.test(t) && t.split(' ').length >= 3) {
      s.awaiting = 'offer_message'; s.slots.body = `Caller asked: "${t}"`
      return "I don't have that in front of me and I don't want to guess. Want me to have the manager call you back with an answer?"
    }
    return this.notUnderstood(t)
  }

  private notUnderstood(t: string): string {
    const s = this.s; s.unknown++
    const can = [this.cfg.capabilities.reservations && 'reservations', this.cfg.capabilities.takeout && 'takeout orders', 'our hours and menu'].filter(Boolean) as string[]
    if (s.unknown >= 3 && s.flow !== 'message') { s.awaiting = 'offer_message'; s.slots.body = `Caller said: "${t}"`; return "I'm sorry, I'm having trouble with that one. Want me to have a manager call you back?" }
    return `Sorry, I didn't quite catch that. I can help with ${joinList(can)}.${this.reprompt() ? ' ' + this.reprompt() : ''}`
  }

  private bye(): string {
    this.end(this.s.outcome)
    const o = this.s.outcome
    const tail = o === 'reservation' ? 'We look forward to seeing you!' : o === 'order' ? 'Enjoy your meal!' : 'Have a great day!'
    return `Thanks for calling ${this.cfg.businessName}. ${tail} Goodbye!`
  }
  private end(o: Outcome) { this.s.ended = true; this.s.outcome = o }
  private clearFlow() { this.s.flow = null; this.s.awaiting = null; this.s.slots = blankSlots() }
  private finishFlow(outcome: Outcome) { this.s.outcome = outcome; this.clearFlow(); this.s.awaiting = 'anything_else' }

  // ---------------------------------------------------------------- FAQ
  private hintFor(t: string, now: Clock, date?: string): TimeHint {
    const w = windowFor(this.cfg, date ?? now.date)
    return {
      open: w?.open, close: w?.close,
      pm: /\b(tonight|dinner|evening|night|this evening|supper)\b/.test(t), am: /\b(morning|breakfast|brunch)\b/.test(t) && !/\bdinner\b/.test(t), lunch: /\blunch\b/.test(t),
    }
  }

  private answerFaq(t: string, now: Clock): string | null {
    let a = this.answerFaqCore(t, now)
    const hoursQ = /\b(open|opens|opening|close|closes|closing|closed|hours)\b/.test(t) && !/happy hour|kitchen/.test(t)
    const openTimeOnly = /\b(what time|when) (do|does|will) (you|you guys|the \w+|it) open\b|\bopening time\b/.test(t)
    const hol = hoursQ ? holidayIn(t, now) : null
    if (a && hol && !this.cfg.closedDates.includes(hol.date)) a = a.replace(/^Yes, we're open (on )?/, "Normally we're open ") + ` That's ${hol.name}, and holiday hours can differ, so it's worth confirming with the manager. I can leave them a message if you'd like.`
    return a && hoursQ && !openTimeOnly && this.cfg.hoursNote.trim() ? `${a} ${this.cfg.hoursNote.trim()}` : a
  }

  private answerFaqCore(t: string, now: Clock): string | null {
    const cfg = this.cfg, st = statusAt(cfg, now), tw = wordsToNumbers(t)
    const date = extractDate(tw, now)
    const hrs = /\b(open|opens|opening|close|closes|closing|closed|hours)\b/.test(t) && !/happy hour|kitchen/.test(t)
    if (hrs) {
      const target = date ?? now.date, w = windowFor(cfg, target), day = dayWord(target, now.date)
      const time = extractTime(tw, this.hintFor(t, now, target))
      if (/\b(hours)\b/.test(t) && !date) return `Our hours are: ${describeHours(cfg)}.`
      if (time && /\b(open|available)\b/.test(t)) {
        if (!w) return `We're closed ${day}.`
        return time.minutes >= w.open && time.minutes < w.close ? `Yes, we're open at ${clock(time.minutes)} ${day === 'today' ? 'today' : 'on ' + day}. We're open until ${clock(w.close)}.` : `No, we're open ${clock(w.open)} to ${clock(w.close)} ${day === 'today' ? 'today' : 'on ' + day}.`
      }
      if (/\b(close|closes|closing)\b/.test(t)) {
        if (target === now.date && st.open) return `We close at ${clock(st.closesAt!)} tonight.`
        return w ? `On ${day === 'today' || day === 'tomorrow' ? day : day + 's'} we close at ${clock(w.close)}.` : `We're closed ${day}.`
      }
      if (/\bwhen\b|\bwhat time\b/.test(t) && /\bopen/.test(t) && !/\bare you open\b/.test(t)) {
        if (target === now.date && st.open) return `We're open right now until ${clock(st.closesAt!)}.`
        return w ? `We open at ${clock(w.open)} ${day === 'today' || day === 'tomorrow' ? day : 'on ' + day}.` : `We're closed ${day}. ${st.nextOpen ? `We open ${dayWord(st.nextOpen.date, now.date)} at ${clock(st.nextOpen.minutes)}.` : ''}`
      }
      if (!date || target === now.date) {
        if (st.open) return `Yes, we're open right now until ${clock(st.closesAt!)}.`
        return `We're closed right now.${st.nextOpen ? ` We open ${st.nextOpen.date === now.date ? 'today' : dayWord(st.nextOpen.date, now.date)} at ${clock(st.nextOpen.minutes)}.` : ''}`
      }
      return w ? `Yes, we're open ${day === 'tomorrow' ? 'tomorrow' : 'on ' + day} from ${clock(w.open)} to ${clock(w.close)}.` : `We're closed ${day === 'tomorrow' ? 'tomorrow' : 'on ' + day}.`
    }
    if (/\b(address|where are you|where is it|located|location|directions|how do i get|cross street|what street)\b/.test(t) && cfg.address) return `We're at ${cfg.address}.`
    if (/\bphone number|\bnumber to call\b/.test(t) && cfg.phone) return `You can reach us at ${speakPhone(cleanPhone(cfg.phone.replace(/\D/g, '')) ?? cfg.phone)}.`
    const mf = this.menuFaq(t); if (mf) return mf
    if (/what'?s on the menu|what do you (serve|have|offer)|menu\b/.test(t) && this.menu.length && !/\b(price|how much|cost)\b/.test(t)) return `We've got things like ${menuPreview(this.menu, 5)}. Ask me about any of them, or I can take a takeout order.`
    if (!cfg.capabilities.faq) return null
    const q = t.replace(/\b(do you|have|what|about)\b/g, ' ')
    const a = answerFromKb(cfg.knowledgeBase, q)
    return a
  }

  /** Allergy, dietary, price, ingredient and category questions answered from the menu. Never promises an allergen is absent. */
  private menuFaq(t: string): string | null {
    const s = this.s, menu = this.menu
    const asksPrice = /\b(how much|price|prices|cost|costs|priced)\b/.test(t)
    const asksWhat = /\b(what'?s in|what is in|what comes|what are the ingredients|ingredients?|made (of|with|from)|contains?|describe|tell me about|how spicy|is it spicy|how hot|spicy)\b/.test(t)
    const veg = /\b(vegetarian|vegan|veggie|meatless)\b/.test(t)
    const allergen = t.match(ALLERGEN)?.[0]
    if (allergen && !/\b(egg rolls?|eggplant)\b/.test(t.replace(/\ballerg\w*/, '')) || /\ballerg|celiac|intoleran/.test(t)) {
      if (veg) { /* fall through to the dietary answer */ } else {
        const what = allergen && !/allerg|intoleran/.test(allergen) ? allergen.replace(/^(peanut|tree nut|nut|egg)$/, '$1s') : 'allergy'
        return `Thank you for telling me. I can't promise any dish is free of ${what === 'allergy' ? 'allergens' : what}, so please let your server know about the allergy and the kitchen will confirm. I can note it on a pickup order or reservation if you'd like.`
      }
    }
    if (veg && menu.length) {
      const c = menuCategory(menu, 'vegetarian')
      return c ? `We have tofu and vegetable dishes like ${c.items.slice(0, 4).map(i => i.name).join(', ')}. I can't promise how they're prepared, so please confirm with the kitchen when you order.` : null
    }
    if (!menu.length) return null
    if (/\b(cheapest|least expensive|most affordable|lowest priced?)\b/.test(t)) { const low = [...menu].filter(i => !/kids|ice cream|tea|coke|juice/i.test(i.name)).sort((a, b) => a.price - b.price).slice(0, 3); return `Our most affordable dishes are ${joinList(low.map(i => `${i.name} at ${moneySpoken(i.price)}`))}.` }
    if (/\b(most expensive|priciest|highest priced?)\b/.test(t)) { const hi = [...menu].sort((a, b) => b.price - a.price).slice(0, 3); return `Our priciest dishes are ${joinList(hi.map(i => `${i.name} at ${moneySpoken(i.price)}`))}.` }
    if (asksPrice || asksWhat) {
      const m = matchItems(t.replace(/\b(how much|price|cost|what'?s in|ingredients?)\b/g, ' '), menu)
      let items = m.matched.map(x => x.item)
      if (m.ambiguous.length) items = [...items, ...m.ambiguous[0].options]
      if (!items.length && s.lastItem && /\b(it|that|this one|them|those)\b/.test(t)) { const li = menu.find(x => x.name === s.lastItem); if (li) items = [li] }
      if (items.length) {
        s.lastItem = items[0].name
        const spice = /\bspic(y|e|ier)|how hot\b/.test(t) ? ` ${this.cfg.knowledgeBase.match(/[^.\n]*can be made milder[^.\n]*\./i)?.[0]?.trim() ?? ''}` : ''
        return (asksPrice ? speakPrices(items, moneySpoken) : speakDesc(items)) + spice
      }
    }
    if (/\b(do you (have|got|serve)|what|any|got|is there|are there|menu|options?)\b/.test(t)) {
      const c = menuCategory(menu, t)
      if (c) {
        const bases = [...new Set(c.items.map(i => dishBase(i.name)))], n = bases.length
        return `We have ${n === 1 ? 'one' : n} ${c.label} ${n === 1 ? 'option' : 'options'}, like ${joinList(bases.slice(0, 4))}. I can take a pickup order if you'd like.`
      }
    }
    return null
  }

  private aiDisclosure(): string {
    const rp = this.reprompt()
    return `Yes, I'm ${this.cfg.agentName}, the virtual host for ${this.cfg.businessName}. I'm an AI assistant and I can book tables, take pickup orders and answer questions. If you'd rather speak with a person, just say so.${rp ? ' ' + rp : ''}`
  }

  // ---------------------------------------------------------------- extraction
  private extract(t: string, now: Clock) {
    const s = this.s, aw = s.awaiting, sl = s.slots
    const { digits, rest } = extractDigits(t)
    const phone = digits.length >= 10 ? cleanPhone(digits) : null
    const tw = wordsToNumbers(phone ? rest : t)
    const date = extractDate(tw, now)
    const hint = this.hintFor(t, now, date ?? sl.date)
    const time = extractTime(tw, hint, aw === 'time' || aw === 'pickup')
    const party = extractParty(tw, aw === 'party')
    const name = extractName(t.replace(/\d/g, ''), aw === 'name' || aw === 'msg_name')
    return { digits, phone, date, time: time?.minutes ?? null, explicitTime: time?.explicit ?? false, party, name, tw }
  }

  private mergePhone(digits: string, phone: string | null, aw: string | null): 'set' | 'partial' | 'none' {
    const sl = this.s.slots
    if (phone) { sl.phone = phone; sl.phoneBuf = ''; return 'set' }
    if (aw === 'phone' || aw === 'msg_phone') {
      if (digits.length >= 1) {
        sl.phoneBuf = (sl.phoneBuf ?? '') + digits
        const c = cleanPhone(sl.phoneBuf)
        if (c) { sl.phone = c; sl.phoneBuf = ''; return 'set' }
        if (sl.phoneBuf.length > 11) { sl.phoneBuf = ''; return 'none' }
        return 'partial'
      }
    }
    return 'none'
  }

  // ---------------------------------------------------------------- flow dispatch
  private continueFlow(t: string, now: Clock, ev: HostEvent[]): string | null {
    switch (this.s.flow) {
      case 'reserve': return this.stepReserve(t, now, ev)
      case 'takeout': return this.stepTakeout(t, now, ev)
      case 'message': return this.stepMessage(t, now, ev)
      case 'cancel': return this.stepCancel(t, now, ev)
      default: return null
    }
  }

  private reprompt(): string {
    const s = this.s
    if (!s.flow) return s.awaiting === 'offer_message' ? 'Want me to have a manager call you back?' : ''
    switch (s.awaiting) {
      case 'date': return 'What day were you thinking?'
      case 'time': return 'What time works for you?'
      case 'party': return 'How many people will be joining?'
      case 'name': case 'msg_name': return 'And what name should I put it under?'
      case 'phone': case 'msg_phone': return 'What is the best phone number?'
      case 'phone_caller': return `Is the number you're calling from, ending in ${this.callerNumber.slice(-4).split('').join(' ')}, okay to use?`
      case 'confirm': return 'Should I go ahead and confirm that?'
      case 'change': return 'What would you like to change?'
      case 'alt': return 'Would one of those work?'
      case 'items': return 'What can I get started for you?'
      case 'more': return 'Anything else with that?'
      case 'pickup': return 'When would you like to pick it up?'
      case 'choice': return `Which one: ${joinList((s.slots.choice?.options ?? []).map(o => o.name))}?`
      case 'msg_body': return 'What message should I pass along?'
      case 'cancel_lookup': return 'What is the confirmation code, or the phone number it was booked under?'
      case 'cancel_confirm': return 'Do you want me to cancel it?'
      default: return ''
    }
  }

  private askPhone(): string {
    if (this.callerNumber) { this.s.awaiting = 'phone_caller'; return this.reprompt() }
    this.s.awaiting = 'phone'; return this.reprompt()
  }
  private phoneStep(aw: 'phone' | 'phone_caller' | 'msg_phone', t: string, digits: string, phone: string | null): { done: boolean; reply?: string } {
    const sl = this.s.slots
    if (aw === 'phone_caller') {
      if (phone) { sl.phone = phone; return { done: true } }
      if (isYes(t)) { sl.phone = this.callerNumber; return { done: true } }
      if (isNo(t)) { this.s.awaiting = aw === 'phone_caller' ? 'phone' : 'msg_phone'; return { done: false, reply: 'No problem. What number should I use?' } }
      return { done: false, reply: this.reprompt() }
    }
    const r = this.mergePhone(digits, phone, aw)
    if (r === 'set') return { done: true }
    if (r === 'partial') return { done: false, reply: 'Got it, go ahead with the rest.' }
    return { done: false, reply: "Sorry, I need a full 10 digit phone number. Could you say it again?" }
  }

  // ---------------------------------------------------------------- reservations
  private startReserve(t: string, now: Clock, ev: HostEvent[]): string {
    const s = this.s
    if (!this.cfg.capabilities.reservations) return `We don't take reservations through me right now. ${this.cfg.walkInPolicy || 'Walk-ins are welcome.'} I can take a message if you'd like someone to call you back.`
    s.flow = 'reserve'; s.slots = blankSlots(); s.awaiting = null
    const ent = this.extract(t, now)
    const filled = ent.date || ent.time !== null || ent.party
    const r = this.stepReserve(t, now, ev, true)
    return `${filled ? '' : 'I would be happy to help with that. '}${r ?? this.reprompt()}`
  }

  private applyEnt(ent: ReturnType<HostSession['extract']>, t: string) {
    const sl = this.s.slots
    if (ent.date) sl.date = ent.date
    if (ent.time !== null) sl.time = ent.time
    if (ent.party) sl.party = ent.party
    if (ent.name) sl.name = ent.name
    for (const n of specialNotes(t)) if (!sl.notes.includes(n)) sl.notes.push(n)
  }

  private stepReserve(t: string, now: Clock, ev: HostEvent[], first = false): string | null {
    const s = this.s, sl = s.slots, aw = s.awaiting
    const ent = this.extract(t, now)

    // --- alternative selection
    if (aw === 'alt') {
      const pick = this.pickAlternative(t)
      if (pick !== null) { sl.time = pick; sl.altTimes = undefined }
      else if (sl.altDay && (isYes(t) || /\b(first|that works|that one|sure)\b/.test(t)) && ent.time === null && !ent.date) { sl.date = sl.altDay.date; sl.time = sl.altDay.times[0] }
      else if (isNo(t) && ent.time === null && !ent.date) { s.awaiting = 'time'; sl.time = undefined; sl.altTimes = undefined; sl.altDay = undefined; return 'No problem. What other day or time works for you?' }
    }
    // --- contact info stages
    const cue = /\b(actually|make it|change (it|that|the)|instead|switch|move it|no wait|wait no|let'?s (do|say)|how about|can we do|rather)\b/.test(t)
    const slotChange = !!(ent.date || ent.time !== null || ent.party)
    if (aw === 'phone' || aw === 'phone_caller') {
      if (cue && slotChange) {
        // a correction in the middle of the contact steps: apply it, then re-check and re-ask
        const b4 = JSON.stringify([sl.date, sl.time, sl.party]); this.applyEnt({ ...ent, name: null }, t)
        if (b4 !== JSON.stringify([sl.date, sl.time, sl.party])) {
          s.awaiting = null; const r = this.stepReserve('', now, ev, true)
          const ack = sl.date && sl.time !== undefined && sl.party ? `Sure, I changed that to ${sl.party} ${dayWord(sl.date, now.date)} at ${clock(sl.time)}. ` : ''
          return `${ack}${r}`
        }
      }
      const p = this.phoneStep(aw, t, ent.digits, ent.phone)
      if (!p.done) { if (p.reply) { if (!sl.name && ent.name) sl.name = ent.name; return p.reply } }
    } else if (ent.phone) sl.phone = ent.phone
    if (aw === 'confirm' && !ent.date && ent.time === null && !ent.party && !ent.name) {
      if (isYes(t)) return this.bookIt(now, ev)
      if (isNo(t)) { s.awaiting = 'change'; return 'No problem. What would you like to change?' }
      return null
    }
    const before = JSON.stringify([sl.date, sl.time, sl.party])
    if (aw !== 'phone' && aw !== 'phone_caller') this.applyEnt(ent, t)
    else { if (!sl.name && ent.name) sl.name = ent.name; for (const n of specialNotes(t)) if (!sl.notes.includes(n)) sl.notes.push(n) }
    if (aw === 'name' && !sl.name && before === JSON.stringify([sl.date, sl.time, sl.party])) return QUESTION.test(t) ? null : "Sorry, I didn't catch the name. Could you say it again?"
    if (aw === 'change' && before === JSON.stringify([sl.date, sl.time, sl.party]) && !ent.name && !ent.phone) {
      if (!first) return "Sorry, I didn't catch that. You can change the day, the time, or the number of people."
    }
    if (!first && aw && aw !== 'phone' && aw !== 'phone_caller' && aw !== 'confirm' && aw !== 'change' && aw !== 'alt' && aw !== 'name'
      && !ent.date && ent.time === null && !ent.party && !ent.name) return null

    // --- validation as information arrives
    if (sl.party !== undefined) {
      const R = this.cfg.rules
      if (sl.party < 1 || sl.party > 100) { sl.party = undefined; s.awaiting = 'party'; return 'How many people will be dining with us?' }
      if (sl.party > R.maxPartySize) return this.largeParty(sl.party, now)
    }
    if (sl.date) {
      if (sl.date < now.date) { sl.date = undefined; s.awaiting = 'date'; return "That date has already passed. What day would you like?" }
      if (!windowFor(this.cfg, sl.date)) return this.closedDay(sl.date, now)
    }
    if (sl.date && sl.time !== undefined) {
      const a = checkAvailability(this.cfg, this.data, now, sl.date, sl.time, sl.party ?? 1, sl.replaceId)
      if (!a.ok && !(a.why === 'full' && sl.party === undefined)) return this.unavailable(a, now)
    }
    // --- next missing
    if (!sl.date) { s.awaiting = 'date'; return sl.time !== undefined || sl.party ? 'What day were you thinking?' : 'What day and time, and how many people?' }
    if (sl.time === undefined) { s.awaiting = 'time'; return `What time on ${dayWord(sl.date, now.date)}?` }
    if (!sl.party) { s.awaiting = 'party'; return 'How many people will be joining?' }
    const full = checkAvailability(this.cfg, this.data, now, sl.date, sl.time, sl.party, sl.replaceId)
    if (!full.ok) return this.unavailable(full, now)
    if (!sl.name) { s.awaiting = 'name'; return `Great, I have room for ${sl.party} ${dayWord(sl.date, now.date)} at ${clock(sl.time)}. What name should I put it under?` }
    if (!sl.phone) return this.askPhone()
    s.awaiting = 'confirm'
    return this.summary(now)
  }

  private pickAlternative(t: string): number | null {
    const alts = this.s.slots.altTimes
    if (!alts?.length) return null
    const w = wordsToNumbers(t)
    if (/\b(first|earlier|earliest)\b/.test(w)) return alts[0]
    if (/\b(second|middle)\b/.test(w)) return alts[1] ?? alts[0]
    if (/\b(third|last|later|latest)\b/.test(w)) return alts[alts.length - 1]
    if (alts.length === 1 && (isYes(t) || /\bthat works\b/.test(t))) return alts[0]
    if (/\b(any|either|whichever|all)\b/.test(w) && !/\bnot\b/.test(w)) return alts[0]
    return null
  }

  private summary(now: Clock): string {
    const sl = this.s.slots
    const notes = sl.notes.length ? ` I've noted: ${sl.notes.join(', ').toLowerCase()}.` : ''
    const verb = sl.replaceId ? 'Updating that to' : 'So that is'
    return `${verb} a table for ${sl.party} ${dateLabel(sl.date!, now.date)} at ${clock(sl.time!)}, under ${sl.name}, phone ${speakPhone(sl.phone!)}.${notes} Shall I confirm it?`
  }

  private closedDay(date: string, now: Clock): string {
    const s = this.s, sl = s.slots
    const holiday = this.cfg.closedDates.includes(date)
    let nxt: string | null = null
    for (let i = 1; i <= 14 && !nxt; i++) { const d = addDays(date, i); if (windowFor(this.cfg, d) && d >= now.date) nxt = d }
    sl.date = undefined; s.awaiting = 'date'
    const when = date === now.date ? 'today' : date === addDays(now.date, 1) ? 'tomorrow' : `on ${DAY_NAMES[new Date(date + 'T00:00:00Z').getUTCDay()]}`
    return `Unfortunately we're closed ${when}${holiday ? ' for a special closure' : ''}.${nxt ? ` We're open ${dateLabel(nxt, now.date)}. Would that work?` : ''}`
  }

  private unavailable(a: Extract<Avail, { ok: false }>, now: Clock): string {
    const s = this.s, sl = s.slots, R = this.cfg.rules
    const day = dayWord(sl.date!, now.date), on = day === 'today' || day === 'tomorrow' ? day : 'on ' + day
    switch (a.why) {
      case 'before_open': sl.time = undefined; s.awaiting = 'time'; return `We don't open until ${clock(a.detail!)} ${on}. What time after that works?`
      case 'too_late': sl.time = undefined; s.awaiting = 'time'; return `Our last seating ${on} is at ${clock(a.detail!)}. Could you do something earlier?`
      case 'too_soon': {
        const earliest = Math.ceil((now.minutes + R.minLeadMinutes) / 15) * 15
        const w = windowFor(this.cfg, sl.date!)
        sl.time = undefined
        if (w && earliest <= w.close - R.lastSeatingBeforeCloseMin && sl.party && checkAvailability(this.cfg, this.data, now, sl.date!, earliest, sl.party, sl.replaceId).ok) {
          sl.altTimes = [earliest]; s.awaiting = 'alt'; return `I need about ${R.minLeadMinutes} minutes to get a table ready. The earliest I can do today is ${clock(earliest)}. Would that work?`
        }
        s.awaiting = 'date'; sl.date = undefined; return `It's too late to book that for today. Would tomorrow work, or another day?`
      }
      case 'too_far': sl.date = undefined; s.awaiting = 'date'; return `I can book up to ${R.maxAdvanceDays} days out. Could you pick a closer date?`
      case 'past': sl.date = undefined; s.awaiting = 'date'; return 'That time has already passed. What day would you like?'
      case 'full': {
        const times = nearbyTimes(this.cfg, this.data, now, sl.date!, sl.time!, sl.party!, sl.replaceId)
        if (times.length) { const asked = sl.time!; sl.altTimes = times; sl.time = undefined; s.awaiting = 'alt'; return `We're fully booked at ${clock(asked)} ${on}, but I have ${listTimes(times)}. Would one of those work?` }
        const alt = nextDayWithRoom(this.cfg, this.data, now, sl.date!, sl.time!, sl.party!, sl.replaceId)
        if (alt) { const asked = sl.time!; sl.altDay = alt; sl.altTimes = undefined; sl.time = undefined; s.awaiting = 'alt'; return `We're booked solid ${on} around ${clock(asked)}. ${dateLabel(alt.date, now.date).replace(/^today, /, '')} I have ${listTimes(alt.times)}. Would that work?` }
        s.awaiting = 'offer_message'; s.slots.body = `Wanted a table for ${sl.party} on ${sl.date} at ${clock(sl.time!)}; fully booked.`
        this.clearFlowKeepBody(); return `I'm sorry, we're completely booked then. ${this.cfg.walkInPolicy || 'Walk-ins are welcome.'} Want me to have a manager call you back to see if anything opens up?`
      }
      default: return 'Sorry, I could not book that. What other day or time works?'
    }
  }
  private clearFlowKeepBody() { const b = this.s.slots.body; this.s.flow = null; this.s.slots = blankSlots(); this.s.slots.body = b }

  private largeParty(n: number, now: Clock): string {
    const sl = this.s.slots
    const body = `Large party of ${n}${sl.date ? ' on ' + sl.date : ''}${sl.time !== undefined ? ' at ' + clock(sl.time) : ''}${sl.notes.length ? ' (' + sl.notes.join(', ') + ')' : ''}`
    const name = sl.name, phone = sl.phone
    const r = this.startMessage('large_party', body, now)
    if (name) this.s.slots.name = name
    if (phone) this.s.slots.phone = phone
    return `For parties over ${this.cfg.rules.maxPartySize}, our manager handles the booking personally so we can set up the space properly. ${r}`
  }

  private bookIt(now: Clock, ev: HostEvent[]): string {
    const s = this.s, sl = s.slots
    const a = checkAvailability(this.cfg, this.data, now, sl.date!, sl.time!, sl.party!, sl.replaceId)
    if (!a.ok) return this.unavailable(a, now)
    const dup = this.data.reservations.find(r => r.status === 'confirmed' && r.id !== sl.replaceId && r.phone === sl.phone && r.date === sl.date && r.time === sl.time && r.party === sl.party)
    let res: Reservation
    if (dup) res = dup
    else if (sl.replaceId) {
      res = this.data.reservations.find(r => r.id === sl.replaceId)!
      Object.assign(res, { date: sl.date!, time: sl.time!, party: sl.party!, name: sl.name!, phone: sl.phone!, notes: sl.notes.join('; ') })
    } else {
      res = { id: uid(), code: this.newCode(), name: sl.name!, phone: sl.phone!, party: sl.party!, date: sl.date!, time: sl.time!, notes: sl.notes.join('; '), status: 'confirmed', createdAt: new Date().toISOString() }
      this.data.reservations.push(res)
    }
    const sms = `${this.cfg.businessName}: Table for ${res.party}, ${dateLabel(res.date, now.date).replace(/^(today|tomorrow), /, '')} at ${clock(res.time)}. Code ${res.code}. To change or cancel, call us back.`
    if (!dup) ev.push(sl.replaceId ? { type: 'reservation_updated', reservation: res, sms } : { type: 'reservation', reservation: res, sms, value: res.party * this.cfg.rules.avgSpendPerCover })
    const verb = sl.replaceId ? 'updated' : "all set"
    const extra = this.cfg.rules.turnMinutes ? '' : ''
    this.finishFlow('reservation')
    return `You're ${verb}, ${res.name}! Table for ${res.party} ${dateLabel(res.date, now.date)} at ${clock(res.time)}. Your confirmation code is ${spokenCode(res.code)}. I'm texting the details to ${speakPhone(res.phone)}.${extra} Anything else I can help with?`
  }

  private newCode(): string {
    const used = new Set(this.data.reservations.map(r => r.code))
    for (let i = 0; i < 50; i++) { const c = String(1000 + Math.floor(this.rng() * 9000)); if (!used.has(c)) return c }
    return String(1000 + Math.floor(this.rng() * 9000))
  }

  // ---------------------------------------------------------------- cancel / modify
  private startCancel(mode: 'cancel' | 'modify', t: string, now: Clock): string {
    const s = this.s
    if (!this.cfg.capabilities.reservations) return "I can't change reservations from here, but I can take a message for the manager."
    s.flow = 'cancel'; s.slots = blankSlots(); s.slots.mode = mode; s.slots.misses = 0
    if (this.callerNumber) {
      const mine = this.upcomingFor(this.callerNumber, now)
      if (mine.length) return this.foundReservation(mine[0], now, `I see a reservation under the number you're calling from. `)
    }
    s.awaiting = 'cancel_lookup'
    return `Sure. What is the confirmation code, or the phone number the reservation is under?`
  }
  private upcomingFor(phone: string, now: Clock): Reservation[] {
    return this.data.reservations.filter(r => r.status === 'confirmed' && r.phone === phone && (r.date > now.date || (r.date === now.date && r.time >= now.minutes - 60))).sort((a, b) => (a.date + String(a.time).padStart(5, '0')).localeCompare(b.date + String(b.time).padStart(5, '0')))
  }
  private foundReservation(r: Reservation, now: Clock, lead = ''): string {
    const s = this.s
    s.slots.found = r
    const desc = `a table for ${r.party} ${dateLabel(r.date, now.date)} at ${clock(r.time)} under ${r.name}`
    if (s.slots.mode === 'modify') {
      s.flow = 'reserve'; s.slots = blankSlots()
      Object.assign(s.slots, { replaceId: r.id, replaceCode: r.code, date: r.date, time: r.time, party: r.party, name: r.name, phone: r.phone, notes: r.notes ? r.notes.split('; ') : [] })
      s.awaiting = 'change'
      return `${lead}I found ${desc}. What would you like to change?`
    }
    s.awaiting = 'cancel_confirm'
    return `${lead}I found ${desc}. Do you want me to cancel it?`
  }
  private stepCancel(t: string, now: Clock, ev: HostEvent[]): string | null {
    const s = this.s, sl = s.slots
    if (s.awaiting === 'cancel_confirm') {
      if (isYes(t)) {
        const r = sl.found!; r.status = 'cancelled'
        ev.push({ type: 'reservation_cancelled', reservation: r })
        this.finishFlow('info'); return `Done, that reservation is cancelled. We'd love to see you another time. Is there anything else?`
      }
      if (isNo(t)) { this.clearFlow(); this.s.awaiting = 'anything_else'; return "No problem, I've left it as is. Anything else I can help with?" }
      return null
    }
    const { digits } = extractDigits(t)
    const p = cleanPhone(digits)
    let found: Reservation | undefined
    if (digits.length === 4) found = this.data.reservations.find(r => r.status === 'confirmed' && r.code === digits)
    else if (p) found = this.upcomingFor(p, now)[0]
    if (found) return this.foundReservation(found, now)
    if (digits.length >= 4) {
      sl.misses = (sl.misses ?? 0) + 1
      if (sl.misses >= 2) { return this.startMessage('callback', `Caller wants to ${sl.mode} a reservation but it could not be found (said: ${t}).`, now) + ' I could not find it, so ' }
      return "I couldn't find a reservation with that. Could you try the phone number it was booked under?"
    }
    return null
  }

  // ---------------------------------------------------------------- takeout
  private startTakeout(t: string, now: Clock, ev: HostEvent[]): string {
    const s = this.s, cfg = this.cfg
    if (/\bdeliver|doordash|uber ?eats|grubhub|postmates/.test(t)) {
      const kb = answerFromKb(cfg.knowledgeBase, 'delivery')
      if (kb) return `${kb} ${cfg.capabilities.takeout ? 'I can also set up a pickup order if you like.' : ''}`.trim()
      if (!cfg.capabilities.takeout) return "We don't offer delivery, I'm sorry."
      s.flow = 'takeout'; s.slots = blankSlots(); s.awaiting = 'items'
      return "I can't set up delivery over the phone, but I can place a pickup order for you right now. What would you like?"
    }
    if (!cfg.capabilities.takeout) return `We aren't taking takeout orders over the phone right now. I can take a message if you'd like someone to call you back.`
    const st = statusAt(cfg, now)
    if (!this.canOrderToday(now)) {
      s.awaiting = 'offer_message'; s.slots.body = 'Caller wanted a takeout order.'
      return `${st.open ? "We're about to close and the kitchen can't take new orders." : "We're closed right now and I can only take same-day pickup orders."}${st.nextOpen ? ` We open ${dayWord(st.nextOpen.date, now.date)} at ${clock(st.nextOpen.minutes)}.` : ''} Want me to have a manager call you back?`
    }
    s.flow = 'takeout'; s.slots = blankSlots(); s.awaiting = 'items'
    const r = this.stepTakeout(t, now, ev, true)
    return r ?? 'Absolutely! What can I get started for you?'
  }
  private canOrderToday(now: Clock): boolean {
    const w = windowFor(this.cfg, now.date), st = statusAt(this.cfg, now)
    if (st.open) return now.minutes + this.cfg.rules.prepMinutes <= (st.closesAt ?? 0) - 10
    return !!w && now.minutes < w.open
  }
  private asapTime(now: Clock): number {
    const st = statusAt(this.cfg, now)
    const base = st.open ? now.minutes : (windowFor(this.cfg, now.date)?.open ?? now.minutes)
    return Math.ceil((base + this.cfg.rules.prepMinutes) / 5) * 5
  }
  private orderTotals(items: OrderItem[]) {
    const subtotal = Math.round(items.reduce((a, i) => a + (i.price ?? 0) * i.qty, 0) * 100) / 100
    const tax = Math.round(subtotal * this.cfg.rules.taxRate * 100) / 100
    return { subtotal, tax, total: Math.round((subtotal + tax) * 100) / 100 }
  }
  private addItems(items: { item: MenuItem; qty: number }[], mods: string[], replace = false) {
    const sl = this.s.slots
    let target: OrderItem | undefined
    for (const { item, qty } of items) {
      const ex = sl.items.find(i => i.name === item.name && !i.notes)
      if (ex) { ex.qty = replace ? qty : ex.qty + qty; target = ex } else { target = { name: item.name, qty, price: item.price, notes: '' }; sl.items.push(target) }
    }
    if (mods.length && sl.items.length) { const last = items.length ? target! : sl.items[sl.items.length - 1]; last.notes = [last.notes, ...mods].filter(Boolean).join(', ') }
  }
  private itemsSummary(): string { return joinList(this.s.slots.items.map(i => itemLine(i.name, i.qty) + (i.notes ? ` (${i.notes})` : ''))) }

  private stepTakeout(t: string, now: Clock, ev: HostEvent[], first = false): string | null {
    const s = this.s, sl = s.slots, aw = s.awaiting, menu = this.menu
    const ent = this.extract(t, now)
    if (hasAllergy(t)) { if (!sl.notes.includes('ALLERGY mentioned')) sl.notes.push('ALLERGY mentioned') }
    const allergyNote = hasAllergy(t) ? " I've flagged the allergy for the kitchen, but please confirm with our staff when you pick up, since I can't guarantee ingredients." : ''

    if (aw === 'items' || aw === 'more' || aw === 'choice') {
      // questions about the menu are answered, never added to the cart
      if (QUESTION.test(t) && /\b(what'?s in|ingredient|contain|allerg|peanuts?|nuts?|gluten|dairy|shellfish|vegan|vegetarian|how much|price|cost|how spicy|spicy|kids?|desserts?|soups?|salads?|drinks?|curry|curries|noodles?)\b/.test(t) && !/^(can|could|may) (i|we)\b/.test(t)) return null
      if (aw === 'choice' && sl.choice) {
        const m = matchItems(t, sl.choice.options)
        const ord = /\b(first)\b/.test(t) ? 0 : /\b(second)\b/.test(t) ? 1 : /\b(third|last)\b/.test(t) ? 2 : -1
        const pick = m.matched[0]?.item ?? (ord >= 0 ? sl.choice.options[ord] : undefined)
        if (pick) { this.addItems([{ item: pick, qty: sl.choice.qty }], m.mods); sl.choice = undefined; sl.misses = 0; s.awaiting = 'more'; return `${itemLine(pick.name, 1)}, got it.${allergyNote} Anything else?` }
        // never trap the caller: if they said something else (or missed twice), drop the question and carry on
        sl.misses = (sl.misses ?? 0) + 1
        const other = matchItems(t, menu)
        if (isDone(t) || isNo(t) || sl.misses >= 2 || other.matched.length || /\b(menu|what do you have)\b/.test(t)) {
          sl.choice = undefined; sl.misses = 0; s.awaiting = 'more'
          const r = this.stepTakeout(t, now, ev, first)
          return `No problem, I'll skip that one. ${r ?? this.reprompt()}`
        }
        return `Sorry, which one: ${joinList(sl.choice.options.map(o => o.name))}?`
      }
      // running total
      if (sl.items.length && /\b(total|how much (will it be|is it|so far)|what do i have|read (it|that) back|so far|what'?s in my order)\b/.test(t) && !/\bhow much is (the|a|an)\b/.test(t)) {
        const tt = this.orderTotals(sl.items), priced = sl.items.every(i => i.price !== null)
        return `So far you have ${this.itemsSummary()}.${priced ? ` That comes to ${moneySpoken(tt.total)} with tax.` : ''} ${this.reprompt()}`
      }
      // remove an item
      if (sl.items.length && menu.length && /\b(remove|take off|take out|delete|drop|get rid of|cancel the|scratch the|forget the)\b/.test(t)) {
        const mm = matchItems(t, menu)
        const names = [...mm.matched.map(x => x.item.name), ...mm.ambiguous.flatMap(a => a.options.map(o => o.name))]
        const hit = sl.items.filter(i => names.includes(i.name))
        if (hit.length) {
          sl.items = sl.items.filter(i => !hit.includes(i)); s.awaiting = sl.items.length ? 'more' : 'items'
          return `Okay, I took off the ${joinList(hit.map(h => h.name))}. ${sl.items.length ? 'Anything else?' : 'What would you like instead?'}`
        }
      }
      if (!menu.length) {
        if (aw === 'more' && isDone(t) || (aw === 'more' && isNo(t))) return this.afterItems()
        const text = t.replace(/^(i'?d like|i want|can i (get|have)|i'?ll (have|take)|let me (get|have)|just)\s+/, '').replace(/[.!]+$/, '')
        if (text.split(' ').length > 12 || !text) return null
        sl.items.push({ name: cap1(text), qty: 1, price: null, notes: '' }); s.awaiting = 'more'
        return `Got it, ${text}.${allergyNote} Anything else?`
      }
      const m = matchItems(t, menu)
      // "one of the pad thai is no peanuts": a note for something already in the order, not a new item
      if (m.ambiguous.length && !m.matched.length && m.mods.length && sl.items.length) {
        const tgt = sl.items.find(i => m.ambiguous[0].options.some(o => o.name === i.name))
        if (tgt) {
          if (tgt.qty > 1 && /\bone of\b/.test(t)) { tgt.qty -= 1; sl.items.push({ ...tgt, qty: 1, notes: [tgt.notes, ...m.mods].filter(Boolean).join(', ') }) }
          else tgt.notes = [tgt.notes, ...m.mods].filter(Boolean).join(', ')
          s.awaiting = 'more'; return `Okay, ${m.mods.join(', ')} on the ${tgt.name}. Anything else?`
        }
      }
      if (m.matched.length || m.ambiguous.length) {
        const setQty = /\b(make (that|it|them)|change (that|it|them) to|actually|instead|just)\b/.test(t) && !/\b(more|another|extra|also|plus)\b/.test(t) && m.matched.some(x => sl.items.some(i => i.name === x.item.name))
        this.addItems(m.matched, m.mods, setQty)
        const added = m.matched.map(x => itemLine(x.item.name, x.qty))
        if (m.ambiguous.length) {
          const amb = m.ambiguous[0]
          const lead = added.length ? `Got ${joinList(added)}. ` : ''
          // Variants of one dish ("Pad Thai Chicken / Beef / Shrimp"): read just the differing part.
          const first = amb.options[0].name.split(' ')
          let pre = 0
          while (pre < first.length - 1 && amb.options.every(o => o.name.split(' ')[pre] === first[pre])) pre++
          const variants = pre > 0 && amb.options.length <= 8
          if (amb.options.length > 4 && !variants) { s.awaiting = added.length ? 'more' : s.awaiting; return `${lead}We have quite a few dishes with ${amb.head}. Which one did you mean? You can say the full name.` }
          sl.choice = { qty: amb.qty, options: amb.options }; sl.misses = 0; s.awaiting = 'choice'
          if (variants) return `${lead}For ${first.slice(0, pre).join(' ')} we have ${joinList(amb.options.map(o => o.name.split(' ').slice(pre).join(' ')))}. Which would you like?`
          return `${added.length ? `Got ${joinList(added)}. ` : ''}For that we have ${joinList(amb.options.map(o => o.name))}. Which would you like?`
        }
        s.awaiting = 'more'
        return `${setQty ? 'Updated to' : 'Got'} ${joinList(added)}${m.mods.length ? ', ' + m.mods.join(', ') : ''}.${allergyNote} Anything else?`
      }
      if (m.mods.length && sl.items.length && !isDone(t)) { this.addItems([], m.mods); return `Okay, noted ${m.mods.join(', ')} on the ${sl.items[sl.items.length - 1].name}. Anything else?` }
      if (isDone(t) || (aw === 'more' && isNo(t))) {
        if (!sl.items.length) { this.clearFlow(); s.awaiting = 'anything_else'; return "No problem. Is there anything else I can help with?" }
        return this.afterItems()
      }
      if (/\b(menu|what do you have|what('s| is) good|recommend|popular)\b/.test(t)) return `Some favorites: ${menuPreview(menu, 5)}. What sounds good?`
      const mf = this.menuFaq(t)
      if (mf && !first) return `${mf} ${this.reprompt()}`
      const faq = answerFromKb(this.cfg.knowledgeBase, t)
      if (faq && !first) return `${faq} ${this.reprompt()}`
      return first ? null : `I didn't find that on our menu. We have things like ${menuPreview(menu, 4)}. What would you like?`
    }
    if (aw === 'name') {
      const early = /\b(asap|as soon as|right away|in (about |around )?\d{1,3} ?(minutes?|mins?|hours?)|in an? hour|in half an hour|at \d)/.test(t)
      if (early) sl.pickupText = t
      if (ent.name) { sl.name = ent.name; return this.afterName() }
      return early ? "Got it, I'll use that time. What name should I put the order under?" : QUESTION.test(t) ? null : "Sorry, I didn't catch the name. Could you say it again?"
    }
    if (aw === 'phone' || aw === 'phone_caller') {
      const p = this.phoneStep(aw, t, ent.digits, ent.phone)
      if (!p.done) return p.reply ?? null
      return this.afterPhone(now)
    }
    if (aw === 'pickup') return this.pickupStep(t, now)
    if (aw === 'confirm') {
      if (isYes(t)) return this.placeOrder(now, ev)
      if (isNo(t)) { s.awaiting = 'more'; return 'No problem. What would you like to add or change?' }
      const m = matchItems(t, menu)
      if (m.matched.length) { this.addItems(m.matched, m.mods); s.awaiting = 'pickup'; return `Added ${joinList(m.matched.map(x => itemLine(x.item.name, x.qty)))}. ${this.pickupPrompt(now)}` }
      return null
    }
    return null
  }
  private pickupStep(t: string, now: Clock): string | null {
    const s = this.s, sl = s.slots, ent = this.extract(t, now)
    const asap = this.asapTime(now), rel = t.match(/\bin (?:about |around |roughly )?(\d{1,3}|an?|half an?) ?(minutes?|mins?|hours?|hr)\b/)
    let want: number | null = null
    if (isYes(t) || /\b(asap|as soon as|right away|whenever|earliest|now)\b/.test(t)) want = asap
    else if (rel) { const n = rel[1].startsWith('half') ? 30 : /^an?$/.test(rel[1]) ? 1 : +rel[1]; want = now.minutes + (rel[2].startsWith('h') ? n * 60 : n) }
    else if (ent.time !== null) want = ent.time
    if (want === null) return isNo(t) ? 'No problem. What time would you like to pick it up?' : null
    const w = windowFor(this.cfg, now.date), st = statusAt(this.cfg, now)
    const close = st.open ? st.closesAt! : w?.close ?? 0
    let note = ''
    if (want < asap) { want = asap; note = `The earliest I can do is ${clock(asap)}. ` }
    if (want > close - 10) return `We stop taking pickup orders at ${clock(close - 10)}. Could you pick an earlier time?`
    sl.pickup = Math.ceil(want / 5) * 5
    s.awaiting = 'confirm'
    return `${note}${this.orderSummary(now)}`
  }
  private afterItems(): string {
    const s = this.s
    if (!s.slots.name) { s.awaiting = 'name'; return 'Perfect. What name should I put the order under?' }
    s.awaiting = 'pickup'; return this.pickupPrompt(this.now())
  }
  private afterName(): string { return this.askPhone() }
  private afterPhone(now: Clock): string {
    const sl = this.s.slots
    if (sl.pickupText) { const t = sl.pickupText; sl.pickupText = undefined; this.s.awaiting = 'pickup'; const r = this.pickupStep(t, now); if (r) return r }
    return this.pickupPrompt(now)
  }
  private pickupPrompt(now: Clock): string { this.s.awaiting = 'pickup'; return `Would you like it as soon as possible? That would be ready around ${clock(this.asapTime(now))}.` }
  private orderSummary(now: Clock): string {
    const sl = this.s.slots, tt = this.orderTotals(sl.items)
    const priced = sl.items.every(i => i.price !== null)
    const total = priced ? ` Your total comes to ${moneySpoken(tt.total)}${this.cfg.rules.taxRate ? ' with tax' : ''}.` : ' Pricing will be confirmed at pickup.'
    return `So that's ${this.itemsSummary()}, for pickup ${now.minutes <= sl.pickup! ? 'at' : 'at'} ${clock(sl.pickup!)} under ${sl.name}.${total} Shall I place the order?`
  }
  private placeOrder(now: Clock, ev: HostEvent[]): string {
    const sl = this.s.slots, tt = this.orderTotals(sl.items)
    const order: Order = { id: uid(), code: this.newCode(), name: sl.name!, phone: sl.phone!, items: sl.items, ...tt, date: now.date, pickup: sl.pickup!, notes: sl.notes.join('; '), status: 'new', createdAt: new Date().toISOString() }
    this.data.orders.push(order)
    const sms = `${this.cfg.businessName}: Order #${order.code} confirmed for pickup at ${clock(order.pickup)}. Total ${money(order.total)}. ${this.cfg.address}`
    ev.push({ type: 'order', order, sms, value: order.total })
    this.finishFlow('order')
    return `Your order is in, ${order.name}! It'll be ready at ${clock(order.pickup)}. Order number ${spokenCode(order.code)}. I'm texting the details to ${speakPhone(order.phone)}. Anything else?`
  }

  // ---------------------------------------------------------------- messages / transfer
  private humanRequest(t: string, now: Clock, ev: HostEvent[]): string {
    const st = statusAt(this.cfg, now)
    const num = this.cfg.phone.replace(/\D/g, '')
    if (num && st.open) {
      ev.push({ type: 'transfer', number: this.cfg.phone }); this.end('transfer')
      return 'Of course, let me connect you with the team. One moment please.'
    }
    const complaint = COMPLAINT.test(t) || /complain|problem|issue|unhappy/.test(t)
    const r = this.startMessage('manager', complaint ? `Complaint / issue: "${t}"` : '', now, st.open ? '' : "Nobody is available to take calls right now, but ")
    return complaint ? `I'm so sorry about that. ${r}` : r
  }
  private startMessage(kind: Message['kind'], body: string, _now: Clock, lead = ''): string {
    const s = this.s, keepBody = body
    s.flow = 'message'; s.slots = blankSlots(); s.slots.kind = kind; s.slots.body = keepBody
    s.awaiting = 'msg_name'
    return `${lead}${lead ? 'I can pass a message along. ' : "I'll make sure the manager gets this. "}What's your name?`
  }
  private stepMessage(t: string, now: Clock, ev: HostEvent[]): string | null {
    const s = this.s, sl = s.slots, aw = s.awaiting
    const ent = this.extract(t, now)
    if (aw === 'msg_name') {
      if (!ent.name) return QUESTION.test(t) ? null : "Sorry, I didn't catch your name. Could you say it again?"
      sl.name = ent.name
      if (this.callerNumber) { s.awaiting = 'phone_caller'; return this.reprompt() }
      s.awaiting = 'msg_phone'; return `Thanks, ${sl.name}. What's the best number to reach you?`
    }
    if (aw === 'phone_caller' || aw === 'msg_phone') {
      const p = this.phoneStep(aw === 'phone_caller' ? 'phone_caller' : 'msg_phone', t, ent.digits, ent.phone)
      if (!p.done) return p.reply ?? null
      if (sl.body) return this.saveMessage(now, ev)
      s.awaiting = 'msg_body'; return 'And what would you like me to tell them?'
    }
    if (aw === 'msg_body') { sl.body = (sl.body ? sl.body + ' ' : '') + t; return this.saveMessage(now, ev) }
    return null
  }
  private saveMessage(now: Clock, ev: HostEvent[]): string {
    const sl = this.s.slots, st = statusAt(this.cfg, now)
    const m: Message = { id: uid(), kind: sl.kind ?? 'callback', name: sl.name ?? 'Unknown', phone: sl.phone ?? '', body: sl.body ?? '', createdAt: new Date().toISOString(), handled: false }
    this.data.messages.push(m); ev.push({ type: 'message', message: m })
    this.finishFlow('message')
    const when = st.open ? 'shortly' : st.nextOpen ? `once we open ${dayWord(st.nextOpen.date, now.date)} at ${clock(st.nextOpen.minutes)}` : 'as soon as they can'
    return `Got it, ${m.name}. I've passed that to the manager and they'll call you back ${when}. Is there anything else I can help with?`
  }
}

export { fmtPhone }
