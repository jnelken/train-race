'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createPolylinePath, pathFromElevation } = require('../track-path.js');
const {
  advanceS,
  slopeSpeedMult,
  trailS,
  bodyPose,
  stationPose,
  DEFAULTS,
} = require('../track-motion.js');

function approxEqual(a, b, tol = 1e-6) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

function assertFinitePose(pose) {
  assert.ok(Number.isFinite(pose.x), `x=${pose.x}`);
  assert.ok(Number.isFinite(pose.y), `y=${pose.y}`);
  assert.ok(Number.isFinite(pose.angle), `angle=${pose.angle}`);
}

/** Read game.js as text and pull a numeric const (avoids loading canvas/DOM in Node). */
function readGameConst(name) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*(-?[0-9]+(?:\\.[0-9]+)?)\\s*;');
  const m = src.match(re);
  assert.ok(m, `game.js must declare numeric const ${name}`);
  return Number(m[1]);
}

/** game.js slopeSpeedMult target formula with dy/dx slope (for parity checks). */
function gameTargetFromSlope(slope, gain = DEFAULTS.SLOPE_SPEED_GAIN) {
  return Math.min(
    DEFAULTS.SLOPE_SPEED_MAX,
    Math.max(DEFAULTS.SLOPE_SPEED_MIN, 1 - gain * slope)
  );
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
  // Lead-in / lead-out so the race has a start and finish beyond the loop.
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

describe('advanceS', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);

  it('advances by speed * dt', () => {
    const r = advanceS(10, 5, 2, path);
    approxEqual(r.s, 20);
    assert.equal(r.finished, false);
  });

  it('clamps to length (=== finishS without lead-out) and sets finished', () => {
    const r = advanceS(95, 10, 1, path);
    approxEqual(r.s, path.finishS);
    assert.equal(r.finished, true);
  });

  it('can pass finishS when path.length is longer, still marking finished', () => {
    const long = {
      finishS: 100,
      length: 150,
      point() { return { x: 0, y: 0 }; },
      tangent() { return { x: 1, y: 0 }; },
      offset() { return { x: 0, y: 0 }; },
      incline() { return 0; },
    };
    const r = advanceS(95, 20, 1, long);
    approxEqual(r.s, 115);
    assert.equal(r.finished, true);
    const capped = advanceS(140, 20, 1, long);
    approxEqual(capped.s, 150);
  });

  it('clamps below 0', () => {
    const r = advanceS(5, -10, 1, path);
    approxEqual(r.s, 0);
    assert.equal(r.finished, false);
  });

  it('dt=0 and speed=0 leave s unchanged', () => {
    approxEqual(advanceS(40, 7, 0, path).s, 40);
    approxEqual(advanceS(40, 0, 3, path).s, 40);
  });

  it('rejects non-finite inputs', () => {
    assert.throws(() => advanceS(NaN, 1, 1, path), /s must be a finite number/);
    assert.throws(() => advanceS(0, Infinity, 1, path), /speed must be a finite number/);
    assert.throws(() => advanceS(0, 1, undefined, path), /dt must be a finite number/);
    assert.throws(() => advanceS(0, 1, 1, null), /path must be a TrackPath-like object/);
  });
});

describe('DEFAULTS drift guard vs game.js', () => {
  it('mirrors SLOPE_SPEED_* literals from game.js', () => {
    approxEqual(DEFAULTS.SLOPE_SPEED_MIN, readGameConst('SLOPE_SPEED_MIN'));
    approxEqual(DEFAULTS.SLOPE_SPEED_MAX, readGameConst('SLOPE_SPEED_MAX'));
    approxEqual(DEFAULTS.SLOPE_SPEED_INERTIA, readGameConst('SLOPE_SPEED_INERTIA'));
    approxEqual(DEFAULTS.SLOPE_SPEED_GAIN, readGameConst('SLOPE_SPEED_GAIN_DEFAULT'));
  });
});

