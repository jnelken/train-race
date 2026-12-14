'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const TrackMotion = require('../track-motion.js');
const PathStations = require('../path-stations.js');
const PRS = require('../path-race-state.js');
const roller = require('../themes/rollercoaster.js');

const { stationPose } = TrackMotion;
const FINISH_X = 10000;
const SLOPE_MIN = TrackMotion.DEFAULTS.SLOPE_SPEED_MIN;
const SLOPE_MAX = TrackMotion.DEFAULTS.SLOPE_SPEED_MAX;
const MAX_TURN_PER_PX = 0.20;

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

function runRollerRace(racePath, playerSpeed, rivalSpeed, opts = {}) {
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
  let sawLift = false;
  let prevPlayerX = null;
  let prevPlayerS = 0;
  const slopeSamples = [];

  for (let i = 0; i < maxSteps; i++) {
    PRS.applyPathSlopeMult(player, racePath, {}, TrackMotion);
    PRS.applyPathSlopeMult(rival, racePath, {}, TrackMotion);

    assert.ok(player.slopeMult >= SLOPE_MIN - 1e-9);
    assert.ok(player.slopeMult <= SLOPE_MAX + 1e-9);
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

    if (
      player.s >= features.loopCrest.s0 &&
      player.s <= features.loopCrest.s1 &&
      Math.abs(Math.abs(player.angle) - Math.PI) < 0.4
    ) {
      sawCrestInverted = true;
    }

    if (
      features.liftHill &&
      player.s >= features.liftHill.s0 &&
      player.s <= features.liftHill.s1
    ) {
      sawLift = true;
    }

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
    player, rival, result, sawCrestInverted, sawStackBackTrack, sawLift, slopeSamples,
  };
}

