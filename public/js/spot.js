// The "exact spot" part of the plan form: the phone's location (asked once,
// only when tapped) or typed latitude and longitude, with a preview that
// works with no signal and no map service: a drawing of Colorado with a
// dot, plus the spot in words ("About 4 miles west of Boulder").
import {
  COLORADO, TOWNS, readStart, describeSpot, formatCoords, mapLink,
} from '../shared/coords.js';
import { esc, alertBox, fieldError, describedBy, invalid, announce } from './core.js';

// ---------- The preview ----------

// Colorado is a rectangle on the map, so the drawing is exact. Width is
// scaled by the cosine of its middle latitude so it isn't stretched.
const W = 320;
const PAD = 8;
const spanLon = COLORADO.east - COLORADO.west;
const spanLat = COLORADO.north - COLORADO.south;
const H = Math.round((W - 2 * PAD) * (spanLat / (spanLon * Math.cos((39 * Math.PI) / 180)))) + 2 * PAD;
const x = (lon) => PAD + ((lon - COLORADO.west) / spanLon) * (W - 2 * PAD);
const y = (lat) => PAD + ((COLORADO.north - lat) / spanLat) * (H - 2 * PAD);

function mapSvg(lat, lon, outside) {
  const towns = TOWNS.filter((t) => t.onMap).map((t) => {
    const tx = x(t.lon);
    const anchor = tx > W * 0.7 ? 'end' : tx < W * 0.3 ? 'start' : 'middle';
    return `<circle class="map-town" cx="${tx.toFixed(1)}" cy="${y(t.lat).toFixed(1)}" r="2.5"/>
      <text class="map-label" x="${tx.toFixed(1)}" y="${(y(t.lat) - 6).toFixed(1)}" text-anchor="${anchor}">${esc(t.name)}</text>`;
  }).join('');
  const dot = outside ? '' : `<circle class="map-ring" cx="${x(lon).toFixed(1)}" cy="${y(lat).toFixed(1)}" r="9"/>
    <circle class="map-dot" cx="${x(lon).toFixed(1)}" cy="${y(lat).toFixed(1)}" r="6"/>`;
  return `<svg class="spot-map" viewBox="0 0 ${W} ${H}" aria-hidden="true" focusable="false">
    <rect class="map-state" x="${PAD}" y="${PAD}" width="${W - 2 * PAD}" height="${H - 2 * PAD}" rx="2"/>
    ${towns}${dot}
    ${outside ? `<text class="map-label map-outside" x="${W / 2}" y="${H / 2}" text-anchor="middle">Not in Colorado</text>` : ''}
  </svg>`;
}

export function previewHtml(lat, lon, outside) {
  return `<figure class="spot-preview">
    ${mapSvg(lat, lon, outside)}
    <figcaption>
      <p class="num spot-coords">${esc(formatCoords(lat, lon))}</p>
      <p>${esc(describeSpot(lat, lon))}</p>
      <p class="small"><a href="${esc(mapLink(lat, lon))}" target="_blank" rel="noopener noreferrer">Check it on OpenStreetMap</a>
        <span class="secondary">(opens a new tab and shares this spot with OpenStreetMap)</span></p>
    </figcaption>
  </figure>
  ${outside ? alertBox('warning', 'This spot is outside Colorado', 'Due Back only works with Colorado responders, so check the numbers. If they are right, responders still get them.') : ''}`;
}

// ---------- The fields ----------

// One tap to take the corrected numbers. Never applied without asking.
const fixButton = (r) => (r.fix
  ? `<button type="button" class="btn btn-secondary btn-block spot-fix mt" data-lat="${r.fix.lat}" data-lon="${r.fix.lon}">Use ${esc(formatCoords(r.fix.lat, r.fix.lon))}</button>` : '');

export const hasSpot = (d) => !!(String(d.startLat || '').trim() || String(d.startLon || '').trim());

export function spotFields(d, errors, { later = false } = {}) {
  const open = hasSpot(d) || errors.startLat || errors.startLon;
  const r = readStart(d.startLat, d.startLon);
  const fix = fixButton(r);
  return `<details class="card spot" id="spot"${open ? ' open' : ''}>
    <summary>Add the exact spot <span class="optional">(optional)</span></summary>
    <p class="hint" id="spot-hint">Latitude and longitude show responders exactly where you started. Use your phone's location, or copy the numbers from a map or GPS app.</p>
    <button type="button" class="btn btn-secondary btn-block" id="locate">Use my location</button>
    <p class="hint mt" id="locate-hint">${later
    ? 'Only tap this at your starting point. Planning from home? Copy the trailhead\'s numbers from a map instead.'
    : 'We ask your phone once, just now, and never track you. If it asks, "Allow Once" is enough. Works without signal.'}</p>
    <div id="locate-status" role="status"></div>
    <div class="row">
      <div>
        <label for="startLat">Latitude</label>
        <p class="hint" id="startLat-hint">Like 39.7392</p>
        <input type="text" id="startLat" name="startLat" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="24" value="${esc(d.startLat)}"${describedBy('startLat', errors)}${invalid('startLat', errors)}>
      </div>
      <div>
        <label for="startLon">Longitude</label>
        <p class="hint" id="startLon-hint">Like -105.0844</p>
        <input type="text" id="startLon" name="startLon" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="24" value="${esc(d.startLon)}"${describedBy('startLon', errors)}${invalid('startLon', errors)}>
      </div>
    </div>
    <p class="hint mt">In Colorado, longitude starts with a minus sign. You can paste both numbers into Latitude.</p>
    <div id="spot-errors">${fieldError('startLat', errors)}${fieldError('startLon', errors)}${errors.startLat || errors.startLon ? fix : ''}</div>
    <div id="spot-preview">${r.lat !== undefined ? previewHtml(r.lat, r.lon, r.outside) : ''}</div>
    <button type="button" class="link-btn" id="spot-clear"${hasSpot(d) ? '' : ' hidden'}>Clear the exact spot</button>
  </details>`;
}

