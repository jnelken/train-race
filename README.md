# train-race

A browser-based side-scrolling train racing game. Two six-car trains race along a track through themed levels; tapping boosts your train, hills change your speed, and each level adds its own mechanic. Built in vanilla JavaScript on the Canvas API, no build step.

Live: https://train-race.vercel.app (every push to `main` deploys).

## Run it

```bash
npm start        # npx serve .
npm test         # node --test test/*.js
```

Open `index.html` through any static server. `?theme=<id>` forces a level.

## Levels

Legacy levels live in `game.js`: Sahara, City, Mountain, Candy. Every other level is one file in `themes/` that calls `registerTheme({...})`:

| id | Level | Twist |
|---|---|---|
| `arctic` | Arctic Tundra | Ice: slow to speed up and slow to stop |
| `jungle` | Jungle Monsoon | Mud pits slow every train; taps push through |
| `volcano` | Volcano Rim | Vents erupt on a timer; don't be on one when it blows |
| `deepsea` | Deep Sea Tube | Currents: tailwind arrows speed you up, headwind arrows drag you back |
| `orbit` | Orbit Rail | Zero-G: boosts last twice as long at half the kick, heavy momentum |
| `haunted` | Haunted | A ghost lifts the train off a flat-looking track |
| `thunder` | Thunder Prairie | Wind gusts, rain, gentler bends |
| `warp` | Warp Lane | 2x speed, 2x course length, no hills |
| `candy2` | Sugar Hills | Syrup pools that slow trains, on the shared hill generator |
| `rollercoaster` | Roller Coaster | Path coaster: lift, loop, stacked back-track; stall zone at the crest |
| `moonascent` | Moon Ascent | Vertical switchback climb from a rocket pad to a lunar station; wind shear on the way up |
| `looptest` | Loop Test *(dev-only)* | Path foundation check: vertical loop + stacked back-track. Not in the random pool — open with `?theme=looptest` |

To add a level, copy a small file in `themes/` and add its script tag to `index.html` after `themes/registry.js` and before `game.js`. The full definition (sky, ground, layers, `drawFx`, `mechanic`) is documented at the top of [`themes/registry.js`](themes/registry.js), along with `ThemeKit`, the helper set levels share. Mark `devOnly: true` to keep a level out of the random pool while still allowing `?theme=<id>`.

Things worth knowing when writing one:

- **Mechanics hit both trains** through the same function (`speedMult(state, x, t, game, who)`, where `who` is `'player'` or `'opponent'`), must be visible before you reach them, and must be playable with boost taps alone. `mechanic.fx` adds hazard particles on the trains; `update(state, game, dt)` runs every racing frame.
- **Animation clocks:** never write `Date.now() / 1000 * rate` when `rate` changes over time. The clock is around 1.8e9, so any change in `rate` scrambles the motion. Use `ThemeKit.phase(game, key, rate)`, which integrates `rate * dt`.
- **Course scale:** `speedScale` multiplies train ground speed and `lengthScale` stretches the course. Warp uses 2 and 2, so a race takes as long as a normal one.

## Hills

`hillTerrain(finishX, { maxHeight, rolliness, minRadius })` builds a level's terrain from the shared generator in `game.js`.

- `maxHeight` is the tallest hill in px (the others are 25-95% of it).
- `rolliness` runs 0 to 1: 0 is flat plains with hills interspersed, 1 is hills across the whole course with no plains.
- Bends are never tighter than `HILL_MIN_RADIUS` (520 px, overridable with `minRadius`) and faces never exceed 85 degrees, so steep hills ease in and out instead of dropping off an edge. The start and finish stations stay flat.
- Speed responds to slope with inertia: it chases its target gradually, so a slow train at the top of a hill speeds up over a second or two. A level can scale this with `slopeGain` (0 turns the hill speed effect off).
- `flatTrack: true` keeps rails, ground and platforms flat while trains still ride the terrain. Haunted uses it for its ghost-lift effect.

## Trains and stations

Each train is a locomotive plus five cars (six total, 960 px). `TRAIN_RIG` in `sprites.js` holds the car art grid, wheel and door positions. Doors are always drawn as two steel leaves with subway-style blue windows, the rival's tinted deeper blue, and they slide open at stations. At the end station the camera zooms out so all six cars are visible in a landscape layout. The rival indicator pill shows the height gap when the opponent is vertically off-screen.

## Path-based tracks

A theme can supply `path(finishX)` instead of `terrain`, which moves trains by arc length along a spline. The helpers are `track-path.js`, `track-motion.js`, `path-stations.js`, `path-minimap.js`, `path-race-state.js` and `path-render.js`, with tests in `test/`.

Shipping elevation levels are unchanged. Path levels:

- **Roller Coaster** (`rollercoaster`) — playable fairground coaster with a lift hill, vertical loop, stacked back-track, and a telegraphed crest stall hazard. Headless coverage in `test/rollercoaster-race.test.js`; validate with `node smoke.js themes/rollercoaster.js`.
- **Moon Ascent** (`moonascent`) — mostly vertical switchback climb from a rocket launch site through atmospheric layers to a lunar station. HUD shows altitude and arc-length progress; wind-shear hazard with scorch/frost/moon-dust marks. Headless coverage in `test/moonascent-race.test.js`; validate with `node smoke.js themes/moonascent.js`.
- **Loop Test** (`looptest`) — foundation check (loop + back-track). Marked `devOnly`, so normal play never picks it; open with `?theme=looptest`. Headless win/lose coverage in `test/looptest-race.test.js`.

## Tech stack

- Vanilla JavaScript, Canvas API
- Static HTML, served with `serve`; deployed on Vercel
