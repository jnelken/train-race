/**
 * Pure arc-length track motion helpers.
 * Browser: attaches TrackMotion to window. Node: module.exports.
 * No DOM access, no game.js dependency.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (typeof root === 'object' && root !== null) {
    // Browser / non-CJS: attach to the global. Skip on Node so require() does not also set globalThis.TrackMotion.
    root.TrackMotion = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Defaults mirror game.js SLOPE_SPEED_* constants (injected so this module never imports game.js).
  var DEFAULT_SLOPE_SPEED_MIN = 0.4;
  var DEFAULT_SLOPE_SPEED_MAX = 2.2;
  var DEFAULT_SLOPE_SPEED_INERTIA = 0.01;
  var DEFAULT_SLOPE_SPEED_GAIN = 1.2;
  var DEFAULT_PHYSICS_INERTIA = 1;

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
    if (typeof path.offset !== 'function' || typeof path.incline !== 'function') {
      throw new TypeError('path must provide offset(s,d) and incline(s)');
    }
  }

  /**
   * Sampleable geometry end. Race finish is path.finishS and may be earlier when a
   * lead-out extends path.length past the checkered line.
   */
  function pathLength(path) {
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
   * Advance arc-length position by speed * dt, clamped to [0, path.length].
   * `finished` means the race line (finishS) was reached or passed — motion may
   * continue into a lead-out toward the finish station.
   * @returns {{ s: number, finished: boolean }}
   */
  function advanceS(s, speed, dt, path) {
    assertFiniteNumber('s', s);
    assertFiniteNumber('speed', speed);
    assertFiniteNumber('dt', dt);
    assertPath(path);
    var finish = path.finishS;
    var end = pathLength(path);
    if (end < finish) end = finish;
    var next = s + speed * dt;
    if (next < 0) next = 0;
    if (next > end) next = end;
    return { s: next, finished: next >= finish };
  }

  /**
   * Inertia-smoothed slope speed multiplier.
   * Mirrors game.js slopeSpeedMult with incline (sin of path angle) in place of dy/dx slope.
   *
   * @param {number} prevMult previous multiplier (typically body.slopeMult, default 1)
   * @param {number} incline path.incline(s) — sin of the tangent angle
   * @param {object} [params]
   * @param {number} [params.min=0.4]
   * @param {number} [params.max=2.2]
   * @param {number} [params.gain=1.2]
   * @param {number} [params.inertia=0.01] fraction of the gap closed per call (per frame in game.js)
   * @param {number} [params.physicsInertia=1] level physics.inertia scale
   * @returns {number}
   */
  function slopeSpeedMult(prevMult, incline, params) {
    assertFiniteNumber('prevMult', prevMult);
    assertFiniteNumber('incline', incline);
    var p = params || {};
    var min = p.min == null ? DEFAULT_SLOPE_SPEED_MIN : p.min;
    var max = p.max == null ? DEFAULT_SLOPE_SPEED_MAX : p.max;
    var gain = p.gain == null ? DEFAULT_SLOPE_SPEED_GAIN : p.gain;
    var inertia = p.inertia == null ? DEFAULT_SLOPE_SPEED_INERTIA : p.inertia;
    var physicsInertia = p.physicsInertia == null ? DEFAULT_PHYSICS_INERTIA : p.physicsInertia;
    assertFiniteNumber('min', min);
    assertFiniteNumber('max', max);
    assertFiniteNumber('gain', gain);
    assertFiniteNumber('inertia', inertia);
    assertFiniteNumber('physicsInertia', physicsInertia);
    if (min > max) {
      throw new Error('min must be <= max');
    }
    var target = clamp(1 - gain * incline, min, max);
    return prevMult + (target - prevMult) * inertia * physicsInertia;
  }

  /**
   * Cart (or other trailing body) arc-length position a fixed arc distance behind s.
   * Path analogue of game.js trailAlongTrack; clamped to [0, path.length].
   */
  function trailS(s, dist, path) {
    assertFiniteNumber('s', s);
    assertFiniteNumber('dist', dist);
    assertPath(path);
    if (dist < 0) {
      throw new Error('dist must be >= 0');
    }
    var end = pathLength(path);
    if (end < path.finishS) end = path.finishS;
    var behind = s - dist;
    if (behind < 0) return 0;
    if (behind > end) return end;
    return behind;
  }

  /**
   * World pose for a body on the path at arc length s, with lane offset along the path normal.
   * angle = atan2(ty, tx) covers the full circle (including upside-down).
   * @returns {{ x: number, y: number, angle: number }}
   */
  function bodyPose(path, s, laneOffset) {
    assertPath(path);
    assertFiniteNumber('s', s);
    assertFiniteNumber('laneOffset', laneOffset);
    var p = path.offset(s, laneOffset);
    var t = path.tangent(s);
    return { x: p.x, y: p.y, angle: Math.atan2(t.y, t.x) };
  }

  /**
   * Pose for a station segment [s0, s1]: same position as bodyPose, but angle forced to 0
   * (flattened / upright) while s is inside the segment (inclusive). Outside, delegates to bodyPose.
   * @returns {{ x: number, y: number, angle: number }}
   */
  function stationPose(path, s, laneOffset, s0, s1) {
    assertPath(path);
    assertFiniteNumber('s', s);
    assertFiniteNumber('laneOffset', laneOffset);
    assertFiniteNumber('s0', s0);
    assertFiniteNumber('s1', s1);
    var lo = Math.min(s0, s1);
    var hi = Math.max(s0, s1);
    if (s >= lo && s <= hi) {
      var p = path.offset(s, laneOffset);
      return { x: p.x, y: p.y, angle: 0 };
    }
    return bodyPose(path, s, laneOffset);
  }

  return {
    advanceS: advanceS,
    slopeSpeedMult: slopeSpeedMult,
    trailS: trailS,
    bodyPose: bodyPose,
    stationPose: stationPose,
    // Exported for tests / callers that want the mirrored defaults without importing game.js.
    DEFAULTS: {
      SLOPE_SPEED_MIN: DEFAULT_SLOPE_SPEED_MIN,
      SLOPE_SPEED_MAX: DEFAULT_SLOPE_SPEED_MAX,
      SLOPE_SPEED_INERTIA: DEFAULT_SLOPE_SPEED_INERTIA,
      SLOPE_SPEED_GAIN: DEFAULT_SLOPE_SPEED_GAIN,
      PHYSICS_INERTIA: DEFAULT_PHYSICS_INERTIA,
    },
  };
});
