// Castid — SVG chart wheel renderer.
// Draws a zodiac band, up to six concentric chart rings (ring 1 innermost),
// house cusps from ring 1, and aspect lines in the central hub.

import { SIGNS, formatLon } from './ephemeris.js';
import { glyphMarkup, SIGN_KEYS } from './glyphs.js';

export const RING_COLORS = ['#0755BB', '#8A2B20', '#2E6B5E', '#9C6B1F', '#5B3A6E', '#3A3F47'];

const ASPECT_COLORS = {
  conjunction: '#6B6E73',
  sextile: '#2E6B5E',
  square: '#C0392B',
  trine: '#0755BB',
  opposition: '#8A2B20',
};

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

const CX = 500, CY = 500;
const R_RIM = 496, R_ZOD_IN = 434, R_TICK_IN = 421, R_HUB = 166;

const DEG = Math.PI / 180;
const norm = d => ((d % 360) + 360) % 360;

function pt(angleDeg, r) {
  const a = angleDeg * DEG;
  return [CX + r * Math.cos(a), CY - r * Math.sin(a)];
}
const P = (angleDeg, r) => pt(angleDeg, r).map(v => v.toFixed(2)).join(',');

function annularSector(a1, a2, r1, r2) {
  const [x1, y1] = pt(a1, r2), [x2, y2] = pt(a2, r2);
  const [x3, y3] = pt(a2, r1), [x4, y4] = pt(a1, r1);
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r2} ${r2} 0 0 0 ${x2.toFixed(2)} ${y2.toFixed(2)} `
    + `L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${r1} ${r1} 0 0 1 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
}

// Fan out overlapping glyphs within a ring. Returns map key → display angle.
function spreadAngles(planets, screenOf, minSep) {
  const items = planets.map(p => ({ key: p.key, a: norm(screenOf(p.lon)) }))
    .sort((u, v) => u.a - v.a);
  const clusters = [];
  for (const it of items) {
    const last = clusters[clusters.length - 1];
    if (last && it.a - last.items[last.items.length - 1].a < minSep) last.items.push(it);
    else clusters.push({ items: [it] });
  }
  const out = {};
  for (const c of clusters) {
    const n = c.items.length;
    const mean = c.items.reduce((s, i) => s + i.a, 0) / n;
    c.items.forEach((it, idx) => { out[it.key] = mean + (idx - (n - 1) / 2) * minSep; });
  }
  return out;
}

