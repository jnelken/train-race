'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  createPolylinePath,
  createSplinePath,
  pathFromElevation,
} = require('../track-path.js');

function approxEqual(a, b, tol = 1e-6) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function unitLen(v) {
  return Math.hypot(v.x, v.y);
}

describe('createPolylinePath — straight line', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);

  it('length equals Euclidean distance', () => {
    approxEqual(path.length, 100);
    approxEqual(path.finishS, 100);
  });

  it('point interpolates along the line', () => {
    approxEqual(path.point(0).x, 0);
    approxEqual(path.point(0).y, 0);
    approxEqual(path.point(50).x, 50);
    approxEqual(path.point(50).y, 0);
    approxEqual(path.point(100).x, 100);
  });

  it('tangent is unit +x', () => {
    const t = path.tangent(40);
    approxEqual(unitLen(t), 1);
    approxEqual(t.x, 1);
    approxEqual(t.y, 0);
  });

  it('incline is 0 on flat ground', () => {
    approxEqual(path.incline(40), 0);
  });
});

describe('createPolylinePath — full vertical loop', () => {
  // Circle of radius 50 centered at (100, 50), starting at bottom, going CCW.
  // Parametric: angle from -π/2 (bottom) through a full 2π.
  const R = 50;
  const cx = 100;
  const cy = 50;
  const N = 128;
  const pts = [];
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / N;
    pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
  }
  const path = createPolylinePath(pts);
  const circumference = 2 * Math.PI * R;

  it('arc length is near the circle circumference', () => {
    assert.ok(
      Math.abs(path.length - circumference) / circumference < 0.01,
      `length ${path.length} vs ${circumference}`
    );
  });

  it('tangent rotates through a full 360°', () => {
    const samples = 64;
    let angleSum = 0;
    let prev = Math.atan2(path.tangent(0).y, path.tangent(0).x);
    for (let i = 1; i <= samples; i++) {
      const s = (path.length * i) / samples;
      const t = path.tangent(s);
      const ang = Math.atan2(t.y, t.x);
      let d = ang - prev;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      angleSum += d;
      prev = ang;
      approxEqual(unitLen(t), 1, 1e-6);
    }
    assert.ok(Math.abs(Math.abs(angleSum) - 2 * Math.PI) < 0.15, `angleSum=${angleSum}`);
  });

  it('incline reaches +1, 0, -1 and inverted section', () => {
    let sawUp = false;
    let sawFlat = false;
    let sawDown = false;
    let sawInverted = false;
    // For CCW from bottom: right side incline≈+1, top incline≈0 with tangent left,
    // left side incline≈-1. At the crest the left-hand normal points downward (upside-down).
    for (let i = 0; i <= 200; i++) {
      const s = (path.length * i) / 200;
      const inc = path.incline(s);
      const p = path.point(s);
      const n = path.normal(s);
      if (inc > 0.95) sawUp = true;
      if (Math.abs(inc) < 0.08) sawFlat = true;
      if (inc < -0.95) sawDown = true;
      if (p.y > cy + R * 0.7 && n.y < -0.7) sawInverted = true;
    }
    assert.equal(sawUp, true, 'expected incline near +1');
    assert.equal(sawFlat, true, 'expected incline near 0');
    assert.equal(sawDown, true, 'expected incline near -1');
    assert.equal(sawInverted, true, 'expected inverted (overhead) section');
  });

  it('x is not single-valued along s', () => {
    const xs = new Map();
    let multi = false;
    for (let i = 0; i <= 100; i++) {
      const s = (path.length * i) / 100;
      const x = Math.round(path.point(s).x);
      if (xs.has(x) && Math.abs(xs.get(x) - s) > path.length * 0.2) {
        multi = true;
        break;
      }
      xs.set(x, s);
    }
    assert.equal(multi, true);
  });

  it('offset(s, ±d) stays at radius R∓d from the circle center', () => {
    // Left-hand normal (CCW path) points inward, so +d shrinks radius and -d grows it.
    const d = 8;
    for (let i = 0; i <= 64; i++) {
      const s = (path.length * i) / 64;
      const inward = path.offset(s, d);
      const outward = path.offset(s, -d);
      approxEqual(Math.hypot(inward.x - cx, inward.y - cy), R - d, 0.75);
      approxEqual(Math.hypot(outward.x - cx, outward.y - cy), R + d, 0.75);
    }
  });
});

