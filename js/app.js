// Castid — application shell: fractal pane grid, casting forms, ring
// management, time animation, and persistence.

import { computeChart, computeAspects, findSunrise, findSunReturn, formatLon, houseOf, sunLongitude, directedAngles } from './ephemeris.js';
import { searchPlaces, localToUtcMs, utcToLocalParts, formatInTz, addUnit, tzOffsetMs } from './geo.js';
import { renderWheel, RING_COLORS } from './wheel.js';
import { glyphHtml, SIGN_KEYS } from './glyphs.js';
import { LOTS, computeLots, isDayChart, releasing } from './releasing.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MAX_PANES = 12; // one per sign, one per month
const MAX_RINGS = 6;
const STORE_KEY = 'castid-state-v1';

let state = { panes: [] };
let nextId = 1;
const anims = new Map(); // paneId → {timer, ringIdx, unit, mult, dir}

// ---------------------------------------------------------------- persistence

function persist() {
  const slim = {
    nextId,
    panes: state.panes.map(p => ({
      id: p.id, title: p.title, aspectMode: p.aspectMode, expanded: p.expanded, sideCollapsed: p.sideCollapsed, lot: p.lot,
      rings: p.rings.map(r => ({
        name: r.name, kind: r.kind, parts: r.parts, unknown: r.unknown, unknownMode: r.unknownMode,
        sunrise: r.sunrise, place: r.place, houseSystem: r.houseSystem,
        planetSet: r.planetSet, utcMs: r.utcMs,
      })),
    })),
  };
  try { localStorage.setItem(STORE_KEY, JSON.stringify(slim)); } catch { /* full/blocked */ }
}

function restore() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const slim = JSON.parse(raw);
    nextId = slim.nextId || 1;
    state.panes = (slim.panes || []).map(p => {
      const rings = [];
      for (const r of p.rings) {
        const rc = { ...r };
        computeRing(rc, rings[0]);
        rings.push(rc);
      }
      return { ...p, draft: null, rings };
    });
  } catch { state.panes = []; }
}

// ---------------------------------------------------------------- chart math

const YEAR_DAYS = 365.2425;
const normDeg = d => ((d % 360) + 360) % 360;

// Secondary progressions: a day for a year. Solar arc: every natal point
// advanced by the progressed Sun's arc. Both are derived from ring 1 (`base`)
// and re-derive whenever their target moment (rc.utcMs) moves.
function computeDerived(rc, base) {
  if (!base || !base.chart) return rc;
  if (rc.utcMs == null) rc.utcMs = Date.now();
  const pMs = base.utcMs + (rc.utcMs - base.utcMs) / YEAR_DAYS;
  if (rc.kind === 'progressed') {
    // Planets a-day-for-a-year; angles & cusps solar-arc directed from natal.
    rc.chart = computeChart({
      utcMs: pMs, lat: base.place.lat, lon: base.place.lon,
      houseSystem: base.houseSystem, planetSet: base.planetSet,
      houseless: true,
    });
    if (!base.chart.houseless && base.chart.asc != null) {
      const natalSun = base.chart.planets.find(p => p.key === 'sun');
      const arc = normDeg(sunLongitude(pMs) - natalSun.lon);
      const dir = directedAngles(base.chart, arc, base.place.lat, base.utcMs);
      rc.chart.asc = dir.asc; rc.chart.mc = dir.mc; rc.chart.cusps = dir.cusps;
      rc.chart.houseless = false;
      for (const p of rc.chart.planets) p.house = houseOf(p.lon, dir.cusps);
    }
  } else {
    const natalSun = base.chart.planets.find(p => p.key === 'sun');
    const arc = normDeg(sunLongitude(pMs) - natalSun.lon);
    const b = base.chart;
    rc.chart = {
      planets: b.planets.map(p => ({ ...p, lon: normDeg(p.lon + arc), retro: false, house: null })),
      asc: b.asc == null ? null : normDeg(b.asc + arc),
      mc: b.mc == null ? null : normDeg(b.mc + arc),
      cusps: b.cusps ? b.cusps.map(c => normDeg(c + arc)) : null,
      houseless: b.houseless, houseSystem: b.houseSystem, notes: [], utcMs: pMs,
    };
  }
  return rc;
}

function computeRing(rc, base) {
  if (rc.kind === 'progressed' || rc.kind === 'solararc') return computeDerived(rc, base);
  const { place } = rc;
  if (rc.utcMs == null) {
    if (rc.unknown && rc.unknownMode === 'sunrise') {
      const midnight = localToUtcMs({ ...rc.parts, h: 0, mi: 0, s: 0 }, place.tz);
      const rise = findSunrise(midnight, place.lat, place.lon);
      if (rise != null) { rc.utcMs = rise; rc.sunrise = true; }
      else { rc.utcMs = localToUtcMs({ ...rc.parts, h: 12, mi: 0, s: 0 }, place.tz); rc.sunrise = false; }
    } else if (rc.unknown) {
      rc.utcMs = localToUtcMs({ ...rc.parts, h: 12, mi: 0, s: 0 }, place.tz);
    } else {
      rc.utcMs = localToUtcMs(rc.parts, place.tz);
    }
  }
  const houseless = rc.unknown && !(rc.sunrise);
  rc.chart = computeChart({
    utcMs: rc.utcMs, lat: place.lat, lon: place.lon,
    houseSystem: rc.houseSystem, planetSet: rc.planetSet, houseless,
  });
  return rc;
}

