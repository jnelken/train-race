'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createPolylinePath } = require('../track-path.js');
const TrackMotion = require('../track-motion.js');
const PRS = require('../path-race-state.js');

const { trailS, bodyPose } = TrackMotion;

function approxEqual(a, b, tol = 1e-6) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

function assertFinitePose(pose) {
  assert.ok(Number.isFinite(pose.x), `x=${pose.x}`);
  assert.ok(Number.isFinite(pose.y), `y=${pose.y}`);
  assert.ok(Number.isFinite(pose.angle), `angle=${pose.angle}`);
}

function readGameConst(name) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*(-?[0-9]+(?:\\.[0-9]+)?)\\s*;');
  const m = src.match(re);
  assert.ok(m, `game.js must declare numeric const ${name}`);
  return Number(m[1]);
}

function makeLoopPath() {
  const R = 50;
  const cx = 100;
  const cy = 50;
  const N = 128;
  const pts = [];
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / N;
    pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
  }
  return createPolylinePath([
    { x: 0, y: 0 },
    { x: cx, y: 0 },
    ...pts,
    { x: cx + 2 * R + 40, y: 0 },
  ]);
}

function makeBackTrackPath() {
  return createPolylinePath([
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 80, y: 40 },
    { x: 20, y: 40 },
    { x: 20, y: 80 },
    { x: 120, y: 80 },
  ]);
}

function makeBody(laneOffset) {
  return {
    s: 0,
    worldX: 0,
    elev: 0,
    angle: 0,
    vy: 0,
    airborne: false,
    slopeMult: 1,
    carts: Array.from({ length: 5 }, () => ({
      s: 0, centerX: 0, elev: 0, angle: 0, vy: 0, airborne: false,
    })),
    laneOffset,
  };
}

/** Headless path-mode race using the same helpers TrainGame calls. */
function runPathRace(racePath, playerSpeed, rivalSpeed, opts = {}) {
  const lanes = PRS.laneOffsets(opts.laneHalf ?? 13);
  const cartGap = opts.cartGap ?? 160;
  const maxSteps = opts.maxSteps ?? 200000;
  const player = makeBody(lanes.player);
  const rival = makeBody(lanes.rival);
  let result = null;
  let prevPs = -1;
  let prevRs = -1;
  let sawXDecrease = false;
  let prevPlayerX = null;

  for (let i = 0; i < maxSteps; i++) {
    PRS.applyPathSlopeMult(player, racePath, {}, TrackMotion);
    PRS.applyPathSlopeMult(rival, racePath, {}, TrackMotion);

    if (!player.finished) {
      const stepped = PRS.advanceBodyOnPath(
        player, playerSpeed * player.slopeMult, racePath, lanes.player, TrackMotion
      );
      PRS.spaceCartsOnPath(player, racePath, lanes.player, cartGap, TrackMotion);
      if (stepped.finished) player.finished = true;
    }
    if (!rival.finished) {
      const stepped = PRS.advanceBodyOnPath(
        rival, rivalSpeed * rival.slopeMult, racePath, lanes.rival, TrackMotion
      );
      PRS.spaceCartsOnPath(rival, racePath, lanes.rival, cartGap, TrackMotion);
      if (stepped.finished) rival.finished = true;
    }

    assert.ok(player.s >= prevPs - 1e-12, 'player s must be monotone');
    assert.ok(rival.s >= prevRs - 1e-12, 'rival s must be monotone');
    prevPs = player.s;
    prevRs = rival.s;

    assertFinitePose({ x: player.worldX, y: player.elev, angle: player.angle });
    assertFinitePose({ x: rival.worldX, y: rival.elev, angle: rival.angle });

    if (prevPlayerX != null && player.worldX < prevPlayerX - 1e-6) {
      sawXDecrease = true;
    }
    prevPlayerX = player.worldX;

    if (result == null) {
      if (player.finished && !rival.finished) {
        result = PRS.resultForFinisher('player', rival, racePath);
      } else if (rival.finished && !player.finished) {
        result = PRS.resultForFinisher('opponent', player, racePath);
      } else if (player.finished && rival.finished) {
        result = 'tie';
      }
    }

    if (player.finished && rival.finished) break;
  }

  assert.ok(player.finished && rival.finished, 'both trains must reach finishS');
  return { player, rival, result, sawXDecrease, lanes, cartGap };
}

