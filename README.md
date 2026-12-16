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

Live at [duebackco.org](https://www.duebackco.org). A web app you can install on a phone. It runs every flow in the design, with all texts, calls and responder hand-offs simulated.

**Planning and the trip**

1. **First run.** "Are you under 18?", your name and number (checked with a 6-digit code), someone to tell first, and a practice of the silent-help buzz. No account: a random key stays on the phone.
2. **Plan a trip,** now or ahead. Only the back-by time is required. Starting point, contacts, route, car, clothing and group (size, first names, where you'll meet) are optional. "Who will check on you" shows each step with its clock time and the likely responder.
3. **On the trip:** time left, "I'm safe", add time, edit the plan, cancel ("I didn't go"), and send your plan to a contact from your own phone.
4. **Silent help.** Hold 2 seconds (mouse, touch, Space or Enter) to hand your plan to responders with no sound and no call. "Can't hold? Tap instead" opens a visible confirm. Contacts aren't texted.
5. **Walk home.** A 15, 30, 45 or custom-minute timer with its own shorter steps, and **discreet mode**: the screen is a plain timer with no Due Back name, holding the digits sends silent help, and texts to you just say "Timer".
6. **Groups.** One check-in covers everyone. "We're all safe" asks if everyone is back; "Someone's missing" offers 911 and sending the group's plan now.
7. **End it with "I'm safe".** Steps stop, anyone already texted is told, "Reopen trip" stays for 5 minutes, then the plan is deleted. You can save the trip to reuse its details.
8. **If you're late,** the server-side clock runs the five steps even if the phone is off: grace period, reminder, text to contacts who said yes, automated call, hand-off to responders. With no starting point, responders are never alerted.

**Contacts and teens**

- Due Back never texts a contact first. You send the invite from your phone; the contact texts the pairing word back to say yes. Invites end after 7 days. STOP, START and NO work at any time. Removing a contact is silent.
- Under 18: a plain-English promise and the full confidentiality rules, then a trusted adult or a trusted friend who isn't on the trip. Friends see your chosen nickname and code word, never your number, and can only reply 1 or 2. A friend's answer goes in the responder packet and never pauses the steps. Reply OK2 to any text to get help without anyone knowing.

**No signal**

- A plan that can't save stays on the phone as "Not started", retries every 15 seconds, and offers the plan as a text (under 160 characters, no link).
- Saved ahead, the server starts the clock at your start time and asks "Did you go?" if you never check in.
- If the plan only saves after its back-by time, the original time stands: contacts are texted at once and responders get it 30 minutes later.
- Settings has a practice switch, "Pretend this phone has no signal", to try these.

**Settings:** contacts, saved trips, grace time (30 minutes, 1 hour or 2 hours), text check-in, your number, privacy, and **delete my data** (blocked with an explanation while responders have an open case).

**Other ways in:** the **sticker text path** (A trailhead, B bus stop web form, C discreet) for people without the app, and the **responder console** (sign in, open alerts, trip packet with updates and contact attempts, accept, transfer to another county, close the case, which deletes the plan).

A **practice trip** runs the steps 1 minute apart so you can watch them all.

### What's simulated

Nothing real is sent. Every text and call is written to a message log, shown on the **Simulated texts** screen with its character count, where you can reply as yourself or as a contact (SAFE, TIME, HELP then SEND, OK2, STOP, REOPEN, 1, 2). Due Back's number, 720-555-0199, is a placeholder. The responder console only shows trips made on that phone, under a banner saying nobody at search and rescue or 911 was contacted. The only real actions are "Call 911" and the 988 crisis line on Get help, which open the phone's dialer.

### Run it locally

Needs Node.js 22.13 or later.

```sh
npm install
npm start          # http://localhost:3000
npm test           # escalation, every flow, deletion and text-length tests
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

- **Node.js with no framework.** The server is plain Node across `server/` and `api/`, and its only package is `pg`, the standard Postgres driver.
- **Postgres** (Neon on Vercel, PGlite locally). Each trip is locked while a step runs, so the cron and a phone tapping "I'm safe" at the same moment can't both act on it.
- **Plain HTML, CSS and JavaScript, no build step.** The app is a progressive web app: it installs to the home screen and opens with no signal. Any designer can read and edit it.
- **The server-side clock** is a Vercel cron that runs every minute (a 5-second loop when run locally). It runs every due step for every active trip. Each step runs once, because the trip records how far it got. Any request from the app also runs its own trip's due steps, so practice trips stay on time while the app is open.
- **State-Complete tokens** come straight from `design/tokens.json`, in the touch size mode, with Light and Dark following the phone's setting. Inter isn't bundled yet, so the app uses the system font.

### Left out on purpose

Location, push notifications, accounts, real texts and real calls. Phone numbers are US 10-digit only.

### Known gaps

- If the clock misses several steps (an outage, for example), it runs all of them at once when it comes back, instead of spacing them out.
- With the app closed, a practice step can run up to a minute late, because the cron runs once a minute.
- Reopening a trip after the contact was told "safe" lets later steps run again with no new explanation to the contact.
- Trailhead counties in `server/trailheads.js` are a sample list to verify.
- Discreet mode makes no screen-reader announcement when silent help is sent, so nobody nearby hears it. Only the vibration confirms it, and iPhone Safari doesn't support vibration. This needs testing with screen-reader users.
- Under-13s aren't handled differently (a known COPPA gap, accepted for now).

## What's in this repo

| Path | What |
| --- | --- |
| `server/` | API, clock, text templates, Postgres storage |
| `api/` | Vercel functions: the API and the once-a-minute cron |
| `public/` | The phone app (`app.js` routes, screens in `public/js/`), service worker and icons |
| `public/shared/stages.js` | The five escalation steps and their timings, used by both sides |
| `design/tokens.json` | State-Complete design tokens |
| `test/` | Tests for escalation, locking, undo, deletion and text length |
