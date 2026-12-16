// Checks every text and background token pair the app uses, in Light and
// Dark, against WCAG AA: 4.5:1 for text, 3:1 for control borders and icons.
import { readFileSync } from 'node:fs';

const tokens = JSON.parse(readFileSync(new URL('../design/tokens.json', import.meta.url)));
const color = Object.fromEntries(tokens.color.tokens.map((t) => [t.name, t.value]));

const lum = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// [foreground, background, minimum, where]
const PAIRS = [
  ['text-primary', 'bg-canvas', 4.5, 'body text'],
  ['text-secondary', 'bg-canvas', 4.5, 'hints and times'],
  ['text-primary', 'bg-surface', 4.5, 'cards'],
  ['text-secondary', 'bg-surface', 4.5, 'card details'],
  ['text-accent', 'bg-canvas', 4.5, 'links'],
  ['text-on-accent', 'bg-accent', 4.5, 'primary button'],
  ['text-on-accent', 'bg-accent-hover', 4.5, 'primary button, hover'],
  ['text-on-accent', 'bg-accent-pressed', 4.5, 'primary button, pressed'],
  ['text-primary', 'bg-accent-subtle', 4.5, 'selected chip, info alert'],
  ['text-accent', 'bg-accent-subtle', 4.5, 'in progress badge'],
  ['text-warning', 'bg-warning-subtle', 4.5, 'practice banner, warning alert'],
  ['text-danger', 'bg-danger-subtle', 4.5, 'danger alert, overdue badge'],
  ['text-success', 'bg-success-subtle', 4.5, 'success alert, on time badge'],
  ['text-primary', 'bg-success-subtle', 4.5, 'success alert body'],
  ['text-primary', 'bg-danger-subtle', 4.5, 'danger alert body'],
  ['text-primary', 'bg-warning-subtle', 4.5, 'warning alert body'],
  ['text-danger', 'bg-canvas', 4.5, 'field errors'],
  ['text-primary', 'bg-subtle', 4.5, 'done step'],
  ['border-default', 'bg-canvas', 3, 'input and button borders'],
  ['border-danger', 'bg-canvas', 3, 'invalid input border'],
  ['border-focus', 'bg-accent-subtle', 3, 'selected chip border'],
  ['bg-accent', 'bg-canvas', 3, 'next step marker, primary button edge, switch on'],
  ['text-on-accent', 'bg-danger', 4.5, 'danger button'],
  ['text-on-accent', 'bg-danger-hover', 4.5, 'danger button, hover'],
  ['text-on-accent', 'bg-danger-pressed', 4.5, 'danger button, pressed'],
  ['text-on-accent', 'bg-accent', 3, 'switch knob on'],
  ['text-accent', 'bg-surface', 4.5, 'links in cards'],
  ['border-default', 'bg-surface', 3, 'inputs and switch inside cards'],
  ['border-danger', 'bg-surface', 3, 'silent help hold button edge, in its card'],
  ['border-focus', 'bg-canvas', 3, 'hold button edge, focus ring'],
  ['text-secondary', 'bg-accent-subtle', 4.5, 'time on your own simulated texts'],
  ['text-primary', 'bg-secondary-hover', 4.5, 'list rows, hover'],
];

let failed = 0;
for (const theme of ['light', 'dark']) {
  for (const [fg, bg, min, where] of PAIRS) {
    const r = ratio(color[fg][theme], color[bg][theme]);
    const ok = r >= min;
    if (!ok) failed++;
    console.log(`${ok ? 'pass' : 'FAIL'}  ${theme.padEnd(5)}  ${r.toFixed(2).padStart(5)}:1 (needs ${min})  ${fg} on ${bg}  (${where})`);
  }
}
process.exit(failed ? 1 : 0);
