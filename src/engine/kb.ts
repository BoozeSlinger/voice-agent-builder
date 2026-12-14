import { money, wordsToNumbers } from './parse.js'

const STOP = new Set('a an the is are do does you your we our i me my can could would will to of for in on at it its this that there any have has be and or but with about what whats how when where who which please tell if get got want like know let no yes not thanks thank much many long'.split(' '))
const SYN: Record<string, string[]> = {
  vegetarian: ['vegan', 'veggie', 'plant', 'meatless'], vegan: ['vegetarian', 'veggie', 'plant'], veggie: ['vegetarian', 'vegan'],
  gluten: ['celiac', 'gf', 'wheat'], kid: ['child', 'children', 'family', 'highchair', 'toddler', 'baby'], child: ['kid', 'family'],
  dog: ['pet', 'puppy', 'animal'], pet: ['dog'], park: ['parking', 'valet', 'lot', 'garage'], parking: ['park', 'valet', 'lot', 'garage'],
  wifi: ['internet', 'wi-fi'], music: ['band', 'dj', 'live', 'karaoke', 'trivia', 'entertainment'], band: ['music', 'live'],
  happy: ['special', 'deal', 'discount'], deal: ['special', 'happy'], special: ['deal', 'happy', 'discount'],
  drink: ['cocktail', 'beer', 'wine', 'draft', 'drafts', 'liquor', 'tap'], beer: ['draft', 'drafts', 'tap', 'brew'], cocktail: ['drink', 'margarita'],
  cost: ['price', 'cover', 'fee', 'charge', '$'], price: ['cost', '$'], cover: ['charge', 'fee'], dress: ['attire', 'code', 'shorts'],
  patio: ['outdoor', 'outside', 'deck'], outdoor: ['patio', 'outside'], bring: ['byob', 'corkage', 'outside'], tv: ['game', 'sports', 'screen', 'football'],
  game: ['tv', 'sports', 'football', 'basketball'], payment: ['card', 'cash', 'credit', 'amex', 'venmo'], card: ['credit', 'cash', 'payment'], cash: ['card', 'atm'],
  age: ['21', '18', 'id', 'minor'], id: ['21', '18', 'age'], private: ['event', 'party', 'buyout', 'rent'], event: ['private', 'party', 'catering'],
  catering: ['event', 'party', 'large'], delivery: ['doordash', 'ubereats', 'grubhub'], brunch: ['breakfast', 'weekend'], large: ['big', 'group'],
}
const stem = (w: string) => w.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '').replace(/(ing|ed)$/, m => (w.length > 5 ? '' : m))
const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9$\s-]/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w)).map(stem)

export const chunks = (kb: string) => kb.split(/\n+/).map(l => l.replace(/^[\s\-*•·\d.)]+/, '').trim()).filter(l => l.length > 3)

/** Speech-friendly rewrite of a knowledge-base line. */
export function speakable(s: string): string {
  return s
    .replace(/[*_#`>]/g, '')
    .replace(/\$(\d+)\.(\d{2})/g, (_, d, c) => (c === '00' ? `${d} dollars` : `${d} dollars ${+c} cents`))
    .replace(/\$(\d+)/g, '$1 dollars')
    .replace(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*[-–—]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm))/gi, (_, a, b) => `${a.trim()} to ${b.trim()}`.replace(/\b(am|pm)\b/gi, x => x.toUpperCase()))
    .replace(/\b(\d{1,2})(am|pm)\b/gi, (_, n, x) => `${n} ${x.toUpperCase()}`)
    .replace(/&/g, 'and').replace(/\s*[|]\s*/g, ', ').replace(/\s+/g, ' ').trim()
}

export interface KbHit { text: string; score: number }
export function searchKb(kb: string, query: string): KbHit | null {
  const q = tokens(query)
  if (!q.length) return null
  const expand = new Set<string>(); const direct = new Set<string>()
  for (const w of q) { direct.add(w); expand.add(w); for (const s of SYN[w] ?? SYN[w + 's'] ?? []) expand.add(stem(s)) }
  const scored = chunks(kb).map(text => {
    const ct = new Set(tokens(text)); const raw = text.toLowerCase()
    let score = 0
    for (const w of direct) if (ct.has(w) || (/[$\d]/.test(w) && raw.includes(w))) score += 2
    for (const w of expand) if (!direct.has(w) && (ct.has(w) || (/[$\d]/.test(w) && raw.includes(w)))) score += 1
    return { text, score: score / Math.sqrt(Math.max(ct.size, 6)) }
  }).filter(h => h.score >= 0.6).sort((a, b) => b.score - a.score)
  return scored[0] ?? null
}

export function answerFromKb(kb: string, query: string): string | null {
  const hit = searchKb(kb, query)
  if (!hit) return null
  const second = chunks(kb).map(text => ({ text, ...(searchKb(text, query) ?? { score: 0 }) })).filter(h => h.text !== hit.text && h.score >= hit.score * 0.9 && h.score > 0)[0]
  const out = speakable(second ? `${hit.text}. ${second.text}` : hit.text).replace(/\.\.+/g, '.')
  return /[.!?]$/.test(out) ? out : out + '.'
}

