import './style.css';
import { VENUES, Venue, clamp, hashString, pointsFor, seriesOrder, R2D } from './core';
import { FLEET, Input, PLAYER, Race, Result, ordinal } from './race';
import { Cam, drawHud, drawLabels, drawWorld } from './render';
import { Audio } from './audio';

// ---------------------------------------------------------------------------------------------
// Settings and records, kept in this browser only.

interface Settings { autoTrim: boolean; laylines: boolean; sound: boolean }
interface Records { best: Record<string, number>; wins: number; races: number; bestPlace: number }
const load = <T,>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') }; } catch { return d; } };
const save = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const settings = load<Settings>('dirtyair.settings', { autoTrim: true, laylines: false, sound: true });
const records = load<Records>('dirtyair.records', { best: {}, wins: 0, races: 0, bestPlace: 0 });

const today = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const todayLabel = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

// ---------------------------------------------------------------------------------------------
// Canvas, camera, input

const canvas = document.getElementById('sea') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { alpha: false })!;
const ui = document.getElementById('ui') as HTMLDivElement;
const cam: Cam = { x: 0, y: 20, ppm: 10, w: 1, h: 1, dpr: 1 };
let zoom = 1;

function resize() {
  cam.dpr = Math.min(window.devicePixelRatio || 1, 2);
  cam.w = window.innerWidth; cam.h = window.innerHeight;
  canvas.width = Math.round(cam.w * cam.dpr); canvas.height = Math.round(cam.h * cam.dpr);
  canvas.style.width = cam.w + 'px'; canvas.style.height = cam.h + 'px';
}
window.addEventListener('resize', resize);
resize();

const keys = new Set<string>();
const audio = new Audio();
audio.muted = !settings.sound;

window.addEventListener('keydown', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
  keys.add(e.code);
  if (e.repeat) return;
  if (mode === 'race' && (e.code === 'Escape' || e.code === 'KeyP')) { pause(); return; }
  if (mode === 'paused' && (e.code === 'Escape' || e.code === 'KeyP')) { resume(); return; }
  if (e.code === 'KeyM') { settings.sound = !settings.sound; audio.setMuted(!settings.sound); save('dirtyair.settings', settings); }
  if (e.code === 'KeyL' && mode === 'race') { settings.laylines = !settings.laylines; save('dirtyair.settings', settings); }
  if (e.code === 'Equal' || e.code === 'NumpadAdd') zoom = clamp(zoom * 1.12, 0.55, 1.7);
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') zoom = clamp(zoom / 1.12, 0.55, 1.7);
  if (e.code === 'Enter' && mode !== 'race') (ui.querySelector('button.primary') as HTMLButtonElement | null)?.click();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => { keys.clear(); if (mode === 'race') pause(); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = clamp(zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08), 0.55, 1.7); }, { passive: false });

const input = (): Input => ({
  left: keys.has('ArrowLeft') || keys.has('KeyA'),
  right: keys.has('ArrowRight') || keys.has('KeyD'),
  sheetIn: keys.has('ArrowUp') || keys.has('KeyW'),
  easeOut: keys.has('ArrowDown') || keys.has('KeyS'),
  hike: keys.has('Space') || keys.has('ShiftLeft'),
});

// ---------------------------------------------------------------------------------------------
// Series

interface Series { kind: 'regatta' | 'single'; label: string; venues: Venue[]; seeds: number[]; idx: number; points: Map<string, number[]>; last: Result[] }
let series: Series | null = null;
let race: Race = attractRace();
type Mode = 'menu' | 'race' | 'paused' | 'results';
let mode: Mode = 'menu';

function attractRace(): Race {
  const r = new Race(VENUES[1], (Math.random() * 1e9) | 0, FLEET, true);
  for (let i = 0; i < 60 * 52; i++) r.step(1 / 60, { left: false, right: false, sheetIn: false, easeOut: false, hike: false });
  return r;
}

function newSeries(kind: Series['kind'], venues: Venue[], seedBase: string, label: string) {
  series = {
    kind, label, venues, idx: 0, last: [],
    seeds: venues.map((_, i) => hashString(`${seedBase}:${i}`)),
    points: new Map([PLAYER, ...FLEET].map((s) => [s.name, []])),
  };
  brief();
}

