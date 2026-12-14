import type { ButtonHTMLAttributes, ReactNode } from 'react'

export const inputCls = 'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-stone-400 focus:border-amber-600 focus:outline-none disabled:bg-stone-100'
export function Card({ title, hint, children, right, className = '' }: { title?: string; hint?: ReactNode; children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-stone-200 bg-white p-5 shadow-sm ${className}`}>
      {(title || right) && <header className="mb-3 flex items-start justify-between gap-3"><div>{title && <h2 className="text-base font-semibold">{title}</h2>}{hint && <p className="mt-0.5 text-sm text-stone-500">{hint}</p>}</div>{right}</header>}
      {children}
    </section>
  )
}
export function Field({ label, id, hint, children }: { label: string; id: string; hint?: string; children: ReactNode }) {
  return <div><label htmlFor={id} className="mb-1 block text-sm font-medium text-stone-700">{label}</label>{children}{hint && <p className="mt-1 text-xs text-stone-500">{hint}</p>}</div>
}
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'primary' | 'ghost' | 'danger' | 'dark'; small?: boolean }
export function Btn({ tone = 'ghost', small, className = '', ...p }: BtnProps) {
  const tones = { primary: 'bg-amber-600 text-white hover:bg-amber-700', dark: 'bg-stone-900 text-white hover:bg-stone-700', ghost: 'border border-stone-300 bg-white text-stone-700 hover:bg-stone-50', danger: 'border border-red-200 bg-white text-red-700 hover:bg-red-50' }
  return <button type="button" {...p} className={`rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${small ? 'px-2.5 py-1 text-xs' : 'px-4 py-2 text-sm'} ${tones[tone]} ${className}`} />
}
export const Pill = ({ children, tone = 'stone' }: { children: ReactNode; tone?: 'stone' | 'green' | 'amber' | 'red' | 'blue' }) => {
  const t = { stone: 'bg-stone-100 text-stone-700', green: 'bg-emerald-100 text-emerald-800', amber: 'bg-amber-100 text-amber-800', red: 'bg-red-100 text-red-800', blue: 'bg-sky-100 text-sky-800' }[tone]
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>
}
export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) => (
  <div className="rounded-xl border border-stone-200 bg-white p-4"><div className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</div><div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>{sub && <div className="text-xs text-stone-500">{sub}</div>}</div>
)
export const fmtMoney = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n % 1 ? 2 : 0 })
export const download = (name: string, text: string, type = 'application/json') => {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch {
    const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select()
    try { return document.execCommand('copy') } catch { return false } finally { t.remove() }
  }
}
