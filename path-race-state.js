/**
 * Pure path-mode race-state helpers for TrainGame.
 * Browser: attaches PathRaceState to window. Node: module.exports.
 * No DOM access; consumes TrackMotion / TrackPath-like objects injected by callers.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (typeof root === 'object' && root !== null) {
    // Browser / non-CJS: attach to the global. Skip on Node so require() does not also set globalThis.PathRaceState.
    root.PathRaceState = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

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
    if (typeof path.incline !== 'function') {
      throw new TypeError('path must provide incline(s)');
    }
  }

  function assertTM(TM) {
    if (!TM || typeof TM.advanceS !== 'function' || typeof TM.slopeSpeedMult !== 'function') {
      throw new TypeError('TrackMotion API required');
    }
    if (typeof TM.trailS !== 'function' || typeof TM.bodyPose !== 'function') {
      throw new TypeError('TrackMotion API required');
    }
  }

  /** True when a level definition opts into a 2D path via path(finishX). */
  function isPathDef(def) {
    return !!(def && typeof def.path === 'function');
  }

  /**
   * Build the race path from an opted-in level def.
   * @returns {object|null} TrackPath-like, or null when the def has no path().
   */
  function buildPath(def, finishX) {
    assertFiniteNumber('finishX', finishX);
    if (!isPathDef(def)) return null;
    var path = def.path(finishX);
    assertPath(path);
    if (typeof path.point !== 'function' || typeof path.tangent !== 'function') {
      throw new TypeError('path must provide point(s) and tangent(s)');
    }
    if (typeof path.offset !== 'function') {
      throw new TypeError('path must provide offset(s,d)');
    }
    return path;
  }

  /**
   * Front/back lane offsets along the path normal.
   * Positive = left of forward tangent (+y on flat +x). Player (front) uses +half.
   */
  function laneOffsets(halfSeparation) {
    assertFiniteNumber('halfSeparation', halfSeparation);
    return { player: halfSeparation, rival: -halfSeparation };
  }

  /**
   * Inertia-smoothed slope multiplier from path incline (sin of tangent angle).
   * Mutates body.slopeMult; returns the new value.
   */
  function applyPathSlopeMult(body, path, params, TM) {
    assertPath(path);
    assertTM(TM);
    if (!body || typeof body !== 'object') {
      throw new TypeError('body must be an object');
    }
    var incline = path.incline(body.s == null ? 0 : body.s);
    var prev = body.slopeMult == null ? 1 : body.slopeMult;
    body.slopeMult = TM.slopeSpeedMult(prev, incline, params || {});
    return body.slopeMult;
  }

  /**
   * Pose for current TrainGame draw: lane-parallel world x/angle from the offset
   * rail, but elev from the centerline so TRACK_FRONT/TRACK_BACK lane placement is
   * not double-counted with the path normal offset (rails rendering is a later slice).
   */
  function poseForCurrentDraw(path, s, laneOffset, TM) {
    var lane = TM.bodyPose(path, s, laneOffset);
    var center = TM.bodyPose(path, s, 0);
    return { x: lane.x, y: center.y, angle: lane.angle, laneY: lane.y, centerY: center.y };
  }

  /**
   * Advance one body by arc length for a single game frame (dt = 1, matching worldX += vx*mult).
   * Writes s, worldX, elev, angle; clears airborne/vy. Returns advanceS result.
   */
  function advanceBodyOnPath(body, speed, path, laneOffset, TM) {
    assertTM(TM);
    assertPath(path);
    assertFiniteNumber('speed', speed);
    assertFiniteNumber('laneOffset', laneOffset);
    if (!body || typeof body !== 'object') {
      throw new TypeError('body must be an object');
    }
    var s0 = body.s == null ? 0 : body.s;
    assertFiniteNumber('body.s', s0);
    var stepped = TM.advanceS(s0, speed, 1, path);
    body.s = stepped.s;
    var pose = poseForCurrentDraw(path, body.s, laneOffset, TM);
    body.worldX = pose.x;
    body.elev = pose.y;
    body.angle = pose.angle;
    body.airborne = false;
    body.vy = 0;
    return stepped;
  }

  /**
   * Space trailing carts by cartGap arc length behind the locomotive (and each other).
   * Mutates each cart's s, centerX, elev, angle, airborne, vy.
   */
  function spaceCartsOnPath(train, path, laneOffset, cartGap, TM) {
    assertTM(TM);
    assertPath(path);
    assertFiniteNumber('laneOffset', laneOffset);
    assertFiniteNumber('cartGap', cartGap);
    if (!train || typeof train !== 'object' || !Array.isArray(train.carts)) {
      throw new TypeError('train.carts must be an array');
    }
    var prevS = train.s == null ? 0 : train.s;
    assertFiniteNumber('train.s', prevS);
    for (var i = 0; i < train.carts.length; i++) {
      var cart = train.carts[i];
      cart.s = TM.trailS(prevS, cartGap, path);
      var pose = poseForCurrentDraw(path, cart.s, laneOffset, TM);
      cart.centerX = pose.x;
      cart.elev = pose.y;
      cart.angle = pose.angle;
      cart.airborne = false;
      cart.vy = 0;
      prevS = cart.s;
    }
  }

  function crossedFinish(body, path) {
    assertPath(path);
    if (!body || typeof body !== 'object') {
      throw new TypeError('body must be an object');
    }
    var s = body.s == null ? 0 : body.s;
    assertFiniteNumber('body.s', s);
    return s >= path.finishS;
  }

  /**
   * First-to-finish result once `who` has crossed. otherBody compared by arc length.
   * @returns {'win'|'lose'|'tie'} from the player's perspective when who is 'player' or 'opponent'.
   */
  function resultForFinisher(who, otherBody, path) {
    if (who !== 'player' && who !== 'opponent') {
      throw new Error("who must be 'player' or 'opponent'");
    }
    var otherDone = crossedFinish(otherBody, path);
    if (otherDone) return 'tie';
    return who === 'player' ? 'win' : 'lose';
  }

  return {
    isPathDef: isPathDef,
    buildPath: buildPath,
    laneOffsets: laneOffsets,
    applyPathSlopeMult: applyPathSlopeMult,
    poseForCurrentDraw: poseForCurrentDraw,
    advanceBodyOnPath: advanceBodyOnPath,
    spaceCartsOnPath: spaceCartsOnPath,
    crossedFinish: crossedFinish,
    resultForFinisher: resultForFinisher,
  };
});
