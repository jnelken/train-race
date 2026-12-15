'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const TrackMotion = require('../track-motion.js');
const PathStations = require('../path-stations.js');
const PRS = require('../path-race-state.js');
const moon = require('../themes/moonascent.js');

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

function runMoonRace(racePath, playerSpeed, rivalSpeed, opts = {}) {
  const lanes = PRS.laneOffsets(opts.laneHalf ?? 13);
  const cartGap = opts.cartGap ?? 160;
  const maxSteps = opts.maxSteps ?? 500000;
  const features = opts.features;
  assert.ok(features && features.shears && features.shears.length, 'shear spans required');
  const mech = opts.mechanic || moon.createMechanic();
  const mechState = opts.mechState || mech.init({ finishLineWorldX: opts.finishX || FINISH_X });

  const player = makeBody(lanes.player);
  const rival = makeBody(lanes.rival);
  const game = { train: player, opponent: rival, path: racePath };

  let result = null;
  let prevPs = -1;
  let prevRs = -1;
  let sawClimb = false;
  let sawShearDeck = false;
  let sawMoon = false;
  let maxY = 0;
  let shearStepPlayer = null;
  let freeStepPlayer = null;

  for (let i = 0; i < maxSteps; i++) {
    PRS.applyPathSlopeMult(player, racePath, {}, TrackMotion);
    PRS.applyPathSlopeMult(rival, racePath, {}, TrackMotion);

    assert.ok(player.slopeMult >= SLOPE_MIN - 1e-9);
    assert.ok(player.slopeMult <= SLOPE_MAX + 1e-9);

    const pMult = mech.speedMult(mechState, player.worldX, 0, game, 'player');
    const rMult = mech.speedMult(mechState, rival.worldX, 0, game, 'opponent');
    assert.ok(pMult >= 0.02 && pMult <= 2.5);
    assert.ok(rMult >= 0.02 && rMult <= 2.5);

    if (!player.finished) {
      const step = playerSpeed * player.slopeMult * pMult;
      const inShear = features.shears.some(
        (sh) => player.s >= sh.s0 && player.s <= sh.s1
      );
      if (inShear && shearStepPlayer == null) shearStepPlayer = step;
      if (!inShear && pMult === 1 && freeStepPlayer == null && player.s > 50) {
        freeStepPlayer = playerSpeed * player.slopeMult;
      }
      const stepped = PRS.advanceBodyOnPath(
        player, step, racePath, lanes.player, TrackMotion
      );
      PRS.spaceCartsOnPath(player, racePath, lanes.player, cartGap, TrackMotion);
      if (stepped.finished) player.finished = true;
    }
    if (!rival.finished) {
      const stepped = PRS.advanceBodyOnPath(
        rival, rivalSpeed * rival.slopeMult * rMult, racePath, lanes.rival, TrackMotion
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

    if (player.elev > maxY) maxY = player.elev;

    if (features.climb && player.s >= features.climb.s0 && player.s <= features.climb.s1) {
      sawClimb = true;
    }
    for (const sh of features.shears) {
      if (player.s >= sh.s0 && player.s <= sh.s1) sawShearDeck = true;
    }
    if (features.moonDeck && player.s >= features.moonDeck.s0) sawMoon = true;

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
    player, rival, result, sawClimb, sawShearDeck, sawMoon, maxY,
    shearStepPlayer, freeStepPlayer, mechState,
  };
}

describe('moonascent theme path geometry', () => {
  let basePath;
  let features;

  before(() => {
    basePath = moon.buildMoonAscentPath(FINISH_X);
    features = moon.featureSpans(FINISH_X);
  });

  it('exports a path builder and registers as path def shape', () => {
    assert.equal(moon.id, 'moonascent');
    assert.equal(typeof moon.buildMoonAscentPath, 'function');
    const def = { path: (fx) => moon.buildMoonAscentPath(fx) };
    assert.equal(PRS.isPathDef(def), true);
    const built = PRS.buildPath(def, FINISH_X);
    assert.ok(built.finishS > 0);
  });

  it('includes launch pad, switchback climb, shear decks, and lunar station', () => {
    assert.ok(features.launchPad, 'launch pad span must be detectable');
    assert.ok(features.climb, 'climb span must be detectable');
    assert.ok(features.shears.length >= 1, 'at least one shear deck');
    assert.ok(features.moonDeck, 'moon deck span must be detectable');
    assert.ok(features.maxY > 400, `climb height too low: ${features.maxY}`);

    const start = basePath.point(0);
    const end = basePath.point(basePath.finishS);
    approxEqual(start.y, 0, 1e-6);
    assert.ok(end.y > features.maxY * 0.95, `finish should be near moonY (${end.y} vs ${features.maxY})`);

    // Mostly vertical: height dominates width.
    const L = features.layout;
    assert.ok(L.moonY > L.corridor * 1.5, 'course should be taller than it is wide');

    // Switchbacks: world x should reverse at least once while climbing.
    let sawBack = false;
    let prevX = null;
    let prevS = 0;
    const step = Math.max(2, basePath.finishS / 2000);
    for (let s = 0; s <= basePath.finishS; s += step) {
      const p = basePath.point(s);
      if (prevX != null && p.x < prevX - 1 && p.y > 50 && s > prevS) {
        sawBack = true;
        break;
      }
      prevX = p.x;
      prevS = s;
    }
    assert.ok(sawBack, 'switchbacks must reverse world x while climbing');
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
    const path20 = moon.buildMoonAscentPath(20000);
    const pxPerSec = 6 * 60;
    const seconds = path20.finishS / pxPerSec;
    assert.ok(
      seconds >= 55 && seconds <= 110,
      `expected ~70–95s pacing envelope, got ${seconds.toFixed(1)}s (finishS=${path20.finishS.toFixed(0)})`
    );
  });
});

describe('moonascent full-race win and lose', () => {
  let racePath;
  let stations;
  let features;

  before(() => {
    const base = moon.buildMoonAscentPath(FINISH_X);
    const lead = 900 + 260;
    racePath = PathStations.withLeadOut(base, lead);
    stations = PathStations.buildStations(racePath, {
      finishStopDist: 900,
      stationAhead: 260,
      stationBehind: 1100,
    });
    features = moon.featureSpans(FINISH_X);
  });

  it('faster player wins through climb, shear decks, and lunar station', () => {
    const out = runMoonRace(racePath, 5.5, 3.5, { cartGap: 80, features });
    assert.equal(out.result, 'win');
    assert.ok(out.sawClimb, 'race must climb switchbacks');
    assert.ok(out.sawShearDeck, 'race must pass a shear deck');
    assert.ok(out.sawMoon, 'race must reach the lunar station');
    assert.ok(out.maxY > 300, `must gain altitude (maxY=${out.maxY})`);
    assert.ok(out.shearStepPlayer != null, 'race must sample a shear step');
    assert.ok(out.freeStepPlayer != null, 'race must sample a free step');
    assert.ok(
      out.shearStepPlayer < out.freeStepPlayer * 0.6,
      `shear must cut advance (shear=${out.shearStepPlayer}, free=${out.freeStepPlayer})`
    );
  });

  it('slower player loses with finite poses through the full course', () => {
    const out = runMoonRace(racePath, 3.5, 5.5, { cartGap: 80, features });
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

describe('moonascent wind-shear mechanic (s-based, both trains)', () => {
  it('applies the same shear multiplier to player and opponent', () => {
    const mech = moon.createMechanic();
    assert.equal(typeof mech.speedMult, 'function');
    const state = mech.init({ finishLineWorldX: FINISH_X });
    assert.ok(state.shears && state.shears.length, 'init must place shear spans');

    const midShear = (state.shears[0].s0 + state.shears[0].s1) / 2;
    const game = {
      train: { s: midShear, elev: 0 },
      opponent: { s: midShear, elev: 0 },
    };
    const kp = mech.speedMult(state, 0, 0, game, 'player');
    const ko = mech.speedMult(state, 0, 0, game, 'opponent');
    assert.equal(kp, ko);
    assert.ok(kp >= 0.02 && kp <= 2.5);
    assert.ok(kp < 0.5, 'wind shear must be a real penalty');

    game.train.s = 10;
    game.opponent.s = 10;
    assert.equal(mech.speedMult(state, 0, 0, game, 'player'), 1);

    if (state.thinAir && state.thinAir.s1 > state.thinAir.s0) {
      const midThin = (state.thinAir.s0 + state.thinAir.s1) / 2;
      game.train.s = midThin;
      game.opponent.s = midThin;
      const boost = mech.speedMult(state, 0, 0, game, 'player');
      assert.ok(boost > 1, 'thin air should speed trains up');
      assert.ok(boost <= 2.5);
    }
  });
});

describe('moonascent span tracker (invariant owner)', () => {
  const cases = [
    {
      name: 'clamps low endpoint to 0',
      finishS: 100,
      touches: [{ s: 0, step: 5 }, { s: 2, step: 5 }],
      expect: { s0: 0, s1: 7 },
    },
    {
      name: 'clamps high endpoint to finishS',
      finishS: 100,
      touches: [{ s: 96, step: 5 }, { s: 98, step: 5 }],
      expect: { s0: 91, s1: 100 },
    },
    {
      name: 'extends a contiguous run',
      finishS: 200,
      touches: [{ s: 10, step: 2 }, { s: 12, step: 2 }, { s: 14, step: 2 }],
      expect: { s0: 8, s1: 16 },
    },
    {
      name: 'keeps the longest run across a gap (no bridge)',
      finishS: 500,
      touches: [
        { s: 10, step: 2 }, { s: 12, step: 2 }, { s: 14, step: 2 }, // len 8
        { s: 100, step: 2 }, { s: 102, step: 2 }, { s: 104, step: 2 },
        { s: 106, step: 2 }, { s: 108, step: 2 }, // len 12 — wins
      ],
      expect: { s0: 98, s1: 110 },
    },
  ];

  for (const tc of cases) {
    it(tc.name, () => {
      const trk = moon.makeSpanTracker(tc.finishS);
      for (const t of tc.touches) trk.touch(t.s, t.step);
      const span = trk.finish();
      assert.ok(span, 'expected a span');
      approxEqual(span.s0, tc.expect.s0);
      approxEqual(span.s1, tc.expect.s1);
      assert.ok(span.s0 >= 0 && span.s1 <= tc.finishS);
    });
  }
});

describe('moonascent featureSpans delegates to span tracker', () => {
  const finishXs = [10000, 12000, 20000];

  for (const fx of finishXs) {
    it(`shear/climb/moon endpoints stay in range and shear does not bridge rises (finishX=${fx})`, () => {
      const features = moon.featureSpans(fx);
      const path = moon.buildMoonAscentPath(fx);
      const L = features.layout;
      assert.ok(
        features.shears.length >= L.shearFracs.length,
        `expected ${L.shearFracs.length} shear decks, got ${features.shears.length}`
      );

      for (const sh of features.shears) {
        assert.ok(sh.s0 >= 0 && sh.s1 <= features.finishS + 1e-9);
        // Contiguous flat deck: altitude span must stay well below one deck rise.
        let minY = Infinity;
        let maxY = -Infinity;
        let steep = 0;
        const step = Math.max(1, path.finishS / 4000);
        for (let s = sh.s0; s <= sh.s1; s += step) {
          const p = path.point(Math.min(s, path.finishS));
          const t = path.tangent(Math.min(s, path.finishS));
          minY = Math.min(minY, p.y);
          maxY = Math.max(maxY, p.y);
          if (Math.abs(t.y) > 0.7) steep += 1;
        }
        assert.ok(
          maxY - minY < L.rise * 0.75,
          `shear y-range ${maxY - minY} bridges a deck rise ${L.rise}`
        );
        assert.ok(steep <= 3, `shear span includes ${steep} steep samples`);
      }

      assert.ok(features.climb, 'climb span required');
      assert.ok(
        features.climb.s1 - features.climb.s0 < features.finishS * 0.35,
        `climb span covers too much of the course (${features.climb.s1 - features.climb.s0} / ${features.finishS})`
      );
      assert.ok(features.climb.s1 <= features.finishS + 1e-9);

      assert.ok(features.moonDeck, 'moon deck required');
      assert.ok(features.moonDeck.s1 <= features.finishS + 1e-9);
      // Real band width (from the theme's own constant) must not reach a neighbouring deck.
      assert.ok(moon.SHEAR_BAND_FRAC > 0 && moon.SHEAR_BAND_FRAC < 0.5);
      assert.ok(2 * moon.SHEAR_BAND_FRAC * L.rise < L.rise, 'shear band wider than one deck spacing');
      const deckYs = features.shears.map((sh) => path.point(Math.min((sh.s0 + sh.s1) / 2, path.finishS)).y);
      for (let i = 1; i < deckYs.length; i++) {
        assert.ok(
          Math.abs(deckYs[i] - deckYs[i - 1]) >= L.rise * 0.9,
          'shear spans must sit on distinct decks'
        );
      }
    });
  }
});

describe('moonascent wiring', () => {
  it('index.html loads moonascent.js after rollercoaster and before game.js', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const iRoll = html.indexOf('src="themes/rollercoaster.js"');
    const iMoon = html.indexOf('src="themes/moonascent.js"');
    const iGame = html.indexOf('src="game.js"');
    assert.ok(iRoll >= 0 && iMoon > iRoll && iGame > iMoon);
  });

  it('theme source is a shipping path level (not devOnly) with marks and fx', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'themes/moonascent.js'), 'utf8');
    assert.match(src, /id:\s*'moonascent'/);
    assert.match(src, /path\s*:\s*function\s*\(\s*finishX\s*\)/);
    assert.equal(/devOnly\s*:\s*true/.test(src), false);
    assert.match(src, /kind:\s*'moon_residue'/);
    assert.match(src, /kind:\s*'moon_wind'/);
    assert.match(src, /SHEAR/);
  });

  it('index.html exposes altitude HUD hooks and game.js updates path progress', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.match(html, /id="altitudeStat"/);
    assert.match(html, /id="altitude"/);
    assert.match(html, /id="distanceLabel"/);
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    assert.match(src, /distanceLabel/);
    assert.match(src, /altitudeStat/);
    assert.match(src, /Progress/);
    assert.match(src, /train\.elev/);
  });

  it('path-relative drawFx layers re-apply cameraY after the path camera restore', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'themes/moonascent.js'), 'utf8');
    assert.match(src, /ctx\.translate\(\s*0\s*,\s*game\.cameraY/);
    assert.match(src, /drawLaunchPlume/);
    assert.match(src, /drawLunarFlag/);
  });
});
