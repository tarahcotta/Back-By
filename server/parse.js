// Reading what people type in a text: times, places and phone numbers.
// The rule from the text check-in script: guess when only one reading
// makes sense, ask when it doesn't, and never blame the person.
import { TIME_ZONE } from './time.js';
import { TRAILHEADS } from './trailheads.js';

const MINUTE = 60 * 1000;

export function phoneDigits(value) {
  const d = String(value || '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 11 && d.startsWith('1')) return d.slice(1);
  return d.length === 10 ? d : false;
}

// The parts of a moment in a time zone.
function partsIn(ms, timeZone) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}

// The moment when the clock in `timeZone` shows y-m-d h:min.
export function zonedTime({ y, m, d, h, min }, timeZone = TIME_ZONE) {
  let guess = Date.UTC(y, m - 1, d, h, min);
  for (let i = 0; i < 3; i++) {
    const p = partsIn(guess, timeZone);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
    const want = Date.UTC(y, m - 1, d, h, min);
    if (shown === want) break;
    guess += want - shown;
  }
  return guess;
}

// "4:30 PM", "430", "6pm", "noon", "3 hours", "90 minutes", "1.5 hours".
// Returns { at } for a clear future time within `maxHours`, { past } for a
// clear time that has passed, or { unclear }.
export function parseWhen(text, now, timeZone = TIME_ZONE, maxHours = 72) {
  const t = String(text || '').trim().toLowerCase().replace(/\b([ap])\.\s?m\.?/g, '$1m').replace(/[!?]+$/, '');
  if (!t) return { unclear: true };
  const dur = t.match(/^(?:in\s+)?(\d+(?:\.\d+)?|an?|one|two|three|four|five|six)\s*(hours?|hrs?|minutes?|mins?)$/);
  if (dur) {
    const words = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
    const n = words[dur[1]] ?? Number(dur[1]);
    const minutes = dur[2].startsWith('h') ? n * 60 : n;
    if (!(minutes > 0) || minutes > maxHours * 60) return { unclear: true };
    return { at: now + Math.round(minutes) * MINUTE };
  }
  let h; let min = 0; let ampm = null; let tomorrow = false;
  let s = t.replace(/\btomorrow\b/, () => { tomorrow = true; return ''; }).replace(/\btoday\b|\bby\b|\bat\b/g, '').trim();
  if (s === 'noon') { h = 12; ampm = 'pm'; } else if (s === 'midnight') { h = 12; ampm = 'am'; } else {
    const m = s.match(/^(\d{1,2})(?::?(\d{2}))?\s*(am?|pm?)?$/);
    if (!m) return { unclear: true };
    h = Number(m[1]); min = Number(m[2] || 0);
    if (m[3]) ampm = m[3].startsWith('a') ? 'am' : 'pm';
    if (h > 23 || min > 59 || (ampm && (h < 1 || h > 12))) return { unclear: true };
  }
  const today = partsIn(now, timeZone);
  const at = (hour, addDays) => {
    const base = new Date(Date.UTC(today.y, today.m - 1, today.d + addDays));
    return zonedTime({ y: base.getUTCFullYear(), m: base.getUTCMonth() + 1, d: base.getUTCDate(), h: hour, min }, timeZone);
  };
  const to24 = (hour, p) => (p === 'am' ? hour % 12 : (hour % 12) + 12);
  let candidates;
  if (ampm) candidates = [to24(h, ampm)];
  else if (h > 12 || h === 0) candidates = [h];
  else candidates = [h % 12, (h % 12) + 12]; // AM or PM, whichever comes next
  const days = tomorrow ? [1] : [0, 1];
  const future = [];
  for (const d of days) for (const c of candidates) { const ms = at(c, d); if (ms > now) future.push(ms); }
  future.sort((a, b) => a - b);
  const next = future[0];
  if (!next) return { past: true };
  // A time with AM or PM that has passed today is "past", not tomorrow,
  // unless they said tomorrow.
  if (ampm && !tomorrow && at(candidates[0], 0) <= now) return { past: true };
  // Without AM or PM, only guess if the next reading is within 12 hours.
  if (!ampm && h <= 12 && h !== 0 && next - now > 12 * 60 * MINUTE) return { unclear: true };
  if (next - now > maxHours * 60 * MINUTE) return { unclear: true };
  return { at: next };
}

const VAGUE = /^(the )?(usual|same|normal)( spot| place| one)?$|^(here|there|home|out|outside|nowhere|somewhere|idk|dunno|\?+)$/;

// Matches a trailhead from the list, or accepts a place that reads like
// one. Returns { name, county } or { unclear: true }.
export function parsePlace(text) {
  const t = String(text || '').trim().replace(/\s+/g, ' ');
  const low = t.toLowerCase();
  if (t.length < 3 || VAGUE.test(low)) return { unclear: true };
  const words = low.replace(/[^a-z0-9 ]/g, '').split(' ').filter((w) => w.length > 2 && !['trailhead', 'trail', 'the', 'lot'].includes(w));
  const scored = TRAILHEADS.map((th) => {
    const name = th.name.toLowerCase();
    return { th, score: words.filter((w) => name.includes(w)).length };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (scored.length && (scored.length === 1 || scored[0].score > scored[1].score)) {
    return { name: scored[0].th.name, county: scored[0].th.county };
  }
  return { name: t.slice(0, 40), county: null };
}