describe('createPolylinePath — back-tracking S-bend', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 50, y: 0 },
    { x: 50, y: 40 },
    { x: 10, y: 40 }, // x decreases
    { x: 10, y: 80 },
    { x: 80, y: 80 },
  ]);

  it('includes a region where x decreases along s', () => {
    let sawDecrease = false;
    let prevX = path.point(0).x;
    for (let i = 1; i <= 100; i++) {
      const s = (path.length * i) / 100;
      const x = path.point(s).x;
      if (x < prevX - 1e-6) sawDecrease = true;
      prevX = x;
    }
    assert.equal(sawDecrease, true);
  });

  it('arc length is monotonic and point(s) continuous', () => {
    let prev = path.point(0);
    for (let i = 1; i <= 200; i++) {
      const s = (path.length * i) / 200;
      const p = path.point(s);
      // Continuity: consecutive samples stay close relative to step size.
      assert.ok(dist(prev, p) < path.length / 50 + 1e-6);
      prev = p;
    }
  });
});

describe('createPolylinePath — near-vertical climb', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 1, y: 100 },
  ]);

  it('tangent is nearly vertical and incline near +1', () => {
    const t = path.tangent(path.length / 2);
    approxEqual(unitLen(t), 1);
    assert.ok(Math.abs(t.x) < 0.05, `tx=${t.x}`);
    assert.ok(t.y > 0.99, `ty=${t.y}`);
    approxEqual(path.incline(path.length / 2), t.y);
  });
});

describe('offset(s, d)', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);

  it('distance from centerline equals |d| and lies on the normal', () => {
    const s = 40;
    const d = 12;
    const c = path.point(s);
    const n = path.normal(s);
    const o = path.offset(s, d);
    approxEqual(dist(c, o), Math.abs(d));
    // o - c should be parallel to normal
    const dx = o.x - c.x;
    const dy = o.y - c.y;
    approxEqual(dx, n.x * d);
    approxEqual(dy, n.y * d);
  });

  it('works on a diagonal segment', () => {
    const diag = createPolylinePath([
      { x: 0, y: 0 },
      { x: 30, y: 40 },
    ]);
    const s = diag.length / 2;
    const d = -7;
    const c = diag.point(s);
    const n = diag.normal(s);
    const o = diag.offset(s, d);
    approxEqual(dist(c, o), 7);
    approxEqual(o.x, c.x + n.x * d);
    approxEqual(o.y, c.y + n.y * d);
  });
});

