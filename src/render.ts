// Canvas drawing: the water (where the wind shows as ripples), marks, boats, and the instrument HUD.
import { COURSE, D2R, R2D, TAU, boomAngle, bearing, clamp, wrap } from './core';
import { Boat, Race, ordinal } from './race';

export interface Cam { x: number; y: number; ppm: number; w: number; h: number; dpr: number }

export const FONT = 'Bahnschrift, "DIN Alternate", "DIN Condensed", "Roboto Condensed", "Arial Narrow", sans-serif';
const C = {
  water: '#1f5567', ink: '#101518', paper: '#f3efe4', lcd: '#c9cfc2', lcdInk: '#172019',
  mark: '#f2b51d', pin: '#e8642c', player: '#f2c230', sail: '#f1ede2',
  blue: '#1f4aa8', red: '#c8202f', yellow: '#f2c230', good: '#7fd19b',
};
const KN = 1.944;

function hash2(i: number, j: number): number {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function worldTransform(ctx: CanvasRenderingContext2D, cam: Cam) {
  const s = cam.ppm * cam.dpr;
  ctx.setTransform(s, 0, 0, s, cam.dpr * (cam.w / 2 - cam.x * cam.ppm), cam.dpr * (cam.h / 2 - cam.y * cam.ppm));
}
export const toScreen = (cam: Cam, x: number, y: number) => ({ x: (x - cam.x) * cam.ppm + cam.w / 2, y: (y - cam.y) * cam.ppm + cam.h / 2 });

// ---------------------------------------------------------------------------------------------
export function drawWorld(ctx: CanvasRenderingContext2D, race: Race, cam: Cam, time: number, laylines: boolean) {
  ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
  ctx.fillStyle = C.water;
  ctx.fillRect(0, 0, cam.w, cam.h);
  worldTransform(ctx, cam);
  const vx0 = cam.x - cam.w / 2 / cam.ppm, vx1 = cam.x + cam.w / 2 / cam.ppm;
  const vy0 = cam.y - cam.h / 2 / cam.ppm, vy1 = cam.y + cam.h / 2 / cam.ppm;
  const base = race.venue.base;

  // Pressure: puffs darken the water, lulls flatten it.
  for (const p of race.wind.puffs) {
    if (p.amp <= 0 || p.x + p.r < vx0 || p.x - p.r > vx1 || p.y + p.r < vy0 || p.y - p.r > vy1) continue;
    const a = Math.min(0.42, Math.abs(p.str) * 1.05) * p.amp;
    const rgb = p.str > 0 ? '6,30,42' : '128,176,186';
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(0.6, `rgba(${rgb},${a * 0.55})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, TAU);
    ctx.fill();
  }

  // Ripples: cat's paws across the wind, denser and darker where it blows harder.
  const S = 5.5;
  const dark: Path2D[] = [0, 1, 2, 3, 4].map(() => new Path2D());
  const glint = new Path2D();
  const i0 = Math.floor(vx0 / S) - 1, i1 = Math.ceil(vx1 / S) + 1;
  const j0 = Math.floor(vy0 / S) - 1, j1 = Math.ceil(vy1 / S) + 1;
  for (let i = i0; i <= i1; i++) {
    for (let j = j0; j <= j1; j++) {
      const h1 = hash2(i, j), h2 = hash2(j + 7, i - 3);
      const x0 = i * S + h1 * S, y0 = j * S + h2 * S;
      const w = race.wind.at(x0, y0);
      const rel = (w.spd * race.shadowAt(x0, y0, w.dir, -1)) / base;
      const strength = clamp((rel - 0.8) / 0.42, 0, 1);
      const cyc = (time * 0.45 + h1 * 7.3) % 1;
      const dwx = -Math.sin(w.dir), dwy = Math.cos(w.dir);
      const px = Math.cos(w.dir), py = Math.sin(w.dir);
      const ox = x0 + dwx * (cyc - 0.5) * S * 0.9, oy = y0 + dwy * (cyc - 0.5) * S * 0.9;
      const fade = Math.sin(Math.PI * cyc);
      if (strength < 0.3 && h2 < 0.45) {
        const l = 0.9 + h1;
        glint.moveTo(ox - px * l, oy - py * l);
        glint.lineTo(ox + px * l, oy + py * l);
      }
      const a = fade * (0.12 + 0.88 * strength);
      if (a < 0.08) continue;
      const len = 0.45 + 1.5 * strength;
      const path = dark[Math.min(4, Math.floor(a * 5))];
      path.moveTo(ox - px * len, oy - py * len);
      path.quadraticCurveTo(ox + dwx * 0.6 * len, oy + dwy * 0.6 * len, ox + px * len, oy + py * len);
    }
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(0.24, 1.3 / cam.ppm);
  ctx.strokeStyle = 'rgba(200,228,232,0.13)';
  ctx.stroke(glint);
  dark.forEach((p, k) => {
    ctx.strokeStyle = `rgba(7,28,38,${0.16 + k * 0.11})`;
    ctx.stroke(p);
  });

  drawCourse(ctx, race, cam, time, laylines);
  for (const b of race.boats) if (b.gone < 2) drawWake(ctx, b);
  for (const b of race.boats) if (b.gone < 2) drawBoat(ctx, b, time);
}

function buoy(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, time: number) {
  ctx.fillStyle = 'rgba(0,18,26,0.35)';
  ctx.beginPath(); ctx.arc(x + 0.5, y + 0.7, r * 1.05, 0, TAU); ctx.fill();
  const ring = 1.6 + ((time * 0.6) % 1) * 1.6;
  ctx.strokeStyle = `rgba(235,245,242,${0.35 * (1 - ((time * 0.6) % 1))})`;
  ctx.lineWidth = 0.18;
  ctx.beginPath(); ctx.arc(x, y, r * ring, 0, TAU); ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.15; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.32, 0, TAU); ctx.fill();
}

function drawCourse(ctx: CanvasRenderingContext2D, race: Race, cam: Cam, time: number, laylines: boolean) {
  const { pin, committee, windward, leeward } = COURSE;
  const p = race.player;
  const leg = p ? race.legOf(p) : 'start';
  // The line
  ctx.setLineDash([1.6, 1.2]);
  ctx.lineWidth = Math.max(0.2, 1.2 / cam.ppm);
  ctx.strokeStyle = leg === 'start' || leg === 'finish' ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.28)';
  ctx.beginPath(); ctx.moveTo(pin.x, pin.y); ctx.lineTo(committee.x, committee.y); ctx.stroke();
  if (laylines && p && (leg === 'windward' || leg === 'start')) {
    const d = race.wind.dir;
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    for (const hd of [d - 47 * D2R, d + 47 * D2R]) {
      ctx.beginPath();
      ctx.moveTo(windward.x, windward.y);
      ctx.lineTo(windward.x - Math.sin(hd) * 320, windward.y + Math.cos(hd) * 320);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);

  // Committee boat, anchored head to wind
  ctx.save();
  ctx.translate(committee.x, committee.y);
  ctx.rotate(race.wind.dir);
  ctx.fillStyle = 'rgba(0,18,26,0.3)';
  hullPath(ctx, 2.2, 0.5, 0.7); ctx.fill();
  ctx.fillStyle = '#e9e6df'; hullPath(ctx, 2.2, 0, 0); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.4)'; ctx.lineWidth = 0.12; ctx.stroke();
  ctx.fillStyle = '#8b9499'; ctx.fillRect(-1.1, -0.9, 2.2, 2.4);
  ctx.fillStyle = '#e8642c'; ctx.fillRect(0.2, -2.6, 1.6, 1.0);
  ctx.restore();
  buoy(ctx, pin.x, pin.y, COURSE.markR, C.pin, time);
  buoy(ctx, windward.x, windward.y, COURSE.markR, C.mark, time);
  if (race.legs.includes('leeward')) buoy(ctx, leeward.x, leeward.y, COURSE.markR, C.mark, time);

  // Rounding arrow at the next mark (port rounding = anticlockwise on screen)
  if (p && (leg === 'windward' || leg === 'leeward')) {
    const m = leg === 'windward' ? windward : leeward;
    const a0 = leg === 'windward' ? 0.15 * Math.PI : 1.15 * Math.PI;
    const r = 6.5;
    ctx.strokeStyle = C.player;
    ctx.lineWidth = Math.max(0.3, 2 / cam.ppm);
    ctx.beginPath(); ctx.arc(m.x, m.y, r, a0, a0 - 1.25 * Math.PI, true); ctx.stroke();
    const ae = a0 - 1.25 * Math.PI;
    const ex = m.x + Math.cos(ae) * r, ey = m.y + Math.sin(ae) * r;
    const tx = Math.sin(ae), ty = -Math.cos(ae); // tangent, anticlockwise
    ctx.fillStyle = C.player;
    ctx.beginPath();
    ctx.moveTo(ex + tx * 1.6, ey + ty * 1.6);
    ctx.lineTo(ex - ty * 1.0 - tx * 0.3, ey + tx * 1.0 - ty * 0.3);
    ctx.lineTo(ex + ty * 1.0 - tx * 0.3, ey - tx * 1.0 - ty * 0.3);
    ctx.fill();
  }
}

function hullPath(ctx: CanvasRenderingContext2D, scale: number, ox: number, oy: number) {
  const k = scale;
  ctx.beginPath();
  ctx.moveTo(ox, oy - 2.1 * k);
  ctx.quadraticCurveTo(ox + 0.8 * k, oy - 1.0 * k, ox + 0.76 * k, oy + 0.4 * k);
  ctx.lineTo(ox + 0.6 * k, oy + 2.05 * k);
  ctx.lineTo(ox - 0.6 * k, oy + 2.05 * k);
  ctx.lineTo(ox - 0.76 * k, oy + 0.4 * k);
  ctx.quadraticCurveTo(ox - 0.8 * k, oy - 1.0 * k, ox, oy - 2.1 * k);
  ctx.closePath();
}

function drawWake(ctx: CanvasRenderingContext2D, b: Boat) {
  const w = b.wake, n = w.length / 2;
  if (n < 2) return;
  const fadeOut = b.gone > 0 ? Math.max(0, 1 - b.gone / 2) : 1;
  ctx.lineCap = 'round';
  for (let i = 0; i < n - 1; i++) {
    const age = (n - 1 - i) * 0.12;
    const a = 0.24 * (1 - age / 5) * fadeOut;
    if (a <= 0.01) continue;
    ctx.strokeStyle = `rgba(232,243,240,${a})`;
    ctx.lineWidth = 0.35 + age * 0.3;
    ctx.beginPath();
    ctx.moveTo(w[i * 2], w[i * 2 + 1]);
    ctx.lineTo(w[i * 2 + 2], w[i * 2 + 3]);
    ctx.stroke();
  }
}

function sailGeometry(b: Boat, time: number) {
  const twa = Math.abs(b.twaS) * R2D;
  const delta = boomAngle(b.ease, twa) * D2R;
  const ls = b.twaS > 0 ? -1 : 1; // boom goes to leeward
  const mx = 0, my = -0.9;
  const bx = ls * Math.sin(delta) * 2.9, by = my + Math.cos(delta) * 2.9;
  const cx = bx - mx, cy = by - my, len = Math.hypot(cx, cy);
  let nx = -cy / len, ny = cx / len;
  if (nx * ls < 0) { nx = -nx; ny = -ny; }
  const luffing = b.trimErr > 6 || twa < 30;
  const camber = luffing ? 0.25 * Math.sin(time * 31 + b.id * 1.7) : 0.6 * clamp(b.eff, 0.4, 1);
  return { mx, my, bx, by, nx, ny, camber, ls, luffing };
}

function drawBoat(ctx: CanvasRenderingContext2D, b: Boat, time: number) {
  const fade = b.gone > 0 ? Math.max(0, 1 - b.gone / 2) : 1;
  ctx.globalAlpha = fade;
  const g = sailGeometry(b, time);
  const sailPath = (ox: number, oy: number) => {
    const midx = (g.mx + g.bx) / 2, midy = (g.my + g.by) / 2;
    ctx.beginPath();
    ctx.moveTo(g.mx + ox, g.my + oy);
    ctx.quadraticCurveTo(midx + g.nx * g.camber * 2 + ox, midy + g.ny * g.camber * 2 + oy, g.bx + ox, g.by + oy);
    ctx.quadraticCurveTo(midx + g.nx * g.camber * 0.7 + ox, midy + g.ny * g.camber * 0.7 + oy, g.mx + ox, g.my + oy);
    ctx.closePath();
  };
  // Shadows fall down-right; the sail stands tall, so its shadow falls further.
  ctx.save();
  ctx.translate(b.x, b.y);
  const c = Math.cos(-b.h), s = Math.sin(-b.h);
  const sh = (dx: number, dy: number) => [dx * c - dy * s, dx * s + dy * c];
  ctx.rotate(b.h);
  ctx.fillStyle = 'rgba(0,18,26,0.28)';
  const [hx, hy] = sh(0.35, 0.5);
  hullPath(ctx, 1, hx, hy); ctx.fill();
  const [sx, sy] = sh(1.2, 1.6);
  ctx.fillStyle = 'rgba(0,18,26,0.18)';
  sailPath(sx, sy); ctx.fill();

  if (b.isPlayer) {
    ctx.strokeStyle = 'rgba(242,194,48,0.55)';
    ctx.lineWidth = 0.22;
    ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, TAU); ctx.stroke();
  }
  ctx.fillStyle = b.sk.hull;
  hullPath(ctx, 1, 0, 0); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 0.1; ctx.stroke();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(-0.42, 0.3, 0.84, 1.5);
  // Bow wave at speed
  if (b.v > 3) {
    const a = clamp((b.v - 3) / 5, 0, 0.7);
    ctx.strokeStyle = `rgba(240,248,246,${a})`; ctx.lineWidth = 0.18;
    ctx.beginPath(); ctx.moveTo(-0.9, -0.6); ctx.lineTo(-0.25, -1.9); ctx.lineTo(0.25, -1.9); ctx.lineTo(0.9, -0.6); ctx.stroke();
  }
  // Sail, boom, mast
  ctx.fillStyle = b.isPlayer ? C.player : C.sail;
  sailPath(0, 0); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 0.08; ctx.stroke();
  ctx.strokeStyle = '#2a2f33'; ctx.lineWidth = 0.14;
  ctx.beginPath(); ctx.moveTo(g.mx, g.my); ctx.lineTo(g.bx, g.by); ctx.stroke();
  ctx.fillStyle = '#2a2f33';
  ctx.beginPath(); ctx.arc(g.mx, g.my, 0.17, 0, TAU); ctx.fill();
  // Telltales near the luff
  if (b.isPlayer) {
    const tx = g.mx + (g.bx - g.mx) * 0.3, ty = g.my + (g.by - g.my) * 0.3;
    const ax = (g.bx - g.mx) / 2.9, ay = (g.by - g.my) / 2.9;
    const tell = (side: number, mode: 'stream' | 'lift' | 'droop') => {
      const ox = tx + g.nx * side * 0.35, oy = ty + g.ny * side * 0.35;
      let dx = ax, dy = ay;
      if (mode === 'lift') { const w = Math.sin(time * 24) * 1.1; dx = ax * Math.cos(w) - ay * Math.sin(w); dy = ax * Math.sin(w) + ay * Math.cos(w); }
      if (mode === 'droop') { dx = -g.nx * side * 0.7 + ax * 0.4; dy = -g.ny * side * 0.7 + ay * 0.4; }
      ctx.strokeStyle = side > 0 ? '#c8202f' : '#1a7a3c';
      ctx.lineWidth = 0.12;
      ctx.beginPath(); ctx.moveTo(ox, oy); ctx.lineTo(ox + dx * 0.8, oy + dy * 0.8); ctx.stroke();
    };
    tell(1, b.trimErr < -10 ? 'droop' : 'stream');
    tell(-1, b.trimErr > 6 ? 'lift' : 'stream');
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------------------------------------
// HUD

export interface HudState { hint: string | null; label: string; paused: boolean; autoTrim: boolean }

function panel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill = 'rgba(16,21,24,0.78)') {
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, h);
}
function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(s, x, y);
}

export function drawLabels(ctx: CanvasRenderingContext2D, race: Race, cam: Cam) {
  ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
  const u = hudScale(cam);
  const order = race.standings();
  for (const b of race.boats) {
    if (b.gone > 0.5) continue;
    const p = toScreen(cam, b.x, b.y);
    if (p.x < -40 || p.y < -40 || p.x > cam.w + 40 || p.y > cam.h + 40) continue;
    const place = order.indexOf(b) + 1;
    const y = p.y - 4.4 * cam.ppm;
    const label = b.isPlayer ? `${ordinal(place)}  YOU` : `${place}  ${b.sk.name}`;
    ctx.font = `600 ${12 * u}px ${FONT}`;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = b.isPlayer ? 'rgba(242,194,48,0.92)' : 'rgba(16,21,24,0.6)';
    ctx.fillRect(p.x - tw / 2 - 5 * u, y - 13 * u, tw + 10 * u, 17 * u);
    text(ctx, label, p.x, y, 12 * u, b.isPlayer ? C.ink : '#e9ece6', 'center');
    let flag = '';
    if (b.penalty) flag = `PENALTY ${Math.round((b.penTurn / TAU) * 100)}%`;
    else if (b.ocs) flag = 'OCS';
    if (flag) {
      ctx.font = `700 ${11 * u}px ${FONT}`;
      const fw = ctx.measureText(flag).width;
      ctx.fillStyle = C.red;
      ctx.fillRect(p.x - fw / 2 - 4 * u, y - 31 * u, fw + 8 * u, 15 * u);
      text(ctx, flag, p.x, y - 19.5 * u, 11 * u, '#fff', 'center', 700);
    }
  }
}

export const hudScale = (cam: Cam) => clamp(Math.min(cam.w / 1500, cam.h / 860), 0.66, 1.35);

export function drawHud(ctx: CanvasRenderingContext2D, race: Race, cam: Cam, hud: HudState, time: number) {
  ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0);
  const p = race.player;
  if (!p) return;
  const u = hudScale(cam);
  const pad = 18 * u;
  const order = race.standings();
  const place = order.indexOf(p) + 1;
  const leg = race.legOf(p);

  // Top left: position and leg
  panel(ctx, pad, pad, 300 * u, 92 * u);
  text(ctx, hud.label.toUpperCase(), pad + 14 * u, pad + 22 * u, 13 * u, '#aab4ae');
  const placeText = p.finished ? ordinal(race.finishOrder.indexOf(p) + 1) : race.t < 0 ? '–' : ordinal(place);
  text(ctx, placeText, pad + 14 * u, pad + 66 * u, 44 * u, C.paper, 'left', 700);
  ctx.font = `700 ${44 * u}px ${FONT}`;
  const pw = ctx.measureText(placeText).width;
  text(ctx, `of ${race.boats.length}`, pad + 22 * u + pw, pad + 66 * u, 16 * u, '#aab4ae');
  const legIdx = Math.min(p.leg, race.legs.length - 1);
  const legName = p.finished ? 'Finished' : race.t < 0 ? 'Pre-start' :
    leg === 'start' ? (p.ocs ? 'OCS: return below the line' : 'Cross the line to start') :
    leg === 'finish' ? `Leg ${legIdx} of ${race.legs.length - 1}: run to the finish` :
    `Leg ${legIdx} of ${race.legs.length - 1}: ${leg} mark`;
  text(ctx, legName, pad + 14 * u, pad + 84 * u, 13 * u, '#dfe5df');

  // Top centre: start sequence or race clock
  if (race.t < 0) {
    const s = Math.ceil(-race.t);
    const big = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const cw = 240 * u;
    panel(ctx, cam.w / 2 - cw / 2, pad, cw, 104 * u, 'rgba(243,239,228,0.94)');
    text(ctx, big, cam.w / 2, pad + 62 * u, 56 * u, s <= 10 ? C.red : C.ink, 'center', 700);
    drawFlags(ctx, cam.w / 2, pad + 76 * u, u, race.t);
  } else {
    const s = Math.floor(race.t);
    panel(ctx, cam.w / 2 - 60 * u, pad, 120 * u, 40 * u);
    text(ctx, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, cam.w / 2, pad + 29 * u, 24 * u, C.paper, 'center', 700);
  }

  drawWindPanel(ctx, race, cam, u, pad);
  drawInstruments(ctx, race, p, cam, u, pad, hud, time);
  drawMinimap(ctx, race, cam, u, pad);
  drawNextMarker(ctx, race, p, cam, u);

  // Messages and hint
  const recent = race.msgs.filter((m) => race.t - m.t < 5).slice(-3);
  let y = cam.h - 250 * u;
  for (const m of recent) {
    ctx.font = `600 ${17 * u}px ${FONT}`;
    const w = ctx.measureText(m.text).width;
    const a = clamp(5 - (race.t - m.t), 0, 1);
    ctx.globalAlpha = a;
    panel(ctx, cam.w / 2 - w / 2 - 12 * u, y - 22 * u, w + 24 * u, 31 * u, m.kind === 'bad' ? 'rgba(200,32,47,0.9)' : m.kind === 'good' ? 'rgba(18,64,40,0.88)' : 'rgba(16,21,24,0.8)');
    text(ctx, m.text, cam.w / 2, y, 17 * u, '#fff', 'center');
    ctx.globalAlpha = 1;
    y += 37 * u;
  }
  if (hud.hint) {
    ctx.font = `600 ${15 * u}px ${FONT}`;
    const w = ctx.measureText(hud.hint).width;
    const hy = cam.h - 18 * u - 70 * u - 46 * u;
    panel(ctx, cam.w / 2 - w / 2 - 12 * u, hy, w + 24 * u, 30 * u, 'rgba(243,239,228,0.92)');
    text(ctx, hud.hint, cam.w / 2, hy + 21 * u, 15 * u, C.ink, 'center');
  }
}

function drawFlags(ctx: CanvasRenderingContext2D, cx: number, y: number, u: number, t: number) {
  // Class flag (yellow with a blue disc) up from −45, P flag (blue, white square) from −30 to −10.
  const fw = 30 * u, fh = 20 * u;
  const flags: string[] = ['class'];
  if (t >= -30 && t < -10) flags.push('P');
  const total = flags.length * fw + (flags.length - 1) * 10 * u;
  let x = cx - total / 2;
  for (const f of flags) {
    if (f === 'class') {
      ctx.fillStyle = C.yellow; ctx.fillRect(x, y, fw, fh);
      ctx.fillStyle = C.blue; ctx.beginPath(); ctx.arc(x + fw / 2, y + fh / 2, fh * 0.3, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = C.blue; ctx.fillRect(x, y, fw, fh);
      ctx.fillStyle = '#fff'; ctx.fillRect(x + fw * 0.33, y + fh * 0.3, fw * 0.34, fh * 0.4);
    }
    ctx.strokeStyle = C.ink; ctx.lineWidth = 1; ctx.strokeRect(x, y, fw, fh);
    x += fw + 10 * u;
  }
}

function drawWindPanel(ctx: CanvasRenderingContext2D, race: Race, cam: Cam, u: number, pad: number) {
  const p = race.player!;
  const w = 190 * u, h = 250 * u;
  const x = cam.w - pad - w, y = pad;
  panel(ctx, x, y, w, h);
  const local = race.wind.at(p.x, p.y);
  text(ctx, 'WIND', x + 14 * u, y + 22 * u, 13 * u, '#aab4ae');
  text(ctx, `${(local.spd * p.shadow * KN).toFixed(0)} kn`, x + w - 14 * u, y + 22 * u, 15 * u, C.paper, 'right', 700);
  // Dial
  const cx = x + w / 2, cy = y + 82 * u, r = 46 * u;
  ctx.strokeStyle = 'rgba(233,236,230,0.35)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU;
    ctx.beginPath(); ctx.moveTo(cx + Math.sin(a) * r * 0.86, cy - Math.cos(a) * r * 0.86); ctx.lineTo(cx + Math.sin(a) * r, cy - Math.cos(a) * r); ctx.stroke();
  }
  // Arrow pointing where the wind blows, drawn from where it comes from
  const d = local.dir;
  const fx = cx + Math.sin(d) * r * 0.9, fy = cy - Math.cos(d) * r * 0.9;
  const tx = cx - Math.sin(d) * r * 0.6, ty = cy + Math.cos(d) * r * 0.6;
  ctx.strokeStyle = C.yellow; ctx.lineWidth = 4 * u;
  ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(tx, ty); ctx.stroke();
  ctx.fillStyle = C.yellow;
  const bx = -Math.sin(d), by = Math.cos(d);
  ctx.beginPath();
  ctx.moveTo(tx + bx * 12 * u, ty + by * 12 * u);
  ctx.lineTo(tx - by * 8 * u, ty + bx * 8 * u);
  ctx.lineTo(tx + by * 8 * u, ty - bx * 8 * u);
  ctx.fill();
  // Boat heading tick
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * u;
  ctx.beginPath(); ctx.moveTo(cx + Math.sin(p.h) * r * 0.75, cy - Math.cos(p.h) * r * 0.75); ctx.lineTo(cx + Math.sin(p.h) * r * 1.12, cy - Math.cos(p.h) * r * 1.12); ctx.stroke();
  const deg = Math.round(((d * R2D) % 360 + 360) % 360);
  text(ctx, `from ${String(deg).padStart(3, '0')}°`, cx, cy + r + 18 * u, 12 * u, '#cfd6cf', 'center');

  // Wind trace: 60 seconds of direction, newest at the top. Swings right are veers.
  const gx = x + 14 * u, gy = y + 162 * u, gw = w - 28 * u, gh = 76 * u;
  ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fillRect(gx, gy, gw, gh);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(gx + gw / 2, gy); ctx.lineTo(gx + gw / 2, gy + gh); ctx.stroke();
  const hist = race.history;
  if (hist.length > 1) {
    ctx.strokeStyle = C.yellow; ctx.lineWidth = 2 * u;
    ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const age = hist.length - 1 - i;
      const px = gx + gw / 2 + (clamp(hist[i] * R2D, -24, 24) / 24) * (gw / 2);
      const py = gy + (age / 119) * gh;
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  text(ctx, 'L', gx + 4 * u, gy + gh - 4 * u, 10 * u, '#8f9a94');
  text(ctx, 'R', gx + gw - 4 * u, gy + gh - 4 * u, 10 * u, '#8f9a94', 'right');
  text(ctx, '60 s', gx + gw / 2 + 4 * u, gy + gh - 4 * u, 10 * u, '#8f9a94');
}

function lcdBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, value: string, sub: string, u: number, alert = false) {
  ctx.fillStyle = alert ? '#e6b9a8' : C.lcd;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
  text(ctx, label, x + 8 * u, y + 15 * u, 11 * u, '#4a544d');
  text(ctx, value, x + w - 8 * u, y + 46 * u, 30 * u, C.lcdInk, 'right', 700);
  text(ctx, sub, x + w - 8 * u, y + 62 * u, 11 * u, '#3a443d', 'right');
}

export function windShift(race: Race): number {
  const h = race.history;
  if (h.length < 10) return 0;
  const n = Math.min(90, h.length);
  let sum = 0;
  for (let i = h.length - n; i < h.length; i++) sum += wrap(h[i]);
  return wrap(h[h.length - 1] - sum / n) * R2D;
}

function drawInstruments(ctx: CanvasRenderingContext2D, race: Race, p: Boat, cam: Cam, u: number, pad: number, hud: HudState, time: number) {
  const bw = 112 * u, bh = 70 * u, gap = 8 * u;
  const y = cam.h - pad - bh;
  let x = pad;
  const twa = Math.abs(p.twaS) * R2D;
  lcdBox(ctx, x, y, bw, bh, 'SPEED', (p.v * KN).toFixed(1), 'knots', u);
  x += bw + gap;
  lcdBox(ctx, x, y, bw, bh, 'WIND ANGLE', `${twa.toFixed(0)}°`, twa < 30 ? 'IN IRONS' : p.twaS > 0 ? 'starboard tack' : 'port tack', u, twa < 30);
  x += bw + gap;
  const shift = windShift(race);
  const leg = race.legOf(p);
  const upwind = leg === 'windward' || leg === 'start';
  const tack = p.twaS > 0 ? 1 : -1;
  const lifted = shift * tack > 0;
  const shiftWord = Math.abs(shift) < 2 ? 'steady' : upwind ? (lifted ? 'lift' : 'header') : shift > 0 ? 'veer' : 'back';
  lcdBox(ctx, x, y, bw, bh, 'SHIFT', `${shift > 0 ? '+' : ''}${shift.toFixed(0)}°`, shiftWord, u, upwind && !lifted && Math.abs(shift) >= 5);
  x += bw + gap;
  const t = race.target(p);
  const brg = bearing(t.x - p.x, t.y - p.y);
  const vmg = p.v * Math.cos(wrap(brg - p.h));
  lcdBox(ctx, x, y, bw, bh, 'VMG TO MARK', (vmg * KN).toFixed(1), 'knots', u);
  x += bw + gap;

  // Trim: a sail section with its telltales, drawn big.
  const tw = 150 * u;
  ctx.fillStyle = C.lcd; ctx.fillRect(x, y, tw, bh);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, tw - 2, bh - 2);
  text(ctx, hud.autoTrim ? 'TRIM (AUTO)' : 'TRIM  W / S', x + 8 * u, y + 15 * u, 11 * u, '#4a544d');
  const err = p.trimErr;
  const state = twa < 30 ? 'no drive' : err > 6 ? 'luffing: sheet in' : err < -10 ? 'stalled: ease out' : 'drawing well';
  text(ctx, state, x + 8 * u, y + 62 * u, 12 * u, err > 6 || err < -10 ? C.red : C.lcdInk, 'left', 700);
  const sx = x + 22 * u, sy = y + 34 * u;
  ctx.strokeStyle = C.lcdInk; ctx.lineWidth = 3 * u;
  ctx.beginPath(); ctx.moveTo(sx, sy); ctx.quadraticCurveTo(sx + 50 * u, sy - 12 * u, sx + 105 * u, sy + 2 * u); ctx.stroke();
  const tell = (yy: number, mode: string, col: string) => {
    ctx.strokeStyle = col; ctx.lineWidth = 3 * u;
    ctx.beginPath();
    ctx.moveTo(sx + 26 * u, yy);
    if (mode === 'stream') ctx.lineTo(sx + 56 * u, yy);
    else if (mode === 'lift') ctx.lineTo(sx + 42 * u + Math.cos(time * 22) * 8 * u, yy - 10 * u + Math.sin(time * 22) * 9 * u);
    else ctx.lineTo(sx + 30 * u, yy + 13 * u);
    ctx.stroke();
  };
  tell(sy - 10 * u, err > 6 ? 'lift' : 'stream', '#1a7a3c');
  tell(sy + 8 * u, err < -10 ? 'droop' : 'stream', C.red);
  // Sheet position
  ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(x + tw - 18 * u, y + 20 * u, 8 * u, 44 * u);
  ctx.fillStyle = C.lcdInk; ctx.fillRect(x + tw - 18 * u, y + 20 * u + p.ease * 38 * u, 8 * u, 6 * u);
  x += tw + gap;

  // Hiking stamina
  const hw = 112 * u;
  ctx.fillStyle = C.lcd; ctx.fillRect(x, y, hw, bh);
  ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.strokeRect(x + 1, y + 1, hw - 2, bh - 2);
  text(ctx, 'HIKE  SPACE', x + 8 * u, y + 15 * u, 11 * u, '#4a544d');
  ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(x + 8 * u, y + 26 * u, hw - 16 * u, 14 * u);
  ctx.fillStyle = p.tired ? C.red : p.hiking ? '#1a7a3c' : C.lcdInk;
  ctx.fillRect(x + 8 * u, y + 26 * u, (hw - 16 * u) * (p.stamina / 100), 14 * u);
  const over = p.ws / race.venue.base - 1;
  text(ctx, p.tired ? 'legs gone' : p.hiking ? (over > 0.05 ? 'hiking: faster' : 'no need yet') : over > 0.05 ? 'puff: hike!' : 'sitting in', x + 8 * u, y + 62 * u, 12 * u, over > 0.05 && !p.hiking ? C.red : C.lcdInk, 'left', 700);
}

function drawMinimap(ctx: CanvasRenderingContext2D, race: Race, cam: Cam, u: number, pad: number) {
  const mw = 150 * u, mh = 230 * u;
  const x = cam.w - pad - mw, y = cam.h - pad - mh;
  panel(ctx, x, y, mw, mh, 'rgba(10,32,42,0.8)');
  const X0 = -120, X1 = 120, Y0 = -200, Y1 = 82;
  const k = Math.min((mw - 12 * u) / (X1 - X0), (mh - 12 * u) / (Y1 - Y0));
  const ox = x + mw / 2, oy = y + 6 * u - Y0 * k;
  const m = (wx: number, wy: number) => [ox + wx * k, oy + wy * k];
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, mw, mh); ctx.clip();
  for (const p of race.wind.puffs) {
    if (p.amp <= 0) continue;
    const [px, py] = m(p.x, p.y);
    ctx.fillStyle = p.str > 0 ? `rgba(0,10,16,${0.3 * p.amp * Math.min(1, p.str * 2.5)})` : `rgba(150,190,198,${0.16 * p.amp})`;
    ctx.beginPath(); ctx.arc(px, py, p.r * k, 0, TAU); ctx.fill();
  }
  const [ax, ay] = m(COURSE.pin.x, COURSE.pin.y), [bx, by] = m(COURSE.committee.x, COURSE.committee.y);
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  const marks = race.legs.includes('leeward') ? [COURSE.windward, COURSE.leeward] : [COURSE.windward];
  for (const mk of marks) {
    const [mx, my] = m(mk.x, mk.y);
    ctx.fillStyle = C.mark; ctx.beginPath(); ctx.arc(mx, my, 3.5 * u, 0, TAU); ctx.fill();
  }
  for (const b of race.boats) {
    if (b.gone > 1) continue;
    const [px, py] = m(b.x, b.y);
    ctx.fillStyle = b.isPlayer ? C.player : '#e9ece6';
    ctx.beginPath(); ctx.arc(px, py, (b.isPlayer ? 4 : 2.6) * u, 0, TAU); ctx.fill();
  }
  // View rectangle
  const [vx, vy] = m(cam.x - cam.w / 2 / cam.ppm, cam.y - cam.h / 2 / cam.ppm);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.strokeRect(vx, vy, (cam.w / cam.ppm) * k, (cam.h / cam.ppm) * k);
  ctx.restore();
  text(ctx, 'COURSE', x + 8 * u, y + 16 * u, 11 * u, '#aab4ae');
}

function drawNextMarker(ctx: CanvasRenderingContext2D, race: Race, p: Boat, cam: Cam, u: number) {
  if (p.finished) return;
  const leg = race.legOf(p);
  const tgt = leg === 'windward' ? COURSE.windward : leg === 'leeward' ? COURSE.leeward : { x: clamp(p.x, -30, 30), y: 0 };
  const s = toScreen(cam, tgt.x, tgt.y);
  const m = 70 * u, mb = 175 * u;
  if (s.x > m && s.x < cam.w - m && s.y > m && s.y < cam.h - mb) return;
  const cx = cam.w / 2, cy = cam.h / 2;
  const dx = s.x - cx, dy = s.y - cy;
  const f = Math.min((cam.w / 2 - m) / Math.abs(dx || 1e-6), (dy > 0 ? cam.h / 2 - mb : cam.h / 2 - m) / Math.abs(dy || 1e-6));
  const ex = cx + dx * f, ey = cy + dy * f;
  const a = Math.atan2(dy, dx);
  ctx.save();
  ctx.translate(ex, ey); ctx.rotate(a);
  ctx.fillStyle = C.player;
  ctx.beginPath(); ctx.moveTo(18 * u, 0); ctx.lineTo(-8 * u, -12 * u); ctx.lineTo(-8 * u, 12 * u); ctx.fill();
  ctx.restore();
  const dist = Math.hypot(tgt.x - p.x, tgt.y - p.y);
  const name = leg === 'windward' ? 'windward mark' : leg === 'leeward' ? 'leeward mark' : leg === 'finish' ? 'finish' : 'start line';
  text(ctx, `${name} ${dist.toFixed(0)} m`, ex - Math.cos(a) * 30 * u, ey - Math.sin(a) * 30 * u + 5 * u, 13 * u, C.paper, 'center', 700);
}
