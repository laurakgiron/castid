# Castid — CLAUDE.md

Multi-chart astrology app: cast several multi-ring wheel charts (natal, transits, progressed, solar arc, solar returns) side by side in one page.

## Status
- **LIVE:** https://castid.app (canonical) · fallback https://castid.vercel.app
- Vercel project `castid`, team `team_TCi1DDjT6lfbfyIpLTK9yGgn`. Domain bought 2026-07-27 via Vercel dashboard (auto-renew). Purchases must go through Laura's dashboard — the MCP token can't buy.
- Last deploy: 2026-08-11 batch (square inputs, "CAST A YEAR OF REVOLUTIONS · XII", auto-fit pane grid).

## Run locally
```bash
python3 -m http.server 8421
```
from this folder, then open http://localhost:8421. (Don't use a `.claude/launch.json` launcher for this — macOS TCC blocks the launcher's Python from reading Documents; start via shell, attach the browser pane by URL.)

## Constraints
- **Zero-build, no Node/npm on this Mac.** Plain ES modules, pinned CDN imports: astronomy-engine 2.1.19 via jsDelivr `+esm`, Cinzel from Google Fonts, Open-Meteo geocoding (keyless). Never scaffold npm/Vite.
- **Deploys are full snapshots.** Every `deploy_to_vercel` call must include ALL EIGHT files — `index.html`, `css/castid.css`, `js/app.js`, `js/ephemeris.js`, `js/geo.js`, `js/wheel.js`, `js/glyphs.js`, `js/releasing.js` — in one call, or the live site breaks.
- All calculations are client-side; no astrology API.

## Files
- `index.html` — shell, tagline "CAST MULTIPLE MULTI-WHEEL CHARTS IN ONE PLACE"
- `css/castid.css` — Wild Week Athens tokens (cobalt on warm grey). Wordmark is stone-on-stone relief (#D2D1CF + text-shadow), chrome crossfade only on `(hover:hover) and (pointer:fine)`. No chrome hover elsewhere (Laura's call).
- `js/ephemeris.js` — positions, Asc/MC, Placidus + Whole Sign, mean node, aspects. Placidus verified against Raphael's Tables (London ST 0h: Asc 26°♋, cusp XI 9°♉).
- `js/geo.js` — geocoding + historical tz via Intl
- `js/wheel.js` — SVG renderer, ring colors; wheel capped to viewport height
- `js/glyphs.js` — hand-drawn SVG paths adapted from AstroChart (MIT © Matheus Alves — **keep the license comment**). South node = north node rotated 180°; AC/MC stay text. Laura wants to swap in her own Figma glyphs eventually = replace path arrays here.
- `js/releasing.js` — seven Hermetic lots (Paulus, reversed at night) + four-level zodiacal releasing with peaks and loosing of the bond. Day-chart dates verified against Astro Gold 7.1; night charts not yet checked.
- `js/app.js` — pane grid, forms, animation, localStorage under `castid-state-v1`

## Product decisions (v1, don't relitigate)
- Up to 12 panes ("chart windows"), up to 6 stacked rings per wheel.
- Mean nodes + angles per ring; unknown birth time → per-chart choice of noon-houseless or sunrise chart.
- Major aspects toggleable incl. cross-ring (natal × transit) mode; moon-phase disc beside Moon.
- PROGRESSED (day-for-a-year, solar-arc-directed angles) and SOLAR ARC quick-add rings; animate controls incl. go-to-exact-date.
- "CAST A YEAR OF REVOLUTIONS · XII" = natal + SR + monthly revolution tri-wheels (A.SearchSunLongitude).
- Square inputs/selects everywhere (appearance:none). Native picker popups are browser-owned and unstylable — custom pickers are a possible future project.
- Chiron/asteroids deferred (needs Swiss Ephemeris data). Footer "DERIVED RINGS" row removed (confusing).
- Phones: panes stack one per row (@media 700px); grid is `repeat(auto-fit, minmax(min(100%,360px),1fr))`.

## Gotchas
- If the Vercel connector returns `[]` from list_projects or 403s on deploy, the connector lost project access — Laura must re-grant it in claude.ai connector settings.
- If Documents paths start failing mid-session ("Operation not permitted"), macOS dropped the grant — ask Laura to re-grant / restart the app, don't retry.
