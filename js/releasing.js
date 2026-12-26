// Castid — zodiacal releasing from the seven Hermetic lots.
// Lot formulas follow Paulus Alexandrinus and reverse by sect. Periods count
// from the birth moment in 360-day years, 30-day months, 2.5-day and 5-hour
// units. Checked against Astro Gold 7.1 for all seven lots (day chart).

const norm = d => ((d % 360) + 360) % 360;
const DAY_MS = 86400e3;

// Period length per sign, Aries → Pisces.
export const SIGN_PERIODS = [15, 8, 20, 25, 19, 20, 8, 15, 12, 27, 30, 12];
const UNIT_DAYS = [360, 30, 2.5, 2.5 / 12];

export const LOTS = [
  { key: 'fortune', name: 'Fortune' }, { key: 'spirit', name: 'Spirit' },
  { key: 'eros', name: 'Eros' }, { key: 'necessity', name: 'Necessity' },
  { key: 'courage', name: 'Courage' }, { key: 'victory', name: 'Victory' },
  { key: 'nemesis', name: 'Nemesis' },
];

// Day chart when the Sun is above the horizon (between Dsc and Asc by way of MC).
export function isDayChart(chart) {
  const sun = chart.planets.find(p => p.key === 'sun').lon;
  return norm(sun - chart.asc) >= 180;
}

export function computeLots(chart) {
  const L = {};
  for (const p of chart.planets) L[p.key] = p.lon;
  const day = isDayChart(chart);
  // Arc from `from` to `to` cast off the Ascendant; the arc flips at night.
  const lot = (from, to) => norm(chart.asc + (day ? to - from : from - to));
  const fortune = lot(L.sun, L.moon);
  const spirit = lot(L.moon, L.sun);
  return {
    fortune, spirit,
    eros: lot(spirit, L.venus),
    necessity: lot(L.mercury, fortune),
    courage: lot(L.mars, fortune),
    victory: lot(spirit, L.jupiter),
    nemesis: lot(L.saturn, fortune),
  };
}

// Consecutive periods filling [start, end) at `level` (0–3). Below level 1,
// each time all twelve signs have run, the sequence jumps to the opposite
// sign; the first jump is the loosing of the bond.
function fill(sign, start, end, level) {
  const out = [];
  let t = start, s = sign;
  for (let n = 0; t < end; n++) {
    let loosed = false;
    if (level > 0 && n > 0 && n % 12 === 0) { s = (s + 6) % 12; loosed = n === 12; }
    const next = t + SIGN_PERIODS[s] * UNIT_DAYS[level] * DAY_MS;
    out.push({ sign: s, start: t, end: Math.min(next, end), loosed });
    t = next;
    s = (s + 1) % 12;
  }
  return out;
}

// Four levels of periods around `atMs`. Each level: { periods, current }.
// Peak periods are signs angular to Fortune (1st, 4th, 7th, 10th from it).
// Returns null when `atMs` falls before birth or beyond the horizon.
export function releasing(lotLon, fortuneLon, birthMs, atMs, horizonYears = 110) {
  const fSign = Math.floor(norm(fortuneLon) / 30);
  const levels = [];
  let parent = { sign: Math.floor(norm(lotLon) / 30), start: birthMs, end: birthMs + horizonYears * 365.25 * DAY_MS };
  for (let level = 0; level < 4; level++) {
    const periods = fill(parent.sign, parent.start, parent.end, level)
      .map(p => ({ ...p, peak: (p.sign - fSign + 12) % 3 === 0 }));
    const current = periods.findIndex(p => atMs >= p.start && atMs < p.end);
    if (current < 0) return null;
    levels.push({ periods, current });
    parent = periods[current];
  }
  return levels;
}