describe('slopeSpeedMult — formula + inertia', () => {
  it('matches game.js target clamp on flat / climb / descent', () => {
    // One step with inertia=1, physicsInertia=1 → result equals target.
    const flat = slopeSpeedMult(1, 0, { inertia: 1, physicsInertia: 1 });
    approxEqual(flat, 1);

    const climb = slopeSpeedMult(1, 0.5, { gain: 1.2, inertia: 1, physicsInertia: 1 });
    approxEqual(climb, gameTargetFromSlope(0.5, 1.2));

    const descent = slopeSpeedMult(1, -0.8, { gain: 1.2, inertia: 1, physicsInertia: 1 });
    approxEqual(descent, gameTargetFromSlope(-0.8, 1.2));
  });

  it('clamps to DEFAULTS min/max', () => {
    const slow = slopeSpeedMult(1, 10, { inertia: 1, physicsInertia: 1 });
    approxEqual(slow, DEFAULTS.SLOPE_SPEED_MIN);
    const fast = slopeSpeedMult(1, -10, { inertia: 1, physicsInertia: 1 });
    approxEqual(fast, DEFAULTS.SLOPE_SPEED_MAX);
  });

  it('applies inertia smoothing like game.js', () => {
    const target = gameTargetFromSlope(0.5);
    const next = slopeSpeedMult(1, 0.5); // default inertia 0.01, physicsInertia 1
    approxEqual(next, 1 + (target - 1) * DEFAULTS.SLOPE_SPEED_INERTIA);
  });

  it('rejects invalid params', () => {
    assert.throws(() => slopeSpeedMult(NaN, 0), /prevMult/);
    assert.throws(() => slopeSpeedMult(1, Infinity), /incline/);
    assert.throws(() => slopeSpeedMult(1, 0, { min: 2, max: 1 }), /min must be <= max/);
  });
});

describe('slopeSpeedMult — elevation adapter parity', () => {
  // Known hill: elevation(x) = 0.3 * x on [0, 100] → constant dy/dx = 0.3.
  const terrain = {
    elevation(x) {
      return 0.3 * x;
    },
    slope() {
      return 0.3;
    },
  };
  const path = pathFromElevation(terrain, 100, 1);
  const gain = 1.2;
  const midS = path.finishS / 2;

  it('path incline is sin(atan(slope)) for a constant grade', () => {
    const incline = path.incline(midS);
    const expected = 0.3 / Math.sqrt(1 + 0.3 * 0.3);
    approxEqual(incline, expected, 1e-3);
  });

  it('speed multiplier from incline is within tolerance of the dy/dx formula', () => {
    const incline = path.incline(midS);
    const fromIncline = slopeSpeedMult(1, incline, {
      gain,
      inertia: 1,
      physicsInertia: 1,
    });
    const fromSlope = gameTargetFromSlope(0.3, gain);
    // Mild grade: sin(atan(m)) ≈ m, so targets stay close.
    assert.ok(
      Math.abs(fromIncline - fromSlope) < 0.08,
      `incline-based ${fromIncline} vs slope-based ${fromSlope}`
    );
  });
});

describe('trailS', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 200, y: 0 },
  ]);

  it('places carts exactly dist arc-length behind s', () => {
    approxEqual(trailS(100, 40, path), 60);
  });

  it('clamps at 0', () => {
    approxEqual(trailS(10, 40, path), 0);
  });

  it('clamps behind positions above length (=== finishS without lead-out)', () => {
    // s beyond finish with a tiny dist → behind still above finishS when length aliases finishS.
    approxEqual(trailS(path.finishS + 5, 1, path), path.finishS);
  });

  it('rejects negative dist and bad inputs', () => {
    assert.throws(() => trailS(10, -1, path), /dist must be >= 0/);
    assert.throws(() => trailS(NaN, 1, path), /s must be a finite number/);
  });
});

