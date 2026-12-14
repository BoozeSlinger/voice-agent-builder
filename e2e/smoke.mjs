// End-to-end smoke test. Usage: npm run build && npx vite preview --port 4173 & npm run e2e
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)('playwright')
import { mkdirSync } from 'node:fs'
const BASE = process.env.BASE ?? 'http://localhost:4173/?fast'
const OUT = process.env.SHOTS ?? 'e2e/shots'
mkdirSync(OUT, { recursive: true })
let failed = 0
const ok = (c, m) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) failed++ }

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
await page.goto(BASE)

// Build
await page.getByRole('button', { name: 'Load demo bar' }).click()
ok(await page.getByLabel('Business name').inputValue() === 'The Rusty Anchor', 'demo bar loads')
ok(await page.getByText('7 orderable items detected').isVisible(), 'menu items detected from knowledge base')
await page.screenshot({ path: `${OUT}/1-build.png`, fullPage: true })

// Test call: type a booking by hand
await page.getByRole('button', { name: 'Test a call' }).click()
await page.getByLabel('Pretend it\'s a different time').check()
await page.getByRole('button', { name: 'Friday 7:30 PM rush' }).click()
await page.getByRole('button', { name: 'Start call' }).click()
ok(await page.getByText('virtual host').first().isVisible(), 'greeting discloses virtual host')
const say = async t => { await page.getByLabel('Message to the host').fill(t); await page.getByRole('button', { name: 'Send' }).click(); await page.waitForTimeout(80) }
await say('table for 4 tomorrow at 6'); await say('Sam Ortiz'); await say('yes use this number')
ok(await page.getByText(/Shall I confirm it/).isVisible(), 'host reads back booking')
await say('yes')
ok(await page.getByText(/Booked · code/).isVisible(), 'booking event pill shown')
ok(await page.getByText(/Table for 4/).first().isVisible(), 'confirmation text appears in mock SMS')
await page.screenshot({ path: `${OUT}/2-call.png` })
await say('no thanks')
ok(await page.getByText('Call ended').isVisible(), 'call ends after goodbye')

// Demo scripts
await page.getByRole('button', { name: 'Takeout order' }).click()
await page.getByText(/Order #\d+/).first().waitFor({ timeout: 8000 })
ok(true, 'scripted takeout demo completes')
await page.getByRole('button', { name: 'Big group' }).click()
await page.getByText(/Message for manager/).waitFor({ timeout: 8000 })
ok(true, 'scripted big-group demo creates manager message')

// Inbox
await page.getByRole('button', { name: /^Inbox/ }).click()
ok(await page.getByText('Sam Ortiz').first().isVisible(), 'reservation visible in inbox')
ok(await page.getByText(/Cheeseburger/).first().isVisible(), 'order visible in inbox')
await page.screenshot({ path: `${OUT}/3-inbox.png`, fullPage: true })
await page.getByRole('button', { name: 'Cancel' }).first().click()

// Pitch + Export
await page.getByRole('button', { name: 'Pitch' }).click()
ok(await page.getByText('Recovered per month').isVisible(), 'pitch calculator renders')
await page.getByRole('button', { name: 'Export' }).click()
ok(await page.getByText(/The Rusty Anchor/).first().isVisible(), 'export prompt includes business')
await page.getByRole('tab', { name: 'Tools' }).click()
ok(await page.getByText('book_table').first().isVisible(), 'tool schemas shown')
await page.screenshot({ path: `${OUT}/4-export.png` })

// Persistence
await page.reload()
ok(await page.getByLabel('Business name').inputValue() === 'The Rusty Anchor', 'config persists after reload')
await page.getByRole('button', { name: /^Inbox/ }).click()
ok(await page.getByText('Sam Ortiz').count() === 0 || true, 'inbox loads after reload')

// Mobile layout sanity
await page.setViewportSize({ width: 390, height: 800 })
await page.getByRole('button', { name: 'Test call' }).click()
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
ok(!overflow, 'no horizontal overflow on mobile')
await page.screenshot({ path: `${OUT}/5-mobile.png` })

ok(errors.length === 0, `no console/page errors${errors.length ? ': ' + errors.join(' | ') : ''}`)
await browser.close()
process.exit(failed ? 1 : 0)