// ------------------------------------------------------------------- helpers

const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function debounce(fn, ms) {
  let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function nowPartsFor(tz) {
  return utcToLocalParts(Date.now(), tz || Intl.DateTimeFormat().resolvedOptions().timeZone);
}

function placeLabel(pl) {
  if (!pl) return '';
  const bits = [pl.name, pl.admin, pl.country].filter(Boolean);
  return bits.join(', ');
}

// ------------------------------------------------------------------- render

function render() {
  const root = $('#panes');
  root.className = 'panes n' + Math.min(state.panes.length, MAX_PANES);
  root.innerHTML = '';
  state.panes.forEach((pane, idx) => root.appendChild(renderPane(pane, idx)));
  const addBtn = $('#add-pane');
  addBtn.style.display = state.panes.some(p => p.rings.length) ? '' : 'none';
  addBtn.disabled = state.panes.length >= MAX_PANES;
  $('#empty-hint').style.display = state.panes.length ? 'none' : 'block';
}

function renderPane(pane, idx) {
  const el = document.createElement('section');
  el.className = 'pane' + (pane.expanded ? ' expanded' : '');
  el.dataset.id = pane.id;
  const title = pane.title || (pane.rings[0] ? pane.rings[0].name : 'UNCAST');
  el.innerHTML = `
    <header class="pane-head">
      <span class="pane-idx">CHART · ${ROMAN[idx] || idx + 1}</span>
      <span class="pane-title">${esc(title)}</span>
      <span class="pane-actions">
        ${pane.rings.length && !pane.draft ? `<button data-act="panel" title="${pane.sideCollapsed ? 'show the side panel' : 'hide the side panel — full wheel'}">${pane.sideCollapsed ? '◧' : '◨'}</button>` : ''}
        <button data-act="expand" title="expand / contract">${pane.expanded ? '⊟' : '⊞'}</button>
        <button data-act="dup" title="duplicate this chart window">⧉</button>
        <button data-act="close" title="close this chart window">✕</button>
      </span>
    </header>
    <div class="pane-body"></div>`;
  const body = $('.pane-body', el);
  if (pane.draft) body.appendChild(renderForm(pane));
  else if (pane.rings.length) body.appendChild(renderWheelView(pane));
  else { pane.draft = newDraft(pane); body.appendChild(renderForm(pane)); }

  $('.pane-actions', el).addEventListener('click', e => {
    const act = e.target.dataset.act;
    if (!act) return;
    if (act === 'close') {
      if (pane.rings.length && !confirm('Close this chart window?')) return;
      stopAnim(pane.id);
      state.panes = state.panes.filter(p => p.id !== pane.id);
      if (!state.panes.length) {
        state.panes.push({ id: nextId++, rings: [], aspectMode: 'in:0', expanded: false, draft: null });
      }
    } else if (act === 'dup') {
      if (state.panes.length >= MAX_PANES) return;
      const ringsCopy = [];
      for (const r of pane.rings) {
        const rc = JSON.parse(JSON.stringify({
          name: r.name, kind: r.kind, parts: r.parts, unknown: r.unknown, unknownMode: r.unknownMode,
          sunrise: r.sunrise, place: r.place, houseSystem: r.houseSystem,
          planetSet: r.planetSet, utcMs: r.utcMs,
        }));
        computeRing(rc, ringsCopy[0]);
        ringsCopy.push(rc);
      }
      const copy = {
        id: nextId++, title: pane.title, aspectMode: pane.aspectMode, lot: pane.lot, expanded: false, draft: null,
        rings: ringsCopy,
      };
      state.panes.splice(idx + 1, 0, copy);
    } else if (act === 'expand') {
      pane.expanded = !pane.expanded;
    } else if (act === 'panel') {
      pane.sideCollapsed = !pane.sideCollapsed;
    }
    persist(); render();
    if (act === 'expand' && pane.expanded) {
      // Wait a beat so the rebuilt layout is committed, scroll smoothly,
      // and jump directly if smooth scrolling is unavailable.
      setTimeout(() => {
        const el = document.querySelector(`.pane[data-id="${pane.id}"]`);
        if (!el) return;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setTimeout(() => {
          if (Math.abs(el.getBoundingClientRect().y) > 300) {
            el.scrollIntoView({ behavior: 'auto', block: 'start' });
          }
        }, 600);
      }, 30);
    }
  });
  return el;
}

function newDraft(pane, prefill) {
  const base = pane.rings[0];
  const tz = prefill?.place?.tz || base?.place?.tz;
  const now = nowPartsFor(tz);
  return {
    editIndex: prefill?.editIndex ?? null,
    name: prefill?.name || '',
    parts: prefill?.parts || { y: now.y, mo: now.mo, d: now.d, h: now.h, mi: now.mi, s: 0 },
    unknown: prefill?.unknown || false,
    unknownMode: prefill?.unknownMode || 'noon',
    place: prefill?.place || base?.place || null,
    houseSystem: prefill?.houseSystem || base?.houseSystem || 'placidus',
    planetSet: prefill?.planetSet || base?.planetSet || 'modern',
    results: [],
  };
}

function renderForm(pane) {
  const d = pane.draft;
  const wrap = document.createElement('div');
  wrap.className = 'cast-form';
  const pad = n => String(n).padStart(2, '0');
  const dateVal = `${String(d.parts.y).padStart(4, '0')}-${pad(d.parts.mo)}-${pad(d.parts.d)}`;
  const timeVal = `${pad(d.parts.h)}:${pad(d.parts.mi)}:${pad(d.parts.s || 0)}`;
  const editing = d.editIndex != null;
  const isNewRing = !editing && pane.rings.length > 0;
  wrap.innerHTML = `
    <div class="form-title">${editing ? 'EDIT RING' : isNewRing ? 'ADD RING' : 'CAST A CHART'}</div>
    <label class="f-label">NAME
      <input type="text" id="f-name" value="${esc(d.name)}" placeholder="e.g. Hypatia · Natal" autocomplete="off" />
    </label>
    <div class="f-row">
      <label class="f-label">DATE <input type="date" id="f-date" value="${dateVal}" /></label>
      <label class="f-label ${d.unknown ? 'f-dim' : ''}">TIME (LOCAL)
        <input type="time" id="f-time" step="1" value="${timeVal}" ${d.unknown ? 'disabled' : ''} />
      </label>
    </div>
    <div class="f-row">
      <label class="f-check"><input type="checkbox" id="f-unknown" ${d.unknown ? 'checked' : ''} /> UNKNOWN TIME</label>
      <label class="f-label" id="f-unkmode-wrap" style="${d.unknown ? '' : 'display:none'}">CAST AS
        <select id="f-unkmode">
          <option value="noon" ${d.unknownMode === 'noon' ? 'selected' : ''}>NOON · NO HOUSES</option>
          <option value="sunrise" ${d.unknownMode === 'sunrise' ? 'selected' : ''}>SUNRISE CHART</option>
        </select>
      </label>
    </div>
    <label class="f-label">LOCATION
      <input type="text" id="f-loc" placeholder="search a city…" autocomplete="off"
        value="${esc(d.place ? placeLabel(d.place) : '')}" />
      <div class="loc-results" id="f-loc-results"></div>
      <div class="loc-chosen" id="f-loc-chosen">${d.place ? locChosenText(d.place) : ''}</div>
    </label>
    <div class="f-row">
      <label class="f-label">HOUSES
        <select id="f-houses">
          <option value="placidus" ${d.houseSystem === 'placidus' ? 'selected' : ''}>PLACIDUS</option>
          <option value="whole" ${d.houseSystem === 'whole' ? 'selected' : ''}>WHOLE SIGN</option>
        </select>
      </label>
      <label class="f-label">PLANETS
        <select id="f-planets">
          <option value="traditional" ${d.planetSet === 'traditional' ? 'selected' : ''}>TRADITIONAL · VII</option>
          <option value="modern" ${d.planetSet === 'modern' ? 'selected' : ''}>MODERN · X</option>
        </select>
      </label>
    </div>
    <div class="f-actions">
      <button class="btn-solid btn-block" id="f-cast">${editing ? 'RECAST' : 'CAST'}</button>
      ${(!editing && !isNewRing) ? '<button class="btn-ghost btn-block" id="f-spread" title="cast this chart, its solar return, and one window for each of the twelve monthly revolutions of the current solar year">CAST A YEAR OF REVOLUTIONS · XII</button>' : ''}
      ${(isNewRing || editing) ? '<button class="btn-ghost btn-block" id="f-cancel">CANCEL</button>' : ''}
    </div>
    <div class="f-error" id="f-error"></div>`;

  const readParts = () => {
    const [y, mo, day] = ($('#f-date', wrap).value || dateVal).split('-').map(Number);
    const t = ($('#f-time', wrap).value || '12:00:00').split(':').map(Number);
    return { y, mo, d: day, h: t[0] || 0, mi: t[1] || 0, s: t[2] || 0 };
  };

  $('#f-unknown', wrap).addEventListener('change', e => {
    d.unknown = e.target.checked;
    d.parts = readParts(); d.name = $('#f-name', wrap).value;
    pane.draft = d; render();
  });
  $('#f-unkmode', wrap).addEventListener('change', e => { d.unknownMode = e.target.value; });
  $('#f-houses', wrap).addEventListener('change', e => { d.houseSystem = e.target.value; });
  $('#f-planets', wrap).addEventListener('change', e => { d.planetSet = e.target.value; });
  $('#f-name', wrap).addEventListener('input', e => { d.name = e.target.value; });

  const resultsEl = $('#f-loc-results', wrap);
  const doSearch = debounce(async q => {
    if (q.trim().length < 2) { resultsEl.innerHTML = ''; return; }
    try {
      const places = await searchPlaces(q);
      resultsEl.innerHTML = places.map((pl, i) =>
        `<button class="loc-opt" data-i="${i}">${esc(placeLabel(pl))} <span class="loc-tz">${esc(pl.tz)}</span></button>`).join('');
      resultsEl._places = places;
    } catch {
      resultsEl.innerHTML = '<div class="loc-err">search unavailable — check connection</div>';
    }
  }, 350);
  $('#f-loc', wrap).addEventListener('input', e => doSearch(e.target.value));
  resultsEl.addEventListener('click', e => {
    const btn = e.target.closest('.loc-opt');
    if (!btn) return;
    d.place = resultsEl._places[+btn.dataset.i];
    $('#f-loc', wrap).value = placeLabel(d.place);
    $('#f-loc-chosen', wrap).innerHTML = locChosenText(d.place);
    resultsEl.innerHTML = '';
  });

  const cancelBtn = $('#f-cancel', wrap);
  if (cancelBtn) cancelBtn.addEventListener('click', () => { pane.draft = null; render(); });

  $('#f-cast', wrap).addEventListener('click', () => {
    d.parts = readParts(); d.name = $('#f-name', wrap).value;
    if (!d.place) { $('#f-error', wrap).textContent = 'CHOOSE A LOCATION FIRST'; return; }
    if (!d.parts.y || !d.parts.mo || !d.parts.d) { $('#f-error', wrap).textContent = 'DATE IS INCOMPLETE'; return; }
    const rc = {
      name: d.name.trim() || (pane.rings.length ? `Ring ${pane.rings.length + 1}` : 'Untitled'),
      parts: d.parts, unknown: d.unknown, unknownMode: d.unknownMode, sunrise: false,
      place: d.place, houseSystem: d.houseSystem, planetSet: d.planetSet, utcMs: null,
    };
    try { computeRing(rc); } catch (err) {
      $('#f-error', wrap).textContent = 'COULD NOT CAST — ' + String(err.message || err).toUpperCase();
      return;
    }
    stopAnim(pane.id);
    if (d.editIndex != null) pane.rings[d.editIndex] = rc;
    else pane.rings.push(rc);
    if (d.editIndex === 0) {
      for (let i = 1; i < pane.rings.length; i++) {
        const r = pane.rings[i];
        if (r.kind === 'progressed' || r.kind === 'solararc') computeDerived(r, rc);
      }
    }
    pane.draft = null;
    if (!pane.aspectMode) pane.aspectMode = 'in:0';
    persist(); render();
  });

  // A year of revolutions: this chart + its solar return + one window per
  // monthly revolution (transiting Sun at the natal Sun's degree in each sign).
  const spreadBtn = $('#f-spread', wrap);
  if (spreadBtn) spreadBtn.addEventListener('click', () => {
    d.parts = readParts(); d.name = $('#f-name', wrap).value;
    if (!d.place) { $('#f-error', wrap).textContent = 'CHOOSE A LOCATION FIRST'; return; }
    if (!d.parts.y || !d.parts.mo || !d.parts.d) { $('#f-error', wrap).textContent = 'DATE IS INCOMPLETE'; return; }
    const baseName = d.name.trim() || 'Untitled';
    const natalProto = {
      name: baseName, parts: d.parts, unknown: d.unknown, unknownMode: d.unknownMode, sunrise: false,
      place: d.place, houseSystem: d.houseSystem, planetSet: d.planetSet, utcMs: null,
    };
    let natal0;
    try { natal0 = computeRing(JSON.parse(JSON.stringify(natalProto))); } catch (err) {
      $('#f-error', wrap).textContent = 'COULD NOT CAST — ' + String(err.message || err).toUpperCase();
      return;
    }
    const natalSun = natal0.chart.planets.find(p => p.key === 'sun').lon;
    const sr = findSunReturn(natalSun, Date.now() - 370 * 86400e3, 375);
    if (sr == null) { $('#f-error', wrap).textContent = 'COULD NOT FIND THE SOLAR RETURN'; return; }
    const moments = [sr];
    for (let k = 1; k < 12; k++) {
      const m = findSunReturn(normDeg(natalSun + 30 * k), moments[k - 1] + 86400e3, 45);
      if (m == null) { $('#f-error', wrap).textContent = 'COULD NOT COMPUTE ALL XII REVOLUTIONS'; return; }
      moments.push(m);
    }
    const mkRadixRing = (name, ms) => {
      const rc = {
        name, parts: utcToLocalParts(ms, d.place.tz), unknown: false, unknownMode: 'noon',
        sunrise: false, place: d.place, houseSystem: d.houseSystem, planetSet: d.planetSet, utcMs: ms,
      };
      return computeRing(rc);
    };
    const srYear = utcToLocalParts(sr, d.place.tz).y;
    stopAnim(pane.id);
    const newPanes = moments.map(ms => {
      const rings = [computeRing(JSON.parse(JSON.stringify(natalProto)))];
      rings.push(mkRadixRing(`SR ${srYear}`, sr));
      if (Math.abs(ms - sr) > 60e3) rings.push(mkRadixRing('Monthly Rev', ms));
      const momentRing = rings[rings.length - 1];
      const f = formatLon(momentRing.chart.planets.find(p => p.key === 'sun').lon);
      const lp = utcToLocalParts(ms, d.place.tz);
      const title = `${baseName} · ${MONTHS[lp.mo - 1]} ${lp.d} · ${f.sign.glyph}${f.deg}° · ${lp.y}`;
      return { id: nextId++, title, aspectMode: 'in:0', expanded: false, draft: null, rings };
    });
    pane.rings = newPanes[0].rings;
    pane.title = newPanes[0].title;
    pane.aspectMode = 'in:0';
    pane.draft = null;
    const idx = state.panes.indexOf(pane);
    state.panes.splice(idx + 1, 0, ...newPanes.slice(1));
    persist(); render();
  });
  return wrap;
}

function locChosenText(pl) {
  const ns = pl.lat >= 0 ? 'N' : 'S', ew = pl.lon >= 0 ? 'E' : 'W';
  return `${Math.abs(pl.lat).toFixed(2)}° ${ns} · ${Math.abs(pl.lon).toFixed(2)}° ${ew} · ${esc(pl.tz)}`;
}

// ---------------------------------------------------------------- wheel view

function wheelModel(pane) {
  const rings = pane.rings.map((rc, i) => ({
    label: rc.name, color: RING_COLORS[i], chart: rc.chart,
  }));
  const base = pane.rings[0].chart;
  const anchorLon = base.houseless ? 0 : base.asc;
  let aspects = [];
  const m = pane.aspectMode || 'in:0';
  if (m.startsWith('in:')) {
    const i = +m.slice(3);
    if (rings[i]) aspects = computeAspects(rings[i].chart.planets);
  } else if (m.startsWith('x:')) {
    const [, a, b] = m.split(':').map(Number);
    if (rings[a] && rings[b]) aspects = computeAspects(rings[a].chart.planets, rings[b].chart.planets);
  }
  return { rings, anchorLon, showHouses: !base.houseless, aspects };
}

function renderWheelView(pane) {
  const wrap = document.createElement('div');
  wrap.className = 'wheel-wrap' + (pane.sideCollapsed ? ' nosides' : '');
  const anim = anims.get(pane.id);
  const animRing = anim ? anim.ringIdx : pane.rings.length - 1;
  const ringChips = pane.rings.map((rc, i) => `
    <div class="ring-chip" style="--rc:${RING_COLORS[i]}">
      <span class="ring-dot"></span>
      <span class="ring-name">${esc(rc.name)}</span>
      <span class="ring-when">${formatInTz(rc.utcMs, rc.place.tz, false)}${rc.kind === 'progressed' ? ' · PROGRESSED' : rc.kind === 'solararc' ? ' · SOLAR ARC' : rc.unknown ? (rc.sunrise ? ' · SUNRISE' : ' · NOON, NO HOUSES') : ''}</span>
      <span class="ring-acts">
        ${(!rc.kind || rc.kind === 'radix') ? `<button data-act="edit" data-i="${i}" title="edit">✎</button>` : ''}
        ${i > 0 ? `<button data-act="del" data-i="${i}" title="remove ring">✕</button>` : ''}
      </span>
    </div>`).join('');

  const aspectOpts = [`<option value="off" ${pane.aspectMode === 'off' ? 'selected' : ''}>OFF</option>`];
  pane.rings.forEach((rc, i) => {
    aspectOpts.push(`<option value="in:${i}" ${pane.aspectMode === 'in:' + i ? 'selected' : ''}>WITHIN · ${esc(rc.name.toUpperCase())}</option>`);
  });
  for (let k = 1; k < pane.rings.length; k++) {
    aspectOpts.push(`<option value="x:0:${k}" ${pane.aspectMode === `x:0:${k}` ? 'selected' : ''}>${esc(pane.rings[0].name.toUpperCase())} × ${esc(pane.rings[k].name.toUpperCase())}</option>`);
  }

  const ringSel = pane.rings.map((rc, i) =>
    `<option value="${i}" ${i === animRing ? 'selected' : ''}>${esc(rc.name.toUpperCase())}</option>`).join('');

  const notes = pane.rings.flatMap((rc, i) => rc.chart.notes.map(n => `${rc.name}: ${n}`));

  wrap.innerHTML = `
    <div class="wheel-box">${renderWheel(wheelModel(pane))}</div>
    <aside class="side">
      <div class="side-sec">
        <div class="side-label">RINGS · ${pane.rings.length} OF ${MAX_RINGS}</div>
        ${ringChips}
        <div class="ring-add">
          <button class="btn-ghost" data-act="addring" ${pane.rings.length >= MAX_RINGS ? 'disabled' : ''}>+ ADD RING</button>
          <button class="btn-ghost" data-act="transits" ${pane.rings.length >= MAX_RINGS ? 'disabled' : ''}>TRANSITS NOW</button>
          <button class="btn-ghost" data-act="progressed" ${pane.rings.length >= MAX_RINGS ? 'disabled' : ''}>PROGRESSED</button>
          <button class="btn-ghost" data-act="solararc" ${pane.rings.length >= MAX_RINGS ? 'disabled' : ''}>SOLAR ARC</button>
        </div>
      </div>
      <div class="side-sec">
        <div class="side-label">ASPECTS</div>
        <select id="aspect-mode">${aspectOpts.join('')}</select>
      </div>
      <div class="side-sec">
        <div class="side-label">ANIMATE</div>
        <div class="anim-row">
          <select id="anim-ring">${ringSel}</select>
          <select id="anim-unit">
            ${['second', 'minute', 'hour', 'day', 'week', 'month', 'year'].map(u =>
              `<option value="${u}" ${(anim?.unit || 'day') === u ? 'selected' : ''}>${u.toUpperCase()}S</option>`).join('')}
          </select>
          <input type="number" id="anim-mult" value="${anim?.mult || 1}" min="1" max="999" title="step size" />
        </div>
        <div class="anim-row">
          <button class="btn-ghost" data-act="stepback" title="step back">−1</button>
          <button class="btn-ghost" data-act="stepfwd" title="step forward">+1</button>
          <button class="btn-ghost" data-act="playback" title="play backward">◂◂</button>
          <button class="btn-solid" data-act="play">${anim ? 'STOP' : 'PLAY ▸'}</button>
        </div>
        <div class="anim-row">
          <input type="datetime-local" id="anim-goto" step="1" value="${gotoValue(pane, animRing)}" title="jump the selected ring to an exact moment (its local time)" />
          <button class="btn-ghost" data-act="goto">GO</button>
        </div>
        <div class="anim-readout" id="anim-readout">${animReadout(pane, animRing)}</div>
      </div>
      <div class="side-sec tables">${dataTables(pane)}</div>
      <div class="side-sec releasing">${releasingPanel(pane)}</div>
      ${notes.length ? `<div class="side-sec notes">${notes.map(esc).join('<br>')}</div>` : ''}
    </aside>`;

  const liveAnim = anims.get(pane.id);
  if (liveAnim) liveAnim.wrap = wrap; // re-point a running animation at the fresh DOM

  wrap.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'edit') {
      const i = +btn.dataset.i;
      const rc = pane.rings[i];
      stopAnim(pane.id);
      pane.draft = newDraft(pane, { ...rc, editIndex: i });
      render();
    } else if (act === 'del') {
      stopAnim(pane.id);
      pane.rings.splice(+btn.dataset.i, 1);
      pane.aspectMode = 'in:0';
      persist(); render();
    } else if (act === 'addring') {
      stopAnim(pane.id);
      pane.draft = newDraft(pane);
      render();
    } else if (act === 'transits') {
      const base = pane.rings[0];
      const rc = {
        name: 'Transits', parts: nowPartsFor(base.place.tz), unknown: false, unknownMode: 'noon',
        sunrise: false, place: base.place, houseSystem: base.houseSystem,
        planetSet: base.planetSet, utcMs: null,
      };
      computeRing(rc);
      pane.rings.push(rc);
      persist(); render();
    } else if (act === 'progressed' || act === 'solararc') {
      const base = pane.rings[0];
      const rc = {
        name: act === 'progressed' ? 'Progressed' : 'Solar Arc', kind: act,
        parts: nowPartsFor(base.place.tz), unknown: false, unknownMode: 'noon', sunrise: false,
        place: base.place, houseSystem: base.houseSystem, planetSet: base.planetSet,
        utcMs: Date.now(),
      };
      computeRing(rc, base);
      pane.rings.push(rc);
      persist(); render();
    } else if (act === 'goto') {
      const idx = +($('#anim-ring', wrap)?.value ?? pane.rings.length - 1);
      const rc = pane.rings[idx];
      const v = $('#anim-goto', wrap).value;
      if (!rc || !v) return;
      const [ds, ts] = v.split('T');
      const [y, mo, day] = ds.split('-').map(Number);
      const t = (ts || '00:00:00').split(':').map(Number);
      rc.utcMs = localToUtcMs({ y, mo, d: day, h: t[0] || 0, mi: t[1] || 0, s: t[2] || 0 }, rc.place.tz);
      rc.parts = utcToLocalParts(rc.utcMs, rc.place.tz);
      computeRingInPlace(pane, rc);
      refreshWheelOnly(pane, wrap);
      persist();
    } else if (act === 'play') {
      if (anims.get(pane.id)) stopAnim(pane.id, pane); else startAnim(pane, wrap, +1);
    } else if (act === 'playback') {
      stopAnim(pane.id);
      startAnim(pane, wrap, -1);
    } else if (act === 'stepfwd' || act === 'stepback') {
      stepRing(pane, wrap, act === 'stepfwd' ? 1 : -1);
    }
  });

  $('.releasing', wrap).addEventListener('change', e => {
    if (e.target.id === 'zr-lot') { pane.lot = e.target.value; persist(); }
    else if (e.target.id === 'zr-date') pane.zrDate = e.target.value || null;
    else return;
    refreshReleasing(pane, wrap);
  });

  $('#aspect-mode', wrap).addEventListener('change', e => {
    pane.aspectMode = e.target.value;
    persist();
    $('.wheel-box', wrap).innerHTML = renderWheel(wheelModel(pane));
  });
  $('#anim-ring', wrap).addEventListener('change', e => {
    const a = anims.get(pane.id);
    if (a) a.ringIdx = +e.target.value;
    $('#anim-readout', wrap).textContent = animReadout(pane, +e.target.value);
    $('#anim-goto', wrap).value = gotoValue(pane, +e.target.value);
  });
  $('#anim-unit', wrap).addEventListener('change', e => {
    const a = anims.get(pane.id); if (a) a.unit = e.target.value;
  });
  $('#anim-mult', wrap).addEventListener('change', e => {
    const a = anims.get(pane.id); if (a) a.mult = Math.max(1, +e.target.value || 1);
  });
  return wrap;
}

