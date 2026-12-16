// The five escalation steps from the project brief. Shared by the server
// (which runs them) and the app (which shows the plan before a trip starts).
//
// Timings are the brief's starting assumptions, to test with responders.
// They are not decisions.
//
// A trip (a hike or any outing):
//   1. Back-by time passes: grace period starts, nothing is sent.
//   2. After the grace time (1 hour unless the person changed it in
//      Settings): remind the person.
//   3. 15 minutes later: text the people they picked, if any said yes.
//   4. 30 minutes later: call the person (automated).
//   5. 30 minutes later: hand off to responders, but only if there is a
//      starting point. Without one, the contacts are told that search and
//      rescue can't be sent.
//
// A walk-home timer runs faster: reminder at 10 minutes, contacts at 13,
// call at 15, responders at 20.
//
// A plan that only reaches the server after its contact step should have
// run (it was waiting for signal) keeps its original back-by time. The
// contacts are texted as soon as it arrives and responders 30 minutes later.
//
// A practice trip runs the steps one minute apart. On Vercel the cron runs
// once a minute, so with the app closed a step can be up to a minute late.

export const STAGES = [
  { n: 1, key: 'overdue',
    title: 'Your back-by time passes',
    detail: 'Nothing is sent yet. This is your grace period.' },
  { n: 2, key: 'nudge',
    title: 'We remind you',
    detail: 'In the app, and by text if you gave your number.' },
  { n: 3, key: 'contact',
    title: 'We text the people you picked',
    detail: 'Only people who said yes to being your contact.' },
  { n: 4, key: 'call',
    title: 'We call you',
    detail: 'An automated call, if you gave your number.' },
  { n: 5, key: 'responders',
    title: 'We hand your plan to responders',
    detail: 'Only if you gave a starting point.' },
];

export const UNDO_MINUTES = 5;
export const MINUTE = 60 * 1000;
export const DEFAULT_GRACE = 60;
export const GRACE_CHOICES = [30, 60, 120];
export const LATE_SYNC_RESPONDER_MINUTES = 30;

// Minutes after the back-by time for steps 1 to 5.
export function offsets(trip) {
  if (trip.practice) return [0, 1, 2, 3, 4];
  if (trip.kind === 'walk') return [0, 10, 13, 15, 20];
  const g = GRACE_CHOICES.includes(trip.graceMinutes) ? trip.graceMinutes : DEFAULT_GRACE;
  return [0, g, g + 15, g + 45, g + 75];
}

// Minutes after the plan reached the server, for a plan saved late.
function lateOffsets(trip) {
  return trip.practice ? [0, 0, 0, 1, 2] : [0, 0, 0, 15, LATE_SYNC_RESPONDER_MINUTES];
}

export function stageDueAt(trip, stage) {
  const i = stage.n - 1;
  if (trip.lateSyncAt && i > 0) return trip.lateSyncAt + lateOffsets(trip)[i] * MINUTE;
  return trip.backBy + offsets(trip)[i] * MINUTE;
}

// True when a plan arriving at `syncedAt` has already missed its contact
// step, so the late-sync timings apply.
export function isLateSync(trip, syncedAt) {
  return syncedAt > trip.backBy + offsets(trip)[2] * MINUTE;
}
