// Loop Test — DEV-353 path-foundation test level (dev-only).
// Open with ?theme=looptest. Excluded from the random play pool via `devOnly: true`.
// Path: approach → vertical loop (self-crossing, inverted crest) → stacked back-track → finish.
(function (root) {
  'use strict';

  function assertFinite(name, value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(name + ' must be a finite number');
    }
  }

  /** Push flat samples from x0→x1 at step (inclusive end; skips start if it matches last pt). */
  function pushFlatX(pts, x0, x1, y, step) {
    var last = pts.length ? pts[pts.length - 1] : null;
    var start = x0;
    if (last && Math.abs(last.x - x0) < 1e-9 && Math.abs(last.y - y) < 1e-9) {
      start = x0 + (x1 >= x0 ? step : -step);
    }
    if (x1 >= x0) {
      for (var x = start; x < x1; x += step) pts.push({ x: x, y: y });
      pts.push({ x: x1, y: y });
    } else {
      for (var x2 = start; x2 > x1; x2 -= step) pts.push({ x: x2, y: y });
      pts.push({ x: x1, y: y });
    }
  }

  /** Push a vertical segment at fixed x (inclusive end). */
  function pushFlatY(pts, x, y0, y1, step) {
    var last = pts.length ? pts[pts.length - 1] : null;
    var start = y0;
    if (last && Math.abs(last.x - x) < 1e-9 && Math.abs(last.y - y0) < 1e-9) {
      start = y0 + (y1 >= y0 ? step : -step);
    }
    if (y1 >= y0) {
      for (var y = start; y < y1; y += step) pts.push({ x: x, y: y });
      pts.push({ x: x, y: y1 });
    } else {
      for (var y2 = start; y2 > y1; y2 -= step) pts.push({ x: x, y: y2 });
      pts.push({ x: x, y: y1 });
    }
  }

  /** Quarter/arc samples from angle a0→a1 (radians), inclusive of end. */
  function pushArc(pts, cx, cy, r, a0, a1, step) {
    var arcLen = Math.abs(a1 - a0) * r;
    var n = Math.max(2, Math.ceil(arcLen / step));
    for (var i = 1; i <= n; i++) {
      var a = a0 + (a1 - a0) * (i / n);
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
  }

  function courseLayout(finishX) {
    assertFinite('finishX', finishX);
    if (finishX <= 0) throw new Error('finishX must be positive');
    var span = Math.max(finishX, 2400);
    var R = Math.min(140, span * 0.06);
    var stackH = Math.min(110, R * 0.85);
    var fillet = Math.min(28, stackH * 0.35);
    var N = 64;
    var step = Math.max(8, (2 * Math.PI * R) / N);
    var loopCx = span * 0.22;
    var afterLoop = loopCx + R + span * 0.06;
    var stackX1 = afterLoop + span * 0.12;
    var stackX0 = afterLoop + span * 0.02;
    var afterStack = stackX1 + span * 0.08;
    return {
      span: span,
      R: R,
      stackH: stackH,
      fillet: fillet,
      N: N,
      step: step,
      loopCx: loopCx,
      afterLoop: afterLoop,
      stackX0: stackX0,
      stackX1: stackX1,
      afterStack: afterStack,
      xEnd: span,
    };
  }

  /**
   * Dense polyline samples for the loop + back-tracking course.
   *
   * Uses createPolylinePath (not Catmull-Rom): sparse spline controls at the loop
   * entry/exit overshot into ~180° tangent cusps. Filleted stack corners keep
   * per-px turns bounded while preserving the self-crossing loop and back-track.
   */
  function buildLoopTestPoints(finishX) {
    var L = courseLayout(finishX);
    var pts = [];
    var step = L.step;
    var arcStep = Math.min(step, 4); // denser fillets → smaller polyline vertex turns
    var r = L.fillet;

    // Flat approach into the loop bottom.
    pushFlatX(pts, 0, L.loopCx, 0, step);

    // Vertical loop (CCW from bottom): crest inverted; path crosses itself in x.
    for (var i = 1; i <= L.N; i++) {
      var a = -Math.PI / 2 + (2 * Math.PI * i) / L.N;
      pts.push({
        x: L.loopCx + L.R * Math.cos(a),
        y: L.R + L.R * Math.sin(a),
      });
    }

    // Flat run-out to the stack's first fillet.
    pushFlatX(pts, L.loopCx + step, L.stackX1 - r, 0, step);
    // Corner: +x → +y
    pushArc(pts, L.stackX1 - r, r, r, -Math.PI / 2, 0, arcStep);
    pushFlatY(pts, L.stackX1, r + step, L.stackH - r, step);
    // Corner: +y → −x (back-track starts)
    pushArc(pts, L.stackX1 - r, L.stackH - r, r, 0, Math.PI / 2, arcStep);
    pushFlatX(pts, L.stackX1 - r - step, L.stackX0 + r, L.stackH, step);
    // Corner: −x → +y
    pushArc(pts, L.stackX0 + r, L.stackH + r, r, -Math.PI / 2, -Math.PI, arcStep);
    pushFlatY(pts, L.stackX0, L.stackH + r + step, 2 * L.stackH - r, step);
    // Corner: +y → +x
    pushArc(pts, L.stackX0 + r, 2 * L.stackH - r, r, Math.PI, Math.PI / 2, arcStep);
    pushFlatX(pts, L.stackX0 + r + step, L.afterStack, 2 * L.stackH, step);

    // Long gentle ramp to the finish (nearly flat on a full-length course, so the
    // turn off the upper deck stays tiny — no quarter-fillet into a steep chord).
    var rampX0 = L.afterStack;
    var rampY0 = 2 * L.stackH;
    var rampX1 = L.xEnd;
    var rampY1 = 0;
    var rampLen = Math.hypot(rampX1 - rampX0, rampY1 - rampY0);
    var rampN = Math.max(2, Math.ceil(rampLen / step));
    for (var e = 1; e <= rampN; e++) {
      var t = e / rampN;
      pts.push({
        x: rampX0 + (rampX1 - rampX0) * t,
        y: rampY0 + (rampY1 - rampY0) * t,
      });
    }
    return pts;
  }

  /**
   * s-ranges for the intentional features (for tests), derived from layout geometry
   * so the loop's left-side −x travel cannot masquerade as the stacked back-track,
   * and leftward stack travel cannot masquerade as the inverted crest.
   */
  function featureSpans(finishX) {
    var L = courseLayout(finishX);
    var TP = trackPathApi();
    var path = TP.createPolylinePath(buildLoopTestPoints(finishX));
    var step = Math.max(1, path.finishS / 5000);
    var loop = null;
    var back = null;
    for (var s = 0; s <= path.finishS; s += step) {
      var p = path.point(s);
      var t = path.tangent(s);
      var ang = Math.atan2(t.y, t.x);
      // Crest: near the loop apex (y≈2R, x≈loopCx), inverted heading.
      if (
        Math.abs(p.x - L.loopCx) < L.R * 0.45 &&
        p.y > L.R * 1.55 &&
        Math.abs(Math.abs(ang) - Math.PI) < 0.45
      ) {
        if (!loop) loop = { s0: Math.max(0, s - step), s1: s + step };
        else loop.s1 = s + step;
      }
      // Stacked back-track: mid deck height, traveling −x between stackX0 and stackX1.
      if (
        p.y > L.stackH - L.fillet * 0.6 &&
        p.y < L.stackH + L.fillet * 0.6 &&
        p.x > L.stackX0 - 1 &&
        p.x < L.stackX1 + 1 &&
        t.x < -0.5
      ) {
        if (!back) back = { s0: Math.max(0, s - step), s1: s + step };
        else back.s1 = s + step;
      }
    }
    return {
      loopCrest: loop,
      backTrack: back,
      finishS: path.finishS,
      layout: L,
    };
  }

  function trackPathApi() {
    if (typeof TrackPath !== 'undefined' && TrackPath) return TrackPath;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('../track-path.js');
    }
    throw new Error('TrackPath is required to build the looptest path');
  }

  function buildLoopTestPath(finishX) {
    var TP = trackPathApi();
    return TP.createPolylinePath(buildLoopTestPoints(finishX));
  }

  var api = {
    id: 'looptest',
    buildLoopTestPoints: buildLoopTestPoints,
    buildLoopTestPath: buildLoopTestPath,
    featureSpans: featureSpans,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }

  if (typeof registerTheme === 'function') {
    registerTheme({
      id: 'looptest',
      name: 'Loop Test',
      hint: 'Path test: loop + back-track. Dev-only — open with ?theme=looptest.',
      // Keep this out of pickTheme()'s random pool; still reachable via ?theme=.
      devOnly: true,

      sky: [[0, '#0b1220'], [0.55, '#1a2744'], [1, '#3a4f78']],
      ground: [[0, '#2a3344'], [0.25, '#1c2330'], [1, '#10151e']],
      track: { tie: '#6e7a90', rail: '#e8eefc' },
      lightHud: false,

      path(finishX) {
        return buildLoopTestPath(finishX);
      },

      layers: {
        mountains: {
          spawn(x) {
            return { x, w: 90 + Math.random() * 140, h: 28 + Math.random() * 40 };
          },
          draw(ctx, obj, sx) {
            ctx.fillStyle = '#243044';
            ctx.beginPath();
            ctx.moveTo(sx, 120);
            ctx.lineTo(sx + obj.w * 0.45, 120 - obj.h);
            ctx.lineTo(sx + obj.w, 120);
            ctx.closePath();
            ctx.fill();
          },
        },
        trees: {
          spawn(x) {
            return { x, h: 18 + Math.random() * 22 };
          },
          draw(ctx, obj, sx, game, elev) {
            const by = (typeof HORIZON_Y === 'number' ? HORIZON_Y : 160) - elev + 4;
            ctx.fillStyle = '#4a5a72';
            ctx.fillRect(sx - 1, by - obj.h, 2, obj.h);
          },
        },
        rocks: {
          spawn(x) {
            return { x, s: 0.7 + Math.random() * 0.6 };
          },
          draw(ctx, obj, sx, game, elev) {
            const by = (typeof TRACK_FRONT === 'number' ? TRACK_FRONT : 280) - 10 - elev;
            ctx.fillStyle = '#556277';
            ctx.fillRect(sx, by - 8 * obj.s, 14 * obj.s, 8 * obj.s);
          },
        },
      },
    });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
