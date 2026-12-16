// Starting-point coordinates: reading what a person typed or what the
// phone's location gave, catching the usual mistakes, and describing the
// spot in words. Used by the plan form and the server, so both give the
// same answer.
//
// Rules:
// - Decimal degrees only (39.7392, -105.0844). "N", "S", "E", "W" and the
//   degree sign are fine; degrees, minutes and seconds are not.
// - Colorado longitudes are negative. A positive longitude that would be
//   in Colorado with a minus sign is an error with a one-tap fix, never a
//   silent change.
// - A spot outside Colorado is allowed, with a warning: Due Back only works
//   with Colorado responders, so it is probably a typo.
// - Stored to 5 decimal places (about 4 feet). Texts use 4 (about 36 feet).

// Colorado's borders are lines of latitude and longitude.
export const COLORADO = { south: 36.993, north: 41.003, west: -109.06, east: -102.041 };

// Places a person would know, for the map preview and the "about 6 miles
// west of Boulder" line. Town centers, rounded.
export const TOWNS = [
  { name: 'Denver', lat: 39.7392, lon: -104.9903, onMap: true },
  { name: 'Colorado Springs', lat: 38.8339, lon: -104.8214, onMap: true },
  { name: 'Fort Collins', lat: 40.5853, lon: -105.0844, onMap: true },
  { name: 'Grand Junction', lat: 39.0639, lon: -108.5506, onMap: true },
  { name: 'Durango', lat: 37.2753, lon: -107.8801, onMap: true },
  { name: 'Steamboat Springs', lat: 40.485, lon: -106.8317, onMap: true },
  { name: 'Alamosa', lat: 37.4694, lon: -105.87, onMap: true },
  { name: 'Lamar', lat: 38.0872, lon: -102.6208, onMap: true },
  { name: 'Pueblo', lat: 38.2544, lon: -104.6091 },
  { name: 'Boulder', lat: 40.015, lon: -105.2705 },
  { name: 'Estes Park', lat: 40.3772, lon: -105.5217 },
  { name: 'Idaho Springs', lat: 39.7425, lon: -105.5136 },
  { name: 'Breckenridge', lat: 39.4817, lon: -106.0384 },
  { name: 'Leadville', lat: 39.2508, lon: -106.2925 },
  { name: 'Vail', lat: 39.6403, lon: -106.3742 },
  { name: 'Aspen', lat: 39.1911, lon: -106.8175 },
  { name: 'Glenwood Springs', lat: 39.5505, lon: -107.3248 },
  { name: 'Gunnison', lat: 38.5458, lon: -106.9253 },
  { name: 'Salida', lat: 38.5347, lon: -105.9989 },
  { name: 'Montrose', lat: 38.4783, lon: -107.8762 },
  { name: 'Silverton', lat: 37.8119, lon: -107.6645 },
  { name: 'Trinidad', lat: 37.1695, lon: -104.5005 },
  { name: 'Craig', lat: 40.5153, lon: -107.5464 },
  { name: 'Sterling', lat: 40.6255, lon: -103.2077 },
  { name: 'Georgetown', lat: 39.7061, lon: -105.6975 },
  { name: 'Silverthorne', lat: 39.6303, lon: -106.0717 },
  { name: 'Nederland', lat: 39.9614, lon: -105.5108 },
  { name: 'Golden', lat: 39.7555, lon: -105.2211 },
  { name: 'Evergreen', lat: 39.6333, lon: -105.3172 },
  { name: 'Lyons', lat: 40.2247, lon: -105.2714 },
  { name: 'Granby', lat: 40.0861, lon: -105.9395 },
  { name: 'Kremmling', lat: 40.0589, lon: -106.3889 },
  { name: 'Walden', lat: 40.7311, lon: -106.2834 },
  { name: 'Fairplay', lat: 39.2247, lon: -105.9978 },
  { name: 'Buena Vista', lat: 38.8422, lon: -106.1311 },
  { name: 'Crested Butte', lat: 38.8697, lon: -106.9878 },
  { name: 'Ouray', lat: 38.0228, lon: -107.6714 },
  { name: 'Telluride', lat: 37.9375, lon: -107.8123 },
  { name: 'Pagosa Springs', lat: 37.2694, lon: -107.0098 },
  { name: 'Cortez', lat: 37.3489, lon: -108.5859 },
  { name: 'Rifle', lat: 39.5347, lon: -107.7831 },
  { name: 'Meeker', lat: 40.0375, lon: -107.9131 },
  { name: 'Westcliffe', lat: 38.1347, lon: -105.4661 },
  { name: 'Walsenburg', lat: 37.6242, lon: -104.7803 },
  { name: 'Canon City', lat: 38.4408, lon: -105.2425 },
  { name: 'Woodland Park', lat: 38.9939, lon: -105.0569 },
  { name: 'Greeley', lat: 40.4233, lon: -104.7091 },
  { name: 'Limon', lat: 39.2639, lon: -103.6922 },
  { name: 'Burlington', lat: 39.3061, lon: -102.2694 },
  { name: 'La Junta', lat: 37.985, lon: -103.5438 },
];

