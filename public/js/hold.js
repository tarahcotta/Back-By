// Press and hold to send. Holding stops a pocket or a stray tap from
// sending help; letting go early cancels. Works with a finger, a mouse
// and the keyboard (hold Space or Enter). Screen reader users get a
// separate "Tap instead" button with a visible confirm, because a screen
// reader's double tap is a single click.
import { vibrate, SENT_BUZZ } from './core.js';

export const HOLD_MS = 2000;

// el: the element to hold. onDone runs once the hold completes.
// setProgress(0..1) draws progress (a fill, or dimming the timer digits).
export function holdToSend(el, { onDone, setProgress, ms = HOLD_MS, buzz = true }) {
  let start = 0;
  let frame = 0;
  let active = false;
  const reset = () => {
    active = false;
    cancelAnimationFrame(frame);
    setProgress(0);
    el.removeAttribute('data-holding');
  };
  const step = (t) => {
    if (!active) return;
    const p = Math.min(1, (t - start) / ms);
    setProgress(p);
    if (p >= 1) {
      reset();
      if (buzz) vibrate(SENT_BUZZ);
      onDone();
      return;
    }
    frame = requestAnimationFrame(step);
  };
  const begin = (e) => {
    if (active) return;
    if (e.type === 'pointerdown' && e.button > 0) return;
    active = true;
    el.setAttribute('data-holding', 'true');
    start = performance.now();
    frame = requestAnimationFrame(step);
  };
  el.addEventListener('pointerdown', (e) => {
    try { el.setPointerCapture(e.pointerId); } catch { /* old browsers */ }
    begin(e);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, () => active && reset());
  el.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); begin(e); }
  });
  el.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') reset(); });
  el.addEventListener('blur', () => active && reset());
  // A long press shouldn't open the text-selection menu on phones.
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}
