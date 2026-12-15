// Moon Ascent — DEV-352 shipping path level.
// Vertical switchback climb: rocket launch pad → atmospheric layers → lunar station.
// Hazard: telegraphed wind-shear bands (both trains); thin-air float near the top.
// Open with ?theme=moonascent; also joins the random play pool.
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
    var i0 = 0;
    if (last && Math.abs(last.x - x0) < 1e-9 && Math.abs(last.y - y0) < 1e-9) i0 = 1;
    else pts.push({ x: x0, y: y0 });
    for (var i = Math.max(i0, 1); i <= n; i++) {
      var t = i / n;
      pts.push({
        x: x0 + (x1 - x0) * t,
        y: y0 + (y1 - y0) * t,
      });
    }
  }

  /**
   * Layout scales with finishX so path arc length lands near the 70–95 s pacing
   * envelope while the plan stays taller than it is wide (vertical minimap).
   */
  function courseLayout(finishX) {
    assertFinite('finishX', finishX);
    if (finishX <= 0) throw new Error('finishX must be positive');
    var span = Math.max(finishX, 2400);
    // Target arc length ≈ span so cruise pacing matches other maps (~70–95 s at 20k).
    var corridor = Math.min(520, 220 + span * 0.012);
    var fillet = Math.min(40, corridor * 0.09);
    var padLen = Math.min(360, 160 + corridor * 0.4);
    var stationLen = Math.min(480, 200 + corridor * 0.5);
    // Height + deck count sized so pad + Σ(deck + rise) + station ≈ span.
    var moonY = Math.min(9000, Math.max(1400, span * 0.28));
    var decks = Math.max(10, Math.min(48, Math.round(moonY / 145)));
    var rise = moonY / decks;
    var step = Math.max(8, Math.min(14, corridor / 32));
    // Corridor sits just past the launch pad so the first rise enters at xLeft facing +x.
    var xLeft = padLen;
    var xRight = padLen + corridor;
    return {
      span: span,
      corridor: corridor,
      moonY: moonY,
      padLen: padLen,
      stationLen: stationLen,
      fillet: fillet,
      step: step,
      xLeft: xLeft,
      xRight: xRight,
      xMid: (xLeft + xRight) * 0.5,
      decks: decks,
      rise: rise,
      cloudLow: moonY * 0.18,
      cloudHigh: moonY * 0.38,
      strato: moonY * 0.58,
      space: moonY * 0.78,
      shearFracs: [0.28, 0.52, 0.72],
      thinAirFrac: 0.88,
    };
  }

  /**
   * Dense polyline: launch pad → filleted switchback climb → lunar station flat.
   * Fillet centers sit so each arc starts exactly where the previous segment ends
   * (same pattern as rollercoaster.js — avoids polyline tangent cusps).
   */
  function buildMoonAscentPoints(finishX) {
    var L = courseLayout(finishX);
    var pts = [];
    var step = L.step;
    var arcStep = Math.min(step, 4);
    var r = L.fillet;
    // Travel columns: decks run between xL and xR; fillets sit outside.
    var xL = L.xLeft + r;
    var xR = L.xRight - r;

    // Launch pad flat → fillet into the left column → first deck facing +x.
    pushFlatX(pts, 0, xL - r, 0, step);
    pushArc(pts, xL - r, r, r, -Math.PI / 2, 0, arcStep);
    pushFlatY(pts, xL, r + step, L.rise - r, step);
    pushArc(pts, xL + r, L.rise - r, r, Math.PI, Math.PI / 2, arcStep);

    var y = L.rise;
    var curX = xL + r;

    var goingRight = true;
    for (var d = 0; d < L.decks; d++) {
      var targetX = goingRight ? xR : xL;
      pushFlatX(pts, curX, targetX, y, step);
      curX = targetX;

      if (d === L.decks - 1) break;

      var nextY = Math.min(y + L.rise, L.moonY);
      if (nextY - y < r * 2 + step) break;

      if (goingRight) {
        // Arrive at xR facing +x: fillet up the outside, climb, fillet onto −x deck.
        pushArc(pts, xR, y + r, r, -Math.PI / 2, 0, arcStep);
        pushFlatY(pts, xR + r, y + r + step, nextY - r, step);
        pushArc(pts, xR, nextY - r, r, 0, Math.PI / 2, arcStep);
        curX = xR;
      } else {
        pushArc(pts, xL, y + r, r, -Math.PI / 2, -Math.PI, arcStep);
        pushFlatY(pts, xL - r, y + r + step, nextY - r, step);
        pushArc(pts, xL, nextY - r, r, Math.PI, Math.PI / 2, arcStep);
        curX = xL;
      }
      y = nextY;
      goingRight = !goingRight;
    }

    // Keep the station in the direction of travel so we never U-turn on the moon deck.
    var stationDir = goingRight ? 1 : -1;
    var last = pts[pts.length - 1];
    if (Math.abs(last.y - L.moonY) > 1) {
      var approachX = last.x + stationDir * Math.max(L.stationLen * 0.2, 40);
      pushRamp(pts, last.x, last.y, approachX, L.moonY, step);
      last = pts[pts.length - 1];
    }
    pushFlatX(pts, last.x, last.x + stationDir * L.stationLen, L.moonY, step);
    return pts;
  }

  function trackPathApi() {
    if (typeof TrackPath !== 'undefined' && TrackPath) return TrackPath;
    if (typeof module === 'object' && module.exports && typeof require === 'function') {
      return require('../track-path.js');
    }
    throw new Error('TrackPath is required to build the moonascent path');
  }

  function buildMoonAscentPath(finishX) {
    var TP = trackPathApi();
    return TP.createPolylinePath(buildMoonAscentPoints(finishX));
  }

  /**
   * Invariant owner for feature-span endpoints: every write clamps to [0, finishS]
   * and only extends a contiguous run (gap → start a new run; keep the longest).
   * Prevents first-to-last accumulation from applying a speed side-effect across
   * intervening track (e.g. bridging two shear decks through a rise).
   */
  function makeSpanTracker(finishS) {
    assertFinite('finishS', finishS);
    return {
      finishS: finishS,
      current: null,
      best: null,
      touch: function (s, step) {
        assertFinite('s', s);
        assertFinite('step', step);
        var s0 = Math.max(0, Math.min(this.finishS, s - step));
        var s1 = Math.max(0, Math.min(this.finishS, s + step));
        if (!this.current) {
          this.current = { s0: s0, s1: s1 };
          return;
        }
        // Contiguous if the new sample overlaps / abuts the open run.
        if (s0 <= this.current.s1 + step * 0.5) {
          this.current.s0 = Math.min(this.current.s0, s0);
          this.current.s1 = Math.max(this.current.s1, s1);
          return;
        }
        this._retire();
        this.current = { s0: s0, s1: s1 };
      },
      _retire: function () {
        if (!this.current) return;
        if (
          !this.best ||
          this.current.s1 - this.current.s0 > this.best.s1 - this.best.s0
        ) {
          this.best = this.current;
        }
        this.current = null;
      },
      finish: function () {
        this._retire();
        return this.best;
      },
    };
  }

  /**
   * Intentional feature s-ranges for tests + mechanic.
   * Shear bands: mid-climb decks; thin air: near lunar approach; pad/strato/moon by altitude.
   * Half-height of a shear band stays strictly below half a deck rise so two decks
   * cannot match one band.
   */
  // Shear band half-height as a fraction of deck spacing; must stay < 0.5.
  var SHEAR_BAND_FRAC = 0.45;

  function featureSpans(finishX) {
    var L = courseLayout(finishX);
    var path = buildMoonAscentPath(finishX);
    var finishS = path.finishS;
    var step = Math.max(1, finishS / 5000);
    // Strictly below half a deck rise so two decks cannot share one band.
    var shearBand = L.rise * SHEAR_BAND_FRAC;

    var shearTrackers = [];
    var shearDeckYs = [];
    for (var si = 0; si < L.shearFracs.length; si++) {
      shearTrackers.push(makeSpanTracker(finishS));
      // Snap each shear frac onto the nearest travel deck so the band always hits one deck.
      var targetY = L.moonY * L.shearFracs[si];
      var deckIdx = Math.max(1, Math.min(L.decks - 1, Math.round(targetY / L.rise)));
      shearDeckYs.push(deckIdx * L.rise);
    }
    var thinTrk = makeSpanTracker(finishS);
    var padTrk = makeSpanTracker(finishS);
    var stratoTrk = makeSpanTracker(finishS);
    var moonTrk = makeSpanTracker(finishS);
    var climbTrk = makeSpanTracker(finishS);

    for (var s = 0; s <= finishS; s += step) {
      var p = path.point(s);
      var t = path.tangent(s);

      if (p.y < 25 && p.x < L.padLen + 40) padTrk.touch(s, step);
      if (p.y > L.strato - 40 && p.y < L.space + 20) stratoTrk.touch(s, step);
      if (p.y > L.moonY - 30) moonTrk.touch(s, step);
      // Sustained climb: steep +y tangent on a deck rise (longest contiguous rise).
      if (t.y > 0.55 && p.y > 40 && p.y < L.moonY - 40) climbTrk.touch(s, step);

      for (var i = 0; i < shearDeckYs.length; i++) {
        var deckY = shearDeckYs[i];
        if (p.y > deckY - shearBand && p.y < deckY + shearBand && Math.abs(t.y) < 0.55) {
          shearTrackers[i].touch(s, step);
        }
      }

      var thinY = L.moonY * L.thinAirFrac;
      if (p.y > thinY && p.y < L.moonY - 10) thinTrk.touch(s, step);
    }

    var shears = [];
    for (var sj = 0; sj < shearTrackers.length; sj++) {
      var sh = shearTrackers[sj].finish();
      if (sh) shears.push(sh);
    }

    return {
      shears: shears,
      thinAir: thinTrk.finish(),
      launchPad: padTrk.finish(),
      stratosphere: stratoTrk.finish(),
      moonDeck: moonTrk.finish(),
      climb: climbTrk.finish(),
      finishS: finishS,
      layout: L,
      maxY: L.moonY,
    };
  }

  function bodyS(game, who) {
    var body = who === 'opponent' ? game.opponent : game.train;
    if (body && typeof body.s === 'number' && Number.isFinite(body.s)) return body.s;
    return 0;
  }

  function bodyY(game, who) {
    var body = who === 'opponent' ? game.opponent : game.train;
    if (body && typeof body.elev === 'number' && Number.isFinite(body.elev)) return body.elev;
    var s = bodyS(game, who);
    if (game.path && typeof game.path.point === 'function') {
      return game.path.point(s).y;
    }
    return 0;
  }

  function inSpan(s, span) {
    return span && s >= span.s0 && s <= span.s1;
  }

  // Scorch / frost / moon-dust residue — one renderer, variant via m.style.band.
  if (typeof ThemeKit !== 'undefined' && ThemeKit.marks) {
    ThemeKit.marks.moon_residue = function (ctx, m, x, y, age) {
      var h = function (k) { return ThemeKit.hash(m.seed + k); };
      var band = (m.style && m.style.band) || 'frost';
      if (band === 'scorch') {
        var glow = Math.max(0, Math.min(1, 1 - age / Math.max(m.hot || 5, 0.01)));
        ctx.fillStyle = 'rgba(28, 14, 8, 0.55)';
        ctx.beginPath();
        ctx.ellipse(x, y, m.r * 1.7, m.r * 1.2, h(1) * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1a100c';
        ctx.beginPath();
        ctx.ellipse(x, y, m.r, m.r * 0.75, h(2) * 2, 0, Math.PI * 2);
        ctx.fill();
        if (glow > 0) {
          ctx.fillStyle = 'rgba(255,' + Math.round(100 + 100 * glow) + ',30,' + (0.3 + 0.5 * glow) + ')';
          ctx.beginPath();
          ctx.arc(x - m.r * 0.15, y - m.r * 0.1, m.r * 0.4 * glow + 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (band === 'dust') {
        ctx.fillStyle = 'rgba(170, 165, 155, 0.7)';
        ctx.beginPath();
        ctx.ellipse(x, y, m.r * 1.4, m.r * 0.85, h(0) * 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(120, 115, 105, 0.55)';
        for (var i = 0; i < 4; i++) {
          var a = h(i + 3) * 6.28;
          var d = m.r * (0.6 + h(i + 7) * 0.9);
          ctx.beginPath();
          ctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7, 0.7 + h(i + 11) * 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Frost / ice crystals (default — stratosphere wind shear).
        ctx.fillStyle = 'rgba(236,248,255,0.88)';
        ctx.strokeStyle = 'rgba(150,200,235,0.85)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (var j = 0; j < 12; j++) {
          var aa = (j / 12) * 6.283 + h(0);
          var rr = m.r * (j % 2 ? 0.45 : 1) * (0.8 + h(j + 1) * 0.4);
          var px = x + Math.cos(aa) * rr;
          var py = y + Math.sin(aa) * rr * 0.8;
          j ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,' + (0.5 + 0.5 * Math.sin(age * 4 + m.seed)) + ')';
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    };
  }

  if (typeof ThemeKit !== 'undefined' && ThemeKit.fx) {
    ThemeKit.fx.moon_wind = function (ctx, p, x, y, k) {
      ctx.globalAlpha = 0.6 * (1 - k);
      ctx.strokeStyle = 'rgba(210, 230, 255, 0.9)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x - 12 - k * 22, y + Math.sin(p.age * 18 + p.seed) * 3);
      ctx.lineTo(x + 6, y);
      ctx.stroke();
    };
    ThemeKit.fx.moon_exhaust = function (ctx, p, x, y, k) {
      ctx.globalAlpha = (1 - k) * 0.85;
      ctx.fillStyle = k < 0.4 ? '#ffd36a' : '#ff7a1a';
      ctx.beginPath();
      ctx.arc(x, y, p.r * (1 + k), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,240,200,' + (0.5 * (1 - k)) + ')';
      ctx.beginPath();
      ctx.arc(x - p.r * 0.2, y - p.r * 0.2, p.r * 0.45, 0, Math.PI * 2);
      ctx.fill();
    };
    ThemeKit.fx.moon_dust = function (ctx, p, x, y, k) {
      ctx.globalAlpha = 0.4 * (1 - k);
      ctx.fillStyle = '#c8c2b4';
      ctx.beginPath();
      ctx.arc(x, y, p.r * (1 + k * 2), 0, Math.PI * 2);
      ctx.fill();
    };
    ThemeKit.fx.moon_float = function (ctx, p, x, y, k) {
      ctx.globalAlpha = Math.min(1, (1 - k) * 2.5, k * 6);
      ctx.fillStyle = 'rgba(200, 220, 255, 0.85)';
      ctx.beginPath();
      ctx.arc(x, y, p.r * (0.7 + 0.5 * Math.sin(p.age * 8 + p.seed)), 0, Math.PI * 2);
      ctx.fill();
    };
  }

  /** One owner for wind-shear / thin-air speed policy used by registerTheme and tests. */
  function createMechanic() {
    return {
      marks: {
        kind: 'moon_residue',
        trigger: 'penalty',
        rate: 0.28,
        r: [3, 7],
        y: [10, 42],
        hot: 5,
        life: 55,
        perPart: 14,
        style: { band: 'frost' },
      },
      fx: [
        {
          kind: 'moon_wind',
          trigger: 'penalty',
          rate: 0.55,
          n: 2,
          r: [1.5, 3],
          vx: [-5, -1],
          vy: [-1.5, 1.5],
          g: 0,
          life: [0.3, 0.7],
          inherit: 0.5,
        },
        {
          kind: 'moon_exhaust',
          trigger: 'ambient',
          rate: 0.08,
          r: [1.5, 3.5],
          vx: [-2, 1],
          vy: [1, 4],
          g: 0.15,
          life: [0.25, 0.6],
          inherit: 0.3,
        },
        {
          kind: 'moon_dust',
          trigger: 'any',
          rate: 0.12,
          r: [2, 5],
          vx: [-2, 2],
          vy: [-1, 2],
          g: 0.05,
          life: [0.4, 0.9],
          inherit: 0.25,
        },
        {
          kind: 'moon_float',
          trigger: 'any',
          rate: 0.1,
          r: [1.5, 3],
          vx: [-1, 1],
          vy: [0.5, 2.5],
          g: -0.05,
          life: [0.5, 1.1],
          inherit: 0.2,
        },
      ],

      init: function (game) {
        var finishX = game.finishLineWorldX;
        var features = featureSpans(finishX);
        var shears = features.shears || [];
        var warns = shears.map(function (sh) {
          var warnLen = Math.max(180, (sh.s1 - sh.s0) * 3.5);
          return { s0: Math.max(0, sh.s0 - warnLen), s1: sh.s0 };
        });
        return {
          shears: shears,
          warns: warns,
          thinAir: features.thinAir || { s0: 0, s1: 0 },
          launchPad: features.launchPad,
          stratosphere: features.stratosphere,
          moonDeck: features.moonDeck,
          climb: features.climb,
          layout: features.layout,
          finishS: features.finishS,
          maxY: features.maxY,
        };
      },

      // Shared wind shear for both trains; thin-air boost near the lunar approach.
      speedMult: function (state, x, t, game, who) {
        var s = bodyS(game, who);
        var shears = state.shears || [];
        for (var i = 0; i < shears.length; i++) {
          if (inSpan(s, shears[i])) return 0.32;
        }
        if (inSpan(s, state.thinAir)) return 1.35;
        return 1;
      },

      // Altitude-band residue: scorch on the pad, frost in shear/strato, dust on the moon.
      update: function (state, game) {
        if (!state || !state.layout) return;
        var L = state.layout;
        var t = game.gameState ? game.gameState.time : 0;
        for (var wi = 0; wi < 2; wi++) {
          var who = wi === 0 ? 'player' : 'opponent';
          var train = who === 'player' ? game.train : game.opponent;
          if (!train || !(train.vx > 1)) continue;
          var y = bodyY(game, who);
          var band = 'frost';
          var rate = 0.04;
          if (y < L.cloudLow) {
            band = 'scorch';
            rate = 0.06;
          } else if (y > L.moonY - 80) {
            band = 'dust';
            rate = 0.07;
          } else if (y > L.strato) {
            band = 'frost';
            rate = 0.05;
          } else {
            continue;
          }
          if (Math.random() >= rate) continue;
          var list = game.marks && game.marks[who];
          if (!list) continue;
          var perPart = 14;
          var part = Math.floor(Math.random() * 6);
          var count = 0;
          var oldest = -1;
          for (var i = 0; i < list.length; i++) {
            if (list[i].part !== part) continue;
            if (oldest < 0) oldest = i;
            count++;
          }
          if (count >= perPart && oldest >= 0) list.splice(oldest, 1);
          list.push({
            part: part,
            x: 20 + Math.random() * 120,
            y: 12 + Math.random() * 30,
            r: 3 + Math.random() * 4,
            kind: 'moon_residue',
            style: { band: band },
            born: t,
            life: 60,
            hot: band === 'scorch' ? 6 : 0,
            seed: Math.random() * 1000,
          });
        }
      },

      drawZones: function (ctx, state, game, pass) {
        if (!state || !state.shears) return;
        var path = game.path;
        if (!path || typeof game.pathWorldToScreenX !== 'function') return;
        if (pass === 'ground') {
          for (var i = 0; i < state.warns.length; i++) {
            var w = state.warns[i];
            strokePathBand(ctx, game, path, w.s0, w.s1, 'rgba(180, 220, 255, 0.22)', 14);
          }
          for (var j = 0; j < state.shears.length; j++) {
            var sh = state.shears[j];
            strokePathBand(ctx, game, path, sh.s0, sh.s1, 'rgba(120, 180, 255, 0.4)', 16);
          }
          if (state.thinAir && state.thinAir.s1 > state.thinAir.s0) {
            strokePathBand(
              ctx, game, path,
              state.thinAir.s0, state.thinAir.s1,
              'rgba(200, 160, 255, 0.22)', 12
            );
          }
        } else if (pass === 'over') {
          for (var k = 0; k < state.warns.length; k++) {
            drawShearWarning(ctx, game, path, state.warns[k], game.gameState.time + k);
          }
        }
      },

      minimapMarks: function (state) {
        if (!state || !state.layout) return [];
        var L = state.layout;
        // World-x band covering the climb corridor so x-based overlays still show shear.
        return [{
          x0: L.xLeft,
          x1: L.xRight,
          color: '#7ab8ff',
        }];
      },
    };
  }

  var api = {
    id: 'moonascent',
    buildMoonAscentPoints: buildMoonAscentPoints,
    buildMoonAscentPath: buildMoonAscentPath,
    featureSpans: featureSpans,
    SHEAR_BAND_FRAC: SHEAR_BAND_FRAC,
    courseLayout: courseLayout,
    createMechanic: createMechanic,
    makeSpanTracker: makeSpanTracker,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }

  if (typeof registerTheme === 'function') {
    registerTheme({
      id: 'moonascent',
      name: 'Moon Ascent',
      hint: 'WIND SHEAR on the climb — boost through the streaks!',

      // Sky stops are a base; drawSky paints altitude layers over them.
      sky: [[0, '#0a1020'], [0.45, '#1a3a6a'], [0.75, '#4a2a4a'], [1, '#1a0a18']],
      ground: [[0, '#3a3428'], [0.35, '#2a2418'], [1, '#121018']],
      track: { tie: '#5a5040', rail: '#e8e0d0' },
      lightHud: false,

      path: function (finishX) {
        return buildMoonAscentPath(finishX);
      },

      speedScale: 1,
      lengthScale: 1,

      drawSky: function (ctx, game, W, H) {
        var alt = 0;
        if (game.train && typeof game.train.elev === 'number') alt = game.train.elev;
        var maxY = (game.mechState && game.mechState.maxY) || 1600;
        var u = Math.max(0, Math.min(1, alt / Math.max(maxY, 1)));

        // Atmospheric gradient shifts with altitude.
        var sky = ctx.createLinearGradient(0, 0, 0, H);
        if (u < 0.35) {
          sky.addColorStop(0, '#1a3a7a');
          sky.addColorStop(0.5, '#6a90c0');
          sky.addColorStop(1, '#c89060');
        } else if (u < 0.65) {
          sky.addColorStop(0, '#0a1838');
          sky.addColorStop(0.45, '#2a4068');
          sky.addColorStop(1, '#4a6088');
        } else {
          sky.addColorStop(0, '#02040c');
          sky.addColorStop(0.55, '#0a1028');
          sky.addColorStop(1, '#1a1430');
        }
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, W, H);

        // Stars fade in with altitude.
        if (u > 0.4) {
          var starA = Math.min(1, (u - 0.4) / 0.35);
          ctx.fillStyle = '#ffffff';
          for (var i = 0; i < 70; i++) {
            var par = 0.01 + ThemeKit.hash(i + 40) * 0.03;
            var sx = ((ThemeKit.hash(i) * W - game.cameraX * par) % W + W) % W;
            var sy = ThemeKit.hash(i + 70) * H * 0.7;
            ctx.globalAlpha = starA * (0.35 + 0.55 * ThemeKit.hash(i + 3));
            var sz = ThemeKit.hash(i + 5) > 0.88 ? 2.5 : 1.5;
            ctx.fillRect(Math.round(sx), Math.round(sy), sz, sz);
          }
          ctx.globalAlpha = 1;
        }

        // Earth curve below as we climb into space.
        if (u > 0.55) {
          var earthA = Math.min(1, (u - 0.55) / 0.3);
          var ey = H + 40 - earthA * 90;
          var eg = ctx.createRadialGradient(W * 0.5, ey + 80, 20, W * 0.5, ey + 80, W * 0.7);
          eg.addColorStop(0, 'rgba(40, 90, 180,' + (0.55 * earthA) + ')');
          eg.addColorStop(0.55, 'rgba(30, 120, 70,' + (0.4 * earthA) + ')');
          eg.addColorStop(1, 'rgba(10, 20, 40, 0)');
          ctx.fillStyle = eg;
          ctx.beginPath();
          ctx.ellipse(W * 0.5, ey + 120, W * 0.85, 100 + earthA * 40, 0, Math.PI, 0, true);
          ctx.fill();
        }

        // Cloud bands at lower altitudes.
        if (u < 0.7) {
          var drift = ThemeKit.phase(game, 'moonClouds', 0.15);
          var cloudA = 1 - u / 0.7;
          for (var c = 0; c < 10; c++) {
            var cx = ((ThemeKit.hash(c + 9) * W * 1.4 + drift * 30 - game.cameraX * 0.05) % (W * 1.4) + W * 1.4) % (W * 1.4) - W * 0.2;
            var cy = 40 + ThemeKit.hash(c + 21) * (H * 0.35);
            ctx.fillStyle = 'rgba(255,255,255,' + (0.18 * cloudA) + ')';
            ctx.beginPath();
            ctx.ellipse(cx, cy, 50 + ThemeKit.hash(c) * 40, 14 + ThemeKit.hash(c + 2) * 10, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      },

      layers: {
        // Far: gantry silhouettes / Earth limb / distant craters by altitude feel.
        mountains: {
          spawn: function (x) {
            return {
              x: x,
              w: 100 + Math.random() * 140,
              h: 40 + Math.random() * 60,
              kind: Math.random() < 0.4 ? 'gantry' : 'ridge',
              seed: Math.random() * 10,
            };
          },
          draw: function (ctx, obj, sx) {
            var base = typeof HORIZON_Y === 'number' ? HORIZON_Y : 160;
            if (obj.kind === 'gantry') {
              ctx.strokeStyle = 'rgba(80, 70, 55, 0.75)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(sx + 10, base);
              ctx.lineTo(sx + 10, base - obj.h);
              ctx.lineTo(sx + obj.w - 10, base - obj.h);
              ctx.lineTo(sx + obj.w - 10, base);
              ctx.moveTo(sx + 10, base - obj.h * 0.5);
              ctx.lineTo(sx + obj.w - 10, base - obj.h * 0.5);
              ctx.stroke();
            } else {
              ctx.fillStyle = '#3a4038';
              ctx.beginPath();
              ctx.moveTo(sx, base);
              ctx.lineTo(sx + obj.w * 0.4, base - obj.h);
              ctx.lineTo(sx + obj.w, base);
              ctx.closePath();
              ctx.fill();
            }
          },
        },
        // Mid: floodlights / antennae / crater posts.
        trees: {
          spawn: function (x) {
            return { x: x, h: 24 + Math.random() * 32, lit: Math.random() < 0.5 };
          },
          draw: function (ctx, obj, sx, game, elev) {
            var by = (typeof HORIZON_Y === 'number' ? HORIZON_Y : 160) - elev + 4;
            ctx.fillStyle = '#6a6050';
            ctx.fillRect(sx - 1.5, by - obj.h, 3, obj.h);
            if (obj.lit) {
              ctx.fillStyle = 'rgba(255, 220, 120, 0.7)';
              ctx.beginPath();
              ctx.arc(sx, by - obj.h, 5, 0, Math.PI * 2);
              ctx.fill();
            } else {
              ctx.fillStyle = '#8a8490';
              ctx.fillRect(sx - 6, by - obj.h, 12, 4);
            }
          },
        },
        // Near: crates / rocks / regolith mounds.
        rocks: {
          spawn: function (x) {
            return { x: x, w: 14 + Math.random() * 20, h: 8 + Math.random() * 12 };
          },
          draw: function (ctx, obj, sx, game, elev) {
            var by = (typeof TRACK_FRONT === 'number' ? TRACK_FRONT : 280) - 10 - elev;
            ctx.fillStyle = '#6a6458';
            ctx.beginPath();
            ctx.ellipse(sx + obj.w * 0.5, by - obj.h * 0.4, obj.w * 0.55, obj.h * 0.55, 0, 0, Math.PI * 2);
            ctx.fill();
          },
        },
      },

      drawFx: function (ctx, game, W, H) {
        // Wind streaks across the screen while in/near shear (telegraph + active).
        var state = game.mechState;
        var s = game.train && typeof game.train.s === 'number' ? game.train.s : 0;
        var inShear = false;
        if (state && state.shears) {
          for (var i = 0; i < state.shears.length; i++) {
            if (inSpan(s, state.shears[i]) || (state.warns[i] && inSpan(s, state.warns[i]))) {
              inShear = true;
              break;
            }
          }
        }
        if (inShear) {
          var drift = ThemeKit.phase(game, 'moonShearFx', 1.2);
          for (var j = 0; j < 18; j++) {
            var y = 30 + ThemeKit.hash(j + 4) * (H - 60);
            var x = ((ThemeKit.hash(j) * W + drift * 80) % (W + 40)) - 20;
            ctx.strokeStyle = 'rgba(200, 230, 255, 0.35)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + 40 + ThemeKit.hash(j + 8) * 30, y + Math.sin(drift + j) * 4);
            ctx.stroke();
          }
        }

        // Path-relative launch plume + lunar flag — re-apply cameraY after path restore.
        ctx.save();
        ctx.translate(0, game.cameraY || 0);
        drawLaunchPlume(ctx, game);
        drawLunarFlag(ctx, game);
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

  function drawShearWarning(ctx, game, path, warn, t) {
    if (!warn || !(warn.s1 > warn.s0)) return;
    var mid = (warn.s0 + warn.s1) / 2;
    var p = path.point(mid);
    var sx = game.pathWorldToScreenX(p.x);
    var sy = game.pathDrawY(p.y);
    if (sx < -80 || sx > game.canvas.width + 80) return;
    var blink = Math.sin(t * 9) > -0.25;
    if (!blink) return;
    ctx.fillStyle = '#a8d8ff';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 56);
    ctx.lineTo(sx + 14, sy - 32);
    ctx.lineTo(sx - 14, sy - 32);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#1a3048';
    ctx.fillRect(sx - 1.5, sy - 48, 3, 10);
    ctx.font = 'bold 10px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#a8d8ff';
    ctx.fillText('SHEAR', sx, sy - 60);
    ctx.textAlign = 'left';
  }

  function drawLaunchPlume(ctx, game) {
    var path = game.path;
    var state = game.mechState;
    if (!path || !state || !state.launchPad) return;
    if (typeof game.pathWorldToScreenX !== 'function') return;
    var pad = state.launchPad;
    var mid = (pad.s0 + pad.s1) / 2;
    var p = path.point(mid);
    var sx = game.pathWorldToScreenX(p.x);
    var sy = game.pathDrawY(p.y);
    if (sx < -60 || sx > game.canvas.width + 60) return;
    var flick = 0.7 + 0.3 * Math.sin(ThemeKit.phase(game, 'moonPlume', 8));
    var g = ctx.createLinearGradient(sx, sy + 8, sx, sy + 70);
    g.addColorStop(0, 'rgba(255, 220, 100,' + (0.75 * flick) + ')');
    g.addColorStop(0.5, 'rgba(255, 100, 30,' + (0.45 * flick) + ')');
    g.addColorStop(1, 'rgba(40, 20, 10, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(sx - 18, sy + 6);
    ctx.lineTo(sx + 18, sy + 6);
    ctx.lineTo(sx + 10, sy + 70);
    ctx.lineTo(sx - 10, sy + 70);
    ctx.closePath();
    ctx.fill();
  }

  function drawLunarFlag(ctx, game) {
    var path = game.path;
    var state = game.mechState;
    if (!path || !state || !state.moonDeck) return;
    if (typeof game.pathWorldToScreenX !== 'function') return;
    var moon = state.moonDeck;
    // Span tracker clamps s1; still clamp at the draw site if finishS moved.
    var p = path.point(Math.min(moon.s1, path.finishS));
    var sx = game.pathWorldToScreenX(p.x) + 40;
    var sy = game.pathDrawY(p.y);
    if (sx < -40 || sx > game.canvas.width + 40) return;
    ctx.strokeStyle = '#c8c8c8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy - 36);
    ctx.stroke();
    ctx.fillStyle = '#e8e8f0';
    ctx.fillRect(sx, sy - 36, 22, 14);
    ctx.fillStyle = '#c04040';
    ctx.fillRect(sx + 2, sy - 34, 8, 5);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