describe('bodyPose', () => {
  const flat = createPolylinePath([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);

  it('returns position with lane offset along the normal and angle 0 on flat +x', () => {
    const pose = bodyPose(flat, 40, 12);
    approxEqual(pose.x, 40);
    approxEqual(pose.y, 12); // left normal of +x is +y
    approxEqual(pose.angle, 0);
  });

  it('angle covers ±π on a full loop', () => {
    const R = 40;
    const cx = 0;
    const cy = R;
    const N = 128;
    const pts = [];
    for (let i = 0; i <= N; i++) {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / N;
      pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
    }
    const loop = createPolylinePath(pts);
    let sawNearPi = false;
    let sawNearNegPi = false;
    let sawNearZero = false;
    for (let i = 0; i <= 200; i++) {
      const pose = bodyPose(loop, (loop.finishS * i) / 200, 0);
      assertFinitePose(pose);
      if (Math.abs(Math.abs(pose.angle) - Math.PI) < 0.2) {
        if (pose.angle > 0) sawNearPi = true;
        else sawNearNegPi = true;
      }
      if (Math.abs(pose.angle) < 0.2) sawNearZero = true;
    }
    assert.equal(sawNearZero, true, 'expected angle near 0');
    assert.ok(sawNearPi || sawNearNegPi, 'expected angle near ±π on the loop');
  });

  it('front/back lanes stay parallel via opposite normal offsets', () => {
    const diag = createPolylinePath([
      { x: 0, y: 0 },
      { x: 60, y: 80 },
    ]);
    const s = diag.finishS / 2;
    const d = 10;
    const front = bodyPose(diag, s, d);
    const back = bodyPose(diag, s, -d);
    const mid = diag.point(s);
    approxEqual(Math.hypot(front.x - mid.x, front.y - mid.y), d, 1e-6);
    approxEqual(Math.hypot(back.x - mid.x, back.y - mid.y), d, 1e-6);
    approxEqual(front.angle, back.angle);
  });
});

describe('stationPose', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 50, y: 50 },
    { x: 100, y: 50 },
  ]);

  it('forces angle 0 inside [s0,s1] while keeping path position', () => {
    const s0 = 0;
    const s1 = path.finishS * 0.25;
    const s = (s0 + s1) / 2;
    const normal = bodyPose(path, s, 0);
    const flat = stationPose(path, s, 0, s0, s1);
    approxEqual(flat.x, normal.x);
    approxEqual(flat.y, normal.y);
    approxEqual(flat.angle, 0);
    assert.ok(Math.abs(normal.angle) > 1e-3, 'fixture should be non-flat outside station force');
  });

  it('delegates to bodyPose outside the station segment', () => {
    const s0 = 0;
    const s1 = path.finishS * 0.2;
    const s = path.finishS * 0.8;
    const a = stationPose(path, s, 5, s0, s1);
    const b = bodyPose(path, s, 5);
    approxEqual(a.x, b.x);
    approxEqual(a.y, b.y);
    approxEqual(a.angle, b.angle);
  });
});

