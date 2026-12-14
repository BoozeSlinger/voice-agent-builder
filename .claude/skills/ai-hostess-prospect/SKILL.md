---
name: ai-hostess-prospect
description: Set up the AI host demo for a new bar/restaurant prospect. Use when the user gives a venue name, website, menu, or hours and wants a ready-to-demo agent config.
---

# New bar prospect

Goal: turn a prospect's info into `prospects/<slug>.json` that loads in the app (Export tab → Restore from file) and is ready to demo.

1. **Gather** from what the user provides (website, pasted menu, Google listing, photos): name, type, address, phone, timezone, weekly hours (note closes after midnight), holiday closures, menu with prices, happy hour, policies (dogs, kids, parking, ID, cover, live music, private events), walk-in policy. Ask once, briefly, for anything missing that matters (hours, menu). Never invent prices or policies.
2. **Write the knowledge base** one fact per line. Menu lines must look like `Item name - $15 (description)` so takeout can price them. Put policies as plain sentences.
3. **Build the config** following `HostConfig` in `src/engine/types.ts`. Defaults are in `defaultConfig()` in `src/engine/defaults.ts`. Set `seatingCapacity` to a conservative number of bookable seats (ask if unknown, default 24), `maxPartySize` 8, pick the voice persona that fits the venue vibe (`VOICES` in defaults.ts), and set `agentName` to match.
4. **Save** `{ "config": <HostConfig>, "data": { "reservations": [], "orders": [], "messages": [], "calls": [] } }` to `prospects/<slug>.json` (slug = lowercase-hyphenated venue name).
5. **Sanity check**: run `npm test`. Re-read the hours, address and every price against the source. List anything you assumed.
6. **Hand back**: file path, the assumptions list, 3 demo lines tailored to this venue (a menu item they're known for, their happy hour, a closing-time question), and a reminder to load it via Export → Restore from file, then run the demo calls.
7. Offer to chain into the `bar-sales-onepager` skill for the sales one-pager.
