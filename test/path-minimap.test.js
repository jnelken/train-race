'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createPolylinePath } = require('../track-path.js');
const PM = require('../path-minimap.js');

function approxEqual(a, b, tol = 1e-6) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

function makeLoopPath() {
  const R = 50;
  const cx = 100;
  const cy = 50;
  const N = 64;
  const pts = [{ x: 0, y: 0 }, { x: cx, y: 0 }];
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / N;
    pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
  }
  pts.push({ x: cx + 2 * R + 40, y: 0 });
  return createPolylinePath(pts);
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

const RECT = { x: 10, y: 10, w: 200, h: 48 };

describe('PathMinimap.sampleWorldPoints', () => {
  it('includes start and finish and samples equal arc-length steps', () => {
    const racePath = makeBackTrackPath();
    const samples = PM.sampleWorldPoints(racePath, 5);
    assert.equal(samples.length, 5);
    approxEqual(samples[0].s, 0);
    approxEqual(samples[4].s, racePath.finishS);
    approxEqual(samples[0].x, 0);
    approxEqual(samples[0].y, 0);
    const end = racePath.point(racePath.finishS);
    approxEqual(samples[4].x, end.x);
    approxEqual(samples[4].y, end.y);
    const step = racePath.finishS / 4;
    for (let i = 1; i < 5; i++) {
      approxEqual(samples[i].s, step * i);
    }
  });

  it('rejects bad sampleCount', () => {
    const racePath = makeBackTrackPath();
    assert.throws(() => PM.sampleWorldPoints(racePath, 1), /sampleCount/);
    assert.throws(() => PM.sampleWorldPoints(racePath, 2.5), /sampleCount/);
  });
});

describe('PathMinimap bounds and fit', () => {
  it('bounds cover loop extents including repeated x', () => {
    const racePath = makeLoopPath();
    const samples = PM.sampleWorldPoints(racePath, 128);
    const xs = samples.map((p) => p.x);
    // Loop revisits x near the circle center — max x span is not monotone in s.
    const uniqueish = new Set(xs.map((x) => Math.round(x)));
    assert.ok(uniqueish.size < xs.length, 'loop samples must repeat rounded x values');
    const b = PM.boundsOfPoints(samples);
    assert.ok(b.minX <= 0);
    assert.ok(b.maxX >= 100 + 50 - 1); // circle right edge (sampled)
    assert.ok(b.maxY >= 50 + 50 - 1); // circle top (y-up, sampled)
    assert.ok(b.width > 0 && b.height > 0);
  });

  it('fit transform keeps mapped course inside the padded rect', () => {
    const racePath = makeLoopPath();
    const layout = PM.layout(racePath, RECT, { sampleCount: 64, pad: 4 });
    for (const p of layout.course) {
      assert.ok(p.x >= RECT.x + 4 - 1e-9, `x ${p.x} left of pad`);
      assert.ok(p.x <= RECT.x + RECT.w - 4 + 1e-9, `x ${p.x} right of pad`);
      assert.ok(p.y >= RECT.y + 4 - 1e-9, `y ${p.y} above pad`);
      assert.ok(p.y <= RECT.y + RECT.h - 4 + 1e-9, `y ${p.y} below pad`);
    }
  });

  it('flips y so higher world y maps higher on the panel (smaller canvas y)', () => {
    const racePath = createPolylinePath([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 50 },
    ]);
    const layout = PM.layout(racePath, RECT, { sampleCount: 3, pad: 4 });
    assert.ok(layout.course[2].y < layout.course[0].y, 'peak should be above baseline in map space');
  });
});

describe('PathMinimap start / finish / markers by arc length', () => {
  it('start and finish are course endpoints', () => {
    const racePath = makeBackTrackPath();
    const layout = PM.layout(racePath, RECT, { sampleCount: 32 });
    approxEqual(layout.start.x, layout.course[0].x);
    approxEqual(layout.start.y, layout.course[0].y);
    approxEqual(layout.finish.x, layout.course[layout.course.length - 1].x);
    approxEqual(layout.finish.y, layout.course[layout.course.length - 1].y);
    approxEqual(layout.finishS, racePath.finishS);
  });

  it('markerAt(s) follows the path through back-tracking (worldX decreases)', () => {
    const racePath = makeBackTrackPath();
    const layout = PM.layout(racePath, RECT, { sampleCount: 64 });

    // Find an s on the leftward segment (x decreasing from 80 → 20 at y=40).
    let sLeft = null;
    let prevX = -Infinity;
    for (let i = 0; i <= 40; i++) {
      const s = (racePath.finishS * i) / 40;
      const p = racePath.point(s);
      if (prevX !== -Infinity && p.x < prevX - 1e-6 && Math.abs(p.y - 40) < 1e-6) {
        sLeft = s;
        break;
      }
      prevX = p.x;
    }
    assert.ok(sLeft != null, 'expected a leftward segment on the back-track path');

    const mid = racePath.point(sLeft);
    assert.ok(mid.x < 80 && mid.x > 20);

    const m0 = layout.markerAt(0);
    const mLeft = layout.markerAt(sLeft);
    const mEnd = layout.markerAt(racePath.finishS);

    // Progress is not a monotone map-x; leftward segment maps left of the earlier right tip.
    const tip = layout.markerAt(
      // s at roughly (80, 40) before going left — search it
      (() => {
        for (let i = 0; i <= 200; i++) {
          const s = (racePath.finishS * i) / 200;
          const p = racePath.point(s);
          if (Math.abs(p.x - 80) < 0.5 && Math.abs(p.y - 40) < 0.5) return s;
        }
        return sLeft * 0.5;
      })()
    );
    assert.ok(mLeft.x < tip.x - 1e-6, 'back-track marker must move left in map space');

    // Clamping
    const under = layout.markerAt(-10);
    const over = layout.markerAt(racePath.finishS + 100);
    approxEqual(under.x, m0.x);
    approxEqual(under.y, m0.y);
    approxEqual(over.x, mEnd.x);
    approxEqual(over.y, mEnd.y);
  });

  it('loop markers at equal s-fractions are not collinear on a horizontal progress bar', () => {
    const racePath = makeLoopPath();
    const layout = PM.layout(racePath, RECT, { sampleCount: 96 });
    const markers = [0.15, 0.35, 0.55, 0.75].map((f) => layout.markerAt(f * racePath.finishS));
    // On a pure x-progress strip all my would match; a 2D loop must vary in both axes.
    const xs = new Set(markers.map((m) => Math.round(m.x * 10)));
    const ys = new Set(markers.map((m) => Math.round(m.y * 10)));
    assert.ok(xs.size >= 2, 'loop markers must span multiple map x');
    assert.ok(ys.size >= 2, 'loop markers must span multiple map y');

    // Same worldX can appear twice on a loop with different map positions (different s).
    let pair = null;
    for (let i = 0; i < 80; i++) {
      const sA = (racePath.finishS * i) / 80;
      const pA = racePath.point(sA);
      for (let j = i + 8; j < 80; j++) {
        const sB = (racePath.finishS * j) / 80;
        const pB = racePath.point(sB);
        if (Math.abs(pA.x - pB.x) < 1.5 && Math.abs(pA.y - pB.y) > 10) {
          pair = { sA, sB, pA, pB };
          break;
        }
      }
      if (pair) break;
    }
    assert.ok(pair, 'expected two loop samples with similar x and different y');
    const mA = layout.markerAt(pair.sA);
    const mB = layout.markerAt(pair.sB);
    assert.ok(Math.hypot(mA.x - mB.x, mA.y - mB.y) > 2, 'distinct s with shared x must map apart');
  });
});