function gotoValue(pane, ringIdx) {
  const rc = pane.rings[ringIdx];
  if (!rc) return '';
  const p = utcToLocalParts(rc.utcMs, rc.place.tz);
  const pad = n => String(n).padStart(2, '0');
  return `${String(p.y).padStart(4, '0')}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`;
}

function animReadout(pane, ringIdx) {
  const rc = pane.rings[ringIdx];
  if (!rc) return '';
  return `${rc.name.toUpperCase()} · ${formatInTz(rc.utcMs, rc.place.tz)} (${rc.place.tz})`;
}

const PHASE_NAMES = ['NEW MOON', 'WAXING CRESCENT', 'FIRST QUARTER', 'WAXING GIBBOUS',
  'FULL MOON', 'WANING GIBBOUS', 'LAST QUARTER', 'WANING CRESCENT'];

// Phase disc drawn from the chart's own Sun→Moon angle (0 new → 180 full):
// lit portion in the ring color, waxing lights the right limb, waning the left.
function moonBadge(chart, color) {
  const sun = chart.planets.find(p => p.key === 'sun');
  const moon = chart.planets.find(p => p.key === 'moon');
  if (!sun || !moon) return '';
  const angle = normDeg(moon.lon - sun.lon);
  const k = Math.cos(angle * Math.PI / 180);
  const pct = Math.round((1 - k) / 2 * 100);
  const name = PHASE_NAMES[Math.floor(((angle + 22.5) % 360) / 45)];
  const r = 6, c = 7, rx = (Math.abs(k) * r).toFixed(2);
  const d = angle < 180
    ? `M ${c} ${c - r} A ${r} ${r} 0 0 1 ${c} ${c + r} A ${rx} ${r} 0 0 ${k > 0 ? 0 : 1} ${c} ${c - r} Z`
    : `M ${c} ${c - r} A ${r} ${r} 0 0 0 ${c} ${c + r} A ${rx} ${r} 0 0 ${k > 0 ? 1 : 0} ${c} ${c - r} Z`;
  return `<span class="moonbadge" title="${name} · ${pct}% ILLUMINATED">
    <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${color}" stroke-width="1"/><path d="${d}" fill="${color}"/></svg>
    <span>${pct}%</span></span>`;
}

