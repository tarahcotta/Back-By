import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readStart, describeSpot, formatCoords, hasStart } from '../public/shared/coords.js';

test('reads decimal degrees, with or without letters and degree signs', () => {
  assert.deepEqual(readStart('39.7392', '-105.0844'), { lat: 39.7392, lon: -105.0844, outside: false });
  assert.deepEqual(readStart('39.7392 N', '105.0844 W'), { lat: 39.7392, lon: -105.0844, outside: false });
  assert.deepEqual(readStart('39.7392°', '−105.0844°'), { lat: 39.7392, lon: -105.0844, outside: false });
  assert.deepEqual(readStart('', ''), { none: true });
  assert.equal(readStart('39.123456789', '-105.1').lat, 39.12346);
});

test('catches a missing minus sign and offers the fix', () => {
  const r = readStart('39.7392', '105.0844');
  assert.match(r.errors.startLon, /start with a minus sign\. Did you mean -105\.0844\?/);
  assert.deepEqual(r.fix, { lat: 39.7392, lon: -105.0844 });
});

test('catches swapped boxes', () => {
  const r = readStart('-105.0844', '39.7392');
  assert.match(r.errors.startLat, /These look swapped/);
  assert.deepEqual(r.fix, { lat: 39.7392, lon: -105.0844 });
});

test('catches half-filled pairs, words and degrees-minutes-seconds', () => {
  assert.match(readStart('39.7', '').errors.startLon, /Add the longitude too/);
  assert.match(readStart('trailhead', '-105').errors.startLat, /Enter a number/);
  assert.match(readStart('39° 44\' 21"', '-105').errors.startLat, /decimal degrees/);
  assert.match(readStart('95', '-105').errors.startLat, /from -90 to 90/);
  assert.match(readStart('39.7 W', '-105').errors.startLat, /north or south/);
});

test('allows a spot outside Colorado but flags it', () => {
  assert.equal(readStart('47.6', '-122.3').outside, true);
});

test('describes the spot in words', () => {
  assert.equal(describeSpot(40.0, -105.35), 'About 4 miles west of Boulder.');
  assert.equal(describeSpot(39.7392, -104.9903), 'In Denver.');
  assert.equal(describeSpot(47.6, -122.3), 'Outside Colorado.');
  assert.equal(formatCoords(39.7392, -105.0844), '39.73920, -105.08440');
});

test('coordinates alone count as a starting point', () => {
  assert.equal(hasStart({ startLat: 39.7, startLon: -105.1 }), true);
  assert.equal(hasStart({ startLat: null, startLon: null }), false);
});
