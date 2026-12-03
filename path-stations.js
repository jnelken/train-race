/**
 * Pure path-mode station / lead-out helpers for TrainGame.
 * Browser: attaches PathStations to window. Node: module.exports.
 * No DOM access; consumes TrackPath-like objects injected by callers.
 *
 * Invariant: race finish is path.finishS; sampleable geometry may extend to
 * path.length so trains can coast past the line and stop at the finish station.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (typeof root === 'object' && root !== null) {
    // Browser / non-CJS: attach to the global. Skip on Node so require() does not also set globalThis.PathStations.
    root.PathStations = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Defaults mirror game.js station constants (injected so this module never imports game.js).
  var DEFAULT_STATION_BEHIND = 1100;
  var DEFAULT_STATION_AHEAD = 260;
  var DEFAULT_FINISH_STOP_DIST = 900;
  var DEFAULT_START_SIGN_S = 30;
  var DEFAULT_SAMPLE_STEP = 24;
  var EPS = 1e-9;

  function assertFiniteNumber(name, value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(name + ' must be a finite number');
    }
  }

  function assertPath(path) {
    if (!path || typeof path !== 'object') {
      throw new TypeError('path must be a TrackPath-like object');
    }
    if (typeof path.finishS !== 'number' || !Number.isFinite(path.finishS)) {
      throw new TypeError('path.finishS must be a finite number');
    }
    if (typeof path.point !== 'function' || typeof path.tangent !== 'function') {
      throw new TypeError('path must provide point(s) and tangent(s)');
    }
    if (typeof path.offset !== 'function') {
      throw new TypeError('path must provide offset(s,d)');
    }
  }

  /** Sampleable geometry end: length when present, otherwise finishS. */
  function pathLength(path) {
    assertPath(path);
    if (typeof path.length === 'number' && Number.isFinite(path.length)) {
      return path.length;
    }
    return path.finishS;
  }

  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }

  /**
   * Append a flat horizontal lead-out past the race finish so length > finishS.
   * finishS stays the checkered line; length is the end of sampleable geometry.
   */
  function withLeadOut(path, leadOutDist) {
    assertPath(path);
    assertFiniteNumber('leadOutDist', leadOutDist);
    if (leadOutDist < 0) {
      throw new Error('leadOutDist must be >= 0');
    }
    if (leadOutDist <= EPS) {
      return path;
    }

    var finishS = path.finishS;
    var existing = pathLength(path);
    // Already has enough runway and a distinct finish line — leave it alone.
    if (existing + EPS >= finishS + leadOutDist && existing > finishS + EPS) {
      return path;
    }

    var end = path.point(finishS);
    assertFiniteNumber('end.x', end.x);
    assertFiniteNumber('end.y', end.y);
    var t0 = path.tangent(finishS);
    assertFiniteNumber('tangent.x', t0.x);
    assertFiniteNumber('tangent.y', t0.y);
    var t0len = Math.hypot(t0.x, t0.y) || 1;
    var ix = t0.x / t0len;
    var iy = t0.y / t0len;

    // Flat braking spur direction; preserve travel sense from the approach.
    var ux = Math.abs(ix) < 0.15 ? 1 : (ix >= 0 ? 1 : -1);
    var uy = 0;
    var length = finishS + leadOutDist;

    // Ease approach tangent → flat over a short join so rails don't kink at finishS.
    var join = Math.min(180, leadOutDist * 0.35);
    if (join < 1) join = Math.min(leadOutDist, 1);

    function blendTangent(d) {
      if (d >= join) return { x: ux, y: uy };
      var u = join < EPS ? 1 : d / join;
      var w = u * u * (3 - 2 * u);
      var dx = ix + (ux - ix) * w;
      var dy = iy + (uy - iy) * w;
      var len = Math.hypot(dx, dy) || 1;
      return { x: dx / len, y: dy / len };
    }

    // Integrate the blended heading into a polyline so point/tangent stay consistent.
    var steps = Math.max(12, Math.ceil(leadOutDist / 8));
    var leadPts = [{ x: end.x, y: end.y, s: 0 }];
    var x = end.x;
    var y = end.y;
    for (var i = 1; i <= steps; i++) {
      var dPrev = ((i - 1) / steps) * leadOutDist;
      var dNext = (i / steps) * leadOutDist;
      var mid = (dPrev + dNext) * 0.5;
      var tan = blendTangent(mid);
      var ds = dNext - dPrev;
      x += tan.x * ds;
      y += tan.y * ds;
      leadPts.push({ x: x, y: y, s: dNext });
    }

    function leadLocate(d) {
      d = clamp(d, 0, leadOutDist);
      if (d <= 0) return { x: leadPts[0].x, y: leadPts[0].y, tx: ix, ty: iy };
      if (d >= leadOutDist) {
        var last = leadPts[leadPts.length - 1];
        var prev = leadPts[leadPts.length - 2] || last;
        var lx = last.x - prev.x;
        var ly = last.y - prev.y;
        var llen = Math.hypot(lx, ly) || 1;
        return { x: last.x, y: last.y, tx: lx / llen, ty: ly / llen };
      }
      for (var j = 0; j < leadPts.length - 1; j++) {
        var a = leadPts[j];
        var b = leadPts[j + 1];
        if (d <= b.s + EPS) {
          var span = b.s - a.s;
          var u = span < EPS ? 0 : (d - a.s) / span;
          var tx = b.x - a.x;
          var ty = b.y - a.y;
          var tlen = Math.hypot(tx, ty) || 1;
          return {
            x: a.x + (b.x - a.x) * u,
            y: a.y + (b.y - a.y) * u,
            tx: tx / tlen,
            ty: ty / tlen,
          };
        }
      }
      var tip = leadPts[leadPts.length - 1];
      return { x: tip.x, y: tip.y, tx: ux, ty: uy };
    }

    function clampLeadS(s) {
      assertFiniteNumber('s', s);
      return clamp(s, 0, length);
    }

    return {
      length: length,
      finishS: finishS,
      point: function (s) {
        s = clampLeadS(s);
        if (s <= finishS) return path.point(s);
        var loc = leadLocate(s - finishS);
        return { x: loc.x, y: loc.y };
      },
      tangent: function (s) {
        s = clampLeadS(s);
        if (s <= finishS) return path.tangent(s);
        var loc = leadLocate(s - finishS);
        return { x: loc.tx, y: loc.ty };
      },
      normal: function (s) {
        var tan = this.tangent(s);
        return { x: -tan.y, y: tan.x };
      },
      offset: function (s, d) {
        assertFiniteNumber('d', d);
        var p = this.point(s);
        var n = this.normal(s);
        return { x: p.x + n.x * d, y: p.y + n.y * d };
      },
      incline: function (s) {
        return this.tangent(s).y;
      },
    };
  }

  /**
   * Arc-length station spans (no world drawing).
   * @returns {{ start: object, finish: object }}
   */
  function stationSpans(opts) {
    var o = opts || {};
    assertFiniteNumber('finishS', o.finishS);
    var length = o.length == null ? o.finishS : o.length;
    assertFiniteNumber('length', length);
    if (length + EPS < o.finishS) {
      throw new Error('length must be >= finishS');
    }
    var behind = o.stationBehind == null ? DEFAULT_STATION_BEHIND : o.stationBehind;
    var ahead = o.stationAhead == null ? DEFAULT_STATION_AHEAD : o.stationAhead;
    var stopDist = o.finishStopDist == null ? DEFAULT_FINISH_STOP_DIST : o.finishStopDist;
    var startSign = o.startSignS == null ? DEFAULT_START_SIGN_S : o.startSignS;
    assertFiniteNumber('stationBehind', behind);
    assertFiniteNumber('stationAhead', ahead);
    assertFiniteNumber('finishStopDist', stopDist);
    assertFiniteNumber('startSignS', startSign);

    var finishStop = Math.min(o.finishS + stopDist, Math.max(o.finishS, length - ahead));
    return {
      start: {
        name: 'start',
        label: 'START',
        stopS: 0,
        signS: clamp(startSign, 0, o.finishS),
        s0: 0,
        s1: clamp(ahead, 0, length),
      },
      finish: {
        name: 'finish',
        label: 'FINISH',
        stopS: finishStop,
        signS: o.finishS,
        s0: clamp(finishStop - behind, 0, length),
        s1: clamp(finishStop + ahead, 0, length),
      },
    };
  }

  /**
   * Materialize stations with arc fields and world anchors from path.point.
   * Legacy stopX/signX/x0/x1 remain for crowd / cull code that still reads them.
   */
  function buildStations(path, opts) {
    assertPath(path);
    var o = opts || {};
    var finishS = path.finishS;
    var length = pathLength(path);
    var spans = stationSpans({
      finishS: finishS,
      length: length,
      stationBehind: o.stationBehind,
      stationAhead: o.stationAhead,
      finishStopDist: o.finishStopDist,
      startSignS: o.startSignS,
    });

    function materialize(span) {
      var stop = path.point(span.stopS);
      var sign = path.point(span.signS);
      var a = path.point(span.s0);
      var b = path.point(span.s1);
      return {
        name: span.name,
        label: span.label,
        stopS: span.stopS,
        signS: span.signS,
        s0: span.s0,
        s1: span.s1,
        stopX: stop.x,
        stopY: stop.y,
        signX: sign.x,
        signY: sign.y,
        x0: Math.min(a.x, b.x),
        x1: Math.max(a.x, b.x),
      };
    }

    return {
      start: materialize(spans.start),
      finish: materialize(spans.finish),
    };
  }

  /**
   * Dense samples along [s0, s1] for platform / canopy drawing (loop-safe).
   * @returns {Array<{s:number,x:number,y:number}>}
   */
  function platformSamples(path, s0, s1, step) {
    assertPath(path);
    assertFiniteNumber('s0', s0);
    assertFiniteNumber('s1', s1);
    var ds = step == null ? DEFAULT_SAMPLE_STEP : step;
    assertFiniteNumber('step', ds);
    if (ds <= 0) throw new Error('step must be > 0');
    var lo = Math.min(s0, s1);
    var hi = Math.max(s0, s1);
    var length = pathLength(path);
    lo = clamp(lo, 0, length);
    hi = clamp(hi, 0, length);
    var out = [];
    if (hi <= lo + EPS) {
      var p0 = path.point(lo);
      out.push({ s: lo, x: p0.x, y: p0.y });
      return out;
    }
    for (var s = lo; s < hi; s += ds) {
      var p = path.point(s);
      out.push({ s: s, x: p.x, y: p.y });
    }
    var end = path.point(hi);
    if (!out.length || Math.abs(out[out.length - 1].s - hi) > EPS) {
      out.push({ s: hi, x: end.x, y: end.y });
    }
    return out;
  }

  function pointAt(path, s) {
    assertPath(path);
    assertFiniteNumber('s', s);
    return path.point(s);
  }

  /** Path analogue of Math.max(stopX - worldX, minDist). */
  function brakeRunDistance(s, stopS, minDist) {
    assertFiniteNumber('s', s);
    assertFiniteNumber('stopS', stopS);
    var min = minDist == null ? 200 : minDist;
    assertFiniteNumber('minDist', min);
    return Math.max(stopS - s, min);
  }

  function inStation(s, station) {
    assertFiniteNumber('s', s);
    if (!station || typeof station !== 'object') {
      throw new TypeError('station must be an object');
    }
    assertFiniteNumber('station.s0', station.s0);
    assertFiniteNumber('station.s1', station.s1);
    var lo = Math.min(station.s0, station.s1);
    var hi = Math.max(station.s0, station.s1);
    return s >= lo && s <= hi;
  }

  /** First station span containing s, or null. */
  function stationContaining(s, stations) {
    assertFiniteNumber('s', s);
    if (!stations || typeof stations !== 'object') {
      throw new TypeError('stations must be an object');
    }
    if (stations.start && inStation(s, stations.start)) return stations.start;
    if (stations.finish && inStation(s, stations.finish)) return stations.finish;
    return null;
  }

  return {
    withLeadOut: withLeadOut,
    stationSpans: stationSpans,
    buildStations: buildStations,
    platformSamples: platformSamples,
    pointAt: pointAt,
    brakeRunDistance: brakeRunDistance,
    inStation: inStation,
    stationContaining: stationContaining,
    pathLength: pathLength,
    DEFAULTS: {
      STATION_BEHIND: DEFAULT_STATION_BEHIND,
      STATION_AHEAD: DEFAULT_STATION_AHEAD,
      FINISH_STOP_DIST: DEFAULT_FINISH_STOP_DIST,
      START_SIGN_S: DEFAULT_START_SIGN_S,
      SAMPLE_STEP: DEFAULT_SAMPLE_STEP,
    },
  };
});