function lonHtml(f) {
  return `${f.deg}° ${glyphHtml(SIGN_KEYS[f.signIndex], 11)} ${String(f.min).padStart(2, '0')}′`;
}

function dataTables(pane) {
  const baseCusps = pane.rings[0].chart.cusps;
  return pane.rings.map((rc, i) => {
    const rows = rc.chart.planets.map(p => {
      const f = formatLon(p.lon);
      const house = baseCusps ? (i === 0 ? p.house ?? houseOf(p.lon, baseCusps) : houseOf(p.lon, baseCusps)) : null;
      return `<tr><td class="t-glyph" style="color:${RING_COLORS[i]}">${glyphHtml(p.key, 13) || p.glyph}</td>
        <td>${p.name.toUpperCase()}${p.key === 'moon' ? moonBadge(rc.chart, RING_COLORS[i]) : ''}</td><td class="t-lon">${lonHtml(f)}</td>
        <td class="t-house">${house ? ROMAN[house - 1] : '—'}</td>
        <td class="t-rx">${p.retro ? '℞' : ''}</td></tr>`;
    }).join('');
    const ang = (!rc.chart.houseless && rc.chart.asc != null)
      ? `<tr><td class="t-glyph" style="color:${RING_COLORS[i]}">AC</td><td>ASCENDANT</td><td class="t-lon">${lonHtml(formatLon(rc.chart.asc))}</td><td class="t-house">${baseCusps ? ROMAN[houseOf(rc.chart.asc, baseCusps) - 1] : '—'}</td><td></td></tr>
         <tr><td class="t-glyph" style="color:${RING_COLORS[i]}">MC</td><td>MIDHEAVEN</td><td class="t-lon">${lonHtml(formatLon(rc.chart.mc))}</td><td class="t-house">${baseCusps ? ROMAN[houseOf(rc.chart.mc, baseCusps) - 1] : '—'}</td><td></td></tr>`
      : '';
    return `<details ${i === 0 ? 'open' : ''}><summary style="color:${RING_COLORS[i]}">${esc(rc.name.toUpperCase())}</summary>
      <table class="postable"><tbody>${rows}${ang}</tbody></table></details>`;
  }).join('');
}