describe('PathRaceState — opt-in and lanes', () => {
  it('isPathDef detects path(finishX) and rejects terrain-only defs', () => {
    assert.equal(PRS.isPathDef({ path() { return makeLoopPath(); } }), true);
    assert.equal(PRS.isPathDef({ terrain() { return {}; } }), false);
    assert.equal(PRS.isPathDef(null), false);
    assert.equal(PRS.isPathDef({}), false);
  });

  it('buildPath returns null for legacy defs and a path for opted-in defs', () => {
    assert.equal(PRS.buildPath({ terrain() { return {}; } }, 1000), null);
    const built = PRS.buildPath({
      path(finishX) {
        assert.equal(finishX, 500);
        return makeBackTrackPath();
      },
    }, 500);
    assert.ok(built.finishS > 0);
  });

  it('laneOffsets match (TRACK_FRONT - TRACK_BACK) / 2 from game.js', () => {
    const half = (readGameConst('TRACK_FRONT') - readGameConst('TRACK_BACK')) / 2;
    approxEqual(half, 13);
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    assert.ok(/PATH_LANE_HALF\s*=\s*\(TRACK_FRONT\s*-\s*TRACK_BACK\)\s*\/\s*2/.test(src));
    const lanes = PRS.laneOffsets(half);
    approxEqual(lanes.player, half);
    approxEqual(lanes.rival, -half);
  });
});

describe('PathRaceState — cart spacing', () => {
  it('spaces carts by cartGap arc length behind the locomotive', () => {
    const racePath = createPolylinePath([
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
    ]);
    const lanes = PRS.laneOffsets(13);
    const cartGap = 160;
    const train = makeBody(lanes.player);
    train.s = 900;
    PRS.spaceCartsOnPath(train, racePath, lanes.player, cartGap, TrackMotion);

    let prev = train.s;
    for (const cart of train.carts) {
      approxEqual(prev - cart.s, cartGap, 1e-9);
      approxEqual(cart.s, trailS(prev, cartGap, racePath));
      assertFinitePose({ x: cart.centerX, y: cart.elev, angle: cart.angle });
      assert.equal(cart.airborne, false);
      prev = cart.s;
    }
  });
});

describe('PathRaceState — flat path lane elev vs TRACK_* draw', () => {
  it('keeps elev at centerline y for both lanes on a flat path', () => {
    const flat = createPolylinePath([
      { x: 0, y: 0 },
      { x: 500, y: 0 },
    ]);
    const lanes = PRS.laneOffsets(13);
    const player = makeBody(lanes.player);
    const rival = makeBody(lanes.rival);
    PRS.advanceBodyOnPath(player, 100, flat, lanes.player, TrackMotion);
    PRS.advanceBodyOnPath(rival, 100, flat, lanes.rival, TrackMotion);
    PRS.spaceCartsOnPath(player, flat, lanes.player, 40, TrackMotion);
    PRS.spaceCartsOnPath(rival, flat, lanes.rival, 40, TrackMotion);

    approxEqual(player.elev, 0);
    approxEqual(rival.elev, 0);
    // Lane-parallel x still differs by the normal offset (±13 on flat +x → same x).
    approxEqual(player.worldX, rival.worldX);
    // Lane poses themselves are offset in y; elev must not copy that into TRACK_* space.
    const playerLane = bodyPose(flat, player.s, lanes.player);
    const rivalLane = bodyPose(flat, rival.s, lanes.rival);
    approxEqual(playerLane.y, 13);
    approxEqual(rivalLane.y, -13);
    for (const cart of player.carts) approxEqual(cart.elev, 0);
    for (const cart of rival.carts) approxEqual(cart.elev, 0);
  });
});

describe('PathRaceState — loop path win and lose', () => {
  const racePath = makeLoopPath();

  it('faster player wins; both finish with monotone s and finite poses', () => {
    const { player, rival, result } = runPathRace(racePath, 4.5, 3.0);
    assert.equal(result, 'win');
    approxEqual(player.s, racePath.finishS);
    approxEqual(rival.s, racePath.finishS);
    assert.ok(player.carts[0].s < player.s);
  });

  it('slower player loses', () => {
    const { result } = runPathRace(racePath, 3.0, 4.5);
    assert.equal(result, 'lose');
  });
});