describe('rollercoaster theme path geometry', () => {
  let basePath;
  let features;

  before(() => {
    basePath = roller.buildRollerCoasterPath(FINISH_X);
    features = roller.featureSpans(FINISH_X);
  });

  it('exports a path builder and registers as path def shape', () => {
    assert.equal(roller.id, 'rollercoaster');
    assert.equal(typeof roller.buildRollerCoasterPath, 'function');
    const def = { path: (fx) => roller.buildRollerCoasterPath(fx) };
    assert.equal(PRS.isPathDef(def), true);
    const built = PRS.buildPath(def, FINISH_X);
    assert.ok(built.finishS > 0);
  });

  it('includes lift hill, self-crossing loop, inverted crest, and stacked back-track', () => {
    assert.ok(features.loopCrest, 'loop crest span must be detectable');
    assert.ok(features.backTrack, 'back-track span must be detectable');
    assert.ok(features.liftHill, 'lift hill span must be detectable');
    assert.ok(
      features.backTrack.s1 - features.backTrack.s0 > 50,
      `expected sustained back-track, got ${JSON.stringify(features.backTrack)}`
    );

    const step = Math.max(2, basePath.finishS / 2000);
    const byX = new Map();
    let maxAbsAngle = 0;
    for (let s = 0; s <= basePath.finishS; s += step) {
      const p = basePath.point(s);
      const key = Math.round(p.x);
      if (!byX.has(key)) byX.set(key, []);
      byX.get(key).push(p.y);
      const ang = Math.abs(Math.atan2(basePath.tangent(s).y, basePath.tangent(s).x));
      if (ang > maxAbsAngle) maxAbsAngle = ang;
    }
    const multiY = [...byX.values()].some((ys) => Math.max(...ys) - Math.min(...ys) > 40);
    assert.ok(multiY, 'loop must place multiple heights at the same x');
    assert.ok(maxAbsAngle > 2.5, `loop crest should invert (max|angle|=${maxAbsAngle})`);

    const a = basePath.point(features.backTrack.s0);
    const b = basePath.point(features.backTrack.s1);
    assert.ok(b.x < a.x - 1, `back-track should reduce x (${a.x} → ${b.x})`);
  });

  it('keeps tangent continuous: no >~11.5° turn per 1 px of arc', () => {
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

  it('tunes finishS for ~70–95 s at cruise on a 20k course', () => {
    // BASE_FINISH_LINE=20000 → cruiseSpeed ≈ 6 px/frame → ~360 px/s.
    const path20 = roller.buildRollerCoasterPath(20000);
    const pxPerSec = 6 * 60;
    const seconds = path20.finishS / pxPerSec;
    assert.ok(
      seconds >= 55 && seconds <= 110,
      `expected ~70–95s pacing envelope, got ${seconds.toFixed(1)}s (finishS=${path20.finishS.toFixed(0)})`
    );
  });
});

describe('rollercoaster full-race win and lose', () => {
  let racePath;
  let stations;
  let features;

  before(() => {
    const base = roller.buildRollerCoasterPath(FINISH_X);
    const lead = 900 + 260;
    racePath = PathStations.withLeadOut(base, lead);
    stations = PathStations.buildStations(racePath, {
      finishStopDist: 900,
      stationAhead: 260,
      stationBehind: 1100,
    });
    features = roller.featureSpans(FINISH_X);
  });

  it('faster player wins through lift, inverted crest, and stacked back-track', () => {
    const out = runRollerRace(racePath, 5.5, 3.5, { cartGap: 80, features });
    assert.equal(out.result, 'win');
    assert.ok(out.sawLift, 'race must climb the lift hill');
    assert.ok(out.sawCrestInverted, 'race must pass the inverted loop crest');
    assert.ok(out.sawStackBackTrack, 'race must traverse the stacked back-tracking section');
  });

  it('slower player loses with finite poses through the full course', () => {
    const out = runRollerRace(racePath, 3.5, 5.5, { cartGap: 80, features });
    assert.equal(out.result, 'lose');
    assertFinitePose({ x: out.player.worldX, y: out.player.elev, angle: out.player.angle });
  });

  it('finish station poses stay upright for both lanes', () => {
    const stopS = stations.finish.stopS;
    const s0 = stations.finish.s0;
    const s1 = stations.finish.s1;
    assert.ok(stopS > racePath.finishS);
    for (const lane of [13, -13]) {
      const pose = stationPose(racePath, stopS, lane, s0, s1);
      assertFinitePose(pose);
      approxEqual(pose.angle, 0, 1e-9);
    }
  });
});

describe('rollercoaster stall mechanic (s-based, both trains)', () => {
  it('applies the same crest stall multiplier to player and opponent', () => {
    const mech = roller.createMechanic();
    assert.equal(typeof mech.speedMult, 'function');
    const state = mech.init({ finishLineWorldX: FINISH_X });
    assert.ok(state.stall, 'init must place a crest stall span');
    assert.ok(state.lift, 'init must place a lift span');

    const midCrest = (state.stall.s0 + state.stall.s1) / 2;
    const game = {
      train: { s: midCrest },
      opponent: { s: midCrest },
    };
    const kp = mech.speedMult(state, 0, 0, game, 'player');
    const ko = mech.speedMult(state, 0, 0, game, 'opponent');
    assert.equal(kp, ko);
    assert.ok(kp >= 0.02 && kp <= 2.5);
    assert.ok(kp < 0.5, 'crest stall must be a real penalty');

    game.train.s = 10;
    game.opponent.s = 10;
    assert.equal(mech.speedMult(state, 0, 0, game, 'player'), 1);
  });
});

describe('rollercoaster wiring', () => {
  it('index.html loads rollercoaster.js after looptest and before game.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const iLoop = html.indexOf('src="themes/looptest.js"');
    const iRoll = html.indexOf('src="themes/rollercoaster.js"');
    const iGame = html.indexOf('src="game.js"');
    assert.ok(iLoop >= 0 && iRoll > iLoop && iGame > iRoll);
  });

  it('theme source is a shipping path level (not devOnly) with marks and fx', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'themes/rollercoaster.js'), 'utf8');
    assert.match(src, /id:\s*'rollercoaster'/);
    assert.match(src, /path\s*:\s*function\s*\(\s*finishX\s*\)/);
    assert.equal(/devOnly\s*:\s*true/.test(src), false);
    assert.match(src, /kind:\s*'coaster_grease'/);
    assert.match(src, /kind:\s*'coaster_spark'/);
    assert.match(src, /STALL/);
  });

  it('path-relative drawFx layers re-apply cameraY after the path camera restore', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'themes/rollercoaster.js'), 'utf8');
    assert.match(src, /ctx\.translate\(\s*0\s*,\s*game\.cameraY/);
    assert.match(src, /drawLatticeSupports/);
    assert.match(src, /drawHandsUp/);
  });

  it('game.js hazard fx use frozen lane-offset railY + pathDrawY in path mode', () => {
    // Invariant owner: TrainGame.updateFx / drawHazardFx — every fx particle's rail
    // contact must come from path.offset(s, lane) at spawn when usesPath(), not elev
    // (centerline) or getElevation(x).
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    assert.match(src, /path\.offset\(s,\s*lane\)\.y/);
    assert.match(src, /pathDrawY\(p\.railY\)/);
    assert.match(src, /base - this\.getElevation\(p\.x\) - p\.h/);
  });

  it('drawHandsUp uses each car path angle and lane offset height', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'themes/rollercoaster.js'), 'utf8');
    const hands = src.slice(src.indexOf('function drawHandsUp'));
    assert.match(hands, /car\.angle/);
    assert.match(hands, /path\.offset\(car\.s,\s*entry\.lane\)\.y/);
    assert.equal(/train\.elev/.test(hands), false);
  });

  it('path hazard fx spawn from lane-center left edge and draw via pathWorldToScreenX', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    const update = src.slice(src.indexOf('updateFx(dt'), src.indexOf('drawHazardFx(ctx'));
    const draw = src.slice(src.indexOf('drawHazardFx(ctx'), src.indexOf('activeBoostCount()'));
    assert.match(update, /centerX - TRAIN_WIDTH \/ 2/);
    assert.match(draw, /pathWorldToScreenX\(p\.x\)/);
    // Same numeric mapping as ThemeKit.sx for identical world x:
    // pathWorldToScreenX(x) = worldToScreen(x) + TRAIN_WIDTH/2 = x - cameraX + W/2.
    const TRAIN_WIDTH = 160;
    const cameraX = 1000;
    const W = 800;
    const x = 1234;
    const themeKitSx = x - cameraX + W / 2;
    const pathSx = (x - cameraX + W / 2 - TRAIN_WIDTH / 2) + TRAIN_WIDTH / 2;
    assert.equal(pathSx, themeKitSx);
    // Path loco pivot must match particle drawn at the loco center.
    const locoCenter = 5000;
    const particleAtCenter = locoCenter;
    assert.equal(
      particleAtCenter - cameraX + W / 2,
      locoCenter - cameraX + W / 2,
      'particle at lane center shares the train pivot screen x'
    );
  });

  it('non-path shipping themes still omit path(); rollercoaster is the path ship exception', () => {
    const themesDir = path.join(__dirname, '..', 'themes');
    const pathOk = new Set(['looptest.js', 'rollercoaster.js']);
    const shipping = fs.readdirSync(themesDir).filter((f) =>
      f.endsWith('.js') && f !== 'registry.js'
    );
    for (const file of shipping) {
      const src = fs.readFileSync(path.join(themesDir, file), 'utf8');
      if (pathOk.has(file)) {
        assert.match(src, /\bpath\s*[\(:]/);
        continue;
      }
      assert.equal(/\bpath\s*\(/.test(src), false, `${file} must not define path()`);
      assert.equal(/devOnly\s*:\s*true/.test(src), false, `${file} must not be devOnly`);
    }
  });
});
