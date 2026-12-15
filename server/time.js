// Times in texts are written the way people say them: "4:30 PM",
// "4:30 PM tomorrow", "4:30 PM on Tuesday". The app sends the phone's time
// zone with the plan, so texts match the times the hiker saw. Colorado time
// is the fallback.
export const TIME_ZONE = 'America/Denver';

const formatters = new Map();
function fmt(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, {
      clock: new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }),
      day: new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }),
      weekday: new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long' }),
    });
  }
  return formatters.get(timeZone);
}

export function validTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz; } catch { return null; }
}

export function formatTime(ms, nowMs = Date.now(), timeZone = TIME_ZONE) {
  const f = fmt(timeZone || TIME_ZONE);
  const dayKey = (t) => f.day.format(new Date(t));
  const time = f.clock.format(new Date(ms)).replace(/ /g, ' ');
  if (dayKey(ms) === dayKey(nowMs)) return time;
  if (dayKey(ms) === dayKey(nowMs + 24 * 3600 * 1000)) return `${time} tomorrow`;
  return `${time} on ${f.weekday.format(new Date(ms))}`;
}
