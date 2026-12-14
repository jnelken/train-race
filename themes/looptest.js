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

  /**
   * Control points for the loop + back-tracking course.
   * finishX scales the horizontal span so race length matches other levels;
   * vertical features keep readable absolute sizes.
   */
  function buildLoopTestPoints(finishX) {
    assertFinite('finishX', finishX);
    if (finishX <= 0) throw new Error('finishX must be positive');

    // Keep the interesting features readable even on short courses.
    var span = Math.max(finishX, 2400);
    var R = Math.min(140, span * 0.06);
    var stackH = Math.min(110, R * 0.85);

    var x0 = 0;
    var loopCx = span * 0.22;
    var afterLoop = loopCx + R + span * 0.06;
    var stackX1 = afterLoop + span * 0.12;
    var stackX0 = afterLoop + span * 0.02;
    var afterStack = stackX1 + span * 0.08;
    var xEnd = span;

    var pts = [];
    // Flat approach into the loop.
    pts.push({ x: x0, y: 0 });
    pts.push({ x: loopCx - R, y: 0 });

    // Vertical loop (CCW from bottom): crest is inverted; path crosses itself in x.
    var N = 48;
    for (var i = 0; i <= N; i++) {
      var a = -Math.PI / 2 + (2 * Math.PI * i) / N;
      pts.push({
        x: loopCx + R * Math.cos(a),
        y: R + R * Math.sin(a),
      });
    }

    // Flat run-out after the loop, then a stacked back-tracking pass.
    pts.push({ x: afterLoop, y: 0 });
    pts.push({ x: stackX1, y: 0 });
    pts.push({ x: stackX1, y: stackH });
    pts.push({ x: stackX0, y: stackH }); // back-track (−x)
    pts.push({ x: stackX0, y: 2 * stackH });
    pts.push({ x: afterStack, y: 2 * stackH });
    // Ease down to flat finish.
    pts.push({ x: afterStack + (xEnd - afterStack) * 0.45, y: stackH * 0.35 });
    pts.push({ x: xEnd, y: 0 });
    return pts;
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
    return TP.createSplinePath(buildLoopTestPoints(finishX), { samplesPerSegment: 24 });
  }

  var api = {
    id: 'looptest',
    buildLoopTestPoints: buildLoopTestPoints,
    buildLoopTestPath: buildLoopTestPath,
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
