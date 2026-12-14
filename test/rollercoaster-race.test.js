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
    assert.match(hands, /canvasRotateLocal\(/);
    assert.equal(/train\.elev/.test(hands), false);
  });

  it('hand tips sit below the rail with the car at the inverted crest', () => {
    // Owner: canvasRotateLocal — same map as ctx.rotate(angle) used by drawPathTrain.
    assert.equal(typeof roller.canvasRotateLocal, 'function');
    const cases = [
      { name: 'upright', angle: 0, tipYSign: -1 },
      { name: 'inverted', angle: Math.PI, tipYSign: 1 },
      { name: 'near-inverted', angle: Math.PI * 0.95, tipYSign: 1 },
    ];
    for (const c of cases) {
      const tip = roller.canvasRotateLocal(-10, -34, c.angle);
      assert.ok(
        tip.y * c.tipYSign > 0,
        `${c.name}: tip.y=${tip.y} should be on the ${c.tipYSign < 0 ? 'above' : 'below'}-rail side`
      );
    }
    const inv = roller.canvasRotateLocal(-10, -34, Math.PI);
    approxEqual(inv.x, 10);
    approxEqual(inv.y, 34);
  });

  it('path hazard fx spawn/draw screen x matches the path train pivot', () => {
    // Drive the real updateFx → drawHazardFx path in a stubbed DOM vm (same stack as smoke.js).
    const vm = require('node:vm');
    const root = path.join(__dirname, '..');
    const makeCtx = () => new Proxy({ canvas: { width: 800, height: 400 } }, {
      get(t, prop) {
        if (prop in t) return t[prop];
        if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
          return () => ({ addColorStop() {} });
        }
        return () => undefined;
      },
      set(t, prop, v) { t[prop] = v; return true; },
    });
    const sandbox = {
      console, Math, Date, JSON, Array, Object, Number, String, Set, Map,
      setTimeout, clearTimeout, requestAnimationFrame: () => 0,
      performance: { now: () => Date.now() },
      document: {
        addEventListener() {},
        getElementById: () => ({
          textContent: '', style: {}, classList: { add() {}, remove() {} },
          addEventListener() {}, getContext: () => makeCtx(), width: 800, height: 400,
        }),
        createElement: () => ({ getContext: () => makeCtx(), style: {}, addEventListener() {} }),
        body: { appendChild() {} },
      },
      navigator: { userAgent: 'node' }, location: { search: '?theme=rollercoaster' },
      localStorage: { getItem: () => null, setItem() {} },
      Audio: function () { return { play() { return Promise.resolve(); }, pause() {}, addEventListener() {} }; },
      AudioContext: function () {}, Image: function () {},
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const load = (rel) => {
      vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), sandbox, { filename: rel });
    };
    load('sprites.js');
    load('track-path.js');
    load('track-motion.js');
    load('path-stations.js');
    load('path-race-state.js');
    load('path-minimap.js');
    load('path-render.js');
    load('themes/registry.js');
    load('themes/rollercoaster.js');
    load('game.js');

    const TrainGame = vm.runInContext(
      'typeof TrainGame !== "undefined" ? TrainGame : null',
      sandbox
    );
    assert.ok(TrainGame, 'TrainGame must load in the vm');
    const gm = Object.create(TrainGame.prototype);
    const finishX = 20000;
    const def = vm.runInContext('THEME_DEFS.rollercoaster', sandbox);
    const racePath = def.path(finishX);
    const features = roller.featureSpans(finishX);
    const mid = (features.loopCrest.s0 + features.loopCrest.s1) / 2;
    const lanes = PRS.laneOffsets(13);
    Object.assign(gm, {
      canvas: { width: 800, height: 400 },
      cameraX: 0,
      cameraY: 0,
      finishLineWorldX: finishX,
      raceStarted: true,
      gameState: { time: 1, isRunning: true, distance: 0 },
      theme: 'rollercoaster',
      def,
      path: racePath,
      pathLanes: { player: lanes.player, rival: lanes.rival },
      train: {
        worldX: 0, vx: 8, s: mid, elev: 0, angle: Math.PI,
        carts: Array.from({ length: 5 }, () => ({
          centerX: 0, s: mid, elev: 0, angle: Math.PI, vy: 0, airborne: false,
        })),
      },
      opponent: {
        worldX: 0, vx: 8, s: mid, elev: 0, angle: Math.PI,
        carts: Array.from({ length: 5 }, () => ({
          centerX: 0, s: mid, elev: 0, angle: Math.PI, vy: 0, airborne: false,
        })),
      },
      mechState: null,
      fxList: [],
      marks: { player: [], opponent: [] },
      getElevation() { return 0; },
    });
    gm.mechState = def.mechanic.init(gm);
    PRS.advanceBodyOnPath(gm.train, 0, racePath, lanes.player, TrackMotion);
    PRS.spaceCartsOnPath(gm.train, racePath, lanes.player, 160, TrackMotion);
    gm.cameraX = gm.train.worldX;

    const realRandom = Math.random;
    Math.random = () => 0;
    try {
      gm.updateFx(1 / 60);
    } finally {
      Math.random = realRandom;
    }
    assert.ok(gm.fxList.length > 0, 'updateFx must spawn path particles in the stall');
    assert.ok(
      gm.fxList.every((p) => p.h > 0),
      'path particles must retain h for motion (not zeroed at spawn)'
    );

    // Negative initial vy must not delete a path particle on the first update tick.
    const before = gm.fxList.length;
    for (const p of gm.fxList) {
      p.vy = -2;
      p.g = 0;
    }
    gm.updateFx(1 / 60, false);
    assert.ok(gm.fxList.length === before, 'path particles with h>0 must survive one negative-vy tick');

    const drawn = [];
    const origFx = vm.runInContext('ThemeKit.fx', sandbox);
    for (const kind of Object.keys(origFx)) {
      const prev = origFx[kind];
      origFx[kind] = (ctx, p, x, y, k) => {
        drawn.push({ kind, x, y, worldX: p.x, railY: p.railY, h: p.h, angle: p.angle });
        if (typeof prev === 'function') prev(ctx, p, x, y, k);
      };
    }
    gm.drawHazardFx(makeCtx(), 'player');
    assert.ok(drawn.length > 0, 'drawHazardFx must render spawned particles');

    const pivotSx = gm.pathWorldToScreenX(gm.train.worldX);
    assert.ok(
      Math.abs(Math.abs(gm.train.angle) - Math.PI) < 0.5,
      'fixture must be near the inverted crest'
    );
    for (const d of drawn) {
      assert.ok(Number.isFinite(d.railY), 'particle must carry lane railY');
      const a = d.angle || 0;
      const expectedSx = gm.pathWorldToScreenX(d.worldX) + d.h * Math.sin(a);
      const expectedSy = gm.pathDrawY(d.railY) - d.h * Math.cos(a);
      assert.ok(
        Math.abs(d.x - expectedSx) < 1e-6,
        `draw must match canvas-rotated path pose: got sx ${d.x}, expected ${expectedSx}`
      );
      assert.ok(
        Math.abs(d.y - expectedSy) < 1e-6,
        `draw must match canvas-rotated path pose: got sy ${d.y}, expected ${expectedSy}`
      );
      assert.ok(
        Math.abs(d.x - pivotSx) < 160 * 7,
        `particle sx ${d.x} too far from loco pivot ${pivotSx}`
      );
    }
    // Canvas-matched rotation: at angle≈π, lx maps with cos≈-1 so world x ≈ center - lx.
    const sample = gm.fxList.find((p) => p.who === 'player' && Number.isFinite(p.x));
    assert.ok(sample, 'need a player particle sample');
    const dx = sample.x - gm.train.worldX;
    assert.ok(
      Math.abs(dx) <= 160 / 2 + 1,
      `rotated crest particle should stay within half a car of the pivot (dx=${dx})`
    );

    // Table-driven angles through the real owners (updateFx spawn + drawHazardFx).
    // Loco-only so each particle's pivot is train.worldX / train.s (carts sit elsewhere on
    // the path). Not a mirrored local formula that would stay green if production broke.
    const savedPlayerCarts = gm.train.carts;
    const savedOppCarts = gm.opponent.carts;
    gm.train.carts = [];
    gm.opponent.carts = [];
    const cases = [
      { name: 'flat', angle: 0 },
      { name: 'climb', angle: -Math.PI / 2 },
      { name: 'inverted', angle: Math.PI },
      { name: 'descent', angle: Math.PI / 2 },
    ];
    try {
      for (const c of cases) {
        gm.train.angle = c.angle;
        gm.opponent.angle = c.angle;
        gm.fxList = [];
        Math.random = () => 0;
        try {
          gm.updateFx(1 / 60);
        } finally {
          Math.random = realRandom;
        }
        assert.ok(gm.fxList.length > 0, `${c.name}: updateFx must spawn`);
        const pivotX = gm.train.worldX;
        const pivotRail = gm.path.offset(gm.train.s, lanes.player).y;
        const cos = Math.cos(c.angle);
        const sin = Math.sin(c.angle);
        for (const p of gm.fxList.filter((q) => q.who === 'player')) {
          assert.ok(Math.abs((p.angle || 0) - c.angle) < 1e-12, `${c.name}: particle angle`);
          assert.ok(p.h > 0, `${c.name}: spawn must keep h`);
          const pdx = p.x - pivotX;
          const pdy = p.railY - pivotRail;
          // Inverse of spawn: (dx, dy) = (lx·cos, −lx·sin) → lx along car, 0 along normal.
          const lx = pdx * cos - pdy * sin;
          const normal = pdx * sin + pdy * cos;
          assert.ok(
            Math.abs(lx) <= 160 / 2 + 1e-6,
            `${c.name}: recovered |lx|=${Math.abs(lx)} must stay within the car`
          );
          assert.ok(
            Math.abs(normal) < 1e-6,
            `${c.name}: spawn offset must lie on the car tangent (normal=${normal})`
          );
        }
        drawn.length = 0;
        gm.drawHazardFx(makeCtx(), 'player');
        assert.ok(drawn.length > 0, `${c.name}: drawHazardFx must render`);
        for (const d of drawn) {
          const a = d.angle || 0;
          // Car-relative screen pose: pivot + rotated (lx, 0) then + h along canvas normal.
          const pdx = d.worldX - pivotX;
          const pdy = d.railY - pivotRail;
          const lx = pdx * Math.cos(a) - pdy * Math.sin(a);
          const expectedSx = gm.pathWorldToScreenX(pivotX) + lx * Math.cos(a) + d.h * Math.sin(a);
          const expectedSy = gm.pathDrawY(pivotRail) + lx * Math.sin(a) - d.h * Math.cos(a);
          assert.ok(
            Math.abs(d.x - expectedSx) < 1e-6,
            `${c.name}: drawn sx ${d.x} != car-relative ${expectedSx}`
          );
          assert.ok(
            Math.abs(d.y - expectedSy) < 1e-6,
            `${c.name}: drawn sy ${d.y} != car-relative ${expectedSy}`
          );
        }
      }
    } finally {
      gm.train.carts = savedPlayerCarts;
      gm.opponent.carts = savedOppCarts;
    }

    // Leftward back-track: inherited + car-relative vx must follow path tangent.x (< 0).
    const backMid = (features.backTrack.s0 + features.backTrack.s1) / 2;
    gm.train.s = backMid;
    gm.opponent.s = backMid;
    for (const cart of gm.train.carts) cart.s = backMid;
    for (const cart of gm.opponent.carts) cart.s = backMid;
    PRS.advanceBodyOnPath(gm.train, 0, racePath, lanes.player, TrackMotion);
    PRS.spaceCartsOnPath(gm.train, racePath, lanes.player, 160, TrackMotion);
    gm.cameraX = gm.train.worldX;
    gm.train.vx = 8;
    gm.opponent.vx = 8;
    const tanX = racePath.tangent(gm.train.s).x;
    assert.ok(tanX < -0.3, `fixture must be on a leftward segment (tan.x=${tanX})`);
    gm.train.carts = [];
    gm.opponent.carts = [];
    gm.fxList = [];
    // Stall fx only fire when speedMult < 1; force a soft penalty off the crest.
    const origSpeedMult = def.mechanic.speedMult;
    def.mechanic.speedMult = () => 0.5;
    Math.random = () => 0;
    try {
      gm.updateFx(1 / 60);
    } finally {
      Math.random = realRandom;
      def.mechanic.speedMult = origSpeedMult;
    }
    const leftward = gm.fxList.filter((p) => p.who === 'player');
    assert.ok(leftward.length > 0, 'back-track must spawn path particles');
    // Math.random=0 ⇒ spark rel vx = -3.5, inherit = 0.75. World vx must be
    // (train.vx * speedScale * inherit + rel) * tan.x — not raw along.
    const ss = gm.speedScale();
    const expectedSparkVx = (gm.train.vx * ss * 0.75 + (-3.5)) * tanX;
    const sparks = leftward.filter((p) => p.kind === 'coaster_spark');
    assert.ok(sparks.length > 0, 'back-track must spawn coaster_spark');
    for (const p of sparks) {
      assert.ok(
        Math.abs(p.vx - expectedSparkVx) < 1e-9,
        `spark vx ${p.vx} != tangent-projected ${expectedSparkVx} (tan.x=${tanX})`
      );
    }
    const x0 = sparks.map((p) => p.x);
    gm.updateFx(1 / 60, false);
    sparks.forEach((p, i) => {
      assert.ok(p.x < x0[i], `spark must drift left with the car (x ${x0[i]} → ${p.x})`);
    });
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