function startRace() {
  if (!series) return;
  audio.start();
  race = new Race(series.venues[series.idx], series.seeds[series.idx], [PLAYER, ...FLEET], settings.autoTrim);
  const p = race.player!;
  cam.x = p.x; cam.y = p.y;
  mode = 'race';
  ui.innerHTML = '';
  ui.className = '';
  canvas.focus();
}

function endRace() {
  if (!series) return;
  race.finishRest();
  const res = race.results();
  series.last = res;
  const fleet = race.boats.length;
  for (const r of res) series.points.get(r.sk.name)!.push(pointsFor(r.place, fleet));
  records.races++;
  const mine = res.find((r) => r.sk.player);
  if (mine?.place && (!records.bestPlace || mine.place < records.bestPlace)) records.bestPlace = mine.place;
  save('dirtyair.records', records);
  audio.quiet();
  mode = 'results';
  showResults();
}

function pause() {
  mode = 'paused';
  audio.quiet();
  panel(`
    <p class="kicker">Race paused</p>
    <h2>Hove to</h2>
    <div class="actions">
      <button class="primary" data-act="resume">Resume <kbd>Esc</kbd></button>
      <button data-act="restart">Restart this race</button>
      <button data-act="retire">Retire from this race <small>scores a DNF</small></button>
      <button data-act="quit">Back to the club</button>
    </div>
    ${settingsRow()}`);
}
function resume() { mode = 'race'; ui.innerHTML = ''; ui.className = ''; }

// ---------------------------------------------------------------------------------------------
// Screens

const FLAG_SVG: Record<string, string> = {
  D: '<rect width="30" height="20" fill="#f2c230"/><rect y="5" width="30" height="10" fill="#1f4aa8"/>',
  I: '<rect width="30" height="20" fill="#f2c230"/><circle cx="15" cy="10" r="5.5" fill="#101518"/>',
  R: '<rect width="30" height="20" fill="#c8202f"/><rect x="13" width="4" height="20" fill="#f2c230"/><rect y="8" width="30" height="4" fill="#f2c230"/>',
  T: '<rect width="10" height="20" fill="#c8202f"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#1f4aa8"/>',
  Y: '<rect width="30" height="20" fill="#f2c230"/><path d="M0 4 L4 0 H8 L0 8Z M0 12 L12 0 H16 L0 16Z M0 20 L20 0 H24 L4 20Z M8 20 L28 0 H30 V2 L12 20Z M16 20 L30 6 V10 L20 20Z M24 20 L30 14 V18 L28 20Z" fill="#c8202f"/>',
  A: '<rect width="15" height="20" fill="#fff"/><path d="M15 0 H30 L23 10 L30 20 H15Z" fill="#1f4aa8"/>',
};
const flagStrip = (word: string) => `<div class="flags" aria-hidden="true">${[...word].map((ch) => ch === ' ' ? '<span class="gap"></span>' : `<svg viewBox="0 0 30 20">${FLAG_SVG[ch]}</svg>`).join('')}</div>`;

function panel(html: string, cls = '') {
  ui.className = 'show ' + cls;
  ui.innerHTML = `<section class="board">${html}</section>`;
  (ui.querySelector('button.primary') as HTMLButtonElement | null)?.focus({ preventScroll: true });
}

const settingsRow = () => `
  <div class="settings">
    <label><input type="checkbox" data-set="autoTrim" ${settings.autoTrim ? 'checked' : ''}> Auto-trim <small>easier, about 3% slower</small></label>
    <label><input type="checkbox" data-set="laylines" ${settings.laylines ? 'checked' : ''}> Show laylines <kbd>L</kbd></label>
    <label><input type="checkbox" data-set="sound" ${settings.sound ? 'checked' : ''}> Sound <kbd>M</kbd></label>
  </div>`;

