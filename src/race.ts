// One race: the fleet, boat physics, the AI skippers, rules, penalties and results.
import {
  COURSE, D2R, LegKind, NO_GO, R2D, TAU, Venue, WindField, bearing, clamp, idealEase, keepsClear,
  legsFor, lineCross, markCoords, polar, rng, roundedMark, tackOf, trim, wrap,
} from './core';

export interface Skipper { name: string; sail: string; hull: string; skill: number; player?: boolean }

export const FLEET: Skipper[] = [
  { name: 'M. Okafor', sail: '214', hull: '#1d2a44', skill: 0.92 },
  { name: 'L. Brandt', sail: '187', hull: '#b2312b', skill: 0.85 },
  { name: 'S. Ikeda', sail: '305', hull: '#d8d2c2', skill: 0.79 },
  { name: 'R. Silva', sail: '099', hull: '#2f6b4f', skill: 0.73 },
  { name: 'K. Novak', sail: '412', hull: '#d9822b', skill: 0.67 },
  { name: 'J. Herrera', sail: '158', hull: '#3a3a3a', skill: 0.61 },
  { name: 'T. Lind', sail: '271', hull: '#6b4fa0', skill: 0.55 },
];
export const PLAYER: Skipper = { name: 'You', sail: '777', hull: '#f4f1ea', skill: 1, player: true };

export const PRESTART = 45;
const BOAT_R = 1.9;
const SHADOW_LEN = 30;
const TIME_LIMIT = 80; // seconds after the first finisher

interface AI {
  spot: number; holdY: number; startBias: number; dir: number; tack: number; lastTack: number;
  angNoise: number; trimNoise: number; hyst: number; minTack: number; luff: boolean;
}

export interface Boat {
  id: number; sk: Skipper; isPlayer: boolean;
  x: number; y: number; h: number; v: number; ease: number; steer: number;
  twaS: number; ws: number; shadow: number; eff: number; trimErr: number;
  hiking: boolean; stamina: number; tired: boolean;
  leg: number; started: boolean; ocs: boolean; finished: boolean; finishT: number; gone: number;
  penalty: boolean; penTurn: number; penDir: number; contact: number;
  startDelay: number | null;
  ai: AI | null;
  wake: number[]; wakeClock: number;
}

export interface Input { left: boolean; right: boolean; sheetIn: boolean; easeOut: boolean; hike: boolean }
export const NO_INPUT: Input = { left: false, right: false, sheetIn: false, easeOut: false, hike: false };

export type Sound = 'horn' | 'hornLong' | 'gun' | 'bump' | 'mark' | 'finish' | 'tack';
export interface RaceMsg { t: number; text: string; kind: 'info' | 'good' | 'bad' }

export interface Result { sk: Skipper; place: number | null; time: number | null; note: string }

export class Race {
  t = -PRESTART - 0.001;
  wind: WindField;
  boats: Boat[] = [];
  legs: LegKind[];
  msgs: RaceMsg[] = [];
  sounds: Sound[] = [];
  history: number[] = [];
  private histClock = 0;
  firstFinish = Infinity;
  finishOrder: Boat[] = [];
  autoTrim: boolean;
  player: Boat | null = null;
  timeUp = false;

  constructor(readonly venue: Venue, readonly seed: number, skippers: Skipper[], autoTrim: boolean) {
    this.autoTrim = autoTrim;
    this.wind = new WindField(venue, seed, -PRESTART);
    this.legs = legsFor(venue.laps);
    const r = rng(seed ^ 0x9e3779b9);
    const order = skippers.map((s) => ({ s, k: r() })).sort((a, b) => a.k - b.k).map((o) => o.s);
    order.forEach((sk, i) => {
      const side = r() < 0.5 ? -1 : 1;
      const b: Boat = {
        id: i, sk, isPlayer: !!sk.player,
        x: -52 + i * (104 / Math.max(1, order.length - 1)) + (r() - 0.5) * 6,
        y: 20 + r() * 20,
        h: side * (75 + r() * 30) * D2R, v: 2.5, ease: 0.5, steer: 0,
        twaS: 0, ws: venue.base, shadow: 1, eff: 1, trimErr: 0,
        hiking: false, stamina: 100, tired: false,
        leg: 0, started: false, ocs: false, finished: false, finishT: 0, gone: 0,
        penalty: false, penTurn: 0, penDir: 0, contact: 0, startDelay: null,
        ai: sk.player ? null : {
          spot: -26 + r() * 52, holdY: 18 + r() * 12,
          startBias: (r() * 2.6 - 1.2) * (1.15 - sk.skill),
          dir: 0, tack: 0, lastTack: -99,
          angNoise: (r() * 2 - 1) * (1 - sk.skill) * 6 * D2R,
          trimNoise: (r() * 2 - 1) * (1 - sk.skill) * 0.12,
          hyst: (38 + 34 * (1 - sk.skill)) * D2R,
          minTack: 5 + 6 * (1 - sk.skill),
          luff: false,
        },
        wake: [], wakeClock: 0,
      };
      if (b.isPlayer) this.player = b;
      this.boats.push(b);
    });
  }

