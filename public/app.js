// Due Back proof of concept: the phone app.
// Plain JavaScript modules, no build step. Screens are rendered from
// templates on hash routes, and focus moves to each screen's heading for
// screen readers. The screens live in public/js/.
import {
  main, render, local, loadStatic, focusHeading, clearTimers, parseHash, getProfile,
} from './js/core.js';
import {
  ageScreen, promiseScreen, rulesScreen, numberScreen, verifyScreen, setupContactsScreen,
  practiceScreen, contactsScreen, addContactScreen, shareScreen, contactScreen,
} from './js/setup.js';
import { planScreen, walkScreen, reviewScreen, takePendingErrors, showPlanErrors } from './js/plan.js';
import {
  tripScreen, loadTrip, helpConfirmScreen, groupCheckScreen, missingScreen, editScreen, cancelScreen, backupScreen,
} from './js/trip.js';
import {
  homeScreen, settingsScreen, graceScreen, textsScreen, privacyScreen, savedScreen, deleteScreen,
} from './js/settings.js';
import { messagesScreen, stickerScreen, stickerWebScreen, stickerChatScreen } from './js/texts.js';
import { responderScreen, packetScreen } from './js/responder.js';

loadStatic();

// ---------- Get help ----------

function helpScreen() {
  render(`
    <h1>Get help</h1>
    <p class="lede">If you or someone with you is in danger now, call 911. This is a real call, not part of the practice version.</p>
    <a class="btn btn-primary btn-block btn-large" href="tel:911">Call 911</a>
    <h2>If you can't call</h2>
    <p>Many Colorado counties accept texts to 911, but not all of them. If a text doesn't go through, you'll get a message back telling you to call.</p>
    ${local.trip() ? '<p>On a trip, you can also <a href="#/trip/help">send silent help</a>: your plan goes to responders with no sound and no call.</p>' : ''}
    <h2>If you need to talk to someone</h2>
    <p>Call or text 988 for the Colorado crisis line, any time. It's free.</p>
    <a class="btn btn-secondary btn-block" href="tel:988">Call 988</a>
    <a class="btn btn-secondary btn-block mt" href="sms:988">Text 988</a>
    <div class="footer-links">${local.trip() ? '<a href="#/trip">Back to your trip</a>' : '<a href="#/">Back to the start screen</a>'}</div>
  `, 'Get help');
}

// ---------- Router ----------

const ROUTES = {
  '': homeScreen,
  plan: planScreen,
  walk: walkScreen,
  review: reviewScreen,
  trip: tripScreen,
  'trip/help': helpConfirmScreen,
  'trip/group': groupCheckScreen,
  'trip/missing': missingScreen,
  'trip/edit': () => editScreen(),
  'trip/cancel': cancelScreen,
  'trip/backup': backupScreen,
  messages: messagesScreen,
  help: helpScreen,
  'setup/age': ageScreen,
  'setup/promise': promiseScreen,
  'setup/rules': rulesScreen,
  'setup/number': () => numberScreen(),
  'setup/verify': () => verifyScreen(),
  'setup/contacts': setupContactsScreen,
  'setup/practice': practiceScreen,
  contacts: contactsScreen,
  'contacts/add': () => addContactScreen(),
  settings: settingsScreen,
  'settings/grace': graceScreen,
  'settings/texts': textsScreen,
  'settings/privacy': privacyScreen,
  'settings/saved': savedScreen,
  'settings/delete': () => deleteScreen(),
  sticker: stickerScreen,
  'sticker/web': () => stickerWebScreen(),
  'sticker/chat': stickerChatScreen,
  responder: responderScreen,
};

function screenFor(parts) {
  const key = parts.join('/');
  if (ROUTES[key]) return ROUTES[key];
  if (parts[0] === 'contacts' && parts[1] && parts[2] === 'share') return () => shareScreen(parts[1]);
  if (parts[0] === 'contacts' && parts[1]) return () => contactScreen(parts[1]);
  if (parts[0] === 'responder' && parts[1]) return () => packetScreen(parts[1]);
  return homeScreen;
}

// Screens that follow a trip, and redraw when it changes.
const POLLED = ['trip', 'messages'];
const CHROME = ['console', 'discreet'];

let currentHash = null;
let pollTimer = null;
export async function route({ keepFocus = false } = {}) {
  const hash = location.hash || '#/';
  const isNewScreen = hash !== currentHash;
  currentHash = hash;
  clearTimers();
  clearInterval(pollTimer);
  const { parts } = parseHash();
  const key = parts.join('/');
  if (isNewScreen) for (const c of CHROME) document.body.classList.remove(c);
  document.body.classList.toggle('no-signal', local.noSignal());
  const pending = (key === 'plan' || key === 'walk') && takePendingErrors();
  const active = document.activeElement?.id;
  try {
    if (pending) await showPlanErrors(pending);
    else await screenFor(parts)();
  } catch (err) {
    console.error(err);
    render(`<h1>Something went wrong</h1><p class="lede">This screen didn't load. Your trip, if you have one, is still running on our server.</p>
      <a class="btn btn-primary btn-block" href="#/">Go to the start screen</a>`, 'Something went wrong');
  }
  if (pending) return;
  if (isNewScreen && !keepFocus) {
    focusHeading();
    window.scrollTo(0, 0);
  } else if (active && main.querySelector(`#${CSS.escape(active)}`)) {
    main.querySelector(`#${CSS.escape(active)}`).focus();
  }
  if (POLLED.includes(key) && local.trip()) {
    let last = null;
    pollTimer = setInterval(async () => {
      // Redraw only when something changed, and never while someone types
      // or holds a button, so screen readers aren't interrupted.
      const a = document.activeElement;
      if (main.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.hasAttribute('data-holding'))) return;
      if (main.querySelector('[data-holding]')) return;
      const r = await loadTrip();
      const sig = r.trip ? [r.trip.status, r.trip.stage, r.trip.backBy, r.trip.events.length, r.trip.helpAt, r.trip.startsAt > r.trip.now].join() : JSON.stringify(r);
      if (last === null) { last = sig; return; }
      if (sig !== last) { last = sig; route({ keepFocus: true }); }
    }, 5000);
  }
}

window.addEventListener('hashchange', () => route());
route();
// Warm the profile so the first screens draw fast.
getProfile().catch(() => {});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