// model: { rings: [{label, color, chart}], anchorLon, showHouses, aspects }
export function renderWheel(model) {
  const { rings, anchorLon, showHouses, aspects } = model;
  const screenOf = lon => 180 + (lon - anchorLon);
  const g = [];

  g.push(`<circle cx="${CX}" cy="${CY}" r="${R_RIM}" class="w-line" />`);
  g.push(`<circle cx="${CX}" cy="${CY}" r="${R_ZOD_IN}" class="w-line" />`);
  g.push(`<circle cx="${CX}" cy="${CY}" r="${R_TICK_IN}" class="w-hair" />`);
  g.push(`<circle cx="${CX}" cy="${CY}" r="${R_HUB}" class="w-line" />`);

  // Zodiac band: alternating plaster shading, separators, glyphs.
  for (let s = 0; s < 12; s++) {
    const a1 = screenOf(s * 30), a2 = screenOf(s * 30 + 30);
    if (s % 2 === 0) g.push(`<path d="${annularSector(a1, a2, R_ZOD_IN, R_RIM)}" class="w-signfill" />`);
    g.push(`<line x1="${P(a1, R_ZOD_IN).split(',')[0]}" y1="${P(a1, R_ZOD_IN).split(',')[1]}" x2="${P(a1, R_RIM).split(',')[0]}" y2="${P(a1, R_RIM).split(',')[1]}" class="w-line" />`);
    const [gx, gy] = pt(screenOf(s * 30 + 15), (R_RIM + R_ZOD_IN) / 2);
    g.push(glyphMarkup(SIGN_KEYS[s], gx, gy, 25, 'var(--ink)'));
  }

  // Degree ticks every 5° / 10°.
  for (let d = 0; d < 360; d += 5) {
    const a = screenOf(d);
    const len = d % 10 === 0 ? 13 : 7;
    const [x1, y1] = pt(a, R_ZOD_IN), [x2, y2] = pt(a, R_ZOD_IN - len);
    g.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="w-hair" />`);
  }

  // Ring band separators.
  const n = rings.length;
  const bandT = (R_TICK_IN - R_HUB) / n;
  for (let i = 1; i < n; i++) {
    g.push(`<circle cx="${CX}" cy="${CY}" r="${(R_HUB + i * bandT).toFixed(1)}" class="w-hair" />`);
  }

  // Houses from ring 1.
  const base = rings[0].chart;
  if (showHouses && base.cusps) {
    for (let h = 0; h < 12; h++) {
      const a = screenOf(base.cusps[h]);
      const major = h === 0 || h === 3 || h === 6 || h === 9;
      const [x1, y1] = pt(a, R_HUB), [x2, y2] = pt(a, R_TICK_IN);
      g.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="${major ? 'w-cusp-major' : 'w-cusp'}" />`);
      const mid = screenOf(base.cusps[h] + norm(base.cusps[(h + 1) % 12] - base.cusps[h]) / 2);
      const [nx, ny] = pt(mid, R_HUB + 16);
      g.push(`<text x="${nx.toFixed(1)}" y="${ny.toFixed(1)}" class="w-housenum">${ROMAN[h]}</text>`);
    }
  }

  // Planets per ring.
  rings.forEach((ring, i) => {
    const rIn = R_HUB + i * bandT, rOut = R_HUB + (i + 1) * bandT;
    const minSep = Math.max(8.5, 1500 / (rIn + bandT / 2));
    const items = [...ring.chart.planets];
    if (!ring.chart.houseless && ring.chart.asc != null) {
      items.push({ key: '__ac', glyph: 'AC', lon: ring.chart.asc, isAngle: true });
      items.push({ key: '__dc', glyph: 'DC', lon: norm(ring.chart.asc + 180), isAngle: true });
      items.push({ key: '__mc', glyph: 'MC', lon: ring.chart.mc, isAngle: true });
      items.push({ key: '__ic', glyph: 'IC', lon: norm(ring.chart.mc + 180), isAngle: true });
    }
    const disp = spreadAngles(items, screenOf, minSep);
    const showMin = n <= 3;
    for (const p of items) {
      const trueA = screenOf(p.lon);
      const dispA = disp[p.key] ?? trueA;
      const [tx1, ty1] = pt(trueA, rOut), [tx2, ty2] = pt(trueA, rOut - 8);
      g.push(`<line x1="${tx1.toFixed(1)}" y1="${ty1.toFixed(1)}" x2="${tx2.toFixed(1)}" y2="${ty2.toFixed(1)}" stroke="${ring.color}" stroke-width="2" />`);
      const rGlyph = rIn + bandT * 0.44;
      const glyphPx = Math.min(32, Math.max(17, bandT * 0.62)).toFixed(0);
      const anglePx = Math.min(18, Math.max(11, bandT * 0.36)).toFixed(0);
      const degPx = Math.min(15, Math.max(10, bandT * 0.3)).toFixed(0);
      const [gx, gy] = pt(dispA, rGlyph);
      if (p.isAngle) {
        g.push(`<text x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" class="w-anglemark" style="font-size:${anglePx}px" fill="${ring.color}">${p.glyph}</text>`);
      } else {
        const gm = glyphMarkup(p.key, gx, gy, glyphPx * 0.72, ring.color);
        g.push(gm || `<text x="${gx.toFixed(1)}" y="${gy.toFixed(1)}" class="w-planet" style="font-size:${glyphPx}px" fill="${ring.color}">${p.glyph}</text>`);
      }
      const f = formatLon(p.lon);
      const [dx, dy] = pt(dispA, rIn + bandT * 0.78);
      const degText = showMin ? `${f.deg}°${String(f.min).padStart(2, '0')}` : `${f.deg}°`;
      g.push(`<text x="${dx.toFixed(1)}" y="${dy.toFixed(1)}" class="w-deg" style="font-size:${degPx}px" fill="${ring.color}">${degText}${p.retro ? ' ℞' : ''}</text>`);
      if (Math.abs(((dispA - trueA + 540) % 360) - 180) > 2.5) {
        const [cx1, cy1] = pt(trueA, rOut - 8), [cx2, cy2] = pt(dispA, rIn + bandT * 0.9);
        g.push(`<line x1="${cx1.toFixed(1)}" y1="${cy1.toFixed(1)}" x2="${cx2.toFixed(1)}" y2="${cy2.toFixed(1)}" class="w-hair" />`);
      }
    }
  });

  // Aspect lines in the hub.
  if (aspects && aspects.length) {
    for (const asp of aspects) {
      const [x1, y1] = pt(screenOf(asp.a.lon), R_HUB - 4);
      const [x2, y2] = pt(screenOf(asp.b.lon), R_HUB - 4);
      const w = (2.2 - asp.orb * 0.18).toFixed(2);
      g.push(`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${ASPECT_COLORS[asp.type]}" stroke-width="${w}" opacity="0.85" />`);
    }
  }

  return `<svg viewBox="0 0 1000 1000" xmlns="http://www.w3.org/2000/svg" class="wheel-svg">${g.join('\n')}</svg>`;
}