  get started() { return this.t >= 0; }
  get over() {
    const p = this.player;
    if (!p) return false;
    return (p.finished && this.t - p.finishT > 3.5) || this.timeUp;
  }

  private say(text: string, kind: RaceMsg['kind'] = 'info') { this.msgs.push({ t: this.t, text, kind }); }

  legOf(b: Boat): LegKind { return this.legs[Math.min(b.leg, this.legs.length - 1)]; }

  /** Clean-air multiplier at a point: other boats' sails leave a cone of slow, turbulent air downwind. */
  shadowAt(x: number, y: number, dir: number, skip: number): number {
    const dwx = -Math.sin(dir), dwy = Math.cos(dir);
    let worst = 0;
    for (const o of this.boats) {
      if (o.id === skip || o.gone > 2) continue;
      const dx = x - o.x, dy = y - o.y;
      const along = dx * dwx + dy * dwy;
      if (along < 1 || along > SHADOW_LEN) continue;
      const lat = Math.abs(dx * -dwy + dy * dwx);
      const half = 2.2 + along * 0.17;
      if (lat > half) continue;
      const s = 0.36 * (1 - along / SHADOW_LEN) * (1 - (lat / half) ** 2) * Math.min(1, o.v / 2.5 + 0.3);
      if (s > worst) worst = s;
    }
    return 1 - worst;
  }

  /** The point a boat is sailing for on its current leg. */
  target(b: Boat): { x: number; y: number } {
    const leg = this.legOf(b);
    if (b.finished) return { x: b.x, y: b.y + 60 };
    if (leg === 'start') {
      if (b.ocs) return { x: clamp(b.x, -30, 30), y: 14 };
      return { x: b.ai ? b.ai.spot : clamp(b.x, -28, 28), y: -20 };
    }
    if (leg === 'finish') return b.y < -12 ? { x: clamp(b.x, -20, 20), y: 0 } : { x: clamp(b.x, -26, 26), y: 16 };
    const kind = leg;
    const m = kind === 'windward' ? COURSE.windward : COURSE.leeward;
    const ux = 0, uy = kind === 'windward' ? -1 : 1;
    const rx = -uy, ry = ux; // right of the approach direction
    const { along, side } = markCoords(kind, b.x, b.y);
    let a: number, s: number;
    if (along < -1) [a, s] = side < 5 ? [-9, 9] : [4, 8];
    else if (side <= 2) [a, s] = [8, 10];
    else [a, s] = [8, -12];
    return { x: m.x + ux * a + rx * s, y: m.y + uy * a + ry * s };
  }

  distToNext(b: Boat): number {
    const leg = this.legOf(b);
    const m = leg === 'windward' ? COURSE.windward : leg === 'leeward' ? COURSE.leeward : { x: clamp(b.x, -36, 36), y: 0 };
    return Math.hypot(b.x - m.x, b.y - m.y);
  }

  /** Higher is further ahead. */
  progress(b: Boat): number {
    if (b.finished) return 1e7 - b.finishT;
    return b.leg * 1e4 - this.distToNext(b);
  }

  standings(): Boat[] { return [...this.boats].sort((a, b) => this.progress(b) - this.progress(a)); }

  // -------------------------------------------------------------------------------------------
  private heading(b: Boat, tx: number, ty: number, dir: number): number {
    const ai = b.ai!;
    const brg = bearing(tx - b.x, ty - b.y);
    const up = 47 * D2R + ai.angNoise;
    const rel = wrap(brg - dir);
    if (Math.abs(rel) < up + 3 * D2R) return this.zigzag(b, brg, dir - up, dir + up);
    const down = 17 * D2R + ai.angNoise;
    const relD = wrap(brg - dir - Math.PI);
    if (Math.abs(relD) < down + 3 * D2R) return this.zigzag(b, brg, dir - Math.PI + down, dir + Math.PI - down);
    return brg;
  }

