/**
 * Pure arc-length track path geometry.
 * Browser: attaches TrackPath to window. Node: module.exports.
 * No DOM access, no dependencies.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (typeof root === 'object' && root !== null) {
    // Browser / non-CJS: attach to the global. Skip on Node so require() does not also set globalThis.TrackPath.
    root.TrackPath = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var EPS = 1e-9;
  var DEFAULT_SPLINE_SAMPLES_PER_SEGMENT = 32;

  function assertFiniteNumber(name, value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(name + ' must be a finite number');
    }
  }

  function validatePoints(points) {
    if (!Array.isArray(points)) {
      throw new TypeError('points must be an array of {x,y}');
    }
    if (points.length < 2) {
      throw new Error('path requires at least 2 points');
    }
    var cleaned = [];
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      if (!p || typeof p !== 'object') {
        throw new TypeError('points[' + i + '] must be an object with x,y');
      }
      assertFiniteNumber('points[' + i + '].x', p.x);
      assertFiniteNumber('points[' + i + '].y', p.y);
      if (
        cleaned.length === 0 ||
        Math.hypot(p.x - cleaned[cleaned.length - 1].x, p.y - cleaned[cleaned.length - 1].y) > EPS
      ) {
        cleaned.push({ x: p.x, y: p.y });
      }
    }
    if (cleaned.length < 2) {
      throw new Error('path requires at least 2 distinct points');
    }
    return cleaned;
  }

  function clampS(s, length) {
    assertFiniteNumber('s', s);
    if (s <= 0) return 0;
    if (s >= length) return length;
    return s;
  }

  function unit(dx, dy) {
    var len = Math.hypot(dx, dy);
    if (len < EPS) return { x: 1, y: 0 };
    return { x: dx / len, y: dy / len };
  }

  function leftNormal(tx, ty) {
    // y-up convention: rotate tangent 90° CCW → left-hand normal.
    return { x: -ty, y: tx };
  }

  function catmullRom(p0, p1, p2, p3, t) {
    var t2 = t * t;
    var t3 = t2 * t;
    return {
      x:
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y:
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    };
  }

  function sampleCatmullRom(points, samplesPerSegment) {
    var n = points.length;
    var out = [];
    for (var i = 0; i < n - 1; i++) {
      var p0 = points[Math.max(0, i - 1)];
      var p1 = points[i];
      var p2 = points[i + 1];
      var p3 = points[Math.min(n - 1, i + 2)];
      for (var s = 0; s < samplesPerSegment; s++) {
        var t = s / samplesPerSegment;
        out.push(catmullRom(p0, p1, p2, p3, t));
      }
    }
    out.push({ x: points[n - 1].x, y: points[n - 1].y });
    return out;
  }

  function buildArcLengthTable(samples) {
    var sAt = new Array(samples.length);
    sAt[0] = 0;
    for (var i = 1; i < samples.length; i++) {
      var ds = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
      sAt[i] = sAt[i - 1] + ds;
    }
    return sAt;
  }

  function locateSegment(sAt, s) {
    var lo = 0;
    var hi = sAt.length - 1;
    if (s <= sAt[0]) return 0;
    if (s >= sAt[hi]) return Math.max(0, hi - 1);
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (sAt[mid] <= s) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  function makePathFromSamples(samples) {
    var sAt = buildArcLengthTable(samples);
    var length = sAt[sAt.length - 1];
    if (length < EPS) {
      throw new Error('path length must be positive');
    }

    function point(s) {
      s = clampS(s, length);
      var i = locateSegment(sAt, s);
      var s0 = sAt[i];
      var s1 = sAt[i + 1];
      var span = s1 - s0;
      var t = span < EPS ? 0 : (s - s0) / span;
      var a = samples[i];
      var b = samples[i + 1];
      return {
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      };
    }

    function tangent(s) {
      s = clampS(s, length);
      var i = locateSegment(sAt, s);
      // Prefer a forward-looking segment; fall back when at the end.
      while (i < samples.length - 2 && sAt[i + 1] - sAt[i] < EPS) i++;
      if (i >= samples.length - 1) i = samples.length - 2;
      var a = samples[i];
      var b = samples[Math.min(i + 1, samples.length - 1)];
      var u = unit(b.x - a.x, b.y - a.y);
      // If this segment collapsed, search neighbors.
      if (Math.hypot(b.x - a.x, b.y - a.y) < EPS) {
        for (var j = i; j < samples.length - 1; j++) {
          var dx = samples[j + 1].x - samples[j].x;
          var dy = samples[j + 1].y - samples[j].y;
          if (Math.hypot(dx, dy) > EPS) return unit(dx, dy);
        }
        for (var k = i; k > 0; k--) {
          var dx2 = samples[k].x - samples[k - 1].x;
          var dy2 = samples[k].y - samples[k - 1].y;
          if (Math.hypot(dx2, dy2) > EPS) return unit(dx2, dy2);
        }
      }
      return u;
    }

    function normal(s) {
      var t = tangent(s);
      return leftNormal(t.x, t.y);
    }

    function offset(s, d) {
      assertFiniteNumber('d', d);
      var p = point(s);
      var n = normal(s);
      return { x: p.x + n.x * d, y: p.y + n.y * d };
    }

    function incline(s) {
      var t = tangent(s);
      // y-up: incline is sin(angle) = ty for a unit tangent.
      return t.y;
    }

    return {
      length: length,
      point: point,
      tangent: tangent,
      normal: normal,
      offset: offset,
      incline: incline,
      // finishS is arc length of the path
      get finishS() {
        return length;
      },
    };
  }

  function createPolylinePath(points) {
    var cleaned = validatePoints(points);
    return makePathFromSamples(cleaned);
  }

  function createSplinePath(points, opts) {
    var cleaned = validatePoints(points);
    var samplesPerSegment = DEFAULT_SPLINE_SAMPLES_PER_SEGMENT;
    if (opts && opts.samplesPerSegment != null) {
      assertFiniteNumber('samplesPerSegment', opts.samplesPerSegment);
      if (!Number.isInteger(opts.samplesPerSegment) || opts.samplesPerSegment < 1) {
        throw new Error('samplesPerSegment must be an integer >= 1');
      }
      samplesPerSegment = opts.samplesPerSegment;
    }
    var samples = sampleCatmullRom(cleaned, samplesPerSegment);
    // Deduplicate any numerically collapsed consecutive samples without dropping endpoints.
    var dense = [samples[0]];
    for (var i = 1; i < samples.length; i++) {
      var prev = dense[dense.length - 1];
      if (Math.hypot(samples[i].x - prev.x, samples[i].y - prev.y) > EPS) {
        dense.push(samples[i]);
      }
    }
    if (dense.length < 2) {
      // Degenerate spline collapsed; fall back to the control polyline.
      return makePathFromSamples(cleaned);
    }
    return makePathFromSamples(dense);
  }

  /**
   * Build a polyline path from an elevation(x) terrain for single-valued levels.
   * Samples x in [0, finishX] at the given step (default 1) and uses elevation(x) as y.
   * For monotonic-x terrain, path length is >= finishX (equality only on a flat track).
   */
  function pathFromElevation(terrain, finishX, step) {
    if (!terrain || typeof terrain.elevation !== 'function') {
      throw new TypeError('terrain must provide elevation(x)');
    }
    assertFiniteNumber('finishX', finishX);
    if (finishX <= 0) throw new Error('finishX must be positive');
    var dx = step == null ? 1 : step;
    assertFiniteNumber('step', dx);
    if (dx <= 0) throw new Error('step must be positive');

    var points = [];
    var nSteps = Math.floor(finishX / dx);
    for (var i = 0; i <= nSteps; i++) {
      var x = i * dx;
      if (x > finishX) break;
      var y = terrain.elevation(x);
      assertFiniteNumber('elevation(' + x + ')', y);
      points.push({ x: x, y: y });
    }
    var yEnd = terrain.elevation(finishX);
    assertFiniteNumber('elevation(finishX)', yEnd);
    var last = points[points.length - 1];
    if (!last || Math.hypot(finishX - last.x, yEnd - last.y) > EPS) {
      points.push({ x: finishX, y: yEnd });
    }
    return createPolylinePath(points);
  }

  return {
    createPolylinePath: createPolylinePath,
    createSplinePath: createSplinePath,
    pathFromElevation: pathFromElevation,
  };
});