describe('PathMinimap input validation', () => {
  it('throws on missing path / rect', () => {
    assert.throws(() => PM.layout(null, RECT), /path/);
    assert.throws(() => PM.layout({ point() { return { x: 0, y: 0 }; } }, RECT), /finishS/);
    assert.throws(() => PM.layout(makeBackTrackPath(), { x: 0, y: 0, w: 0, h: 10 }), /positive/);
  });
});

describe('index.html loads path-minimap before game.js', () => {
  it('includes path-minimap.js after path-race-state and before themes/game', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const iState = html.indexOf('src="path-race-state.js"');
    const iMini = html.indexOf('src="path-minimap.js"');
    const iGame = html.indexOf('src="game.js"');
    assert.ok(iState >= 0 && iMini > iState && iGame > iMini);
  });
});

describe('PathMinimap.planHud — marker policy and panel', () => {
  it('omits the rival marker when hideOpponent is set', () => {
    const racePath = makeBackTrackPath();
    const shown = PM.planHud(racePath, RECT, {
      playerS: racePath.finishS * 0.4,
      rivalS: racePath.finishS * 0.2,
      hideOpponent: false,
    });
    const hidden = PM.planHud(racePath, RECT, {
      playerS: racePath.finishS * 0.4,
      rivalS: racePath.finishS * 0.2,
      hideOpponent: true,
    });
    assert.deepEqual(
      shown.markers.map((m) => m.role),
      ['rival', 'player']
    );
    assert.deepEqual(
      hidden.markers.map((m) => m.role),
      ['player']
    );
    assert.equal(shown.markers[0].color, '#3498db');
    assert.equal(shown.markers[1].color, '#e74c3c');
  });

  it('places markers by arc length and returns start/finish ticks', () => {
    const racePath = makeLoopPath();
    const plan = PM.planHud(
      racePath,
      RECT,
      { playerS: racePath.finishS * 0.5, rivalS: 0, lightHud: true },
      { sampleCount: 64, pad: 4 }
    );
    assert.equal(plan.ticks.length, 2);
    assert.equal(plan.panel.fill, 'rgba(20,16,28,0.72)');
    assert.ok(plan.course.length >= 2);
    const player = plan.markers.find((m) => m.role === 'player');
    const mid = PM.layout(racePath, RECT, { sampleCount: 64, pad: 4 })
      .markerAt(racePath.finishS * 0.5);
    approxEqual(player.x, mid.x);
    approxEqual(player.y, mid.y);
  });

  it('uses the dark panel fill when lightHud is false', () => {
    const plan = PM.planHud(makeBackTrackPath(), RECT, {
      playerS: 0,
      rivalS: 0,
      lightHud: false,
    });
    assert.equal(plan.panel.fill, 'rgba(0,0,0,0.45)');
  });
});

describe('TrainGame path-minimap wiring (source contract — canvas-free)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');

  it('drawPathMinimap delegates marker policy to PathMinimap.planHud', () => {
    assert.match(src, /usesPath\(\)\s*&&\s*PMAP\s*&&\s*this\.path/);
    assert.match(src, /PMAP\.planHud/);
    assert.match(src, /hideOpponent:\s*!!\(mech\s*&&\s*mech\.hideOpponentOnMinimap\)/);
    assert.match(src, /drawPathMinimap\(ctx\)/);
    // Pastel-sky panel rule must match the legacy strip (candy / sahara / lightHud).
    assert.match(
      src,
      /lightTheme = this\.theme === 'candy' \|\| this\.theme === 'sahara'\s*\|\|\s*!!\(this\.def && this\.def\.lightHud\)/
    );
    // Legacy elevation strip must remain for non-path races.
    assert.match(src, /getVisualElevation/);
    assert.match(src, /drawMarker\(this\.train\.worldX/);
    assert.match(src, /mech\.minimapMarks/);
  });
});