function title() {
  mode = 'menu';
  series = null;
  const best = records.best[today];
  panel(`
    ${flagStrip('DIRTY AIR')}
    <p class="kicker">Notice of race · ${todayLabel}</p>
    <h1>Dirty Air</h1>
    <p class="lede">Single-handed dinghy racing against seven club sailors. The wind is written on the water: dark ripples mean more pressure, and every sail leaves a cone of dead air downwind of it.</p>
    <div class="actions">
      <button class="primary" data-act="regatta">Sail today's regatta <small>3 races, 3 venues. The wind is the same for everyone today.</small></button>
      <button data-act="single">Single race <small>pick a venue, fresh wind every time</small></button>
      <button data-act="howto">How to sail <small>2 minutes, read it once</small></button>
    </div>
    ${settingsRow()}
    <p class="record">${best !== undefined ? `Today's best: <b>${best} pts</b> · ` : ''}Regattas won: <b>${records.wins}</b> · Races sailed: <b>${records.races}</b></p>
    <p class="keys"><kbd>←</kbd><kbd>→</kbd> steer · <kbd>W</kbd><kbd>S</kbd> sheet in / out · <kbd>Space</kbd> hike · <kbd>Esc</kbd> pause · wheel to zoom</p>`);
}

function singleMenu() {
  panel(`
    <p class="kicker">Single race</p>
    <h2>Choose a venue</h2>
    <div class="actions">
      ${VENUES.map((v, i) => `<button ${i === 0 ? 'class="primary"' : ''} data-venue="${i}">${v.name}<small>${v.blurb}</small></button>`).join('')}
      <button data-act="title">Back</button>
    </div>`);
}

function howto() {
  panel(`
    <p class="kicker">How to sail</p>
    <h2>Five things that win races</h2>
    <div class="howto">
      <svg viewBox="0 0 220 220" class="diagram" role="img" aria-label="Points of sail: a boat cannot sail within about 45 degrees of the wind">
        <path d="M110 110 L58 58 A74 74 0 0 1 162 58 Z" fill="#c8202f" opacity="0.18"/>
        <circle cx="110" cy="110" r="74" fill="none" stroke="#101518" stroke-width="1" stroke-dasharray="3 4"/>
        <line x1="110" y1="8" x2="110" y2="40" stroke="#101518" stroke-width="3"/><path d="M102 34 L110 48 L118 34Z" fill="#101518"/>
        <text x="122" y="22" font-size="11">wind</text>
        <text x="110" y="78" font-size="10" text-anchor="middle" fill="#c8202f">no-go zone</text>
        <g stroke="#101518" stroke-width="2"><line x1="110" y1="110" x2="58" y2="58"/><line x1="110" y1="110" x2="184" y2="110"/><line x1="110" y1="110" x2="110" y2="184"/></g>
        <text x="40" y="52" font-size="10">close-hauled 45°</text>
        <text x="168" y="102" font-size="10">reach: fastest</text>
        <text x="116" y="198" font-size="10">run</text>
        <path d="M104 104 Q110 96 116 104 L114 120 H106 Z" fill="#f2c230" stroke="#101518"/>
      </svg>
      <ol>
        <li><b>Zig-zag upwind.</b> No boat sails closer than about 45° to the wind. Steer with <kbd>←</kbd><kbd>→</kbd> and tack through the wind to change sides.</li>
        <li><b>Trim the sail.</b> Sheet in for upwind, ease out as you turn away. Watch the telltales on the TRIM panel: both streaming means it is drawing. Or switch on auto-trim.</li>
        <li><b>Read the water.</b> Dark, rippled patches are puffs: more wind, more speed. Hold <kbd>Space</kbd> to hike out in a puff, but your legs tire.</li>
        <li><b>Play the shifts.</b> The wind trace shows the wind swinging. On a header, tack: the other tack is now pointing closer to the mark.</li>
        <li><b>Keep clean air.</b> Every sail casts a wind shadow downwind of it, where the ripples go flat. Stay out of it, and put rivals in yours.</li>
      </ol>
    </div>
    <p class="rules"><b>Rules.</b> Start: be below the line when the clock hits zero, or you are OCS and must go back. Round marks leaving them to port (anticlockwise). Port tack gives way to starboard; on the same tack, the windward boat keeps clear. A foul or touching a mark costs a full circle.</p>
    <div class="actions"><button class="primary" data-act="title">Got it</button></div>`);
}

function brief() {
  if (!series) return;
  mode = 'menu';
  const v = series.venues[series.idx];
  const n = series.venues.length;
  panel(`
    ${flagStrip('DIRTY AIR')}
    <p class="kicker">Sailing instructions · ${series.kind === 'regatta' ? `Race ${series.idx + 1} of ${n}` : 'Single race'}</p>
    <h2>${v.name}</h2>
    <p class="lede">${v.blurb}</p>
    <dl class="si">
      <dt>Course</dt><dd>Windward–leeward, ${v.laps === 1 ? 'one lap' : 'two laps'}. Marks to port. Finish downwind through the start line.</dd>
      <dt>Start</dt><dd>45-second sequence: warning at 0:45, preparatory flag at 0:30, last 10 seconds on the long horn. Rules apply from 0:30.</dd>
      <dt>Wind</dt><dd>${(v.base * 1.944).toFixed(0)} knots on average${v.oscAmp >= 10 ? ', strongly oscillating' : ''}${v.drift > 0 ? ', veering steadily' : ''}.</dd>
      <dt>Fleet</dt><dd>You and seven club sailors. Low-point scoring.</dd>
    </dl>
    <div class="actions">
      <button class="primary" data-act="go">To the start line <kbd>Enter</kbd></button>
      <button data-act="quit">Back to the club</button>
    </div>
    ${settingsRow()}`);
}

function table(head: string[], rows: string[][], playerRow: number) {
  return `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr${i === playerRow ? ' class="me"' : ''}>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function showResults() {
  if (!series) return;
  const res = series.last;
  const v = series.venues[series.idx];
  const fleet = res.length;
  const mine = res.find((r) => r.sk.player)!;
  const rows = res.map((r) => [r.place ? String(r.place) : r.note, r.sk.player ? 'You' : r.sk.name, r.sk.sail, r.time !== null ? fmt(r.time) : '–', String(pointsFor(r.place, fleet))]);
  const last = series.idx === series.venues.length - 1;
  const order = seriesOrder([...series.points].map(([name, points]) => ({ name, points })));
  const standings = order.map((o, i) => [String(i + 1), o.name, series!.points.get(o.name)!.join(' · '), `<b>${o.total}</b>`]);
  const myPos = order.findIndex((o) => o.name === PLAYER.name) + 1;
  let head = mine.place ? `You finished ${ordinal(mine.place)}` : `You scored a ${mine.note}`;
  if (series.kind === 'regatta' && last) {
    head = myPos === 1 ? 'You won the regatta' : `You placed ${ordinal(myPos)} in the regatta`;
    const total = order[myPos - 1].total;
    if (records.best[today] === undefined || total < records.best[today]) records.best[today] = total;
    if (myPos === 1) records.wins++;
    save('dirtyair.records', records);
  }
  panel(`
    <p class="kicker">Results · ${v.name}${series.kind === 'regatta' ? ` · race ${series.idx + 1} of ${series.venues.length}` : ''}</p>
    <h2>${head}</h2>
    ${table(['Pos', 'Skipper', 'Sail', 'Time', 'Pts'], rows, res.indexOf(mine))}
    ${series.kind === 'regatta' ? `<h3>Series standings</h3>${table(['Pos', 'Skipper', 'Races', 'Total'], standings, myPos - 1)}` : ''}
    <div class="actions">
      ${series.kind === 'regatta' && !last ? '<button class="primary" data-act="next">Next race <kbd>Enter</kbd></button>' : ''}
      ${series.kind === 'single' ? '<button class="primary" data-act="again">Race again here <kbd>Enter</kbd></button>' : ''}
      ${series.kind === 'regatta' && last ? '<button class="primary" data-act="quit">Back to the club <kbd>Enter</kbd></button>' : '<button data-act="quit">Back to the club</button>'}
    </div>`, 'wide');
}

const fmt = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

ui.addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  const k = el.dataset.set as keyof Settings | undefined;
  if (!k) return;
  settings[k] = el.checked;
  if (k === 'sound') audio.setMuted(!el.checked);
  if (k === 'autoTrim') race.autoTrim = el.checked;
  save('dirtyair.settings', settings);
});
ui.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
  if (!btn) return;
  audio.start();
  if (btn.dataset.venue) {
    const v = VENUES[Number(btn.dataset.venue)];
    newSeries('single', [v], `${Date.now()}`, v.name);
    return;
  }
  switch (btn.dataset.act) {
    case 'regatta': newSeries('regatta', VENUES, today, `Regatta ${todayLabel}`); break;
    case 'single': singleMenu(); break;
    case 'howto': howto(); break;
    case 'title': title(); break;
    case 'go': startRace(); break;
    case 'resume': resume(); break;
    case 'restart': startRace(); break;
    case 'retire': race.retire(); endRace(); break;
    case 'quit': race = attractRace(); title(); break;
    case 'next': if (series) { series.idx++; brief(); } break;
    case 'again': if (series) { series.seeds[0] = (Math.random() * 1e9) | 0; series.points = new Map([PLAYER, ...FLEET].map((s) => [s.name, []])); brief(); } break;
  }
});