// "39.7392, -105.0844" pasted into one box: split it across both.
const PAIR = /^\s*([-+−]?\d+(?:\.\d+)?\s*°?\s*[NS]?)\s*(?:,\s*|\s+)([-+−]?\d+(?:\.\d+)?\s*°?\s*[EW]?)\s*$/i;

const FEET_PER_METER = 3.28084;
function accuracyWords(meters) {
  const feet = meters * FEET_PER_METER;
  if (feet < 1000) return `about ${Math.max(10, Math.round(feet / 10) * 10)} feet`;
  const mi = feet / 5280;
  return `about ${mi < 10 ? mi.toFixed(1) : Math.round(mi)} miles`;
}

// Wires the fields up. `save` stores the draft after a change.
export function wireSpot(root, save) {
  const lat = root.querySelector('#startLat');
  const lon = root.querySelector('#startLon');
  const status = root.querySelector('#locate-status');
  const errBox = root.querySelector('#spot-errors');
  const preview = root.querySelector('#spot-preview');
  const locate = root.querySelector('#locate');
  const clear = root.querySelector('#spot-clear');

  // Checked when a field is left, not on every key.
  const check = ({ quiet = false } = {}) => {
    const r = readStart(lat.value, lon.value);
    const errors = r.errors || {};
    for (const [el, key] of [[lat, 'startLat'], [lon, 'startLon']]) {
      if (errors[key]) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    }
    lat.setAttribute('aria-describedby', `startLat-hint${errors.startLat ? ' startLat-error' : ''}`);
    lon.setAttribute('aria-describedby', `startLon-hint${errors.startLon ? ' startLon-error' : ''}`);
    errBox.innerHTML = `${fieldError('startLat', errors)}${fieldError('startLon', errors)}${fixButton(r)}`;
    preview.innerHTML = r.lat !== undefined ? previewHtml(r.lat, r.lon, r.outside) : '';
    clear.hidden = !(lat.value.trim() || lon.value.trim());
    if (!quiet && r.lat !== undefined) announce(`${describeSpot(r.lat, r.lon)}${r.outside ? ' Check the numbers.' : ''}`);
    return r;
  };

  lat.addEventListener('input', () => {
    const m = lat.value.match(PAIR);
    if (m && (lat.value.includes(',') || !lon.value)) {
      lat.value = m[1].trim();
      lon.value = m[2].trim();
      save();
      check();
    }
  });
  lat.addEventListener('change', () => { if (lon.value.trim() || !lat.value.trim()) check(); });
  lon.addEventListener('change', () => check());

  errBox.addEventListener('click', (e) => {
    const b = e.target.closest('.spot-fix');
    if (!b) return;
    lat.value = b.dataset.lat;
    lon.value = b.dataset.lon;
    save();
    check();
    lon.focus();
  });

  clear.addEventListener('click', () => {
    lat.value = '';
    lon.value = '';
    status.innerHTML = '';
    save();
    check({ quiet: true });
    announce('Exact spot cleared.');
    lat.focus();
  });

  if (!('geolocation' in navigator)) {
    locate.hidden = true;
    root.querySelector('#locate-hint').textContent = 'This browser can\'t share your location. Type the numbers instead.';
    return check;
  }
  locate.addEventListener('click', () => {
    if (locate.getAttribute('aria-busy') === 'true') return;
    locate.setAttribute('aria-busy', 'true');
    locate.textContent = 'Finding you…';
    status.innerHTML = '';
    const done = () => { locate.removeAttribute('aria-busy'); locate.textContent = 'Use my location'; };
    // One reading, only now. Never watchPosition: we don't track anyone.
    navigator.geolocation.getCurrentPosition((pos) => {
      done();
      lat.value = pos.coords.latitude.toFixed(5);
      lon.value = pos.coords.longitude.toFixed(5);
      save();
      const acc = pos.coords.accuracy;
      const rough = acc > 300;
      status.innerHTML = alertBox(rough ? 'warning' : 'success',
        rough ? `Found you, but only to ${accuracyWords(acc)}` : `Found you, to ${accuracyWords(acc)}`,
        rough ? 'Try again outside, away from buildings, or type the numbers from a map.' : 'Check the map below.');
      check({ quiet: true });
      const r = readStart(lat.value, lon.value);
      announce(`Found you, to ${accuracyWords(acc)}. ${r.lat !== undefined ? describeSpot(r.lat, r.lon) : ''}`);
    }, (err) => {
      done();
      const msg = err.code === 1
        ? ['Location is off for Due Back', 'That\'s fine. Type the numbers, or pick a trailhead above. To share it, allow location for this site in your phone\'s settings.']
        : err.code === 3
          ? ['That took too long', 'Try again outside, or type the numbers from a map.']
          : ['Your phone couldn\'t find you', 'Try again outside, or type the numbers from a map.'];
      status.innerHTML = alertBox('warning', msg[0], msg[1]);
      announce(`${msg[0]}. ${msg[1]}`);
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  });
  return check;
}

