# Due Back

A trip check-in app concept for Colorado. You say when you'll be back. If you don't check in by then, Due Back escalates in stages, first to someone you trust and then, if needed, to the responder most likely to help.

This is a UX/HCI design project. A working proof of concept of the core hiker loop is in this repo: see [Proof of concept](#proof-of-concept).

**Try it live: [duebackco.org](https://www.duebackco.org).** It is a working web app, but every text, call and responder hand-off is simulated. Nothing real is sent.

## Who it's for

The brief designs around four personas:

- **Solo visitor hiker**: someone new to Colorado's backcountry, out alone.
- **Person heading home at night**: walking or riding home in town after dark.
- **Teen**: with a trusted adult named first, and clear limits on what stays confidential.
- **SAR coordinator**: the responder who receives an overdue alert and needs to act on it.

## How it works

- Only a return time is required. Adding an area or sharing location lets Due Back name a more specific responder. Each optional field says what you gain by filling it in.
- Before you leave, a "Who will check on you" screen shows the likely responder, inferred from place and trip length only.
- There's also a text check-in path (keywords SAFE, TIME, HELP, STOP) for people who reach Due Back from a sticker at a trailhead or bus stop.

## Project materials

| What | Link |
| --- | --- |
| Live proof of concept (texts, calls and responder hand-off are simulated) | [duebackco.org](https://www.duebackco.org) |
| Project brief | [Claude artifact](https://claude.ai/artifact/5F6PszRnQd6avA84dF2sFT) |
| Design file (flows, wireframes, components, touchpoints) | [Figma](https://www.figma.com/design/wXEn0xprE5AeVIGjOo5woY) |
| Personas board | [FigJam](https://www.figma.com/board/n7kpG7TRwavx8gVo1f2WZP) |
| Text check-in script | [Claude artifact](https://claude.ai/artifact/8MuZJ9oWu9yQ9nFMvSNLDr) |
| Partner adoption plan: state agencies that could put Due Back to use, with COTREX as lead partner | [Claude artifact](https://claude.ai/artifact/8CFoUpAhujbcsFUdD23GZ4) |

The links may need you to be signed in with access.

**Design system:** the Figma file is built on the State-Complete Components Kit, used as a team library.

## Status

Research and design phase, with a working proof of concept of the hiker loop.

- The hiker flow is drafted at mid-fidelity. The responder, walk-home and teen flows are still to come.
- The text check-in will be tested Wizard of Oz style, with no real phone number yet.

Open questions:

- Facts to verify before relying on them: how Colorado search and rescue works, the CORSAR card, Denver's STAR program, Safe2Tell, legal rules for minors, and text-to-911 coverage across Colorado counties.
- Name: the product is now called Due Back (renamed on 15 December 2026). The earlier name, "Back By", clashed with "Back by Dark: Hunting Safety" on Google Play. A name screening found no trademark conflict for "Due Back" in classes 009 or 042 and no app with that name in either store. A full clearance search is still needed before launch, and dueback.com is taken.

## Proof of concept

Live at [duebackco.org](https://www.duebackco.org). A web app you can install on a phone. It proves the core hiker loop end to end:

1. **Plan a trip.** Back-by time (the only required field), starting point, a contact, and your own name and number.
2. **Check the plan.** "Who will check on you" shows each escalation step with its clock time and the likely responder.
3. **Start the trip** and watch it run: time left, "I'm safe", "Add 30 minutes" and "Add 1 hour".
4. **End it with "I'm safe".** Escalation stops, anyone already texted is told, and a "Reopen trip" button stays for 5 minutes. Reopening alerts nobody. After 5 minutes the plan and its messages are deleted.
5. **If you're late,** the server-side clock runs the five steps from the brief, even if the phone is off: grace period, reminder, text to contact, automated call, hand-off to responders. With no starting point, responders are never alerted and the contact is told why.

A **practice trip** runs the steps 1 minute apart so you can watch the whole thing.

### What's simulated

Nothing real is sent. Every text and call is written to the trip's message log, shown on the **Simulated texts** screen with its character count. You can reply SAFE or REOPEN as the hiker, or 1 as the contact. The **Simulated responder screen** shows the trip packet a county team would get, under a banner saying nobody at search and rescue or 911 was contacted. The only real action is "Call 911" on the Get help screen, which opens the phone's dialer.

### Run it locally

Needs Node.js 22.13 or later.

```sh
npm install
npm start          # http://localhost:3000
npm test           # escalation, locking, undo, deletion and text-length tests
npm run contrast   # WCAG AA check of every color pair, Light and Dark
npm run tokens     # rebuild public/tokens.css from design/tokens.json
```

Locally the database is PGlite, Postgres compiled to WebAssembly and saved in `.data/`, so there is nothing else to install. Set `DATABASE_URL` to use a real Postgres instead. Set `TEST_DATABASE_URL` to run the tests against one.

### Host it on Vercel

- `api/handler.js` serves every `/api/*` route. `vercel.json` rewrites to it.
- `api/cron.js` is the server-side clock. A Vercel cron calls it every minute, which needs the Pro plan. It only answers requests that carry `CRON_SECRET`.
- `public/` is served as static files.

Set up once:

1. Import this repo as a Vercel project. No build step or framework is needed.
2. Add a Postgres database from the Vercel Marketplace (Neon has a free plan) and connect it to the project. That sets `DATABASE_URL`. If you gave the store a prefix, a name such as `DUE_BACK_DB_DATABASE_URL` works too. Tables are created on first use.
3. Add an environment variable `CRON_SECRET` with at least 16 random characters.
4. Deploy, open the URL on your phone and add it to the home screen.

### Stack, and why

- **Node.js with no framework.** The server is about 700 lines across `server/` and `api/`, and its only package is `pg`, the standard Postgres driver.
- **Postgres** (Neon on Vercel, PGlite locally). Each trip is locked while a step runs, so the cron and a phone tapping "I'm safe" at the same moment can't both act on it.
- **Plain HTML, CSS and JavaScript, no build step.** The app is a progressive web app: it installs to the home screen and opens with no signal. Any designer can read and edit it.
- **The server-side clock** is a Vercel cron that runs every minute (a 5-second loop when run locally). It runs every due step for every active trip. Each step runs once, because the trip records how far it got. Any request from the app also runs its own trip's due steps, so practice trips stay on time while the app is open.
- **State-Complete tokens** come straight from `design/tokens.json`, in the touch size mode, with Light and Dark following the phone's setting. Inter isn't bundled yet, so the app uses the system font.

### Left out on purpose

Teen setup, trusted friends, groups, the full responder console, walk-home timings, the offline "plan ahead" and late-sync rules, location, push notifications, accounts, real texts and real calls. Phone numbers are US 10-digit only. Contacts are not asked to opt in yet: that's needed before any real text is sent.

### Known gaps

- If the clock misses several steps (an outage, for example), it runs all of them at once when it comes back, instead of spacing them out.
- With the app closed, a practice step can run up to a minute late, because the cron runs once a minute.
- Reopening a trip after the contact was told "safe" lets later steps run again with no new explanation to the contact.
- Trailhead counties in `server/trailheads.js` are a sample list to verify.

## What's in this repo

| Path | What |
| --- | --- |
| `server/` | API, clock, text templates, Postgres storage |
| `api/` | Vercel functions: the API and the once-a-minute cron |
| `public/` | The phone app, service worker and icons |
| `public/shared/stages.js` | The five escalation steps and their timings, used by both sides |
| `design/tokens.json` | State-Complete design tokens |
| `test/` | Tests for escalation, locking, undo, deletion and text length |
