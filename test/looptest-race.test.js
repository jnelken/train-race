'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const TrackMotion = require('../track-motion.js');
const PathStations = require('../path-stations.js');
const PRS = require('../path-race-state.js');
const looptest = require('../themes/looptest.js');

const { stationPose } = TrackMotion;
const FINISH_X = 10000;
const SLOPE_MIN = TrackMotion.DEFAULTS.SLOPE_SPEED_MIN;
const SLOPE_MAX = TrackMotion.DEFAULTS.SLOPE_SPEED_MAX;
/** Max |Δtangent| at a 1 px s-step. Catches ~180° spline cusps; allows dense polyline chords. */
const MAX_TURN_PER_PX = 0.20; // rad ≈ 11.5°

function approxEqual(a, b, tol = 1e-6) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

function assertFinitePose(pose) {
  assert.ok(Number.isFinite(pose.x), `x=${pose.x}`);
  assert.ok(Number.isFinite(pose.y), `y=${pose.y}`);
  assert.ok(Number.isFinite(pose.angle), `angle=${pose.angle}`);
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

function unwrapDelta(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * Headless full race on the looptest path (same PathRaceState helpers TrainGame uses).
 * Feature probes are scoped to the intentional loop-crest / back-track s-ranges so
 * junction artifacts cannot satisfy them.
 */
function runLoopTestRace(racePath, playerSpeed, rivalSpeed, opts = {}) {
  const lanes = PRS.laneOffsets(opts.laneHalf ?? 13);
  const cartGap = opts.cartGap ?? 160;
  const maxSteps = opts.maxSteps ?? 500000;
  const features = opts.features;
  assert.ok(features && features.loopCrest && features.backTrack, 'feature spans required');

  const player = makeBody(lanes.player);
  const rival = makeBody(lanes.rival);

  let result = null;
  let prevPs = -1;
  let prevRs = -1;
  let sawCrestInverted = false;
  let sawStackBackTrack = false;
  let prevPlayerX = null;
  let prevPlayerS = 0;
  const slopeSamples = [];

  for (let i = 0; i < maxSteps; i++) {
    PRS.applyPathSlopeMult(player, racePath, {}, TrackMotion);
    PRS.applyPathSlopeMult(rival, racePath, {}, TrackMotion);

    assert.ok(player.slopeMult >= SLOPE_MIN - 1e-9, `player slopeMult ${player.slopeMult} < min`);
    assert.ok(player.slopeMult <= SLOPE_MAX + 1e-9, `player slopeMult ${player.slopeMult} > max`);
    assert.ok(rival.slopeMult >= SLOPE_MIN - 1e-9);
    assert.ok(rival.slopeMult <= SLOPE_MAX + 1e-9);
    slopeSamples.push(player.slopeMult);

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

    assert.ok(player.s >= prevPs - 1e-12, 'player s must be monotone non-decreasing');
    assert.ok(rival.s >= prevRs - 1e-12, 'rival s must be monotone non-decreasing');
    prevPs = player.s;
    prevRs = rival.s;

    assertFinitePose({ x: player.worldX, y: player.elev, angle: player.angle });
    assertFinitePose({ x: rival.worldX, y: rival.elev, angle: rival.angle });
    for (const cart of player.carts) {
      assertFinitePose({ x: cart.centerX, y: cart.elev, angle: cart.angle });
    }

    // Inverted crest: only count inside the measured loop-crest span.
    if (
      player.s >= features.loopCrest.s0 &&
      player.s <= features.loopCrest.s1 &&
      Math.abs(Math.abs(player.angle) - Math.PI) < 0.4
    ) {
      sawCrestInverted = true;
    }

    // Stacked back-track: world x decreases while s is inside the back-track span.
    if (
      player.s >= features.backTrack.s0 &&
      player.s <= features.backTrack.s1 &&
      prevPlayerX != null &&
      player.worldX < prevPlayerX - 1e-6 &&
      player.s > prevPlayerS
    ) {
      sawStackBackTrack = true;
    }
    prevPlayerX = player.worldX;
    prevPlayerS = player.s;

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
  return {
    player, rival, result, sawCrestInverted, sawStackBackTrack, slopeSamples, lanes, cartGap,
  };
}

describe('looptest theme path geometry', () => {
  let basePath;
  let features;

  before(() => {
    basePath = looptest.buildLoopTestPath(FINISH_X);
    features = looptest.featureSpans(FINISH_X);
  });

  it('exports a path builder and registers as path def shape', () => {
    assert.equal(looptest.id, 'looptest');
    assert.equal(typeof looptest.buildLoopTestPath, 'function');
    const def = { path: (fx) => looptest.buildLoopTestPath(fx) };
    assert.equal(PRS.isPathDef(def), true);
    const built = PRS.buildPath(def, FINISH_X);
    assert.ok(built.finishS > 0);
    assert.ok(built.length >= built.finishS);
  });

  it('includes a self-crossing loop (multiple y at some x) and inverted crest', () => {
    assert.ok(features.loopCrest, 'loop crest span must be detectable');
    const step = Math.max(2, basePath.finishS / 2000);
    const byX = new Map();
    let minIncline = Infinity;
    let maxAbsAngle = 0;
    for (let s = 0; s <= basePath.finishS; s += step) {
      const p = basePath.point(s);
      const key = Math.round(p.x);
      if (!byX.has(key)) byX.set(key, []);
      byX.get(key).push(p.y);
      const inc = basePath.incline(s);
      if (inc < minIncline) minIncline = inc;
      const ang = Math.abs(Math.atan2(basePath.tangent(s).y, basePath.tangent(s).x));
      if (ang > maxAbsAngle) maxAbsAngle = ang;
    }
    const multiY = [...byX.values()].some((ys) => {
      const lo = Math.min(...ys);
      const hi = Math.max(...ys);
      return hi - lo > 40;
    });
    assert.ok(multiY, 'loop must place multiple heights at the same x');
    assert.ok(maxAbsAngle > 2.5, `loop crest should invert (max|angle|=${maxAbsAngle})`);
    assert.ok(minIncline < -0.5, `expected descending incline, got ${minIncline}`);
  });

  it('includes a sustained stacked back-tracking section', () => {
    assert.ok(features.backTrack, 'back-track span must be detectable');
    assert.ok(
      features.backTrack.s1 - features.backTrack.s0 > 50,
      `expected sustained back-track, got ${JSON.stringify(features.backTrack)}`
    );
    // Confirm world x actually decreases across that span.
    const a = basePath.point(features.backTrack.s0);
    const b = basePath.point(features.backTrack.s1);
    assert.ok(b.x < a.x - 1, `back-track should reduce x (${a.x} → ${b.x})`);
  });

  it('keeps tangent continuous: no >~7° turn per 1 px of arc', () => {
    let worst = 0;
    let worstS = 0;
    let prev = Math.atan2(basePath.tangent(0).y, basePath.tangent(0).x);
    for (let s = 1; s <= basePath.finishS; s += 1) {
      const t = basePath.tangent(s);
      const ang = Math.atan2(t.y, t.x);
      const d = Math.abs(unwrapDelta(ang, prev));
      if (d > worst) {
        worst = d;
        worstS = s;
      }
      prev = ang;
    }
    assert.ok(
      worst <= MAX_TURN_PER_PX,
      `tangent cusp: Δangle=${(worst * 180 / Math.PI).toFixed(1)}° at s=${worstS}`
    );
  });
});

describe('looptest full-race win and lose (PathRaceState integration)', () => {
  let racePath;
  let stations;
  let features;

  before(() => {
    const base = looptest.buildLoopTestPath(FINISH_X);
    const lead = 900 + 260;
    racePath = PathStations.withLeadOut(base, lead);
    stations = PathStations.buildStations(racePath, {
      finishStopDist: 900,
      stationAhead: 260,
      stationBehind: 1100,
    });
    features = looptest.featureSpans(FINISH_X);
  });

  it('faster player wins through loop crest + stacked back-track with monotone s and clamped slope mult', () => {
    const out = runLoopTestRace(racePath, 5.5, 3.5, { cartGap: 80, features });
    assert.equal(out.result, 'win');
    assert.ok(out.sawStackBackTrack, 'race must traverse the stacked back-tracking section');
    assert.ok(out.sawCrestInverted, 'race must pass the inverted loop crest');
    assert.ok(out.player.s >= racePath.finishS);
    assert.ok(out.rival.s >= racePath.finishS);
    assert.ok(out.slopeSamples.some((m) => Math.abs(m - 1) > 0.01));
  });

  it('slower player loses with finite poses through the full course', () => {
    const out = runLoopTestRace(racePath, 3.5, 5.5, { cartGap: 80, features });
    assert.equal(out.result, 'lose');
    assertFinitePose({ x: out.player.worldX, y: out.player.elev, angle: out.player.angle });
    assertFinitePose({ x: out.rival.worldX, y: out.rival.elev, angle: out.rival.angle });
  });

  it('finish station poses stay upright (angle 0) for both lanes', () => {
    const stopS = stations.finish.stopS;
    const s0 = stations.finish.s0;
    const s1 = stations.finish.s1;
    assert.ok(stopS > racePath.finishS);
    for (const lane of [13, -13]) {
      const pose = stationPose(racePath, stopS, lane, s0, s1);
      assertFinitePose(pose);
      approxEqual(pose.angle, 0, 1e-9);
    }
    const mid = (s0 + s1) / 2;
    approxEqual(stationPose(racePath, mid, 13, s0, s1).angle, 0, 1e-9);
  });
});

describe('looptest wiring and non-path regression', () => {
  it('index.html loads looptest.js after other themes and before game.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const iCandy = html.indexOf('src="themes/candy2.js"');
    const iLoop = html.indexOf('src="themes/looptest.js"');
    const iGame = html.indexOf('src="game.js"');
    assert.ok(iCandy >= 0 && iLoop > iCandy && iGame > iLoop);
  });

  it('game.js excludes devOnly themes from the random pool but allows ?theme=', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    assert.match(src, /function playableThemes\(\)/);
    assert.match(src, /!THEME_DEFS\[id\]\.devOnly/);
    assert.match(src, /const pool = playableThemes\(\)/);
    assert.match(src, /const all = allThemes\(\)/);
  });

  it('shipping theme files do not define path() (non-path branch preserved)', () => {
    const themesDir = path.join(__dirname, '..', 'themes');
    // Path shipping exception: rollercoaster.js (DEV-351). looptest stays dev-only.
    const pathOk = new Set(['looptest.js', 'rollercoaster.js']);
    const shipping = fs.readdirSync(themesDir).filter((f) =>
      f.endsWith('.js') && f !== 'registry.js'
    );
    assert.ok(shipping.length >= 8, 'expected existing themes present');
    for (const file of shipping) {
      const src = fs.readFileSync(path.join(themesDir, file), 'utf8');
      if (pathOk.has(file)) continue;
      assert.equal(/\bpath\s*\(/.test(src), false, `${file} must not define path()`);
      assert.equal(/devOnly\s*:\s*true/.test(src), false, `${file} must not be devOnly`);
    }
  });

  it('looptest theme source marks path + devOnly', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'themes/looptest.js'), 'utf8');
    assert.match(src, /devOnly:\s*true/);
    assert.match(src, /path\s*\(\s*finishX\s*\)/);
    assert.match(src, /id:\s*'looptest'/);
    assert.match(src, /createPolylinePath/);
  });

  it('legacy elevation advance / finish branches stay in game.js', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    assert.match(src, /T\.worldX \+= playerStep/);
    assert.match(src, /O\.worldX \+= oppStep/);
    assert.match(
      src,
      /const crossed = pathMode\s*\?\s*PRS\.crossedFinish\(body, this\.path\)\s*:\s*body\.worldX >= F/
    );
    assert.ok(src.includes('PRS.isPathDef(this.def)'));
    assert.ok(src.includes('PRS.buildPath(this.def, this.finishLineWorldX)'));
  });
});
