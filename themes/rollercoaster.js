// Roller Coaster — DEV-351 shipping path level.
// Lift hill → drop → vertical loop (inverted crest) → stacked back-track → finish.
// Hazard: telegraphed stall zone at the loop crest (boost taps push through).
// Open with ?theme=rollercoaster; also joins the random play pool.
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

  /** Arc samples from angle a0→a1 (radians), inclusive of end. */
  function pushArc(pts, cx, cy, r, a0, a1, step) {
    var arcLen = Math.abs(a1 - a0) * r;
    var n = Math.max(2, Math.ceil(arcLen / step));
    for (var i = 1; i <= n; i++) {
      var a = a0 + (a1 - a0) * (i / n);
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
  }

  /** Linear ramp samples from (x0,y0)→(x1,y1). */
  function pushRamp(pts, x0, y0, x1, y1, step) {
    var len = Math.hypot(x1 - x0, y1 - y0);
    var n = Math.max(2, Math.ceil(len / step));
    var last = pts.length ? pts[pts.length - 1] : null;
    var i0 = 1;
    if (last && Math.abs(last.x - x0) < 1e-9 && Math.abs(last.y - y0) < 1e-9) i0 = 1;
    else {
      pts.push({ x: x0, y: y0 });
      i0 = 1;
    }
    for (var i = i0; i <= n; i++) {
      var t = i / n;
      pts.push({
        x: x0 + (x1 - x0) * t,
        y: y0 + (y1 - y0) * t,
      });
    }
  }

  function courseLayout(finishX) {
    assertFinite('finishX', finishX);
    if (finishX <= 0) throw new Error('finishX must be positive');
    var span = Math.max(finishX, 2400);
    var R = Math.min(150, span * 0.055);
    var stackH = Math.min(120, R * 0.9);
    var fillet = Math.min(28, stackH * 0.35);
    var liftH = Math.min(160, R * 1.15);
    var N = 64;
    var step = Math.max(8, (2 * Math.PI * R) / N);
    var liftX0 = span * 0.08;
    var liftX1 = span * 0.16;
    var dropX1 = span * 0.20;
    var loopCx = dropX1 + R;
    var afterLoop = loopCx + R + span * 0.04;
    var stackX1 = afterLoop + span * 0.10;
    var stackX0 = afterLoop + span * 0.02;
    var afterStack = stackX1 + span * 0.06;
    return {
      span: span,
      R: R,
      stackH: stackH,
      fillet: fillet,
      liftH: liftH,
      N: N,
      step: step,
      liftX0: liftX0,
      liftX1: liftX1,
      dropX1: dropX1,
      loopCx: loopCx,
      afterLoop: afterLoop,
      stackX0: stackX0,
      stackX1: stackX1,
      afterStack: afterStack,
      xEnd: span,
    };
  }

  /**
   * Dense polyline: flat → lift hill → drop → vertical loop → filleted stack
   * back-track → gentle ramp to finish. createPolylinePath avoids spline cusps.
   */
  function buildRollerCoasterPoints(finishX) {
    var L = courseLayout(finishX);
    var pts = [];
    var step = L.step;
    var arcStep = Math.min(step, 4);
    var r = L.fillet;

    // Lift + drop as axis-aligned segments with quarter-fillets (same pattern as the stack),
    // so per-px turns stay bounded. Layout: flat → up → crest → down → flat into loop.
    var liftR = Math.min(40, L.liftH * 0.28, (L.liftX1 - L.liftX0) * 0.45);
    var dropR = Math.min(48, L.liftH * 0.32, (L.dropX1 - L.liftX1) * 0.4);
    var liftX = L.liftX0; // vertical climb column
    var dropX = L.dropX1; // vertical drop column
    var crestY = L.liftH;

    pushFlatX(pts, 0, liftX - liftR, 0, step);
    // +x → +y into the chain lift
    pushArc(pts, liftX - liftR, liftR, liftR, -Math.PI / 2, 0, arcStep);
    pushFlatY(pts, liftX, liftR + step, crestY - liftR, step);
    // +y → +x onto the crest
    pushArc(pts, liftX + liftR, crestY - liftR, liftR, Math.PI, Math.PI / 2, arcStep);
    pushFlatX(pts, liftX + liftR + step, dropX - dropR, crestY, step);
    // +x → −y into the drop
    pushArc(pts, dropX - dropR, crestY - dropR, dropR, Math.PI / 2, 0, arcStep);
    pushFlatY(pts, dropX, crestY - dropR - step, dropR, step);
    // −y → +x onto the loop approach (sweep PI → 3π/2 so arrival stays downward)
    pushArc(pts, dropX + dropR, dropR, dropR, Math.PI, Math.PI * 1.5, arcStep);

    // Flat into loop bottom.
    pushFlatX(pts, dropX + dropR + step, L.loopCx, 0, step);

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
    pushArc(pts, L.stackX1 - r, r, r, -Math.PI / 2, 0, arcStep);
    pushFlatY(pts, L.stackX1, r + step, L.stackH - r, step);
    pushArc(pts, L.stackX1 - r, L.stackH - r, r, 0, Math.PI / 2, arcStep);
    pushFlatX(pts, L.stackX1 - r - step, L.stackX0 + r, L.stackH, step);
    pushArc(pts, L.stackX0 + r, L.stackH + r, r, -Math.PI / 2, -Math.PI, arcStep);
    pushFlatY(pts, L.stackX0, L.stackH + r + step, 2 * L.stackH - r, step);
    pushArc(pts, L.stackX0 + r, 2 * L.stackH - r, r, Math.PI, Math.PI / 2, arcStep);
    pushFlatX(pts, L.stackX0 + r + step, L.afterStack, 2 * L.stackH, step);

    // Gentle ramp home (keeps the upper-deck exit turn mild).
    pushRamp(pts, L.afterStack, 2 * L.stackH, L.xEnd, 0, step);
    return pts;
  }

  function trackPathApi() {
    if (typeof TrackPath !== 'undefined' && TrackPath) return TrackPath;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('../track-path.js');
    }
    throw new Error('TrackPath is required to build the rollercoaster path');
  }

  function buildRollerCoasterPath(finishX) {
    var TP = trackPathApi();
    return TP.createPolylinePath(buildRollerCoasterPoints(finishX));
  }

  /**
   * Intentional feature s-ranges (for tests + mechanic). Crest uses loop apex;
   * back-track uses mid-deck −x travel; lift uses climb incline.
   */
  function featureSpans(finishX) {
    var L = courseLayout(finishX);
    var path = buildRollerCoasterPath(finishX);
    var step = Math.max(1, path.finishS / 5000);
    var loop = null;
    var back = null;
    var lift = null;
    for (var s = 0; s <= path.finishS; s += step) {
      var p = path.point(s);
      var t = path.tangent(s);
      var ang = Math.atan2(t.y, t.x);
      var inc = path.incline(s);

      if (
        Math.abs(p.x - L.loopCx) < L.R * 0.45 &&
        p.y > L.R * 1.55 &&
        Math.abs(Math.abs(ang) - Math.PI) < 0.45
      ) {
        if (!loop) loop = { s0: Math.max(0, s - step), s1: s + step };
        else loop.s1 = s + step;
      }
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
      // Vertical chain lift: near liftX0, climbing (+y tangent).
      if (
        Math.abs(p.x - L.liftX0) < L.fillet * 0.8 + 2 &&
        p.y > 10 &&
        p.y < L.liftH - 5 &&
        t.y > 0.5
      ) {
        if (!lift) lift = { s0: Math.max(0, s - step), s1: s + step };
        else lift.s1 = s + step;
      }
    }
    return {
      loopCrest: loop,
      backTrack: back,
      liftHill: lift,
      finishS: path.finishS,
      layout: L,
    };
  }

  function bodyS(game, who) {
    var body = who === 'opponent' ? game.opponent : game.train;
    if (body && typeof body.s === 'number' && Number.isFinite(body.s)) return body.s;
    return 0;
  }

  function inSpan(s, span) {
    return span && s >= span.s0 && s <= span.s1;
  }

  // Grease / dust streaks and a hot wheel scorch that cools.
  if (typeof ThemeKit !== 'undefined' && ThemeKit.marks) {
    ThemeKit.marks.coaster_grease = function (ctx, m, x, y, age) {
      var h = function (k) { return ThemeKit.hash(m.seed + k); };
      var glow = Math.max(0, Math.min(1, 1 - age / Math.max(m.hot || 5, 0.01)));
      ctx.fillStyle = 'rgba(28, 22, 18, 0.55)';
      ctx.beginPath();
      ctx.ellipse(x, y, m.r * 1.6, m.r * 0.7, h(0) * 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90, 78, 62, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - m.r * 1.2, y - m.r * 0.2);
      ctx.quadraticCurveTo(x, y + m.r * 0.6, x + m.r * 1.3, y - m.r * 0.15);
      ctx.stroke();
      if (glow > 0) {
        ctx.fillStyle = 'rgba(255,' + Math.round(140 + 80 * glow) + ',40,' + (0.35 + 0.5 * glow) + ')';
        ctx.beginPath();
        ctx.arc(x - m.r * 0.2, y + m.r * 0.1, m.r * 0.45 * glow + 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    };
  }

  if (typeof ThemeKit !== 'undefined' && ThemeKit.fx) {
    // Rail sparks at loop bottoms / tight turns.
    ThemeKit.fx.coaster_spark = function (ctx, p, x, y, k) {
      ctx.globalAlpha = 1 - k * 0.85;
      ctx.strokeStyle = k < 0.4 ? '#ffe08a' : '#ff8a2a';
      ctx.lineWidth = Math.max(1.1, p.r * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - p.vx * 1.8, y + p.vy * 1.8);
      ctx.stroke();
    };
    // Wind streaks while inverted.
    ThemeKit.fx.coaster_wind = function (ctx, p, x, y, k) {
      ctx.globalAlpha = 0.55 * (1 - k);
      ctx.strokeStyle = 'rgba(255, 245, 230, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - 10 - k * 18, y - 2);
      ctx.lineTo(x + 4, y + Math.sin(p.age * 20 + p.seed) * 2);
      ctx.stroke();
    };
  }

  /** One owner for the stall / lift speed policy used by registerTheme and tests. */
  function createMechanic() {
    return {
      marks: {
        kind: 'coaster_grease',
        trigger: 'penalty',
        rate: 0.2,
        r: [3.5, 7.5],
        y: [10, 42],
        hot: 6,
        life: 48,
        perPart: 14,
      },
      fx: [
        {
          kind: 'coaster_spark',
          trigger: 'penalty',
          rate: 0.6,
          n: 2,
          r: [1.4, 3],
          vx: [-3.5, 0.5],
          vy: [2, 7],
          g: 0.3,
          life: [0.35, 0.85],
          inherit: 0.75,
        },
        {
          kind: 'coaster_wind',
          trigger: 'any',
          rate: 0.18,
          r: [2, 4],
          vx: [-4, -1],
          vy: [-1, 1],
          g: 0,
          life: [0.25, 0.55],
          inherit: 0.4,
        },
      ],

      init: function (game) {
        var finishX = game.finishLineWorldX;
        var features = featureSpans(finishX);
        var crest = features.loopCrest || { s0: 0, s1: 0 };
        var warnLen = Math.max(220, (crest.s1 - crest.s0) * 4);
        return {
          stall: crest,
          warn: { s0: Math.max(0, crest.s0 - warnLen), s1: crest.s0 },
          lift: features.liftHill,
          back: features.backTrack,
          layout: features.layout,
          finishS: features.finishS,
        };
      },

      // Shared stall at the crest for both trains (boost relief via speedMultFor).
      speedMult: function (state, x, t, game, who) {
        var s = bodyS(game, who);
        if (inSpan(s, state.stall)) return 0.22;
        // Mild chain drag on the lift — same for both, telegraphed by the climb itself.
        if (inSpan(s, state.lift)) return 0.72;
        return 1;
      },

      drawZones: function (ctx, state, game, pass) {
        if (!state || !state.stall) return;
        var path = game.path;
        if (!path || typeof game.pathWorldToScreenX !== 'function') return;
        var stall = state.stall;
        var warn = state.warn;
        if (pass === 'ground') {
          strokePathBand(ctx, game, path, warn.s0, warn.s1, 'rgba(255, 210, 60, 0.28)', 14);
          strokePathBand(ctx, game, path, stall.s0, stall.s1, 'rgba(220, 50, 40, 0.45)', 16);
        } else if (pass === 'over') {
          drawCrestWarning(ctx, game, path, warn, stall, game.gameState.time);
        }
      },

      minimapMarks: function (state) {
        if (!state || !state.layout) return [];
        var L = state.layout;
        // World-x band covering the loop so the elevation minimap (and any x-based
        // overlay) still shows the hazard when path minimap marks are unavailable.
        return [{
          x0: L.loopCx - L.R,
          x1: L.loopCx + L.R,
          color: '#e04848',
        }];
      },
    };
  }

  /** Same 2D map as ctx.rotate(angle) on a local (lx, ly) offset from the rail pivot. */
  function canvasRotateLocal(lx, ly, angle) {
    var c = Math.cos(angle);
    var s = Math.sin(angle);
    return { x: lx * c - ly * s, y: lx * s + ly * c };
  }

  var api = {
    id: 'rollercoaster',
    buildRollerCoasterPoints: buildRollerCoasterPoints,
    buildRollerCoasterPath: buildRollerCoasterPath,
    featureSpans: featureSpans,
    courseLayout: courseLayout,
    createMechanic: createMechanic,
    canvasRotateLocal: canvasRotateLocal,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }

  if (typeof registerTheme === 'function') {
    registerTheme({
      id: 'rollercoaster',
      name: 'Roller Coaster',
      hint: 'STALL zone at the loop crest — boost before you flip!',

      sky: [[0, '#1a0e2e'], [0.35, '#c45c2a'], [0.7, '#f0a050'], [1, '#ffd9a0']],
      ground: [[0, '#5a6e3a'], [0.3, '#3d4f2a'], [1, '#243018']],
      track: { tie: '#4a3a2a', rail: '#f2e6c8' },
      lightHud: false,

      path: function (finishX) {
        return buildRollerCoasterPath(finishX);
      },

      // Path is longer than finishX (loop + stack); keep race ~70–95 s without Warp scales.
      speedScale: 1,
      lengthScale: 1,

      layers: {
        // Far: striped tents + ferris wheel silhouettes.
        mountains: {
          spawn: function (x) {
            return {
              x: x,
              w: 120 + Math.random() * 160,
              h: 50 + Math.random() * 70,
              kind: Math.random() < 0.45 ? 'wheel' : 'tent',
              seed: Math.random() * 10,
            };
          },
          draw: function (ctx, obj, sx) {
            var base = typeof HORIZON_Y === 'number' ? HORIZON_Y : 160;
            if (obj.kind === 'wheel') {
              var cx = sx + obj.w * 0.5;
              var cy = base - obj.h * 0.55;
              var rad = obj.h * 0.42;
              ctx.strokeStyle = 'rgba(40, 28, 55, 0.85)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(cx, cy, rad, 0, Math.PI * 2);
              ctx.stroke();
              for (var i = 0; i < 8; i++) {
                var a = (i / 8) * Math.PI * 2 + obj.seed;
                ctx.beginPath();
                ctx.moveTo(cx, cy);
                ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
                ctx.stroke();
              }
              ctx.fillStyle = 'rgba(40, 28, 55, 0.7)';
              ctx.fillRect(cx - 3, cy, 6, base - cy);
            } else {
              ctx.fillStyle = obj.seed > 5 ? '#c43c3c' : '#e8e0d0';
              ctx.beginPath();
              ctx.moveTo(sx, base);
              ctx.lineTo(sx + obj.w * 0.5, base - obj.h);
              ctx.lineTo(sx + obj.w, base);
              ctx.closePath();
              ctx.fill();
              ctx.fillStyle = obj.seed > 5 ? '#e8e0d0' : '#c43c3c';
              for (var s = 0; s < 5; s++) {
                var px = sx + (s / 5) * obj.w;
                ctx.fillRect(px, base - obj.h * (0.15 + (s % 2) * 0.1), obj.w / 5 - 2, obj.h * 0.35);
              }
            }
          },
        },
        // Mid: carousel poles / bunting posts.
        trees: {
          spawn: function (x) {
            return { x: x, h: 28 + Math.random() * 36, hue: Math.random() * 360 };
          },
          draw: function (ctx, obj, sx, game, elev) {
            var by = (typeof HORIZON_Y === 'number' ? HORIZON_Y : 160) - elev + 4;
            ctx.fillStyle = '#6a5040';
            ctx.fillRect(sx - 1.5, by - obj.h, 3, obj.h);
            ctx.fillStyle = 'hsl(' + obj.hue + ',70%,65%)';
            ctx.beginPath();
            ctx.arc(sx, by - obj.h, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = 'rgba(255, 220, 160, 0.7)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(sx - 14, by - obj.h * 0.55);
            ctx.lineTo(sx + 14, by - obj.h * 0.7);
            ctx.stroke();
          },
        },
        // Near: ticket booths / crates.
        rocks: {
          spawn: function (x) {
            return { x: x, w: 16 + Math.random() * 22, h: 12 + Math.random() * 14 };
          },
          draw: function (ctx, obj, sx, game, elev) {
            var by = (typeof TRACK_FRONT === 'number' ? TRACK_FRONT : 280) - 10 - elev;
            ctx.fillStyle = '#7a3a3a';
            ctx.fillRect(sx, by - obj.h, obj.w, obj.h);
            ctx.fillStyle = '#f0d8a0';
            ctx.fillRect(sx + 2, by - obj.h + 3, obj.w - 4, 4);
          },
        },
      },

      // Bunting stays screen-space (drawFx runs after the path camera restore).
      // Lattice + hands track the path, so re-apply cameraY to match rails/trains.
      drawFx: function (ctx, game, W, H) {
        var t = ThemeKit.phase(game, 'coasterBun', 0.35);
        for (var i = 0; i < 28; i++) {
          var x = ((ThemeKit.hash(i) * W * 1.2 - game.cameraX * 0.2 + t * 20) % (W * 1.2) + W * 1.2) % (W * 1.2) - 20;
          var y = 18 + ThemeKit.hash(i + 9) * 40;
          ctx.fillStyle = i % 2 ? '#e04848' : '#f0e080';
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x + 6, y + 10);
          ctx.lineTo(x - 6, y + 10);
          ctx.closePath();
          ctx.fill();
        }
        ctx.save();
        ctx.translate(0, game.cameraY || 0);
        drawLatticeSupports(ctx, game);
        drawHandsUp(ctx, game);
        ctx.restore();
      },

      mechanic: createMechanic(),
    });
  }

  function strokePathBand(ctx, game, path, s0, s1, color, pad) {
    if (!(s1 > s0)) return;
    var step = Math.max(6, (s1 - s0) / 24);
    var top = [];
    var bot = [];
    for (var s = s0; s <= s1 + 0.01; s += step) {
      var ss = Math.min(s, s1);
      var p = path.offset ? path.offset(ss, 0) : path.point(ss);
      var sx = game.pathWorldToScreenX(p.x);
      var sy = game.pathDrawY(p.y);
      top.push([sx, sy - pad]);
      bot.push([sx, sy + pad]);
      if (ss === s1) break;
    }
    if (top.length < 2) return;
    ctx.fillStyle = color;
    ctx.beginPath();
    top.forEach(function (pt, i) { i ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1]); });
    for (var i = bot.length - 1; i >= 0; i--) ctx.lineTo(bot[i][0], bot[i][1]);
    ctx.closePath();
    ctx.fill();
  }

  function drawCrestWarning(ctx, game, path, warn, stall, t) {
    var mid = (warn.s0 + warn.s1) / 2;
    var p = path.point(mid);
    var sx = game.pathWorldToScreenX(p.x);
    var sy = game.pathDrawY(p.y);
    if (sx < -80 || sx > game.canvas.width + 80) return;
    var blink = Math.sin(t * 10) > -0.2;
    if (!blink) return;
    ctx.fillStyle = '#ffd23a';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 56);
    ctx.lineTo(sx + 14, sy - 32);
    ctx.lineTo(sx - 14, sy - 32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#4a1410';
    ctx.fillRect(sx - 1.5, sy - 48, 3, 10);
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd23a';
    ctx.fillText('STALL', sx, sy - 60);
    ctx.textAlign = 'left';
  }

  function drawLatticeSupports(ctx, game) {
    var path = game.path;
    if (!path || typeof game.pathWorldToScreenX !== 'function') return;
    var camS = game.train && typeof game.train.s === 'number' ? game.train.s : 0;
    var s0 = Math.max(0, camS - 700);
    var s1 = Math.min(path.finishS || path.length || 0, camS + 900);
    if (!(s1 > s0)) return;
    var groundY = (typeof PATH_DRAW_BASE === 'number' ? PATH_DRAW_BASE : 280) + 40;
    ctx.strokeStyle = 'rgba(55, 48, 58, 0.7)';
    ctx.lineWidth = 1.5;
    for (var s = s0; s <= s1; s += 48) {
      var p = path.point(s);
      if (p.y < 12) continue;
      var sx = game.pathWorldToScreenX(p.x);
      var sy = game.pathDrawY(p.y);
      if (sx < -40 || sx > game.canvas.width + 40) continue;
      ctx.beginPath();
      ctx.moveTo(sx - 8, sy + 4);
      ctx.lineTo(sx - 18, groundY);
      ctx.moveTo(sx + 8, sy + 4);
      ctx.lineTo(sx + 18, groundY);
      ctx.moveTo(sx - 12, (sy + groundY) / 2);
      ctx.lineTo(sx + 12, (sy + groundY) / 2 + 10);
      ctx.stroke();
    }
  }

  function drawHandsUp(ctx, game) {
    if (!game.path || !game.pathLanes || typeof game.pathDrawY !== 'function') return;
    var parts = [
      { who: 'player', train: game.train, lane: game.pathLanes.player },
      { who: 'opponent', train: game.opponent, lane: game.pathLanes.rival },
    ];
    for (var pi = 0; pi < parts.length; pi++) {
      var entry = parts[pi];
      var train = entry.train;
      if (!train) continue;
      var cars = [{ s: train.s, angle: train.angle, x: train.worldX }];
      for (var ci = 0; ci < (train.carts || []).length; ci++) {
        var cart = train.carts[ci];
        if (!cart) continue;
        cars.push({ s: cart.s, angle: cart.angle, x: cart.centerX });
      }
      for (var i = 0; i < cars.length; i++) {
        var car = cars[i];
        if (typeof car.angle !== 'number' || !Number.isFinite(car.s)) continue;
        if (Math.abs(Math.abs(car.angle) - Math.PI) > 0.7) continue;
        var laneY = game.path.offset(car.s, entry.lane).y;
        var sx = typeof game.pathWorldToScreenX === 'function'
          ? game.pathWorldToScreenX(car.x)
          : car.x;
        var sy = game.pathDrawY(laneY);
        // Local “up” (negative y) must follow ctx.rotate(car.angle) like the car body,
        // or inverted-crest hands float above the rail while the car hangs below.
        var a = car.angle;
        var hands = [
          { bx: -6, by: -18, tx: -10, ty: -34 },
          { bx: 6, by: -18, tx: 10, ty: -34 },
        ];
        ctx.strokeStyle = 'rgba(255, 220, 200, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        for (var hi = 0; hi < hands.length; hi++) {
          var h = hands[hi];
          var base = canvasRotateLocal(h.bx, h.by, a);
          var tip = canvasRotateLocal(h.tx, h.ty, a);
          ctx.moveTo(sx + base.x, sy + base.y);
          ctx.lineTo(sx + tip.x, sy + tip.y);
        }
        ctx.stroke();
      }
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