describe('full race — loop path, two lanes, win and lose', () => {
  const path = makeLoopPath();
  const playerLane = 8;
  const rivalLane = -8;
  const cartDist = 16;
  const dt = 1 / 60;

  function runRace(playerSpeed, rivalSpeed) {
    let ps = 0;
    let rs = 0;
    let pMult = 1;
    let rMult = 1;
    let playerFinished = false;
    let rivalFinished = false;
    let playerFinishOrder = null;
    let rivalFinishOrder = null;
    let order = 0;
    const maxSteps = 200000;
    let prevPs = -1;
    let prevRs = -1;

    for (let i = 0; i < maxSteps; i++) {
      const pInc = path.incline(ps);
      const rInc = path.incline(rs);
      pMult = slopeSpeedMult(pMult, pInc);
      rMult = slopeSpeedMult(rMult, rInc);

      const p = advanceS(ps, playerSpeed * pMult, dt, path);
      const r = advanceS(rs, rivalSpeed * rMult, dt, path);
      ps = p.s;
      rs = r.s;

      assert.ok(ps >= prevPs - 1e-12, 'player s must be monotone non-decreasing');
      assert.ok(rs >= prevRs - 1e-12, 'rival s must be monotone non-decreasing');
      prevPs = ps;
      prevRs = rs;

      assert.ok(Number.isFinite(ps) && Number.isFinite(rs));

      const pPose = bodyPose(path, ps, playerLane);
      const rPose = bodyPose(path, rs, rivalLane);
      assertFinitePose(pPose);
      assertFinitePose(rPose);

      const cartS = trailS(ps, cartDist, path);
      approxEqual(ps - cartS, Math.min(cartDist, ps), 1e-9);
      assertFinitePose(bodyPose(path, cartS, playerLane));

      if (!playerFinished && p.finished) {
        playerFinished = true;
        playerFinishOrder = ++order;
      }
      if (!rivalFinished && r.finished) {
        rivalFinished = true;
        rivalFinishOrder = ++order;
      }
      if (playerFinished && rivalFinished) break;
    }

    assert.equal(playerFinished, true, 'player should finish');
    assert.equal(rivalFinished, true, 'rival should finish');
    return { playerFinishOrder, rivalFinishOrder, ps, rs };
  }

  it('faster player wins; cart spacing and angles stay finite through the loop', () => {
    const result = runRace(40, 30);
    assert.equal(result.playerFinishOrder, 1);
    assert.equal(result.rivalFinishOrder, 2);
    approxEqual(result.ps, path.finishS);
    approxEqual(result.rs, path.finishS);

    // Spot-check that body angle passes near ±π somewhere on the loop portion.
    let sawNearPi = false;
    for (let i = 0; i <= 300; i++) {
      const pose = bodyPose(path, (path.finishS * i) / 300, playerLane);
      if (Math.abs(Math.abs(pose.angle) - Math.PI) < 0.35) sawNearPi = true;
    }
    assert.equal(sawNearPi, true);
  });

  it('slower player loses', () => {
    const result = runRace(25, 45);
    assert.equal(result.rivalFinishOrder, 1);
    assert.equal(result.playerFinishOrder, 2);
  });
});

describe('full race — back-tracking path', () => {
  const path = makeBackTrackPath();
  const dt = 1 / 60;

  it('advances both lanes to finish with monotone s and finite poses', () => {
    let ps = 0;
    let rs = 0;
    let steps = 0;
    const maxSteps = 100000;
    while (steps++ < maxSteps) {
      const p = advanceS(ps, 35, dt, path);
      const r = advanceS(rs, 32, dt, path);
      assert.ok(p.s >= ps - 1e-12);
      assert.ok(r.s >= rs - 1e-12);
      ps = p.s;
      rs = r.s;
      assertFinitePose(bodyPose(path, ps, 6));
      assertFinitePose(bodyPose(path, rs, -6));
      if (p.finished && r.finished) break;
    }
    assert.ok(steps < maxSteps, 'race should finish');
    approxEqual(ps, path.finishS);
    approxEqual(rs, path.finishS);

    // Confirm the path itself back-tracks in x while s advances.
    let sawDecrease = false;
    let prevX = path.point(0).x;
    for (let i = 1; i <= 100; i++) {
      const x = path.point((path.finishS * i) / 100).x;
      if (x < prevX - 1e-6) sawDecrease = true;
      prevX = x;
    }
    assert.equal(sawDecrease, true);
  });
});

describe('clamp edges for s beyond path', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 50, y: 0 },
  ]);

  it('advanceS clamps s>length and s<0 inputs via result', () => {
    approxEqual(advanceS(path.finishS + 10, 1, 1, path).s, path.finishS);
    approxEqual(advanceS(-5, 1, 1, path).s, 0);
  });

  it('trailS and bodyPose tolerate s outside [0,finishS] via path clamping', () => {
    // path.offset/tangent clamp internally; motion helpers must not throw.
    assertFinitePose(bodyPose(path, -10, 0));
    assertFinitePose(bodyPose(path, path.finishS + 20, 0));
    approxEqual(trailS(path.finishS + 5, 10, path), path.finishS - 5);
  });
});
