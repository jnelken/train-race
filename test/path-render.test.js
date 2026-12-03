'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createPolylinePath } = require('../track-path.js');
const PRE = require('../path-render.js');

function approxEqual(a, b, tol = 1e-6) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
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

describe('PathRender — rail offset distance', () => {
  it('rail polyline stays at lane-offset distance from centerline on a loop', () => {
    const path = makeLoopPath();
    const lane = 13;
    const win = PRE.visibleWindow(path, path.finishS * 0.35, path.finishS);
    const rail = PRE.railPolyline(path, lane, win.s0, win.s1, 4);
    assert.ok(rail.length >= 8);
    for (const p of rail) {
      const c = path.point(p.s);
      const dist = Math.hypot(p.x - c.x, p.y - c.y);
      approxEqual(dist, Math.abs(lane), 0.05);
    }
  });
});

describe('PathRender — ties by arc length', () => {
  it('spaces ties evenly by arc length', () => {
    const path = makeLoopPath();
    const spacing = 24;
    const ties = PRE.tiePoses(path, 0, 0, path.finishS, spacing);
    assert.ok(ties.length >= 3);
    for (let i = 1; i < ties.length; i++) {
      const ds = ties[i].s - ties[i - 1].s;
      approxEqual(ds, spacing, 1e-9);
    }
  });
});

describe('PathRender — body angle', () => {
  it('keeps shortest-arc continuity through a full loop (no 2π jumps after smoothing)', () => {
    const path = makeLoopPath();
    const N = 400;
    // Raw atan2 jumps by ~2π when crossing the branch cut; smoothed canvas pitch must not.
    let rawJump = 0;
    let prevRaw = PRE.bodyAngle(path, 0);
    for (let i = 1; i <= N; i++) {
      const s = (path.finishS * i) / N;
      const raw = PRE.bodyAngle(path, s);
      rawJump = Math.max(rawJump, Math.abs(raw - prevRaw));
      prevRaw = raw;
    }
    assert.ok(rawJump > Math.PI, `fixture should show a raw atan2 branch cut, got max Δ=${rawJump}`);

    let prev = PRE.canvasBodyAngle(path, 0);
    let maxSmoothStep = 0;
    for (let i = 1; i <= N; i++) {
      const s = (path.finishS * i) / N;
      const next = PRE.smoothAngle(prev, PRE.canvasBodyAngle(path, s), 1);
      // Measure the literal numeric step (no re-unwrap): smoothAngle must return a
      // value continuous with prev, not a raw branched target that jumps by ~2π.
      maxSmoothStep = Math.max(maxSmoothStep, Math.abs(next - prev));
      prev = next;
    }
    assert.ok(maxSmoothStep < Math.PI + 1e-9, `smoothed step ${maxSmoothStep} looked like a 2π jump`);
  });

  it('upside-down angle is near π at the loop top', () => {
    const path = makeLoopPath();
    // Loop control: top of circle at a = π/2 → point (cx, cy+R). Find s nearest that y.
    const cx = 100, cy = 50, R = 50;
    let bestS = 0;
    let bestDy = Infinity;
    for (let i = 0; i <= 500; i++) {
      const s = (path.finishS * i) / 500;
      const p = path.point(s);
      const dy = Math.abs(p.y - (cy + R)) + Math.abs(p.x - cx) * 0.05;
      if (dy < bestDy) {
        bestDy = dy;
        bestS = s;
      }
    }
    const ang = PRE.bodyAngle(path, bestS);
    assert.ok(Math.abs(Math.abs(ang) - Math.PI) < 0.35, `expected |angle|~π at top, got ${ang}`);
  });
});

describe('PathRender — ground on back-track', () => {
  it('does not collapse the ground polygon on a back-tracking section', () => {
    const path = makeBackTrackPath();
    const poly = PRE.groundPolygon(path, 0, path.finishS, { depth: 40, sampleStep: 4 });
    assert.ok(poly.length >= 8);
    const topCount = poly.length / 2;
    const top = poly.slice(0, topCount);
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      area += a.x * b.y - b.x * a.y;
    }
    area = Math.abs(area) / 2;
    assert.ok(area > 500, `back-track ground area collapsed to ${area}`);

    let sawDecrease = false;
    for (let i = 1; i < top.length; i++) {
      if (top[i].x < top[i - 1].x - 1e-6) sawDecrease = true;
    }
    assert.equal(sawDecrease, true);
  });

  it('groundQuads cover both branches of a back-track without relying on one fill', () => {
    const path = makeBackTrackPath();
    const depth = 40;
    const quads = PRE.groundQuads(path, 0, path.finishS, { depth: depth, sampleStep: 4 });
    assert.ok(quads.length >= 4);

    // Probe midpoints of the outbound (y≈0) and return (y≈40) horizontal segments.
    const probes = [
      { x: 50, y: 0 },
      { x: 50, y: 40 },
    ];
    function covers(quad, p) {
      // Axis-aligned-ish coverage: p.y between top and bottom, p.x between the two tops' x range.
      const ys = quad.map((q) => q.y);
      const xs = quad.map((q) => q.x);
      const minY = Math.min(...ys);
      const maxY = Math.max(...ys);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      return p.x >= minX - 1 && p.x <= maxX + 1 && p.y <= maxY + 1 && p.y >= minY - 1;
    }
    for (const probe of probes) {
      const hit = quads.some((q) => covers(q, probe) || covers(q, { x: probe.x, y: probe.y - depth / 2 }));
      assert.ok(hit, `expected a ground quad under back-track probe ${JSON.stringify(probe)}`);
    }
  });
});

