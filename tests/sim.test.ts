import { describe, expect, it } from 'vitest';
import { D2R, VENUES, WindField, idealEase, keepsClear, lineCross, polar, pointsFor, roundedMark, seriesOrder, trim } from '../src/core';
import { FLEET, NO_INPUT, PLAYER, Race } from '../src/race';

describe('boat polar', () => {
  it('makes no speed head to wind and the best upwind VMG near 47 degrees', () => {
    expect(polar(10)).toBe(0);
    let best = 0, bestAngle = 0;
    for (let a = 30; a <= 80; a++) {
      const vmg = polar(a) * Math.cos(a * D2R);
      if (vmg > best) { best = vmg; bestAngle = a; }
    }
    expect(bestAngle).toBeGreaterThanOrEqual(44);
    expect(bestAngle).toBeLessThanOrEqual(52);
  });
  it('is fastest on a reach', () => {
    expect(polar(95)).toBeGreaterThan(polar(45));
    expect(polar(95)).toBeGreaterThan(polar(180));
  });
});

describe('sail trim', () => {
  it('is fully efficient at the ideal sheet setting', () => {
    for (const twa of [45, 90, 150]) expect(trim(idealEase(twa), twa).eff).toBeCloseTo(1, 5);
  });
  it('luffs when eased upwind and stalls when over-sheeted on a run', () => {
    const luff = trim(1, 45);
    expect(luff.err).toBeGreaterThan(0);
    expect(luff.eff).toBeLessThan(0.5);
    const stall = trim(0, 170);
    expect(stall.err).toBeLessThan(0);
    expect(stall.eff).toBeLessThan(0.8);
  });
});

describe('wind field', () => {
  it('is the same for the same seed', () => {
    const a = new WindField(VENUES[1], 42), b = new WindField(VENUES[1], 42);
    for (let i = 0; i < 600; i++) { a.update(1 / 60); b.update(1 / 60); }
    expect(a.at(10, -100)).toEqual(b.at(10, -100));
  });
});

describe('course', () => {
  it('counts a port rounding of the windward mark only when the boat passes over the top right to left', () => {
    expect(roundedMark('windward', 5, -173, -5, -173)).toBe(true);
    expect(roundedMark('windward', -5, -173, 5, -173)).toBe(false);
    expect(roundedMark('windward', 5, -160, -5, -160)).toBe(false); // passed below it
  });
  it('counts a leeward rounding going round the bottom from west to east', () => {
    expect(roundedMark('leeward', -5, 61, 5, 61)).toBe(true);
    expect(roundedMark('leeward', 5, 61, -5, 61)).toBe(false);
  });
  it('detects starts upward and finishes downward through the line only', () => {
    expect(lineCross(0, 2, 0, -2)).toBe(1);
    expect(lineCross(0, -2, 0, 2)).toBe(-1);
    expect(lineCross(60, 2, 60, -2)).toBe(0);
  });
});

describe('rules and scoring', () => {
  it('makes the port-tack boat keep clear of starboard', () => {
    const port = { x: 0, y: 0, h: 45 * D2R }; // wind from 0 over the left side
    const stbd = { x: 3, y: 0, h: -45 * D2R };
    expect(keepsClear(port, stbd, 0)).toBe('a');
    expect(keepsClear(stbd, port, 0)).toBe('b');
  });
  it('makes the windward boat keep clear on the same tack', () => {
    const upper = { x: 0, y: -5, h: -45 * D2R }, lower = { x: 0, y: 5, h: -45 * D2R };
    expect(keepsClear(upper, lower, 0)).toBe('a');
  });
  it('scores low point and breaks ties on the last race', () => {
    expect(pointsFor(null, 8)).toBe(9);
    const order = seriesOrder([{ name: 'a', points: [1, 3] }, { name: 'b', points: [3, 1] }]);
    expect(order[0].name).toBe('b');
  });
});

describe('a whole race', () => {
  it('gets the AI fleet round the course and through the finish', () => {
    const race = new Race(VENUES[0], 7, FLEET, true);
    for (let i = 0; i < 60 * 300 && race.finishOrder.length < FLEET.length; i++) race.step(1 / 60, NO_INPUT);
    expect(race.finishOrder.length).toBeGreaterThanOrEqual(6);
  });
  it('gives a drifting player a DNF and everyone else a result', () => {
    const race = new Race(VENUES[0], 11, [PLAYER, ...FLEET], true);
    race.retire();
    race.finishRest();
    const res = race.results();
    expect(res).toHaveLength(8);
    expect(res.find((r) => r.sk.player)?.place).toBeNull();
  });
});