describe('PathRaceState — back-tracking section', () => {
  it('both trains finish while world x decreases somewhere along the path', () => {
    const racePath = makeBackTrackPath();
    const { player, rival, result, sawXDecrease } = runPathRace(racePath, 4.0, 3.5, {
      cartGap: 20,
    });
    assert.ok(result === 'win' || result === 'tie');
    assert.equal(sawXDecrease, true, 'back-track path must decrease world x');
    approxEqual(player.s, racePath.finishS);
    approxEqual(rival.s, racePath.finishS);

    // Cart spacing still holds near the finish.
    let prev = player.s;
    for (const cart of player.carts) {
      approxEqual(prev - cart.s, Math.min(20, prev), 1e-6);
      prev = cart.s;
    }
  });
});

describe('legacy elevation behavior preserved', () => {
  it('terrain-only defs stay off the path path', () => {
    const def = {
      terrain(finishX) {
        return {
          elevation(x) { return 0; },
          slope(x) { return 0; },
          ampMax: 0,
          finishX,
        };
      },
    };
    assert.equal(PRS.isPathDef(def), false);
    assert.equal(PRS.buildPath(def, 10000), null);
  });

  it('checkFinish keeps worldX >= F for non-path races', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    // Elevation/worldX branch must remain beside the path-mode PRS.crossedFinish branch.
    assert.match(
      src,
      /const crossed = pathMode\s*\?\s*PRS\.crossedFinish\(body, this\.path\)\s*:\s*body\.worldX >= F/
    );
    assert.match(
      src,
      /other\.worldX >= F \? 'tie' : who === 'player' \? 'win' : 'lose'/
    );
    // Legacy advance must still bump worldX when not usesPath().
    assert.match(src, /T\.worldX \+= playerStep/);
    assert.match(src, /O\.worldX \+= oppStep/);
  });
});

describe('PathRaceState helpers reject bad inputs', () => {
  it('throws on invalid advance / finish args', () => {
    const racePath = makeBackTrackPath();
    assert.throws(() => PRS.advanceBodyOnPath(null, 1, racePath, 0, TrackMotion), /body/);
    assert.throws(() => PRS.crossedFinish({ s: NaN }, racePath), /finite number/);
    assert.throws(() => PRS.resultForFinisher('npc', { s: 0 }, racePath), /who must be/);
  });
});

describe('index.html loads path modules before game.js', () => {
  it('includes track-path, track-motion, path-stations, path-race-state, path-minimap, and path-render in order', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const iPath = html.indexOf('src="track-path.js"');
    const iMotion = html.indexOf('src="track-motion.js"');
    const iStations = html.indexOf('src="path-stations.js"');
    const iState = html.indexOf('src="path-race-state.js"');
    const iMinimap = html.indexOf('src="path-minimap.js"');
    const iRender = html.indexOf('src="path-render.js"');
    const iRegistry = html.indexOf('src="themes/registry.js"');
    const iGame = html.indexOf('src="game.js"');
    assert.ok(iPath >= 0 && iMotion > iPath && iStations > iMotion && iState > iStations);
    assert.ok(iMinimap > iState && iRender > iMinimap && iRegistry > iRender && iGame > iRegistry);
  });
});