  /** Sail whichever tack (or gybe) points closer to the mark, switching only when the other is clearly better. */
  private zigzag(b: Boat, brg: number, hStbd: number, hPort: number): number {
    const ai = b.ai!;
    const dS = Math.abs(wrap(brg - hStbd)), dP = Math.abs(wrap(brg - hPort));
    if (ai.tack === 0) ai.tack = dS < dP ? 1 : -1;
    if (this.t - ai.lastTack > ai.minTack) {
      if (ai.tack === 1 && dS - dP > ai.hyst) { ai.tack = -1; ai.lastTack = this.t; }
      else if (ai.tack === -1 && dP - dS > ai.hyst) { ai.tack = 1; ai.lastTack = this.t; }
    }
    return ai.tack === 1 ? hStbd : hPort;
  }

  private think(b: Boat, dt: number) {
    const ai = b.ai!;
    const w = this.wind.at(b.x, b.y);
    const lag = 1 + 5 * (1 - b.sk.skill);
    ai.dir += wrap(w.dir - ai.dir) * (1 - Math.exp(-dt / lag));
    const dir = ai.dir;
    ai.luff = false;
    let hd: number;
    if (!b.started && !b.ocs && this.t < 0) {
      const vEst = 0.84 * this.venue.base * 0.85;
      const tGo = Math.max(0, b.y) / vEst + 3.5 + ai.startBias;
      if (-this.t > tGo) {
        const dx = ai.spot - b.x, dy = ai.holdY - b.y;
        if (Math.hypot(dx, dy) > 9) hd = this.heading(b, ai.spot, ai.holdY, dir);
        else { hd = dir - 62 * D2R; ai.luff = true; }
      } else hd = this.heading(b, ai.spot, -20, dir);
    } else {
      const t = this.target(b);
      hd = this.heading(b, t.x, t.y, dir);
    }
    // Duck a starboard boat when on port.
    const myTack = tackOf(w.dir, b.h);
    if (myTack < 0) {
      for (const o of this.boats) {
        if (o === b || o.gone > 0) continue;
        const dx = o.x - b.x, dy = o.y - b.y;
        const d = Math.hypot(dx, dy);
        if (d > 16 || d < 0.1) continue;
        const ahead = (dx * Math.sin(b.h) - dy * Math.cos(b.h)) / d;
        if (ahead > 0.55 && tackOf(w.dir, o.h) > 0) { hd += 28 * D2R; break; }
      }
    }
    if (b.penalty) b.steer = b.penDir || 1;
    else b.steer = clamp(wrap(hd - b.h) / (18 * D2R), -1, 1);
    const twa = Math.abs(wrap(w.dir - b.h)) * R2D;
    const want = ai.luff || b.finished ? 1 : clamp(idealEase(twa) + ai.trimNoise, 0, 1);
    b.ease += clamp(want - b.ease, -1.2 * dt, 1.2 * dt);
  }

  // -------------------------------------------------------------------------------------------
  step(dt: number, input: Input) {
    const before = this.t;
    this.t += dt;
    this.wind.update(dt);
    this.signals(before, this.t);

    for (const b of this.boats) {
      if (b.gone > 0) { b.gone += dt; continue; }
      if (b.ai) this.think(b, dt);
      else this.steerPlayer(b, input, dt);
      this.move(b, dt);
    }
    this.collide();

    if (this.player) {
      this.histClock -= dt;
      if (this.histClock <= 0) {
        this.histClock = 0.5;
        this.history.push(this.wind.at(this.player.x, this.player.y).dir);
        if (this.history.length > 120) this.history.shift();
      }
    }

    if (this.firstFinish < Infinity && this.t - this.firstFinish > TIME_LIMIT && !this.timeUp) {
      this.timeUp = true;
      if (this.player && !this.player.finished) this.say('Time limit reached: DNF', 'bad');
    }
  }

  private signals(t0: number, t1: number) {
    const marks: [number, Sound, string][] = [
      [-45, 'horn', 'Warning signal: 45 seconds'],
      [-30, 'horn', 'Preparatory flag up: 30 seconds. Rules apply.'],
      [-10, 'hornLong', 'Prep flag down: 10 seconds'],
      [0, 'gun', 'Start!'],
    ];
    for (const [at, s, text] of marks) {
      if (t0 < at && t1 >= at) { this.sounds.push(s); if (this.player) this.say(text); }
    }
    if (t0 < 0 && t1 >= 0) {
      for (const b of this.boats) {
        if (b.y < 0) {
          b.ocs = true;
          if (b.isPlayer) this.say('Individual recall: you were over early. Dip below the line and restart.', 'bad');
        }
      }
    }
  }

