import { test } from 'node:test';
import assert from 'node:assert/strict';
import { texts, MAX_TEXT } from '../server/messages.js';

// GSM-7 basic characters: a text that uses only these fits 160 per message.
const GSM7 = /^[A-Za-z0-9 @$_!"#%&'()*+,\-./:;<=>?\n]*$/;

// The longest inputs the app allows: 20-character names, a 40-character
// starting point, and the longest time format ("10:45 PM on Wednesday").
const now = Date.parse('2026-12-15T10:00:00-07:00');
const worst = {
  hikerName: 'Maximiliana Wolfgang',
  hikerPhone: '3035550142',
  contactName: 'Bartholomew Jonathan',
  contactPhone: '7205550199',
  startName: 'Lair o the Bear Trailhead, Idledale lot',
  backBy: Date.parse('2026-12-16T22:45:00-07:00') + 24 * 3600 * 1000,
};

test('every text fits in one 160-character message, using plain characters', () => {
  for (const [name, fn] of Object.entries(texts)) {
    // A starting point with no spaces is cut at exactly 30 characters.
    const solid = { ...worst, startName: 'Xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' };
    for (const trip of [worst, solid, { ...worst, startName: null, hikerPhone: null }]) {
      const body = fn(trip, now);
      assert.ok(body.length <= MAX_TEXT, `${name} is ${body.length} characters: ${body}`);
      assert.match(body, GSM7, `${name} has a character outside GSM-7: ${body}`);
      assert.ok(body.startsWith('Due Back: '), `${name} should say who it is from`);
    }
  }
});

test('the test inputs really are the longest allowed', () => {
  assert.equal(worst.hikerName.length, 20);
  assert.equal(worst.startName.length, 39);
});

test('contact alert names the start point, cut at a word break', () => {
  const body = texts.contactAlert(worst, now);
  assert.match(body, /late back from Lair o the Bear Trailhead\. /);
});

test("texts use the phone's time zone when it sent one", () => {
  const at = Date.parse('2026-12-15T16:30:00-07:00');
  const denver = texts.nudge({ backBy: at }, at - 3600e3);
  const ny = texts.nudge({ backBy: at, timeZone: 'America/New_York' }, at - 3600e3);
  assert.match(denver, /4:30 PM/);
  assert.match(ny, /6:30 PM/);
});

test('the step 5 text never claims search and rescue or 911 was contacted', () => {
  for (const fn of [texts.contactResponders, texts.contactNoResponders]) {
    const body = fn(worst, now);
    assert.match(body, /We don't alert search and rescue/);
    assert.doesNotMatch(body, /passed|handed|sent to/i);
  }
});
