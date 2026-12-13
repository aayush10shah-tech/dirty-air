# Dirty Air

A single-handed dinghy regatta in the browser. You race seven club sailors around a windward–leeward course, and the wind is the opponent you have to read: it is drawn on the water, it swings, it comes in puffs, and every sail leaves a cone of dead air behind it.

**Play:** https://aayush10shah-tech.github.io/dirty-air/

Made for OpenGame Game Jam #1 (Racing & sports track), built from scratch during the jam in December 2026.

## How to play

| Key | Does |
| --- | --- |
| `←` `→` or `A` `D` | steer |
| `W` / `S` or `↑` / `↓` | sheet in / ease out (when auto-trim is off) |
| `Space` | hike out: faster in a puff, but your legs tire |
| `Esc` | pause |
| `L` | laylines on or off |
| `M` | sound on or off |
| mouse wheel, `+` `-` | zoom |

Menus work with the mouse or `Enter`.

**Today's regatta** is three races at three venues, scored low-point. The wind is seeded from the date, so everyone who plays on the same day gets the same wind. **Single race** gives fresh wind every time.

## What there is to learn

- **No-go zone.** No boat sails closer than about 45° to the wind. Upwind you zig-zag and tack.
- **Trim.** Each wind angle has a best boom angle. Over-ease and the sail luffs; over-sheet and it stalls. The telltales on the TRIM panel show which. Auto-trim does it for you at a 3.5% speed cost.
- **Pressure.** Dark, rippled water is a puff: more wind and more speed. Pale, flat water is a lull. Hiking turns a puff into extra speed until your stamina runs out.
- **Shifts.** The wind trace shows 60 seconds of wind direction. A header on one tack is a lift on the other, so tack on the headers.
- **Wind shadow.** Each sail casts a cone of slow air downwind. You can see it: the ripples flatten. Stay out of other boats' shadows and put them in yours.
- **Rules.** Starting early is OCS and you must go back. Marks are left to port. Port tack gives way to starboard; on the same tack the windward boat keeps clear. A foul or touching a mark costs a 360° turn.

Venues: **Breakwater** (steady, one lap), **The Reservoir** (big oscillating shifts, patchy puffs, two laps), **The Narrows** (a persistent veer and big puffs down the left side, two laps).

## How it works

- TypeScript and the Canvas 2D API, built with Vite. No engine, no libraries at runtime, no network calls, no assets: every shape is drawn in code and every sound is synthesised with Web Audio.
- `src/core.ts` holds the physics and rules: a boat polar (speed by wind angle), the sail-trim model, a seeded wind field (oscillating and persistent shifts plus moving puffs and lulls), mark-rounding and line-crossing geometry, the right-of-way rules, and low-point scoring.
- `src/race.ts` runs a race at a fixed 60 Hz: boat physics, wind shadows, collisions and penalties, the start sequence, and the AI skippers. Each AI has a skill level that sets how quickly it notices shifts, how often it tacks, how well it trims and how well it times its start.
- `src/render.ts` draws the water. Ripples are sampled from the actual wind field, including other boats' shadows, so what you see on the water is the wind the physics uses.
- When you finish, the rest of the fleet is sailed out off-screen so every boat gets a real result.

## Limits

- Desktop only (keyboard and mouse), as the jam requires.
- The AI does not protest or call rules on you beyond the two collision rules above, and there is no mark-room rule.
- Records (today's best, regattas won) are kept in this browser's local storage only.

## Develop

```
npm install
npm run dev
npm test
npm run build            # GitHub Pages build, with a CSP
npm run build:opengame   # OpenGame upload folder (opengame-build/), no CSP tag
```

## AI statement

This project was made by Aayush Shah with the assistance of Claude Code. Claude was used to propose the idea, write the code and test features, and draft the write-up, slides and demo video. The game itself uses no AI.

## License

MIT. See `LICENSE`.
