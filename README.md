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

## Going live on Vercel + Twilio
The `api/` + `server/` folders are a ready Twilio webhook server that runs the same engine as the in-browser demo (no LLM key needed). Each call turn: Twilio transcribes speech -> `POST /api/voice` -> engine replies -> TwiML `<Say>` (Polly neural voice). Call state, bookings and orders live in Redis; guest/manager texts go out via Twilio SMS.

1. **Deploy:** import this repo at vercel.com/new (framework: Vite). Add **Upstash Redis** from the Vercel Marketplace (sets `KV_REST_API_URL` / `KV_REST_API_TOKEN`).
2. **Env vars** (see `.env.example`): `ADMIN_TOKEN` (any long random string, 12+ chars) and `TWILIO_AUTH_TOKEN` (Twilio console). Optional: `TWILIO_ACCOUNT_SID` + `TWILIO_SMS_FROM` for confirmation texts. Redeploy.
3. **Check:** open `https://<your-app>.vercel.app/api/health`. It should show `storage: redis`, `twilioSignatureCheck: true`.
4. **Publish a venue:** app -> Export tab -> "Go live" card. Paste your server URL + `ADMIN_TOKEN`, choose a venue id (e.g. `grapow`), enter your Twilio number, click **Publish this venue**. To demo Grapow: Export -> Restore from file -> `prospects/grapow.json`.
5. **Twilio console:** Phone Numbers -> your number -> Voice -> "A call comes in": Webhook, HTTP POST, `https://<your-app>.vercel.app/api/voice?t=<venue>`. Call status callback: `https://<your-app>.vercel.app/api/status`.
6. **Call the number.** Bookings and orders appear in the Inbox tab ("Load live data").

Notes
- Trial Twilio accounts only receive calls/texts for verified numbers and play a trial message first. US texting to guests needs A2P 10DLC registration.
- Local dev: `npm run dev` also serves `/api/*` (in-memory storage, unsigned requests allowed, admin token `dev-admin-token`).
- Unverified until you deploy: real-call audio quality, Polly voice names, and A2P delivery. Use `/api/health` and Twilio's debugger if a call fails.
- Prefer an LLM-driven voice platform (Vapi/Retell/ElevenLabs)? Export tab gives the prompt + 7 tool schemas; implement the tools against `src/engine/availability.ts`.

## New prospects
Use the `ai-hostess-prospect` skill (`.claude/skills/`): give it a venue name/site and it writes `prospects/<slug>.json`, which loads via Export -> Restore.