  private steerPlayer(b: Boat, input: Input, dt: number) {
    const want = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    b.steer += clamp(want - b.steer, -7 * dt, 7 * dt);
    if (this.autoTrim) {
      const w = this.wind.at(b.x, b.y);
      const twa = Math.abs(wrap(w.dir - b.h)) * R2D;
      b.ease += clamp(idealEase(twa) - b.ease, -1.1 * dt, 1.1 * dt);
    } else {
      const sheet = (input.easeOut ? 1 : 0) - (input.sheetIn ? 1 : 0);
      b.ease = clamp(b.ease + sheet * 0.6 * dt, 0, 1);
    }
    const canHike = !b.tired && b.stamina > 0;
    b.hiking = input.hike && canHike && !b.finished;
    b.stamina = clamp(b.stamina + (b.hiking ? -15 : 9) * dt, 0, 100);
    if (b.stamina <= 0) b.tired = true;
    if (b.tired && b.stamina >= 35) b.tired = false;
  }

  private move(b: Boat, dt: number) {
    const w = this.wind.at(b.x, b.y);
    b.shadow = this.shadowAt(b.x, b.y, w.dir, b.id);
    const ws = w.spd * b.shadow;
    b.ws = ws;

    const rate = (38 + 44 * clamp(b.v / 4, 0, 1)) * D2R;
    const dh = b.steer * rate * dt;
    const prevTack = tackOf(w.dir, b.h);
    b.h = wrap(b.h + dh);
    if (b.isPlayer && tackOf(w.dir, b.h) !== prevTack && this.t > -PRESTART + 1) this.sounds.push('tack');
    if (b.penalty && dh !== 0) {
      const sgn = Math.sign(dh);
      if (b.penDir === 0 || sgn === b.penDir) { b.penDir = sgn; b.penTurn += Math.abs(dh); }
      else { b.penDir = sgn; b.penTurn = Math.abs(dh); }
      if (b.penTurn >= TAU) {
        b.penalty = false; b.penTurn = 0; b.penDir = 0;
        if (b.isPlayer) this.say('Penalty turn done. Back in the race.', 'good');
      }
    }

    b.twaS = wrap(w.dir - b.h);
    const twa = Math.abs(b.twaS) * R2D;
    const tr = trim(b.ease, twa);
    b.trimErr = tr.err;
    let eff = tr.eff;
    if (b.isPlayer) eff *= this.autoTrim ? 0.965 : 1;
    else eff *= 0.9 + 0.09 * b.sk.skill;
    b.eff = eff;

    const over = ws / this.venue.base - 1;
    let hike = 1;
    if (b.isPlayer) {
      if (over > 0.05) hike = b.hiking ? 1 + Math.min(0.09, over * 0.28) : 1 - Math.min(0.1, over * 0.3);
      else if (b.hiking) hike = 0.99;
    } else if (over > 0.05) hike = 1 + Math.min(0.07, over * 0.22) * b.sk.skill;

    const targetV = twa < NO_GO ? 0 : polar(twa) * ws * eff * hike;
    const k = targetV > b.v ? 0.5 : 0.85;
    b.v += (targetV - b.v) * (1 - Math.exp(-k * dt));
    b.v -= b.v * 0.3 * Math.abs(b.steer) * dt;
    if (b.v < 0) b.v = 0;

    const x0 = b.x, y0 = b.y;
    const drift = ws * 0.03;
    b.x += Math.sin(b.h) * b.v * dt - Math.sin(w.dir) * drift * dt;
    b.y += -Math.cos(b.h) * b.v * dt + Math.cos(w.dir) * drift * dt;

    b.wakeClock -= dt;
    if (b.wakeClock <= 0) {
      b.wakeClock = 0.12;
      b.wake.push(b.x, b.y);
      if (b.wake.length > 84) b.wake.splice(0, 2);
    }
    if (b.contact > 0) b.contact -= dt;
    this.legProgress(b, x0, y0);
  }

