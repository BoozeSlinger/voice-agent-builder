# Last Call · AI Host Builder

Build, test and pitch an AI hostess for bars and restaurants: answers every call, books tables against real capacity, takes pickup orders, answers menu/hours questions, and hands off to a manager when it should.

**Stack:** Vite · React 19 · TypeScript · Tailwind v4 · Vitest. No backend, no API keys.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # engine unit + fuzz tests
npm run build
npm run e2e        # needs `npx vite preview --port 4173` running; uses Playwright
```

## How it works
- `src/engine/` is a pure-TypeScript **mock brain** (no network). It parses natural speech (dates, times, party size, phone, names), checks availability, books, cancels/changes, takes takeout orders from the menu in the knowledge base, answers FAQs, takes messages and transfers calls. Tests live next to it.
- `src/engine/prompt.ts` generates the **production system prompt and tool schemas** for a real voice platform (Vapi, Retell, ElevenLabs, Twilio). The Export tab downloads it.
- The Test call tab supports typing, browser speech-to-text, and spoken replies (browser TTS). Everything saves to `localStorage`.

## Going live
Swap the mock brain for an LLM using the exported prompt, and implement the 7 tools (`check_availability`, `book_table`, ...) as webhooks that reuse `src/engine/availability.ts`.
