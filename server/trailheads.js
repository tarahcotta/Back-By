// A short sample list of Colorado trailheads for the starting-point picker.
// Counties are from public maps and still need checking before anyone relies
// on them (see "Facts to verify" in the brief).
export const TRAILHEADS = [
  { name: 'Brainard Lake Trailhead', county: 'Boulder' },
  { name: 'Chautauqua Trailhead', county: 'Boulder' },
  { name: 'Mount Sanitas Trailhead', county: 'Boulder' },
  { name: 'Herman Gulch Trailhead', county: 'Clear Creek' },
  { name: "Saint Mary's Glacier Trailhead", county: 'Clear Creek' },
  { name: 'Guanella Pass Trailhead', county: 'Clear Creek' },
  { name: 'Lair o the Bear Trailhead', county: 'Jefferson' },
  { name: 'Quandary Peak Trailhead', county: 'Summit' },
  { name: 'Maroon Lake Trailhead', county: 'Pitkin' },
  { name: 'Booth Falls Trailhead', county: 'Eagle' },
  { name: 'Barr Trail Trailhead', county: 'El Paso' },
  { name: 'Ice Lake Trailhead', county: 'San Juan' },
];

export function findTrailhead(name) {
  const n = String(name || '').trim().toLowerCase();
  return TRAILHEADS.find((t) => t.name.toLowerCase() === n) || null;
}