describe('PathRender — camera target', () => {
  it('tracks y as well as x from the loco path point', () => {
    const path = makeLoopPath();
    const lane = 13;
    let sawYChange = false;
    let prev = null;
    for (let i = 0; i <= 40; i++) {
      const s = (path.finishS * i) / 40;
      const cam = PRE.cameraTarget(path, s, lane);
      assert.ok(Number.isFinite(cam.x) && Number.isFinite(cam.y));
      const lanePt = path.offset(s, lane);
      const center = path.point(s);
      approxEqual(cam.x, lanePt.x, 1e-9);
      approxEqual(cam.y, center.y, 1e-9);
      if (prev && Math.abs(cam.y - prev.y) > 1) sawYChange = true;
      prev = cam;
    }
    assert.equal(sawYChange, true);
  });
});

describe('PathRender — visibleSpan', () => {
  it('covers both player and rival windows on a long path', () => {
    const path = createPolylinePath([
      { x: 0, y: 0 },
      { x: 5000, y: 0 },
    ]);
    const half = 900;
    const span = PRE.visibleSpan(path, [100, 4000], half);
    // Near s=0 the window clamps; still must reach the rival's padded window.
    approxEqual(span.s0, 0, 1e-9);
    assert.ok(span.s1 >= Math.min(path.finishS, 4000 + half) - 1e-9);
    // A player-only window would miss the rival.
    const playerOnly = PRE.visibleWindow(path, 100, half);
    assert.ok(playerOnly.s1 < 4000 - 10);
    assert.ok(span.s1 > playerOnly.s1 + 10);
  });
});

describe('PathRender — pathGrade', () => {
  it('matches |ty/tx| and exceeds 1 on a near-vertical face', () => {
    const climb = createPolylinePath([
      { x: 0, y: 0 },
      { x: 1, y: 40 },
    ]);
    const g = PRE.pathGrade(climb, climb.finishS * 0.5);
    assert.ok(g > 1, `expected grade > 1 on steep climb, got ${g}`);
    const t = climb.tangent(climb.finishS * 0.5);
    approxEqual(g, Math.abs(t.y) / Math.max(Math.abs(t.x), 1e-6), 1e-9);

    const flat = createPolylinePath([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    approxEqual(PRE.pathGrade(flat, 50), 0, 1e-9);
  });
});

describe('PathRender — lane draw alignment under shared base', () => {
  it('train pivot matches rail/tie screen x and y on flat and vertical sections', () => {
    // Mirrors game.pathDrawY / pathWorldToScreenX (cameraX=0, W=800, TRAIN_WIDTH=160).
    const base = 265; // (TRACK_FRONT + TRACK_BACK) / 2 with FRONT=278 BACK=252
    const W = 800;
    const TRAIN_W = 160;
    const screenY = (worldY) => base - worldY;
    const screenX = (worldX) => worldX + W / 2; // == worldToScreen(worldX) + TRAIN_W/2 at cameraX=0

    const flat = createPolylinePath([{ x: 0, y: 10 }, { x: 200, y: 10 }]);
    const vertical = createPolylinePath([{ x: 50, y: 0 }, { x: 50, y: 100 }]);
    const lanes = [13, -13];

    for (const path of [flat, vertical]) {
      for (const lane of lanes) {
        const s = path.finishS * 0.5;
        const ties = PRE.tiePoses(path, lane, 0, path.finishS, 24);
        assert.ok(ties.length >= 1);
        let tie = ties[0];
        for (const t of ties) {
          if (Math.abs(t.s - s) < Math.abs(tie.s - s)) tie = t;
        }
        const rail = PRE.railPolyline(path, lane, tie.s, tie.s, 8)[0];
        const train = path.offset(tie.s, lane);
        approxEqual(tie.x, train.x, 1e-9);
        approxEqual(tie.y, train.y, 1e-9);
        approxEqual(rail.x, train.x, 1e-9);
        approxEqual(rail.y, train.y, 1e-9);
        approxEqual(screenX(tie.x), screenX(train.x), 1e-9);
        approxEqual(screenY(tie.y), screenY(train.y), 1e-9);
        // A bare worldToScreen (minus TRAIN_W/2) would miss the pivot by 80px.
        const bareWorldToScreen = (worldX) => worldX + W / 2 - TRAIN_W / 2;
        assert.ok(
          Math.abs(bareWorldToScreen(train.x) - screenX(rail.x)) > 1,
          'test must distinguish pivot-aligned x from bare worldToScreen'
        );
      }
      const s = path.finishS * 0.5;
      const a = path.offset(s, 13);
      const b = path.offset(s, -13);
      approxEqual(Math.hypot(a.x - b.x, a.y - b.y), 26, 1e-6);
      if (path === flat) {
        assert.ok(Math.abs(screenY(a.y) - screenY(b.y)) > 1, 'flat lanes collapsed in screen y');
      } else {
        assert.ok(Math.abs(a.x - b.x) > 1, 'vertical lanes collapsed in world x');
      }
    }
  });

  it('default rail offsets are positive (above ties on flat +x)', () => {
    const flat = createPolylinePath([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const rails = PRE.railPolylines(flat, 0, 0, 100);
    assert.equal(rails.length, 2);
    // On flat +x, left normal is +y, so positive rail offsets have larger y than the tie.
    approxEqual(rails[0][0].y, 2, 1e-9);
    approxEqual(rails[1][0].y, 6, 1e-9);
  });
});

describe('PathRender — input guards', () => {
  it('rejects bad path / window args', () => {
    assert.throws(() => PRE.railPolyline(null, 0, 0, 1), /path/);
    assert.throws(() => PRE.tiePoses(makeBackTrackPath(), 0, 0, 10, 0), /spacing/);
    assert.throws(() => PRE.smoothAngle(NaN, 0, 0.1), /finite/);
  });
});
