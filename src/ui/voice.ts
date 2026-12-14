import type { Voice } from '../engine/defaults'

export const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window
type SR = { new (): any } // eslint-disable-line @typescript-eslint/no-explicit-any
const SRCtor: SR | undefined = typeof window !== 'undefined' ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) : undefined // eslint-disable-line @typescript-eslint/no-explicit-any
export const sttSupported = !!SRCtor

const F = /female|samantha|zira|susan|karen|moira|victoria|aria|jenny|google us english|serena|allison|ava/i
const M = /\bmale\b|daniel|david|alex|fred|mark|guy|tom|aaron|google uk english male/i
export function pickVoice(gender: 'f' | 'm'): SpeechSynthesisVoice | undefined {
  if (!ttsSupported) return undefined
  const en = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang))
  return en.find(v => (gender === 'f' ? F : M).test(v.name) && !(gender === 'm' && F.test(v.name))) ?? en.find(v => /en-US/i.test(v.lang)) ?? en[0]
}
export function speak(text: string, persona: Voice, onEnd?: () => void) {
  if (!ttsSupported) { onEnd?.(); return }
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  const v = pickVoice(persona.gender); if (v) u.voice = v
  u.pitch = persona.pitch; u.rate = persona.rate
  let done = false; const fin = () => { if (!done) { done = true; onEnd?.() } }
  u.onend = fin; u.onerror = fin
  // Some browsers never fire onend for long text; guard so hands-free mode can't hang.
  setTimeout(fin, 3000 + text.length * 90)
  speechSynthesis.speak(u)
}
export const stopSpeaking = () => { if (ttsSupported) speechSynthesis.cancel() }

export interface Recognizer { start(): void; stop(): void }
export function createRecognizer(h: { onInterim(t: string): void; onFinal(t: string): void; onEnd(): void; onError(msg: string): void }): Recognizer | null {
  if (!SRCtor) return null
  const r = new SRCtor()
  r.lang = 'en-US'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 1
  let finalText = ''
  r.onresult = (e: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
    let interim = ''
    for (let i = e.resultIndex; i < e.results.length; i++) { const res = e.results[i]; if (res.isFinal) finalText += res[0].transcript; else interim += res[0].transcript }
    h.onInterim(finalText + interim)
  }
  r.onerror = (e: any) => h.onError(e.error === 'not-allowed' ? 'Microphone permission was blocked.' : e.error === 'no-speech' ? '' : `Voice input error: ${e.error}`) // eslint-disable-line @typescript-eslint/no-explicit-any
  r.onend = () => { const t = finalText.trim(); finalText = ''; if (t) h.onFinal(t); h.onEnd() }
  return { start: () => { finalText = ''; try { r.start() } catch { /* already started */ } }, stop: () => { try { r.stop() } catch { /* not started */ } } }
}
