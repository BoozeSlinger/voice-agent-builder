import type { Clock } from './types.js'
import { MONTH_NAMES, DAY_NAMES, addDays, dowOf, ymd, validYmd } from './time.js'

const CONTRACT: [RegExp, string][] = [[/\bthats\b/g, "that's"], [/\bwhats\b/g, "what's"], [/\bim\b/g, "i'm"], [/\bdont\b/g, "don't"], [/\bcant\b/g, "can't"], [/\bwont\b/g, "won't"], [/\bdidnt\b/g, "didn't"], [/\bisnt\b/g, "isn't"], [/\byoure\b/g, "you're"], [/\btheres\b/g, "there's"], [/\bive\b/g, "i've"], [/\bid like\b/g, "i'd like"], [/\bill (have|take|get)\b/g, "i'll $1"], [/\bwed like\b/g, "we'd like"]]
export const norm = (s: string) =>
  CONTRACT.reduce((t, [r, v]) => t.replace(r, v), s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim())

const ONES: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 }
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }

/** Spoken times first ("seven thirty", "half past 7", "quarter to eight"), then number words -> digits. */
export function wordsToNumbers(text: string): string {
  let t = text
  const hour = '(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2})'
  const h24 = (w: string) => (ONES[w] ?? Number(w))
  t = t.replace(new RegExp(`\\bhalf past ${hour}\\b`, 'g'), (_, h) => `${h24(h)}:30`)
  t = t.replace(new RegExp(`\\bquarter past ${hour}\\b`, 'g'), (_, h) => `${h24(h)}:15`)
  t = t.replace(new RegExp(`\\b(?:quarter to|quarter of) ${hour}\\b`, 'g'), (_, h) => `${((h24(h) + 10) % 12) + 1}:45`)
  t = t.replace(new RegExp(`\\b${hour} (fifteen|thirty|forty[ -]five)\\b(?! (people|guests|minutes|of))`, 'g'), (_, h, m) => `${h24(h)}:${m.startsWith('forty') ? 45 : ONES[m] ?? TENS[m]}`)
  const toks = t.split(' '), out: string[] = []
  for (let i = 0; i < toks.length; i++) {
    const m = toks[i].match(/^([a-z]+)([^a-z]*)$/)
    const w = m?.[1], tail = m?.[2] ?? ''
    if (w && w in TENS) {
      const nx = toks[i + 1]?.replace(/[^a-z-]/g, '')
      if (nx && nx in ONES && ONES[nx] > 0 && ONES[nx] < 10) { out.push(TENS[w] + ONES[nx] + (toks[i + 1].match(/[^a-z]+$/)?.[0] ?? '')); i++; continue }
      out.push(TENS[w] + tail); continue
    }
    const hy = toks[i].match(/^(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)-(one|two|three|four|five|six|seven|eight|nine)(.*)$/)
    if (hy) { out.push(TENS[hy[1]] + ONES[hy[2]] + hy[3]); continue }
    if (w && w in ONES) { out.push(ONES[w] + tail); continue }
    out.push(toks[i])
  }
  return out.join(' ')
}