describe('TrainGame wiring (source contract — canvas-free)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');

  it('path mode advances both trains and spaces carts via PathRaceState', () => {
    assert.ok(src.includes('usesPath()'));
    assert.ok(src.includes('PRS.advanceBodyOnPath'));
    assert.ok(src.includes('PRS.spaceCartsOnPath'));
    assert.ok(src.includes('this.pathLanes.player'));
    assert.ok(src.includes('this.pathLanes.rival'));
    // Both player and opponent branches must call the helpers (two occurrences each).
    assert.equal((src.match(/PRS\.advanceBodyOnPath/g) || []).length, 2);
    assert.equal((src.match(/PRS\.spaceCartsOnPath/g) || []).length, 2);
  });

  it('checkFinish and slopeSpeedMult delegate to PathRaceState in path mode', () => {
    assert.ok(src.includes('PRS.crossedFinish'));
    assert.ok(src.includes('PRS.resultForFinisher'));
    assert.ok(src.includes('PRS.applyPathSlopeMult'));
    assert.ok(src.includes('PRS.buildPath'));
    // Path mode must not select the mountain elevated draw branch.
    assert.match(src, /usesPath\(\)\s*\{\s*return\s+!!\(this\.path/);
    assert.match(src, /if\s*\(this\.usesPath\(\)\)\s*return\s+false;/);
  });

  it('path mode draws rails/ties/ground and camera/angles via PathRender', () => {
    assert.ok(src.includes('const PRE ='));
    assert.ok(src.includes('PRE.cameraTarget'));
    assert.ok(src.includes('PRE.pathGrade'));
    assert.ok(src.includes('smoothPathBodyAngles'));
    assert.ok(src.includes('PRE.canvasBodyAngle'));
    assert.ok(src.includes('PRE.smoothAngle'));
    assert.ok(src.includes('drawPathTrack'));
    assert.ok(src.includes('drawPathGround'));
    assert.ok(src.includes('drawPathTrain'));
    assert.ok(src.includes('pathDrawY'));
    assert.ok(src.includes('pathWorldToScreenX'));
    assert.ok(src.includes('PATH_DRAW_BASE'));
    assert.ok(src.includes('PRE.railPolylines'));
    assert.ok(src.includes('PRE.tiePoses'));
    assert.ok(src.includes('PRE.groundQuads'));
    // Rails/ground sample the full path extent (finishS lead-out included when present).
    assert.match(src, /drawPathTrack[\s\S]*?s0:\s*0,\s*s1:\s*pathEnd/);
    assert.match(src, /drawPathGround[\s\S]*?PRE\.groundQuads\(this\.path,\s*0,\s*pathEnd/);
    assert.ok(src.includes('PRE.pathExtent'));
    assert.ok(src.includes('PST.withLeadOut'));
    assert.ok(src.includes('PST.buildStations'));
    // Lane separation owner is path-normal world y + shared PATH_DRAW_BASE (not TRACK_* ± elev).
    assert.match(src, /PATH_DRAW_BASE\s*=\s*\(TRACK_FRONT\s*\+\s*TRACK_BACK\)\s*\/\s*2/);
    assert.match(src, /pathDrawY\(worldY\)\s*\{\s*return\s+PATH_DRAW_BASE\s*-\s*worldY/);
    // Rails/ties/trains share pathWorldToScreenX (worldToScreen + TRAIN_WIDTH/2).
    assert.match(
      src,
      /pathWorldToScreenX\(worldX\)\s*\{\s*return\s+this\.worldToScreen\(worldX\)\s*\+\s*TRAIN_WIDTH\s*\/\s*2/
    );
    // Each path draw entry point must call the shared converters (not bare worldToScreen).
    for (const fn of ['drawPathGround', 'drawPathTrack', 'drawPathCarts', 'drawPathTrain']) {
      const re = new RegExp('(?:^|\\n)\\s*' + fn + '\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n\\s{4}\\}');
      const m = src.match(re);
      assert.ok(m, `${fn} body must be locatable`);
      assert.ok(m[1].includes('pathWorldToScreenX') || m[1].includes('pathDrawY'),
        `${fn} must use pathWorldToScreenX and/or pathDrawY`);
      if (fn !== 'drawPathGround') {
        assert.ok(m[1].includes('pathWorldToScreenX'), `${fn} must call pathWorldToScreenX`);
        assert.ok(m[1].includes('pathDrawY'), `${fn} must call pathDrawY`);
      }
    }
    // Independent cart culling (no early break) so looped carts can re-enter view.
    assert.match(src, /drawPathCarts[\s\S]*?if \(pivotX \+ TRAIN_WIDTH \/ 2 < 0 \|\| pivotX - TRAIN_WIDTH \/ 2 > W\) continue/);
    // Endpoint pads keep short paths filling the screen edges.
    assert.match(src, /drawPathGround[\s\S]*?-pad/);
    assert.match(src, /drawPathGround[\s\S]*?W\s*\+\s*pad/);
    // Path-mode finish marker uses path.point(finishS), not finishLineWorldX.
    assert.match(
      src,
      /drawFinishLine[\s\S]*?usesPath\(\)[\s\S]*?path\.point\(this\.path\.finishS\)/
    );
    // Legacy elevated / flat branches remain for non-path levels.
    assert.ok(src.includes('drawMountainTrack'));
    assert.ok(src.includes('hasElevatedTrack()'));
  });
});