describe('pathFromElevation adapter', () => {
  function sineTerrain(amp = 20, wavelength = 100) {
    const k = (2 * Math.PI) / wavelength;
    return {
      elevation(x) {
        return amp * Math.sin(k * x);
      },
      slope(x) {
        return amp * k * Math.cos(k * x);
      },
    };
  }

  // Flat-track style stub matching game.js elevation=0 behaviour.
  function flatStub() {
    return {
      elevation() {
        return 0;
      },
      slope() {
        return 0;
      },
    };
  }

  // Simple gaussian hill stub akin to getBumpElevation single-hill output.
  function hillStub(center, amp, sigma) {
    return {
      elevation(x) {
        const dx = x - center;
        return amp * Math.exp(-(dx * dx) / (2 * sigma * sigma));
      },
      slope(x) {
        const dx = x - center;
        const elev = amp * Math.exp(-(dx * dx) / (2 * sigma * sigma));
        return (-elev * dx) / (sigma * sigma);
      },
    };
  }

  it('matches sine elevation(x) within tolerance and length >= finishX', () => {
    const finishX = 400;
    const step = 2;
    const terrain = sineTerrain(25, 120);
    const path = pathFromElevation(terrain, finishX, step);
    assert.ok(path.length >= finishX - 1e-6, `length ${path.length} < finishX ${finishX}`);

    const tol = 0.05; // polyline samples every `step`; y should match elevation at sample x
    for (let i = 0; i <= 80; i++) {
      const s = (path.length * i) / 80;
      const p = path.point(s);
      // For single-valued terrain, s maps nearly to x; check y vs elevation(p.x)
      approxEqual(p.y, terrain.elevation(p.x), tol);
    }
  });

  it('matches flat stub: length ~= finishX and y ~= 0', () => {
    const finishX = 250;
    const path = pathFromElevation(flatStub(), finishX, 5);
    approxEqual(path.length, finishX, 1e-6);
    for (const s of [0, finishX / 2, finishX]) {
      approxEqual(path.point(s).y, 0, 1e-9);
    }
  });

  it('matches hill stub elevation within tolerance', () => {
    const finishX = 500;
    const terrain = hillStub(220, 40, 60);
    const path = pathFromElevation(terrain, finishX, 1);
    assert.ok(path.length >= finishX);
    let maxErr = 0;
    for (let i = 0; i <= 100; i++) {
      const s = (path.length * i) / 100;
      const p = path.point(s);
      maxErr = Math.max(maxErr, Math.abs(p.y - terrain.elevation(p.x)));
    }
    assert.ok(maxErr < 0.02, `max elevation error ${maxErr}`);
  });

  it('appends finishX when step does not divide finishX evenly', () => {
    const finishX = 100;
    const step = 3;
    const terrain = sineTerrain(10, 80);
    const path = pathFromElevation(terrain, finishX, step);
    const end = path.point(path.length);
    approxEqual(end.x, finishX, 1e-9);
    approxEqual(end.y, terrain.elevation(finishX), 1e-9);
    assert.ok(path.length >= finishX - 1e-6);
  });

  it('incline matches sin(atan(terrain.slope)) along the sampled path', () => {
    // terrain.slope is dy/dx = tan(θ); path.incline is sin(θ) for the unit tangent.
    // Dense step keeps the polyline segment close to the analytic derivative.
    const finishX = 300;
    const terrain = sineTerrain(20, 120);
    const path = pathFromElevation(terrain, finishX, 0.5);
    let maxErr = 0;
    for (let i = 0; i <= 60; i++) {
      const s = (path.length * i) / 60;
      const p = path.point(s);
      const slope = terrain.slope(p.x);
      const expected = Math.sin(Math.atan(slope));
      maxErr = Math.max(maxErr, Math.abs(path.incline(s) - expected));
    }
    assert.ok(maxErr < 0.05, `max incline-vs-slope error ${maxErr}`);
  });
});

describe('UMD export', () => {
  it('does not attach TrackPath on globalThis under Node require', () => {
    assert.equal(typeof globalThis.TrackPath, 'undefined');
  });
});

describe('clamping', () => {
  const path = createPolylinePath([
    { x: 0, y: 0 },
    { x: 10, y: 0 },
  ]);

  it('clamps s below 0 and above length', () => {
    assert.deepEqual(path.point(-5), path.point(0));
    assert.deepEqual(path.point(999), path.point(path.length));
    assert.deepEqual(path.tangent(-1), path.tangent(0));
    assert.deepEqual(path.tangent(999), path.tangent(path.length));
  });

  it('throws on non-finite s', () => {
    assert.throws(() => path.point(NaN), /finite number/);
    assert.throws(() => path.tangent(Infinity), /finite number/);
    assert.throws(() => path.offset(NaN, 1), /finite number/);
    assert.throws(() => path.incline(Number.NaN), /finite number/);
  });
});

