// The five escalation steps from the project brief. Shared by the server
// (which runs them) and the app (which shows the plan before a trip starts).
//
// Timings are the brief's starting assumptions for a day hike, to test with
// responders. They are not decisions.
//   1. Back-by time passes: grace period starts, nothing is sent.
//   2. After about an hour: nudge the person by text.
//   3. 15 minutes later: tell their contact, if they have one.
//   4. 30 minutes later: call the person (automated).
//   5. 30 minutes later (an hour after the contact): hand off to responders,
//      but only if there is a starting point. Without one, the contact is
//      told that search and rescue can't be sent.
//
// A practice trip runs the same steps one minute apart. On Vercel the cron
// runs once a minute, so with the app closed a step can be up to a minute
// late. With the app open, each request runs due steps itself.

export const STAGES = [
  { n: 1, key: 'overdue', minutes: 0, practiceMinutes: 0,
    title: 'Your back-by time passes',
    detail: 'Nothing is sent yet. This is your grace period.' },
  { n: 2, key: 'nudge', minutes: 60, practiceMinutes: 1,
    title: 'We remind you',
    detail: 'In the app, and by text if you gave your number.' },
  { n: 3, key: 'contact', minutes: 75, practiceMinutes: 2,
    title: 'We text your contact',
    detail: 'Only if you added one.' },
  { n: 4, key: 'call', minutes: 105, practiceMinutes: 3,
    title: 'We call you',
    detail: 'An automated call, if you gave your number.' },
  { n: 5, key: 'responders', minutes: 135, practiceMinutes: 4,
    title: 'We hand your plan to responders',
    detail: 'Only if you gave a starting point.' },
];

export const UNDO_MINUTES = 5;
// A plan that is never checked in is deleted this many days after its
// back-by time, so phone numbers aren't kept forever. The Privacy Policy
// (public/privacy.html) states this number; change both together.
export const KEEP_UNCHECKED_DAYS = 7;
export const MINUTE = 60 * 1000;

export function stageDueAt(trip, stage) {
  const minutes = trip.practice ? stage.practiceMinutes : stage.minutes;
  return trip.backBy + minutes * MINUTE;
}
