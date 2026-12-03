/**
 * Pure path-aware rail / tie / ground / angle / camera helpers for TrainGame.
 * Browser: attaches PathRender to window. Node: module.exports.
 * No DOM / canvas access — callers stroke and fill the returned world-space geometry.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (typeof root === 'object' && root !== null) {
    // Browser / non-CJS: attach to the global. Skip on Node so require() does not also set globalThis.PathRender.
    root.PathRender = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_SAMPLE_STEP = 8;
  var DEFAULT_TIE_SPACING = 24;
  var DEFAULT_GROUND_DEPTH = 220;
  var DEFAULT_WINDOW_HALF = 900;
  var DEFAULT_ANGLE_LERP = 0.18;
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
    if (typeof path.finishS !== 'number' || !Number.isFinite(path.finishS) || path.finishS <= 0) {
      throw new TypeError('path.finishS must be a positive finite number');
    }
    if (typeof path.point !== 'function' || typeof path.tangent !== 'function') {
      throw new TypeError('path must provide point(s) and tangent(s)');
    }
    if (typeof path.offset !== 'function' || typeof path.normal !== 'function') {
      throw new TypeError('path must provide offset(s,d) and normal(s)');
    }
  }

  /**
   * Sampleable geometry end. Race finish is path.finishS; lead-out may extend length.
   */
  function pathExtent(path) {
    if (typeof path.length === 'number' && Number.isFinite(path.length) && path.length >= path.finishS) {
      return path.length;
    }
    return path.finishS;
  }

  function clampS(s, extent) {
    if (s < 0) return 0;
    if (s > extent) return extent;
    return s;
  }

  /**
   * Visible arc-length window centered on centerS.
   * @returns {{ s0: number, s1: number, finishS: number }}
   */
  function visibleWindow(path, centerS, halfLength) {
    assertPath(path);
    assertFiniteNumber('centerS', centerS);
    var half = halfLength == null ? DEFAULT_WINDOW_HALF : halfLength;
    assertFiniteNumber('halfLength', half);
    if (half < 0) throw new Error('halfLength must be >= 0');
    var extent = pathExtent(path);
    var mid = clampS(centerS, extent);
    var s0 = clampS(mid - half, extent);
    var s1 = clampS(mid + half, extent);
    if (s1 < s0) {
      var tmp = s0;
      s0 = s1;
      s1 = tmp;
    }
    return { s0: s0, s1: s1, finishS: path.finishS };
  }

  /**
   * Union of visible windows around one or more arc-length centers (player + rival).
   * Keeps rails under a far-ahead rival on loops/back-tracks without sampling the whole path.
   * @param {object} path
   * @param {number[]} centers
   * @param {number} [halfLength]
   */
  function visibleSpan(path, centers, halfLength) {
    assertPath(path);
    if (!Array.isArray(centers) || centers.length === 0) {
      throw new TypeError('centers must be a non-empty array of arc lengths');
    }
    var s0 = Infinity;
    var s1 = -Infinity;
    for (var i = 0; i < centers.length; i++) {
      assertFiniteNumber('centers[' + i + ']', centers[i]);
      var w = visibleWindow(path, centers[i], halfLength);
      if (w.s0 < s0) s0 = w.s0;
      if (w.s1 > s1) s1 = w.s1;
    }
    return { s0: s0, s1: s1, finishS: path.finishS };
  }

  /**
   * Sample an offset rail polyline over [s0, s1] at equal arc-length steps.
   * Always includes both endpoints.
   * @returns {Array<{x:number,y:number,s:number}>}
   */
  function railPolyline(path, laneOffset, s0, s1, sampleStep) {
    assertPath(path);
    assertFiniteNumber('laneOffset', laneOffset);
    assertFiniteNumber('s0', s0);
    assertFiniteNumber('s1', s1);
    var step = sampleStep == null ? DEFAULT_SAMPLE_STEP : sampleStep;
    assertFiniteNumber('sampleStep', step);
    if (step <= 0) throw new Error('sampleStep must be positive');

    var extent = pathExtent(path);
    var a = clampS(Math.min(s0, s1), extent);
    var b = clampS(Math.max(s0, s1), extent);
    var out = [];
    var s = a;
    while (s < b) {
      var p = path.offset(s, laneOffset);
      assertFiniteNumber('offset.x', p.x);
      assertFiniteNumber('offset.y', p.y);
      out.push({ x: p.x, y: p.y, s: s });
      s += step;
    }
    var end = path.offset(b, laneOffset);
    assertFiniteNumber('offset.x', end.x);
    assertFiniteNumber('offset.y', end.y);
    if (
      out.length === 0 ||
      Math.hypot(end.x - out[out.length - 1].x, end.y - out[out.length - 1].y) > EPS ||
      Math.abs(b - out[out.length - 1].s) > EPS
    ) {
      out.push({ x: end.x, y: end.y, s: b });
    }
    return out;
  }

  /**
   * Two parallel rail strokes offset a small distance along the path normal from the lane centerline.
   * Positive normal offsets sit on the left of travel (world +y on flat +x), matching "above the
   * ties" under the y-up convention (legacy mountain draw used negative *screen* y deltas).
   * @returns {Array<Array<{x:number,y:number,s:number}>>}
   */
  function railPolylines(path, laneOffset, s0, s1, opts) {
    opts = opts || {};
    var railOffsets = opts.railOffsets || [2, 6];
    if (!Array.isArray(railOffsets) || railOffsets.length === 0) {
      throw new TypeError('railOffsets must be a non-empty array');
    }
    var step = opts.sampleStep;
    var lines = [];
    for (var i = 0; i < railOffsets.length; i++) {
      assertFiniteNumber('railOffsets[' + i + ']', railOffsets[i]);
      lines.push(railPolyline(path, laneOffset + railOffsets[i], s0, s1, step));
    }
    return lines;
  }

  /**
   * Tie poses at fixed arc-length spacing on the lane centerline.
   * angle is the full-circle tangent atan2 (y-up), same convention as bodyAngle.
   * @returns {Array<{x:number,y:number,angle:number,s:number}>}
   */
  function tiePoses(path, laneOffset, s0, s1, spacing) {
    assertPath(path);
    assertFiniteNumber('laneOffset', laneOffset);
    assertFiniteNumber('s0', s0);
    assertFiniteNumber('s1', s1);
    var gap = spacing == null ? DEFAULT_TIE_SPACING : spacing;
    assertFiniteNumber('spacing', gap);
    if (gap <= 0) throw new Error('spacing must be positive');

    var extent = pathExtent(path);
    var a = clampS(Math.min(s0, s1), extent);
    var b = clampS(Math.max(s0, s1), extent);
    // World-aligned: start on a multiple of spacing so ties stay put as the window slides.
    var s = Math.ceil(a / gap) * gap;
    if (s < a) s = a;
    var out = [];
    while (s <= b + EPS) {
      var clamped = clampS(s, extent);
      var p = path.offset(clamped, laneOffset);
      var ang = bodyAngle(path, clamped);
      out.push({ x: p.x, y: p.y, angle: ang, s: clamped });
      if (clamped >= b) break;
      s += gap;
    }
    return out;
  }

  /**
   * Closed ground-fill polygon that follows the path over [s0, s1].
   * Top edge = centerline samples; bottom edge = same samples shifted by world-down depth.
   * Arc-length sampling keeps back-tracking / loops from collapsing into an x-keyed strip.
   * Prefer groundQuads for canvas fills — a single self-overlapping polygon can cancel
   * under the default nonzero fill rule on back-tracking paths.
   * @returns {Array<{x:number,y:number}>}
   */
  function groundPolygon(path, s0, s1, opts) {
    assertPath(path);
    assertFiniteNumber('s0', s0);
    assertFiniteNumber('s1', s1);
    opts = opts || {};
    var depth = opts.depth == null ? DEFAULT_GROUND_DEPTH : opts.depth;
    assertFiniteNumber('depth', depth);
    if (depth <= 0) throw new Error('depth must be positive');
    var top = railPolyline(path, 0, s0, s1, opts.sampleStep);
    if (top.length < 2) {
      throw new Error('groundPolygon requires a window with at least two samples');
    }
    var poly = [];
    for (var i = 0; i < top.length; i++) {
      poly.push({ x: top[i].x, y: top[i].y });
    }
    for (var j = top.length - 1; j >= 0; j--) {
      poly.push({ x: top[j].x, y: top[j].y - depth });
    }
    return poly;
  }

  /**
   * Ground as consecutive quads along arc length (no self-overlapping fill).
   * Each quad is [top_i, top_{i+1}, bot_{i+1}, bot_i] with bot = top - depth in world y.
   * @returns {Array<Array<{x:number,y:number}>>}
   */
  function groundQuads(path, s0, s1, opts) {
    assertPath(path);
    assertFiniteNumber('s0', s0);
    assertFiniteNumber('s1', s1);
    opts = opts || {};
    var depth = opts.depth == null ? DEFAULT_GROUND_DEPTH : opts.depth;
    assertFiniteNumber('depth', depth);
    if (depth <= 0) throw new Error('depth must be positive');
    var top = railPolyline(path, 0, s0, s1, opts.sampleStep);
    if (top.length < 2) {
      throw new Error('groundQuads requires a window with at least two samples');
    }
    var quads = [];
    for (var i = 0; i < top.length - 1; i++) {
      quads.push([
        { x: top[i].x, y: top[i].y },
        { x: top[i + 1].x, y: top[i + 1].y },
        { x: top[i + 1].x, y: top[i + 1].y - depth },
        { x: top[i].x, y: top[i].y - depth },
      ]);
    }
    return quads;
  }

  /**
   * Full-circle body angle from the path tangent: atan2(ty, tx).
   * Upside-down included (near ±π); no clamp to ±90°.
   */
  function bodyAngle(path, s) {
    assertPath(path);
    assertFiniteNumber('s', s);
    var t = path.tangent(clampS(s, pathExtent(path)));
    assertFiniteNumber('tangent.x', t.x);
    assertFiniteNumber('tangent.y', t.y);
    return Math.atan2(t.y, t.x);
  }

  /**
   * Shortest-arc smoothing from prev toward target.
   * amount in [0,1] is the fraction of the shortest delta closed (1 = snap).
   */
  function smoothAngle(prev, target, amount) {
    assertFiniteNumber('prev', prev);
    assertFiniteNumber('target', target);
    var t = amount == null ? DEFAULT_ANGLE_LERP : amount;
    assertFiniteNumber('amount', t);
    if (t <= 0) return prev;
    var d = target - prev;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    // Always apply the shortest-arc delta (even for amount >= 1) so the returned
    // angle stays continuous relative to prev across atan2's ±π branch cut.
    if (t >= 1) return prev + d;
    return prev + d * t;
  }

  /**
   * World-space camera target from the locomotive's path point.
   * Uses centerline elev (laneOffset ignored for y) so TRACK_* lane placement stays consistent
   * with PathRaceState.poseForCurrentDraw; x follows the lane-parallel rail.
   * @returns {{ x: number, y: number }}
   */
  function cameraTarget(path, s, laneOffset) {
    assertPath(path);
    assertFiniteNumber('s', s);
    var d = laneOffset == null ? 0 : laneOffset;
    assertFiniteNumber('laneOffset', d);
    var clamped = clampS(s, pathExtent(path));
    var lane = path.offset(clamped, d);
    var center = path.point(clamped);
    assertFiniteNumber('lane.x', lane.x);
    assertFiniteNumber('center.y', center.y);
    return { x: lane.x, y: center.y };
  }

  /**
   * Canvas pitch for TrainGame's ctx.rotate(body.angle): negated atan2 so a climb
   * noses up under canvas y-down, matching the elevated mountain convention, while
   * still covering the full circle (upside-down near ±π).
   */
  function canvasBodyAngle(path, s) {
    return -bodyAngle(path, s);
  }

  /**
   * Path analogue of liftSlope's dy/dx magnitude: |ty/tx| from the unit tangent.
   * Used to stiffen the vertical camera lerp on near-vertical faces (incline=sin never exceeds 1).
   */
  function pathGrade(path, s) {
    assertPath(path);
    assertFiniteNumber('s', s);
    var t = path.tangent(clampS(s, pathExtent(path)));
    assertFiniteNumber('tangent.x', t.x);
    assertFiniteNumber('tangent.y', t.y);
    var ax = Math.abs(t.x);
    if (ax < 1e-6) return Math.abs(t.y) / 1e-6;
    return Math.abs(t.y) / ax;
  }

  return {
    visibleWindow: visibleWindow,
    visibleSpan: visibleSpan,
    railPolyline: railPolyline,
    railPolylines: railPolylines,
    tiePoses: tiePoses,
    groundPolygon: groundPolygon,
    groundQuads: groundQuads,
    bodyAngle: bodyAngle,
    canvasBodyAngle: canvasBodyAngle,
    smoothAngle: smoothAngle,
    cameraTarget: cameraTarget,
    pathGrade: pathGrade,
    pathExtent: pathExtent,
    DEFAULT_SAMPLE_STEP: DEFAULT_SAMPLE_STEP,
    DEFAULT_TIE_SPACING: DEFAULT_TIE_SPACING,
    DEFAULT_GROUND_DEPTH: DEFAULT_GROUND_DEPTH,
    DEFAULT_WINDOW_HALF: DEFAULT_WINDOW_HALF,
    DEFAULT_ANGLE_LERP: DEFAULT_ANGLE_LERP,
  };
});