// ---------- phone ----------
const DIGIT_WORDS: Record<string, string> = { zero: '0', oh: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' }
/** Finds the longest run of digits / spoken digits. Returns the digits and the text with the run removed. */
export function extractDigits(text: string): { digits: string; rest: string } {
  const toks = text.split(' ')
  let best = { s: -1, e: -1, digits: '' }, cur: { s: number; digits: string; real: number; lastReal: number } | null = null
  const flush = (end: number) => {
    if (cur && cur.real > 0) {
      const d = cur.digits; if (d.length > best.digits.length) best = { s: cur.s, e: cur.lastReal + 1, digits: d }
    }
    void end; cur = null
  }
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i].replace(/^[(+]+|[),.!?]+$/g, '')
    let d: string | null = null, real = true
    if (/^\d[\d\-().]*$/.test(w)) d = w.replace(/\D/g, '')
    else if (w in DIGIT_WORDS) { d = DIGIT_WORDS[w]; real = w !== 'oh' }
    else if ((w === 'double' || w === 'triple') && toks[i + 1] && (toks[i + 1] in DIGIT_WORDS || /^\d$/.test(toks[i + 1]))) {
      const nx = toks[i + 1], dd = DIGIT_WORDS[nx] ?? nx; d = dd.repeat(w === 'double' ? 2 : 3); i++
    }
    if (d === null) { flush(i); continue }
    if (!cur) cur = { s: i, digits: '', real: 0, lastReal: i }
    cur.digits += d; if (real) { cur.real++; cur.lastReal = i }
  }
  flush(toks.length)
  if (best.digits.length < 1) return { digits: '', rest: text }
  if (best.digits.length < 4) return { digits: best.digits, rest: text }
  return { digits: best.digits, rest: [...toks.slice(0, best.s), ...toks.slice(best.e)].join(' ') }
}
export function cleanPhone(d: string): string | null {
  if (d.length === 11 && d.startsWith('1')) d = d.slice(1)
  return d.length === 10 ? d : null
}
export const fmtPhone = (d: string) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d)
export const speakPhone = (d: string) => (d.length === 10 ? `${d.slice(0, 3)}, ${d.slice(3, 6)}, ${d.slice(6)}`.replace(/\d/g, m => m + ' ').replace(/ ,/g, ',').trim() : d.split('').join(' '))

// ---------- time ----------
export interface TimeHint { open?: number; close?: number; pm?: boolean; am?: boolean; lunch?: boolean }
const MER = '(a\\.?m\\.?|p\\.?m\\.?)'
const merOf = (s?: string) => (s ? (s.startsWith('p') ? 'pm' : 'am') : undefined)

function resolveHour(h: number, m: number, mer: string | undefined, hint: TimeHint): number | null {
  if (m > 59) return null
  if (mer) { if (h < 1 || h > 12) return null; return ((h % 12) + (mer === 'pm' ? 12 : 0)) * 60 + m }
  if (h > 24) return null
  if (h >= 13) return (h % 24) * 60 + m
  if (h === 0) return m
  const am = (h % 12) * 60 + m, pm = (h % 12) * 60 + 720 + m
  if (hint.pm) return pm
  if (hint.am) return am
  const open = hint.open ?? 0, close = hint.close ?? 2880
  const inPm = pm >= open && pm < close, inAm = am >= open && am < close
  if (hint.lunch && h === 11) return am
  if (inPm) return pm
  if (inAm) return am
  return h === 12 ? 720 + m : pm
}