  private legProgress(b: Boat, x0: number, y0: number) {
    if (b.finished) {
      if (this.t - b.finishT > 3 && !b.isPlayer) b.gone = 0.001;
      return;
    }
    const leg = this.legOf(b);
    if (leg === 'start') {
      if (this.t < 0) return;
      if (b.ocs) {
        if (b.y > 1) { b.ocs = false; if (b.isPlayer) this.say('Back below the line. Now start.', 'info'); }
        return;
      }
      if (lineCross(x0, y0, b.x, b.y) === 1) {
        b.started = true; b.leg = 1; b.startDelay = this.t;
        if (b.isPlayer) this.say(this.t < 2.5 ? `Great start: across ${this.t.toFixed(1)} s after the gun` : `Started ${this.t.toFixed(1)} s late`, this.t < 2.5 ? 'good' : 'info');
      }
      return;
    }
    if (leg === 'windward' || leg === 'leeward') {
      if (roundedMark(leg, x0, y0, b.x, b.y)) {
        b.leg++;
        if (b.isPlayer) {
          const place = this.standings().indexOf(b) + 1;
          this.sounds.push('mark');
          this.say(`Rounded the ${leg} mark in ${ordinal(place)}`, 'good');
        }
      }
      return;
    }
    if (leg === 'finish' && lineCross(x0, y0, b.x, b.y) === -1) {
      if (b.penalty) { if (b.isPlayer) this.say('That finish does not count: do your penalty turn, then cross again.', 'bad'); return; }
      if (this.timeUp) return;
      b.finished = true; b.finishT = this.t;
      this.finishOrder.push(b);
      if (this.firstFinish === Infinity) this.firstFinish = this.t;
      if (b.isPlayer) { this.sounds.push('finish'); this.say(`Finished ${ordinal(this.finishOrder.length)}!`, 'good'); }
    }
  }

  private penalise(b: Boat, why: string) {
    if (b.penalty || b.finished) return;
    b.penalty = true; b.penTurn = 0; b.penDir = 0;
    if (b.isPlayer) this.say(`Penalty: ${why}. Turn a full circle.`, 'bad');
    else if (this.player) this.say(`${b.sk.name} takes a penalty turn (${why}).`, 'info');
  }

  private collide() {
    const live = this.boats.filter((b) => b.gone === 0 && !b.finished);
    for (let i = 0; i < live.length; i++) {
      const a = live[i];
      for (let j = i + 1; j < live.length; j++) {
        const c = live[j];
        const dx = c.x - a.x, dy = c.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d >= BOAT_R * 2 || d === 0) continue;
        const push = (BOAT_R * 2 - d) / 2, nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push; c.x += nx * push; c.y += ny * push;
        if (a.contact > 0 || c.contact > 0) continue;
        a.v *= 0.6; c.v *= 0.6;
        a.contact = c.contact = 2.5;
        if (a.isPlayer || c.isPlayer) this.sounds.push('bump');
        if (this.t < -30) continue; // rules apply from the preparatory signal
        const w = this.wind.at((a.x + c.x) / 2, (a.y + c.y) / 2);
        const who = keepsClear(a, c, w.dir) === 'a' ? a : c;
        const other = who === a ? c : a;
        const why = tackOf(w.dir, a.h) !== tackOf(w.dir, c.h) ? 'port tack keeps clear of starboard' : 'windward boat keeps clear';
        this.penalise(who, why);
        if (other.isPlayer && who !== other) this.say(`${who.sk.name} fouled you and must turn (${why}).`, 'good');
      }
    }
    const marks = [
      { m: COURSE.windward, r: COURSE.markR, name: 'touched the windward mark' },
      ...(this.legs.includes('leeward') ? [{ m: COURSE.leeward, r: COURSE.markR, name: 'touched the leeward mark' }] : []),
      { m: COURSE.pin, r: COURSE.markR, name: 'touched the pin end mark' },
      { m: COURSE.committee, r: COURSE.committeeR, name: 'hit the committee boat' },
    ];
    for (const b of live) {
      for (const { m, r, name } of marks) {
        const dx = b.x - m.x, dy = b.y - m.y;
        const d = Math.hypot(dx, dy);
        if (d >= r + BOAT_R || d === 0) continue;
        b.x = m.x + (dx / d) * (r + BOAT_R); b.y = m.y + (dy / d) * (r + BOAT_R);
        if (b.contact > 0) continue;
        b.v *= 0.5;
        b.contact = 2.5;
        if (b.isPlayer) this.sounds.push('bump');
        if (this.t >= -30) this.penalise(b, name);
      }
    }
  }

  retire() {
    if (this.player && !this.player.finished) { this.player.gone = 0.001; this.say('You retired from the race.', 'bad'); }
  }

  /** Sail the rest of the race without drawing it, so every boat gets a real result. */
  finishRest(maxSeconds = 200) {
    const p = this.player;
    for (let i = 0; i < maxSeconds * 30 && !this.boats.every((b) => b.finished || b === p); i++) {
      if (this.timeUp) break;
      this.step(1 / 30, NO_INPUT);
    }
  }

  results(): Result[] {
    const out: Result[] = [];
    this.finishOrder.forEach((b, i) => out.push({ sk: b.sk, place: i + 1, time: b.finishT, note: '' }));
    const rest = this.standings().filter((b) => !b.finished);
    for (const b of rest) out.push({ sk: b.sk, place: null, time: null, note: b.ocs || !b.started ? 'OCS' : 'DNF' });
    return out;
  }
}

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