describe('degenerate inputs', () => {
  it('throws on fewer than 2 points', () => {
    assert.throws(() => createPolylinePath([]), /at least 2/);
    assert.throws(() => createPolylinePath([{ x: 1, y: 1 }]), /at least 2/);
    assert.throws(() => createSplinePath([{ x: 0, y: 0 }]), /at least 2/);
  });

  it('throws when all points are duplicates', () => {
    assert.throws(
      () =>
        createPolylinePath([
          { x: 1, y: 1 },
          { x: 1, y: 1 },
          { x: 1, y: 1 },
        ]),
      /distinct/
    );
  });

  it('collapses consecutive duplicate control points', () => {
    const path = createPolylinePath([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]);
    approxEqual(path.length, 10);
  });

  it('throws on malformed point lists', () => {
    assert.throws(() => createPolylinePath(null), /array/);
    assert.throws(() => createPolylinePath('nope'), /array/);
    assert.throws(
      () => createPolylinePath([{ x: 0, y: 0 }, null]),
      /object with x,y/
    );
    assert.throws(
      () =>
        createPolylinePath([
          { x: 0, y: 0 },
          { x: NaN, y: 1 },
        ]),
      /finite number/
    );
    assert.throws(
      () =>
        createPolylinePath([
          { x: 0, y: 0 },
          { x: 1, y: Infinity },
        ]),
      /finite number/
    );
  });

  it('rejects fractional or sub-1 spline samplesPerSegment', () => {
    const controls = [
      { x: 0, y: 0 },
      { x: 50, y: 20 },
      { x: 100, y: 0 },
    ];
    assert.throws(
      () => createSplinePath(controls, { samplesPerSegment: 0.5 }),
      /samplesPerSegment/
    );
    assert.throws(
      () => createSplinePath(controls, { samplesPerSegment: 1.5 }),
      /samplesPerSegment/
    );
    assert.throws(
      () => createSplinePath(controls, { samplesPerSegment: 0 }),
      /samplesPerSegment/
    );
    assert.throws(
      () => createSplinePath(controls, { samplesPerSegment: NaN }),
      /finite number/
    );
  });
});

describe('pathFromElevation validation', () => {
  it('throws on missing elevation, non-positive bounds, and non-finite samples', () => {
    assert.throws(() => pathFromElevation({}, 100, 1), /elevation/);
    assert.throws(() => pathFromElevation({ elevation: () => 0 }, 0, 1), /finishX/);
    assert.throws(() => pathFromElevation({ elevation: () => 0 }, -10, 1), /finishX/);
    assert.throws(() => pathFromElevation({ elevation: () => 0 }, 100, 0), /step/);
    assert.throws(() => pathFromElevation({ elevation: () => 0 }, 100, -2), /step/);
    assert.throws(
      () => pathFromElevation({ elevation: () => NaN }, 50, 5),
      /finite number/
    );
  });
});

describe('createSplinePath', () => {
  it('produces a continuous arc-length path through control points neighborhood', () => {
    const controls = [
      { x: 0, y: 0 },
      { x: 40, y: 30 },
      { x: 80, y: 0 },
      { x: 120, y: 20 },
    ];
    const path = createSplinePath(controls, { samplesPerSegment: 24 });
    assert.ok(path.length > 120);
    // Endpoints near first/last controls
    assert.ok(dist(path.point(0), controls[0]) < 1e-6);
    assert.ok(dist(path.point(path.length), controls[controls.length - 1]) < 1e-6);
    // Continuity
    let prev = path.point(0);
    for (let i = 1; i <= 100; i++) {
      const p = path.point((path.length * i) / 100);
      assert.ok(dist(prev, p) < path.length / 20);
      prev = p;
    }
  });

  it('passes through every interior Catmull-Rom control point', () => {
    const controls = [
      { x: 0, y: 0 },
      { x: 40, y: 30 },
      { x: 80, y: 0 },
      { x: 120, y: 20 },
    ];
    const path = createSplinePath(controls, { samplesPerSegment: 16 });
    // Controls are vertices of the sampled polyline. Coarse scan + local refine in s
    // finds the exact vertex even when a uniform grid misses it.
    for (let i = 1; i < controls.length - 1; i++) {
      let bestS = 0;
      let minD = Infinity;
      const coarse = 2000;
      for (let k = 0; k <= coarse; k++) {
        const s = (path.length * k) / coarse;
        const d = dist(path.point(s), controls[i]);
        if (d < minD) {
          minD = d;
          bestS = s;
        }
      }
      let step = path.length / coarse;
      for (let iter = 0; iter < 48; iter++) {
        step /= 2;
        for (const cand of [bestS - step, bestS + step]) {
          const s = Math.max(0, Math.min(path.length, cand));
          const d = dist(path.point(s), controls[i]);
          if (d < minD) {
            minD = d;
            bestS = s;
          }
        }
      }
      assert.ok(minD < 1e-9, `control[${i}] min distance ${minD}`);
    }
  });
});