// ---------------------------------------------------------------------------------------------
// Hints for the moment

function hint(): string | null {
  const p = race.player;
  if (!p || p.finished || p.gone) return null;
  const twa = Math.abs(p.twaS) * R2D;
  if (race.t < 0) {
    if (p.y < 0) return 'You are over the line. Get back below it before the gun.';
    if (race.t < -12) return 'Stay below the line, then time a run to cross at full speed as the clock hits zero.';
    return 'Go now: build speed and hit the line as the clock reaches zero.';
  }
  if (p.ocs) return 'Dip back below the line, then cross it again to start.';
  if (p.penalty) return 'Hold ← or → until you have turned a full circle.';
  if (twa < 30) return 'In irons: the bow points into the wind. Turn away to fill the sail.';
  if (!race.autoTrim && p.trimErr > 6) return 'The sail is luffing. Sheet in with W or ↑.';
  if (!race.autoTrim && p.trimErr < -10) return 'The sail is stalled. Ease out with S or ↓.';
  if (p.shadow < 0.86) return "Dirty air: you are in another boat's wind shadow. Tack away or find a clear lane.";
  const leg = race.legOf(p);
  if (series?.idx === 0 && series.kind === 'regatta') {
    if (leg === 'windward' && race.t < 30) return 'You cannot sail straight at the mark. Zig-zag up at about 45° to the wind, tacking with ← →.';
    if (leg === 'finish' && p.leg === race.legs.length - 1) return 'Downwind: ease the sail out and steer for the dark water.';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Main loop: fixed 60 Hz simulation, drawn every frame.

let last = performance.now();
let acc = 0;
let clock = 0;
const STEP = 1 / 60;

function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;
  if (mode === 'race' || mode === 'menu' || mode === 'results') {
    acc += dt;
    const inp = mode === 'race' ? input() : { left: false, right: false, sheetIn: false, easeOut: false, hike: false };
    while (acc >= STEP) {
      race.step(STEP, inp);
      acc -= STEP;
    }
    if (mode !== 'race' && !race.player && race.t > 260) race = attractRace();
  }
  if (mode === 'race') {
    for (const s of race.sounds) audio.play(s);
    race.sounds.length = 0;
    const p = race.player!;
    audio.ambience(clamp((p.ws / race.venue.base - 0.5) / 1.0, 0, 1), clamp(p.v / 9, 0, 1), p.trimErr > 6 || Math.abs(p.twaS) * R2D < 30 ? 1 : 0);
    if (race.over || (p.finished && race.t - p.finishT > 3.5)) endRace();
  } else race.sounds.length = 0;

  // Camera
  const focus = race.player && !race.player.gone ? race.player : race.standings()[0];
  const look = mode === 'race' ? 1.4 : 0.6;
  const tx = focus.x + Math.sin(focus.h) * focus.v * look, ty = focus.y - Math.cos(focus.h) * focus.v * look;
  const k = 1 - Math.exp(-dt * (mode === 'race' ? 2.6 : 0.6));
  cam.x += (tx - cam.x) * k; cam.y += (ty - cam.y) * k;
  const basePpm = Math.min(cam.w, cam.h) / 80;
  cam.ppm += (basePpm * (mode === 'race' || mode === 'paused' ? zoom : 0.85) - cam.ppm) * Math.min(1, dt * 4);

  drawWorld(ctx, race, cam, clock, settings.laylines);
  if (race.player && (mode === 'race' || mode === 'paused')) {
    drawLabels(ctx, race, cam);
    drawHud(ctx, race, cam, { hint: mode === 'race' ? hint() : null, label: series ? `${series.label} · ${race.venue.name}` : race.venue.name, paused: mode === 'paused', autoTrim: race.autoTrim }, clock);
  }
  requestAnimationFrame(frame);
}

title();
requestAnimationFrame(frame);

// Dev-only hook so the automated playtest can read the race state. Stripped from production builds.
if (import.meta.env.DEV) (window as unknown as { __dirty: unknown }).__dirty = {
  get race() { return race; }, get mode() { return mode; },
  jump(i: number) { newSeries('regatta', VENUES, today, `Regatta ${todayLabel}`); series!.idx = i; startRace(); },
};