const LAT_HINT = 'like 39.7392';
const LON_HINT = 'like -105.0844';
const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;
const num = (n) => String(round(n, 5));

// One typed value to a number, or an error message. `axis` is 'lat' or 'lon'.
export function readDegrees(raw, axis) {
  let s = String(raw ?? '').trim();
  if (!s) return { empty: true };
  s = s.replace(/[−‒–—]/g, '-').replace(/\s+/g, ' ');
  if (/['′″"]|\d\s*°\s*\d|\d+\s+\d+/.test(s)) {
    return { error: 'Use decimal degrees, like 39.7392. If your app shows degrees, minutes and seconds, switch it to decimal degrees.' };
  }
  s = s.replace(/°/g, '').replace(/\s+/g, '');
  const letter = s.match(/^([NSEW])|([NSEW])$/i);
  if (letter) s = s.replace(/^[NSEW]|[NSEW]$/i, '');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) {
    return { error: `Enter a number, ${axis === 'lat' ? LAT_HINT : LON_HINT}.` };
  }
  let n = Number(s);
  if (letter) {
    const l = (letter[1] || letter[2]).toUpperCase();
    if ((axis === 'lat' && 'EW'.includes(l)) || (axis === 'lon' && 'NS'.includes(l))) {
      return { error: axis === 'lat' ? 'Latitude is north or south. This one says east or west.' : 'Longitude is east or west. This one says north or south.' };
    }
    if (l === 'S' || l === 'W') n = -Math.abs(n);
  }
  return { value: n };
}

export const inColorado = (lat, lon) =>
  lat >= COLORADO.south && lat <= COLORADO.north && lon >= COLORADO.west && lon <= COLORADO.east;
const nearColorado = (lat, lon) =>
  lat >= COLORADO.south - 1 && lat <= COLORADO.north + 1 && lon >= COLORADO.west - 1 && lon <= COLORADO.east + 1;