// ---------- menu ----------
export interface MenuItem { name: string; price: number; desc: string; stems: string[] }
const NOT_ITEM = /happy hour|special|every|daily|discount|off\b|cover|fee|per |minimum|after|before|until|policy|corkage|\bfrom\b|\d\s*(am|pm)/i
export function parseMenu(kb: string): MenuItem[] {
  const items: MenuItem[] = []
  for (const line of chunks(kb)) {
    const m = line.match(/^(.+?)\s*(?:[-–—:|]|\.{2,})?\s*\$\s*(\d+(?:\.\d{1,2})?)\b\s*[-–—:]?\s*(.*)$/)
    if (!m) continue
    const name = m[1].replace(/[-–—:|.\s]+$/, '').trim()
    if (!name || name.split(' ').length > 6 || NOT_ITEM.test(name)) continue
    items.push({ name, price: parseFloat(m[2]), desc: m[3].replace(/^[(\[]|[)\]]$/g, '').trim(), stems: tokens(name) })
  }
  return items
}

export interface OrderMatch { item: MenuItem; qty: number }
export interface ItemParse { matched: OrderMatch[]; ambiguous: { qty: number; head: string; options: MenuItem[] }[]; mods: string[] }

const QTY: Record<string, number> = { a: 1, an: 1, one: 1, single: 1, another: 1, couple: 2, pair: 2, dozen: 12 }
const MOD_RX = /\b(no|without|extra|add|hold the|sub(?:stitute)?|on the side|well done|medium rare|medium|rare|gluten[- ]free|spicy|mild)\b[a-z ,'-]{0,28}?(?=$|[.,;!?]| and | with | plus )/g
export function matchItems(rawText: string, menu: MenuItem[]): ItemParse {
  const lower = wordsToNumbers(rawText.toLowerCase())
  const mods: string[] = []
  const text = lower.replace(MOD_RX, m => { const mod = m.trim().replace(/\s+(please|thanks)$/, ''); if (mod.split(' ').length <= 6) mods.push(mod); return ' ' })
  const words = text.toLowerCase().replace(/[^a-z0-9$\s'-]/g, ' ').split(/\s+/).filter(Boolean)
  const stems = words.map(stem)
  const used = new Array(words.length).fill(false)
  const out: ItemParse = { matched: [], ambiguous: [], mods: [] }
  const qtyBefore = (i: number) => {
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      const w = words[k]
      if (/^\d{1,2}$/.test(w)) return +w
      if (w in QTY) return QTY[w]
      if (['of', 'and', 'with', 'no', 'without', 'extra'].includes(w)) break
    }
    return 1
  }
  const byLen = [...menu].sort((a, b) => b.stems.length - a.stems.length)
  const FILLER = new Set(['with', 'of', 'the', 'a', 'an', 'in', 'on'])
  // Matches the item's words in order starting at i, tolerating filler words between them ("pad thai WITH chicken").
  const matchAt = (item: MenuItem, i: number): number[] | null => {
    const idx: number[] = []; let j = i
    for (const st of item.stems) {
      while (j < stems.length && idx.length && FILLER.has(words[j])) j++
      if (j >= stems.length || used[j] || stems[j] !== st) return null
      idx.push(j); j++
    }
    return idx
  }
  for (const item of byLen) {
    if (!item.stems.length) continue
    for (let i = 0; i < stems.length; i++) {
      const idx = matchAt(item, i)
      if (idx) { out.matched.push({ item, qty: qtyBefore(i) }); for (let k = i; k <= idx[idx.length - 1]; k++) used[k] = true; break }
    }
  }
  // Partial matches: caller said only part of a dish name ("tacos", "pad see aew", "cheeseburger").
  // Score each item by how many of its words appear in the leftover words; best score wins, ties become a question.
  const taken = new Set(out.matched.map(x => x.item))
  for (let round = 0; round < 4; round++) {
    const left = stems.map((st, i) => (!used[i] && !FILLER.has(words[i]) && st.length >= 3 ? st : null))
    let best = 0; let group: MenuItem[] = []
    for (const item of menu) {
      if (taken.has(item)) continue
      const n = new Set(item.stems.filter(st => left.includes(st))).size
      if (n > best) { best = n; group = [item] } else if (n === best && n > 0) group.push(item)
    }
    if (!best) break
    const overlap = new Set(group[0].stems.filter(st => left.includes(st)))
    let firstIdx = -1
    for (let i = 0; i < stems.length; i++) if (left[i] && overlap.has(left[i]!)) { if (firstIdx < 0) firstIdx = i; used[i] = true }
    const qty = qtyBefore(firstIdx)
    if (group.length === 1) { out.matched.push({ item: group[0], qty }); taken.add(group[0]) }
    else { out.ambiguous.push({ qty, head: [...overlap].join(' '), options: group }); break }
  }
  out.mods = mods
  return out
}

export const itemLine = (name: string, qty: number) => (qty > 1 ? `${qty} orders of ${name}` : name)
export const menuPreview = (menu: MenuItem[], n = 4) => menu.slice(0, n).map(m => `${m.name}`).join(', ')
export { money }