// ---------------------------------------------------------------- releasing

// Dates are read in the birth place's clock offset at birth, held fixed, so
// a period never slides by an hour when daylight saving changes.
function releasingPanel(pane) {
  const rc = pane.rings[0];
  const head = '<div class="side-label">ZODIACAL RELEASING</div>';
  if (rc.unknown || rc.chart.asc == null) return `${head}<div class="zr-note">NEEDS A BIRTH TIME</div>`;
  const pad = n => String(n).padStart(2, '0');
  const offset = tzOffsetMs(rc.place.tz, rc.utcMs);
  const when = (ms, time) => {
    const d = new Date(ms + offset);
    const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    return time ? `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : date;
  };
  const lotKey = LOTS.some(l => l.key === pane.lot) ? pane.lot : 'spirit';
  const at = pane.zrDate ? Date.parse(pane.zrDate + 'T12:00:00Z') - offset : Date.now();
  const lots = computeLots(rc.chart);
  const levels = releasing(lots[lotKey], lots.fortune, rc.utcMs, at);
  const marks = p => `${p.peak ? '★' : ''}${p.loosed ? '<span class="zr-lb">LB</span>' : ''}`;
  const sign = p => glyphHtml(SIGN_KEYS[p.sign], 13);
  const controls = `
    <div class="anim-row">
      <select id="zr-lot" aria-label="lot">${LOTS.map(l =>
        `<option value="${l.key}" ${l.key === lotKey ? 'selected' : ''}>${l.name.toUpperCase()}</option>`).join('')}</select>
      <input type="date" id="zr-date" aria-label="as of date" title="read the periods as of this date" value="${pane.zrDate || when(at)}" />
    </div>
    <div class="zr-note">${lonHtml(formatLon(lots[lotKey]))} · ${isDayChart(rc.chart) ? 'DAY' : 'NIGHT'} CHART</div>`;
  if (!levels) return `${head}${controls}<div class="zr-note">CHOOSE A DATE AFTER BIRTH</div>`;
  const now = levels.map(({ periods, current }, i) => {
    const p = periods[current];
    return `<tr><td>L${i + 1}</td><td class="t-glyph">${sign(p)}</td><td class="zr-mark">${marks(p)}</td>
      <td class="t-lon">${when(p.start)}</td><td class="t-lon">→ ${when(p.end)}</td></tr>`;
  }).join('');
  const lists = levels.map(({ periods, current }, i) => `
    <details data-zr="${i}" ${pane.zrOpen?.includes(i) ? 'open' : ''}><summary>LEVEL ${i + 1}</summary>
      <table class="postable"><tbody>${periods.map((p, k) =>
        `<tr class="${k === current ? 'zr-now' : ''}"><td class="t-glyph">${sign(p)}</td><td class="zr-mark">${marks(p)}</td>
         <td class="t-lon">${when(p.start, i > 1)}</td></tr>`).join('')}</tbody></table></details>`).join('');
  return `${head}${controls}
    <table class="postable"><tbody>${now}</tbody></table>
    <div class="tables">${lists}</div>
    <div class="zr-note">★ PEAK · LB LOOSING OF THE BOND</div>`;
}

function refreshReleasing(pane, wrap) {
  const el = $('.releasing', wrap);
  pane.zrOpen = [...el.querySelectorAll('details[open]')].map(d => +d.dataset.zr);
  el.innerHTML = releasingPanel(pane);
}

// ---------------------------------------------------------------- animation

function refreshWheelOnly(pane, wrap) {
  $('.wheel-box', wrap).innerHTML = renderWheel(wheelModel(pane));
  const ringSel = $('#anim-ring', wrap);
  const idx = ringSel ? +ringSel.value : pane.rings.length - 1;
  $('#anim-readout', wrap).textContent = animReadout(pane, idx);
  $('.tables', wrap).innerHTML = dataTables(pane);
  if (idx === 0) refreshReleasing(pane, wrap); // only the natal ring drives the lots
}

function stepRing(pane, wrap, dir) {
  const ringSel = $('#anim-ring', wrap);
  const idx = ringSel ? +ringSel.value : pane.rings.length - 1;
  const unit = $('#anim-unit', wrap).value;
  const mult = Math.max(1, +$('#anim-mult', wrap).value || 1);
  const rc = pane.rings[idx];
  rc.utcMs = addUnit(rc.utcMs, unit, dir * mult, rc.place.tz);
  rc.parts = utcToLocalParts(rc.utcMs, rc.place.tz);
  computeRingInPlace(pane, rc);
  refreshWheelOnly(pane, wrap);
  persist();
}

function computeRingInPlace(pane, rc) {
  if (rc.kind === 'progressed' || rc.kind === 'solararc') { computeDerived(rc, pane.rings[0]); return; }
  const houseless = rc.unknown && !rc.sunrise;
  rc.chart = computeChart({
    utcMs: rc.utcMs, lat: rc.place.lat, lon: rc.place.lon,
    houseSystem: rc.houseSystem, planetSet: rc.planetSet, houseless,
  });
}

function startAnim(pane, wrap, dir) {
  const idx = +($('#anim-ring', wrap)?.value ?? pane.rings.length - 1);
  const unit = $('#anim-unit', wrap).value;
  const mult = Math.max(1, +$('#anim-mult', wrap).value || 1);
  const a = { ringIdx: idx, unit, mult, dir, lastPersist: 0, wrap };
  a.timer = setInterval(() => {
    const rc = pane.rings[a.ringIdx];
    if (!rc) { stopAnim(pane.id); return; }
    rc.utcMs = addUnit(rc.utcMs, a.unit, a.dir * a.mult, rc.place.tz);
    computeRingInPlace(pane, rc);
    refreshWheelOnly(pane, a.wrap);
    const t = Date.now();
    if (t - a.lastPersist > 3000) {
      rc.parts = utcToLocalParts(rc.utcMs, rc.place.tz);
      persist(); a.lastPersist = t;
    }
  }, 110);
  anims.set(pane.id, a);
  const playBtn = wrap.querySelector('[data-act="play"]');
  if (playBtn) playBtn.textContent = 'STOP';
}

function stopAnim(paneId, pane) {
  const a = anims.get(paneId);
  if (a) {
    clearInterval(a.timer);
    anims.delete(paneId);
    if (pane) {
      const rc = pane.rings[a.ringIdx];
      if (rc) rc.parts = utcToLocalParts(rc.utcMs, rc.place.tz);
      persist(); render();
    }
  }
}

// ------------------------------------------------------------------- boot

function addPane() {
  if (state.panes.length >= MAX_PANES) return;
  state.panes.push({ id: nextId++, rings: [], aspectMode: 'in:0', expanded: false, draft: null });
  persist(); render();
}

document.addEventListener('DOMContentLoaded', () => {
  restore();
  $('#add-pane').addEventListener('click', addPane);
  if (!state.panes.length) addPane();
  render();
});