export interface TimeResult { minutes: number; explicit: boolean }
/** `bare` = caller is answering "what time?" so a lone number counts. */
export function extractTime(t: string, hint: TimeHint, bare = false): TimeResult | null {
  if (/\b(noon|midday|12 noon)\b/.test(t)) return { minutes: 720, explicit: true }
  if (/\bmidnight\b/.test(t)) return { minutes: 1440, explicit: true }
  let m = t.match(new RegExp(`\\b(\\d{1,2}):(\\d{2})\\s*${MER}?`))
  if (m) { const r = resolveHour(+m[1], +m[2], merOf(m[3]), hint); if (r !== null) return { minutes: r, explicit: true } }
  m = t.match(new RegExp(`\\b(\\d{1,2})(\\d{2})\\s*${MER}\\b`))
  if (m) { const r = resolveHour(+m[1], +m[2], merOf(m[3]), hint); if (r !== null) return { minutes: r, explicit: true } }
  m = t.match(new RegExp(`\\b(\\d{1,2})\\s*${MER}(?![a-z])`))
  if (m) { const r = resolveHour(+m[1], 0, merOf(m[2]), hint); if (r !== null) return { minutes: r, explicit: true } }
  m = t.match(/\b(\d{1,2})\s*o'?\s?clock\b/)
  if (m) { const r = resolveHour(+m[1], 0, undefined, hint); if (r !== null) return { minutes: r, explicit: true } }
  m = t.match(/\b(?:at|around|about|by|make it|how about|let's (?:do|say)|changed? (?:it )?to|move (?:it )?to|switch (?:it )?to|instead) (\d{1,2})\b(?!\s*(?:people|guests|persons|ppl|of|minutes|min|mins|hours|folks|adults|seats|:))/)
  if (m) { const r = resolveHour(+m[1], 0, undefined, hint); if (r !== null) return { minutes: r, explicit: false } }
  if (bare) {
    m = t.match(/^(?:uh+|um+|like|maybe|say|let's say|how about|around|about)?\s*(\d{1,2})\s*$/)
    if (m) { const r = resolveHour(+m[1], 0, undefined, hint); if (r !== null) return { minutes: r, explicit: false } }
  }
  return null
}

// ---------- date ----------
const MON_RX = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const monIdx = (s: string) => MONTH_NAMES.findIndex(n => n.toLowerCase().startsWith(s.slice(0, 3)))
const WD: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, tues: 2, weds: 3, thur: 4, thurs: 4, fri: 5 }


// ---------- holidays ----------
function nthDow(y: number, m: number, dow: number, n: number): string {
  if (n > 0) { let d = 1; while (dowOf(ymd(y, m, d)) !== dow) d++; return ymd(y, m, d + 7 * (n - 1)) }
  let d = new Date(Date.UTC(y, m, 0)).getUTCDate(); while (dowOf(ymd(y, m, d)) !== dow) d--; return ymd(y, m, d)
}
const HOLIDAYS: [RegExp, string, (y: number) => string][] = [
  [/\bchristmas eve\b/, 'Christmas Eve', y => ymd(y, 12, 24)], [/\bchristmas( day)?\b/, 'Christmas', y => ymd(y, 12, 25)],
  [/\bnew year'?s eve\b/, "New Year's Eve", y => ymd(y, 12, 31)], [/\bnew year'?s( day)?\b/, "New Year's Day", y => ymd(y, 1, 1)],
  [/\bthanksgiving\b/, 'Thanksgiving', y => nthDow(y, 11, 4, 4)], [/\b(fourth of july|july (4th|fourth)|independence day)\b/, 'the Fourth of July', y => ymd(y, 7, 4)],
  [/\bvalentine'?s?( day)?\b/, "Valentine's Day", y => ymd(y, 2, 14)], [/\bhalloween\b/, 'Halloween', y => ymd(y, 10, 31)],
  [/\bcinco de mayo\b/, 'Cinco de Mayo', y => ymd(y, 5, 5)], [/\bmemorial day\b/, 'Memorial Day', y => nthDow(y, 5, 1, -1)],
  [/\blabor day\b/, 'Labor Day', y => nthDow(y, 9, 1, 1)], [/\bmother'?s day\b/, "Mother's Day", y => nthDow(y, 5, 0, 2)], [/\bfather'?s day\b/, "Father's Day", y => nthDow(y, 6, 0, 3)],
]
export function holidayIn(t: string, today: Clock): { name: string; date: string } | null {
  const y = +today.date.slice(0, 4)
  for (const [rx, name, f] of HOLIDAYS) if (rx.test(t)) { let d = f(y); if (d < today.date) d = f(y + 1); return { name, date: d } }
  return null
}
export function extractDate(t: string, today: Clock): string | null {
  const T = today.date
  const hd = holidayIn(t, today); if (hd) return hd.date
  const [ty, tm] = T.split('-').map(Number)
  if (/\bday after tomorrow\b/.test(t)) return addDays(T, 2)
  if (/\b(tomorrow|tmrw|tomorow)\b/.test(t)) return addDays(T, 1)
  if (/\b(today|tonight|this evening|this afternoon)\b/.test(t)) return T
  let m = t.match(new RegExp(`\\b${MON_RX}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!\\s*(?::|am|pm|people))`))
  const m2 = !m && t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON_RX}\\b`))
  let mo = -1, d = 0
  if (m) { mo = monIdx(m[1]); d = +m[2] } else if (m2) { mo = monIdx(m2[2]); d = +m2[1] }
  if (mo >= 0) {
    let y = ty
    if (!validYmd(y, mo + 1, d)) return null
    if (ymd(y, mo + 1, d) < T) y++
    return validYmd(y, mo + 1, d) ? ymd(y, mo + 1, d) : null
  }
  const num = t.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/)
  if (num) {
    let y = num[3] ? +num[3] : ty; if (y < 100) y += 2000
    const mm = +num[1], dd = +num[2]
    if (!validYmd(y, mm, dd)) return null
    if (!num[3] && ymd(y, mm, dd) < T) y++
    return ymd(y, mm, dd)
  }
  const wd = t.match(new RegExp(`\\b(?:(this|next|coming)\\s+)?(${Object.keys(WD).join('|')})\\b`))
  if (wd) {
    let n = (WD[wd[2]] - today.dow + 7) % 7
    if (wd[1] === 'next' && n === 0) n = 7
    return addDays(T, n)
  }
  const dom = t.match(/\bthe (\d{1,2})(?:st|nd|rd|th)\b/)
  if (dom) {
    const dd = +dom[1]; let y = ty, mm = tm
    if (dd < +T.slice(8)) { mm++; if (mm > 12) { mm = 1; y++ } }
    return validYmd(y, mm, dd) ? ymd(y, mm, dd) : null
  }
  const inDays = t.match(/\bin (\d{1,2}) days?\b/)
  if (inDays) return addDays(T, +inDays[1])
  if (/\bnext week\b/.test(t)) return addDays(T, 7)
  if (/\bthis weekend\b/.test(t)) return addDays(T, (6 - today.dow + 7) % 7)
  return null
}
export const weekdayName = (i: number) => DAY_NAMES[i]
export { dowOf }

// ---------- party ----------
export function extractParty(t: string, bare = false): number | null {
  if (/\b(just me|only me|myself|solo|table for one|party of one)\b/.test(t)) return 1
  if (/\b(me and|myself and) (my |a |an )?(wife|husband|friend|partner|girlfriend|boyfriend|date|buddy|mom|dad|girl|guy|spouse|fiance)/.test(t)) return 2
  if (/\b(a |the )?couple of (us|people)\b/.test(t)) return 2
  let m = t.match(/\b(?:party|group|table|reservation|booking|seats?|room|space|spot)s? (?:of|for) (\d{1,3})\b(?!\s*(?::|am|pm|o'?clock))/)
  if (m) return +m[1]
  m = t.match(/\b(\d{1,3})\s*(?:people|persons|guests|ppl|adults|of us|folks|diners|covers|friends|seats|heads|humans|in (?:my|our) (?:party|group))\b/)
  if (m) return +m[1]
  m = t.match(/\bfor (\d{1,3})\b(?!\s*(?::|am|pm|a\.m|p\.m|o'?clock|minutes|min|hours|days|nights?\b|dollars|bucks|\d))/)
  if (m) return +m[1]
  m = t.match(/\bwe(?:'ll| will)? (?:be|have) (\d{1,3})\b/) || t.match(/\bthere(?:'ll| will)? be (\d{1,3})\b/)
  if (m) return +m[1]
  if (bare) {
    m = t.match(/^(?:uh+|um+|it'?s|its|about|around|maybe|just|probably)?\s*(\d{1,3})(?:\s*(?:of us|people|please))?\s*[.!]?$/)
    if (m) return +m[1]
  }
  return null
}

// ---------- name ----------
const NOT_NAME = new Set(('yes no yeah yep yup nope nah sure ok okay hi hello hey please thanks thank um uh hmm sorry what huh nothing none tonight tomorrow today the and a an on up in at to of for about just my me i is am are be can you we do not dont ' +
  'take message hold wait second sec moment minute minutes asap soon actually make instead change manager talk speak leave answer correct right fine good great thats that it one two three four five six seven eight nine ten ' +
  'pm am oclock clock monday tuesday wednesday thursday friday saturday sunday weekend people person table reservation order takeout pickup pick later now noon midnight morning afternoon evening night again repeat say').split(' '))
const cap = (s: string) => s.replace(/(^|[\s'-])([a-z])/g, (_, p, c) => p + c.toUpperCase())
export function extractName(t: string, bare = false): string | null {
  let m = t.match(/\b(?:my name(?:'s| is)|name's|name is|this is|it's|its|i'm|i am|under|call me|put it under|reservation for|booking for|name:)\s+(?:the\s+)?([a-z][a-z'-]*(?:\s+[a-z][a-z'-]*)?)\b/)
  if (m) {
    const words = m[1].split(' ').filter(w => !NOT_NAME.has(w) && !/^(and|for|at|on|in|with|from|a|an|calling|just|looking|trying|wanting|hoping|going)$/.test(w))
    if (words.length) return cap(words.join(' '))
  }
  if (bare) {
    const w = t.replace(/[.,!?]/g, '').split(' ').filter(Boolean)
    const cleaned = w.filter(x => !NOT_NAME.has(x))
    if (cleaned.length >= 1 && cleaned.length <= 3 && w.length <= 4 && !/\d|\basap\b|\bminutes?\b|o'?\s?clock/.test(t)) return cap(cleaned.join(' '))
  }
  return null
}

// ---------- misc ----------
export const isYes = (t: string) => /^(yes|yeah|yea|yep|yup|ya|sure|correct|right|exactly|that's (right|correct|good|perfect|fine)|that works|works for me|perfect|sounds (good|great|perfect)|please do|go ahead|book it|do it|ok|okay|absolutely|definitely|of course|uh huh|mm hmm|confirm|affirmative|that is correct|please)\b/.test(t)
export const isNo = (t: string) => /^(no|nope|nah|negative|not really|not quite|incorrect|that's (wrong|not right|not correct)|no thanks|no thank you|wrong|don't)\b/.test(t)
export const isDone = (t: string) => /\b(that's (all|it|everything)|that is (all|it)|nothing else|i'?m good|we'?re good|all set|that'll do|that will be all|no more|that's about it|just that|just those)\b/.test(t) || /^(no|nope|nah)( thanks| thank you| that's all)?[.!]?$/.test(t)
export const isGoodbye = (t: string) => /\b(bye|goodbye|good night|have a (good|great|nice)|see you|talk (to you )?later|thanks,? bye|take care)\b/.test(t)
export const isThanks = (t: string) => /\b(thanks|thank you|thx|appreciate)\b/.test(t)
export const isAbort = (t: string) => /\b(never ?mind|forget it|forget that|cancel (that|this|it|the order|the call)|start over|scratch that|i'?ll call back|call (you )?back later)\b/.test(t)

export const SPECIAL_NOTES: [RegExp, string][] = [
  [/birthday|bday/, 'Birthday'], [/anniversary/, 'Anniversary'], [/high ?chair|booster/, 'Needs high chair'],
  [/wheelchair|accessible|handicap|mobility/, 'Wheelchair accessible seating'], [/patio|outside|outdoor/, 'Prefers patio'],
  [/\bbooth\b/, 'Prefers booth'], [/\bbar seat|at the bar\b/, 'Prefers bar seating'], [/quiet/, 'Wants a quiet table'],
  [/stroller/, 'Stroller'], [/\bdog\b|service animal/, 'Dog / service animal'], [/proposal|propos|engagement/, 'Proposal / engagement'],
  [/celebrat/, 'Celebration'], [/allerg|celiac|gluten/, 'ALLERGY mentioned'],
]
export function specialNotes(t: string): string[] { return SPECIAL_NOTES.filter(([r]) => r.test(t)).map(([, n]) => n) }
export const hasAllergy = (t: string) => /allerg|celiac|anaphyla|epipen/.test(t)

export const cap1 = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const money = (n: number) => `$${n.toFixed(2)}`
export const moneySpoken = (n: number) => { const d = Math.floor(n), c = Math.round((n - d) * 100); return c ? `${d} dollars and ${c} cents` : `${d} dollars` }
