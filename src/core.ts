// Pure rules of the water: angles, the boat's polar, sail trim, the wind field, the course and the
// racing rules. Nothing here touches the DOM, so all of it is unit-tested.

export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;
export const TAU = Math.PI * 2;

/** Wrap an angle to [-π, π). */
export function wrap(a: number): number {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Small seeded PRNG (mulberry32): the same seed gives the same wind for everyone. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Heading convention: h = 0 points up the screen (−y), and a boat moves along (sin h, −cos h).
// Wind direction is where the wind comes FROM, in the same convention, so wind 0 blows down the screen.
export const bearing = (dx: number, dy: number) => Math.atan2(dx, -dy);

function table(points: readonly (readonly [number, number])[], x: number): number {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i];
    if (x <= x1) {
      const [x0, y0] = points[i - 1];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return points[points.length - 1][1];
}

/** Boat speed as a share of wind speed, by true wind angle in degrees. Under 28° the sail cannot fill. */
const POLAR = [
  [0, 0], [28, 0], [35, 0.35], [42, 0.72], [47, 0.84], [55, 0.92], [75, 0.99],
  [95, 1.03], [115, 1.0], [135, 0.93], [150, 0.86], [165, 0.8], [180, 0.76],
] as const;
export const polar = (twaDeg: number) => table(POLAR, Math.abs(twaDeg));
export const NO_GO = 28;

/** Best boom angle (degrees off the centreline) for a true wind angle. */
const TRIM = [[28, 2], [45, 8], [60, 18], [90, 42], [120, 62], [150, 78], [180, 88]] as const;
export const optimalBoom = (twaDeg: number) => table(TRIM, Math.abs(twaDeg));

/** ease 0 = sheeted hard in, 1 = let all the way out. The wind pushes the boom out as far as the sheet allows. */
export function boomAngle(ease: number, twaDeg: number): number {
  return Math.max(0, Math.min(4 + ease * 86, Math.abs(twaDeg) - 10));
}
export const idealEase = (twaDeg: number) => clamp((optimalBoom(twaDeg) - 4) / 86, 0, 1);

/** How much drive the sail makes. err > 0: too far out, the sail luffs. err < 0: over-sheeted, it stalls. */
export function trim(ease: number, twaDeg: number): { eff: number; err: number } {
  const twa = Math.abs(twaDeg);
  if (twa < NO_GO) return { eff: 1, err: 0 };
  const err = boomAngle(ease, twa) - optimalBoom(twa);
  const eff = err > 0 ? Math.max(0.15, 1 - 0.85 * (err / 30) ** 2) : Math.max(0.35, 1 - 0.6 * (err / 40) ** 2);
  return { eff, err };
}

// ---------------------------------------------------------------------------------------------
// Venues and the wind field

export interface Venue {
  id: string;
  name: string;
  blurb: string;
  laps: number;
  /** Mean wind speed in m/s of game time. */
  base: number;
  /** Oscillating shift: amplitude in degrees and period in seconds. */
  oscAmp: number;
  oscPeriod: number;
  /** Persistent shift, degrees per second (positive veers the wind clockwise). */
  drift: number;
  puffs: number;
  puffStr: [number, number];
  lullShare: number;
  puffDev: number;
  puffSize: [number, number];
  /** Share of puffs that arrive on the left half of the course. */
  leftBias: number;
}

export const VENUES: Venue[] = [
  {
    id: 'breakwater', name: 'Breakwater',
    blurb: 'A steady sea breeze inside the harbour wall. Small swings, a few soft puffs. One lap.',
    laps: 1, base: 7.4, oscAmp: 5, oscPeriod: 70, drift: 0, puffs: 10, puffStr: [0.2, 0.34],
    lullShare: 0.25, puffDev: 4, puffSize: [35, 60], leftBias: 0.5,
  },
  {
    id: 'reservoir', name: 'The Reservoir',
    blurb: 'Hills all round. The wind swings about 13° each way every 45 seconds, and the puffs are patchy. Two laps.',
    laps: 2, base: 6.8, oscAmp: 13, oscPeriod: 44, drift: 0, puffs: 15, puffStr: [0.25, 0.45],
    lullShare: 0.35, puffDev: 9, puffSize: [30, 55], leftBias: 0.5,
  },
  {
    id: 'narrows', name: 'The Narrows',
    blurb: 'A building breeze that keeps veering right, and big puffs rolling down the left shore. Two laps.',
    laps: 2, base: 8.4, oscAmp: 6, oscPeriod: 60, drift: 0.07, puffs: 13, puffStr: [0.3, 0.5],
    lullShare: 0.2, puffDev: 7, puffSize: [45, 80], leftBias: 0.72,
  },
];

export interface Puff { x: number; y: number; r: number; str: number; dev: number; age: number; life: number; amp: number }

/** Area the wind is simulated over, in metres around the course. */
export const FIELD = { x0: -270, x1: 270, y0: -330, y1: 230 };

export class WindField {
  t = 0;
  dir = 0;
  puffs: Puff[] = [];
  private rand: () => number;
  private ph1: number;
  private ph2: number;

  constructor(readonly venue: Venue, seed: number, t0 = 0) {
    this.rand = rng(seed);
    this.ph1 = this.rand() * TAU;
    this.ph2 = this.rand() * TAU;
    for (let i = 0; i < venue.puffs; i++) this.puffs.push(this.spawn(true));
    this.t = t0;
    this.dir = this.globalDir(t0);
  }

  /** The fleet-wide wind direction at time t, before puffs bend it. */
  globalDir(t: number): number {
    const v = this.venue;
    const osc = v.oscAmp * Math.sin((TAU * t) / v.oscPeriod + this.ph1) +
      0.35 * v.oscAmp * Math.sin((TAU * t) / (v.oscPeriod * 0.37) + this.ph2);
    return D2R * (osc + v.drift * t);
  }

  private spawn(anywhere: boolean): Puff {
    const v = this.venue, r = this.rand;
    const lull = r() < v.lullShare;
    const u = r();
    const x = r() < v.leftBias ? FIELD.x0 + u * -FIELD.x0 : u * FIELD.x1;
    const y = anywhere ? lerp(FIELD.y0, FIELD.y1, r()) : lerp(FIELD.y0, 60, r() ** 2);
    const life = 70 + r() * 60;
    const str = lull ? -(0.18 + r() * 0.17) : lerp(v.puffStr[0], v.puffStr[1], r());
    return {
      x, y, life, str, amp: 0,
      r: lerp(v.puffSize[0], v.puffSize[1], r()),
      dev: (r() * 2 - 1) * v.puffDev * D2R,
      age: anywhere ? r() * life : 0,
    };
  }

  update(dt: number) {
    this.t += dt;
    this.dir = this.globalDir(this.t);
    const speed = this.venue.base * 0.55;
    for (let i = 0; i < this.puffs.length; i++) {
      const p = this.puffs[i];
      p.age += dt;
      const d = this.dir + p.dev;
      p.x += -Math.sin(d) * speed * dt;
      p.y += Math.cos(d) * speed * dt;
      p.amp = Math.min(1, p.age / 7, (p.life - p.age) / 7);
      if (p.age >= p.life || p.y - p.r > FIELD.y1) this.puffs[i] = this.spawn(false);
    }
  }

  /** Wind at a point: direction (radians, from) and speed (m/s). */
  at(x: number, y: number): { dir: number; spd: number } {
    let s = 0, d = 0;
    for (const p of this.puffs) {
      const dx = x - p.x, dy = y - p.y;
      const q = (dx * dx + dy * dy) / (p.r * p.r);
      if (q >= 1 || p.amp <= 0) continue;
      const f = (1 - q) * (1 - q) * p.amp;
      s += p.str * f;
      d += p.dev * f;
    }
    return { dir: this.dir + d, spd: this.venue.base * Math.max(0.4, 1 + s) };
  }
}

// ---------------------------------------------------------------------------------------------
// Course: start/finish line, windward and leeward marks, all rounded to port.

export interface Pt { x: number; y: number }
export type LegKind = 'start' | 'windward' | 'leeward' | 'finish';

export const COURSE = {
  pin: { x: -36, y: 0 },
  committee: { x: 36, y: 0 },
  windward: { x: 0, y: -170 },
  leeward: { x: 0, y: 56 },
  markR: 1.4,
  committeeR: 4.6,
};

export function legsFor(laps: number): LegKind[] {
  const legs: LegKind[] = ['start'];
  for (let i = 0; i < laps; i++) {
    legs.push('windward');
    if (i < laps - 1) legs.push('leeward');
  }
  legs.push('finish');
  return legs;
}

/** Approach direction of a mark: boats arrive travelling upwind at the windward mark, downwind at the leeward. */
export function markFrame(kind: 'windward' | 'leeward'): { m: Pt; ux: number; uy: number } {
  return kind === 'windward' ? { m: COURSE.windward, ux: 0, uy: -1 } : { m: COURSE.leeward, ux: 0, uy: 1 };
}

/** Position relative to a mark in its frame: `along` the approach direction, and `side` (+ = right of it). */
export function markCoords(kind: 'windward' | 'leeward', x: number, y: number) {
  const { m, ux, uy } = markFrame(kind);
  const dx = x - m.x, dy = y - m.y;
  return { along: dx * ux + dy * uy, side: dx * -uy + dy * ux };
}

/**
 * A port rounding is complete when the boat crosses the ray that runs out from the mark along the
 * approach direction, from its right side to its left, within 30 m of the mark.
 */
export function roundedMark(kind: 'windward' | 'leeward', x0: number, y0: number, x1: number, y1: number): boolean {
  const a = markCoords(kind, x0, y0), b = markCoords(kind, x1, y1);
  if (!(a.side > 0 && b.side <= 0)) return false;
  const f = a.side / (a.side - b.side);
  const along = lerp(a.along, b.along, f);
  return along >= -2 && along <= 30;
}

/**
 * Crossing of the line from the pin to the committee boat between two positions.
 * Returns +1 for a crossing going up the course (a start), −1 going down (a finish), 0 for none.
 */
export function lineCross(x0: number, y0: number, x1: number, y1: number): number {
  const a = COURSE.pin, b = COURSE.committee;
  const ex = b.x - a.x, ey = b.y - a.y;
  const s0 = ex * (y0 - a.y) - ey * (x0 - a.x);
  const s1 = ex * (y1 - a.y) - ey * (x1 - a.x);
  if (s0 === s1 || s0 * s1 > 0 || (s0 === 0 && s1 === 0)) return 0;
  const f = s0 / (s0 - s1);
  const ix = lerp(x0, x1, f), iy = lerp(y0, y1, f);
  const t = ((ix - a.x) * ex + (iy - a.y) * ey) / (ex * ex + ey * ey);
  if (t < 0 || t > 1) return 0;
  return s0 > 0 ? 1 : -1;
}

// ---------------------------------------------------------------------------------------------
// Racing rules (the two that matter most on a crowded beat)

/** +1 when the wind comes over the starboard (right) side, −1 for port. */
export const tackOf = (windDir: number, h: number) => (wrap(windDir - h) >= 0 ? 1 : -1);

/** Which boat must keep clear: port tack gives way to starboard; on the same tack, windward gives way. */
export function keepsClear(a: { x: number; y: number; h: number }, b: { x: number; y: number; h: number }, windDir: number): 'a' | 'b' {
  const ta = tackOf(windDir, a.h), tb = tackOf(windDir, b.h);
  if (ta !== tb) return ta < 0 ? 'a' : 'b';
  const ux = Math.sin(windDir), uy = -Math.cos(windDir);
  return a.x * ux + a.y * uy > b.x * ux + b.y * uy ? 'a' : 'b';
}

/** Low-point scoring: 1 for a win, fleet size + 1 for a DNF or OCS that never restarted. */
export const pointsFor = (place: number | null, fleet: number) => (place === null ? fleet + 1 : place);

export function seriesOrder(totals: { name: string; points: number[] }[]): { name: string; total: number }[] {
  return totals
    .map((t) => ({ name: t.name, total: t.points.reduce((a, b) => a + b, 0), last: t.points[t.points.length - 1] ?? 99 }))
    .sort((a, b) => a.total - b.total || a.last - b.last)
    .map(({ name, total }) => ({ name, total }));
}