// Both fields together. Returns { none: true } when both are empty,
// { errors: { startLat?, startLon? }, fix? } when something is wrong, or
// { lat, lon, outside } when it's usable. `fix` is a corrected pair the
// form can offer as one tap.
export function readStart(latRaw, lonRaw) {
  const a = readDegrees(latRaw, 'lat');
  const b = readDegrees(lonRaw, 'lon');
  if (a.empty && b.empty) return { none: true };
  const errors = {};
  if (a.error) errors.startLat = a.error;
  if (b.error) errors.startLon = b.error;
  if (a.empty) errors.startLat = 'Add the latitude too, or clear the longitude.';
  if (b.empty) errors.startLon = 'Add the longitude too, or clear the latitude.';
  if (Object.keys(errors).length) return { errors };
  const lat = a.value;
  const lon = b.value;

  // Typed the right way round but in the wrong boxes.
  if (nearColorado(lon, lat) || nearColorado(lon, -lat)) {
    const fix = { lat: lon, lon: lat < 0 ? lat : -lat };
    return { errors: { startLat: `These look swapped. In Colorado, latitude is between 37 and 41 and longitude is between -109 and -102. Did you mean ${num(fix.lat)}, ${num(fix.lon)}?` }, fix };
  }
  // The missing minus sign: puts a Colorado trailhead in western China.
  if (lon > 0 && nearColorado(Math.abs(lat), -lon)) {
    const fix = { lat: Math.abs(lat), lon: -lon };
    const both = lat < 0 ? ` and latitudes are positive. Did you mean ${num(fix.lat)}, ${num(fix.lon)}?` : `. Did you mean ${num(fix.lon)}?`;
    return { errors: { startLon: `Colorado longitudes start with a minus sign${both}` }, fix };
  }
  if (lat < 0 && nearColorado(-lat, lon)) {
    const fix = { lat: -lat, lon };
    return { errors: { startLat: `Colorado latitudes are positive. Did you mean ${num(fix.lat)}?` }, fix };
  }
  if (lat < -90 || lat > 90) errors.startLat = 'Latitude goes from -90 to 90. In Colorado it is between 37 and 41.';
  if (lon < -180 || lon > 180) errors.startLon = 'Longitude goes from -180 to 180. In Colorado it is between -109 and -102.';
  if (Object.keys(errors).length) return { errors };
  return { lat: round(lat, 5), lon: round(lon, 5), outside: !inColorado(lat, lon) };
}

const fmt = (n, places = 5) => n.toFixed(places);
// "39.73920, -105.08440" for screens; "39.7392,-105.0844" for texts.
export const formatCoords = (lat, lon) => `${fmt(lat)}, ${fmt(lon)}`;
export const textCoords = (lat, lon) => `${fmt(lat, 4)},${fmt(lon, 4)}`;
export const hasCoords = (t) => Number.isFinite(t?.startLat) && Number.isFinite(t?.startLon);
// A starting point is a place name, coordinates, or both.
export const hasStart = (t) => !!(t?.startName || hasCoords(t));
// The words to use for the starting point when there's no name.
export const startLabel = (t) => t?.startName || (hasCoords(t) ? formatCoords(t.startLat, t.startLon) : '');

// A link a person can choose to open. Nothing loads unless they tap it.
export const mapLink = (lat, lon) =>
  `https://www.openstreetmap.org/?mlat=${fmt(lat)}&mlon=${fmt(lon)}#map=14/${fmt(lat)}/${fmt(lon)}`;

// Distance in miles and compass direction from a town, in words.
const R_MILES = 3958.8;
const rad = (d) => (d * Math.PI) / 180;
function miles(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_MILES * Math.asin(Math.sqrt(h));
}
const DIRECTIONS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
function direction(from, to) {
  const y = Math.sin(rad(to.lon - from.lon)) * Math.cos(rad(to.lat));
  const x = Math.cos(rad(from.lat)) * Math.sin(rad(to.lat)) - Math.sin(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.cos(rad(to.lon - from.lon));
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return DIRECTIONS[Math.round(((deg + 360) % 360) / 45) % 8];
}

// "About 6 miles west of Boulder." The check that works for everyone,
// including screen reader users, and with no signal.
export function describeSpot(lat, lon) {
  if (!inColorado(lat, lon)) return 'Outside Colorado.';
  const here = { lat, lon };
  const town = TOWNS.reduce((best, t) => (miles(t, here) < miles(best, here) ? t : best));
  const d = miles(town, here);
  if (d < 1) return `In ${town.name}.`;
  const n = Math.round(d);
  return `About ${n} ${n === 1 ? 'mile' : 'miles'} ${direction(town, here)} of ${town.name}.`;
}
