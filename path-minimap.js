/**
 * Pure path-aware minimap geometry for TrainGame.
 * Browser: attaches PathMinimap to window. Node: module.exports.
 * No DOM / canvas access — callers stroke the returned map-space polylines.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else if (typeof root === 'object' && root !== null) {
    // Browser / non-CJS: attach to the global. Skip on Node so require() does not also set globalThis.PathMinimap.
    root.PathMinimap = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_SAMPLES = 96;
  var DEFAULT_PAD = 4;
  var MIN_SPAN = 1e-6;

  function assertFiniteNumber(name, value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError(name + ' must be a finite number');
    }
  }

  function assertPath(path) {
    if (!path || typeof path !== 'object') {
      throw new TypeError('path must be a TrackPath-like object');
    }
    if (typeof path.point !== 'function') {
      throw new TypeError('path must provide point(s)');
    }
    var finishS = path.finishS;
    if (typeof finishS !== 'number' || !Number.isFinite(finishS) || finishS <= 0) {
      throw new TypeError('path.finishS must be a positive finite number');
    }
  }

  function assertRect(rect) {
    if (!rect || typeof rect !== 'object') {
      throw new TypeError('rect must be an object with x,y,w,h');
    }
    assertFiniteNumber('rect.x', rect.x);
    assertFiniteNumber('rect.y', rect.y);
    assertFiniteNumber('rect.w', rect.w);
    assertFiniteNumber('rect.h', rect.h);
    if (rect.w <= 0 || rect.h <= 0) {
      throw new Error('rect.w and rect.h must be positive');
    }
  }

  /**
   * Sample world-space points along the path at equal arc-length steps.
   * Always includes s = 0 and s = finishS.
   */
  function sampleWorldPoints(path, sampleCount) {
    assertPath(path);
    var n = sampleCount == null ? DEFAULT_SAMPLES : sampleCount;
    assertFiniteNumber('sampleCount', n);
    if (!Number.isInteger(n) || n < 2) {
      throw new Error('sampleCount must be an integer >= 2');
    }
    var finishS = path.finishS;
    var out = [];
    for (var i = 0; i < n; i++) {
      var s = (finishS * i) / (n - 1);
      var p = path.point(s);
      assertFiniteNumber('point.x', p.x);
      assertFiniteNumber('point.y', p.y);
      out.push({ x: p.x, y: p.y, s: s });
    }
    return out;
  }

  /** Axis-aligned world bounds of a point list. */
  function boundsOfPoints(points) {
    if (!Array.isArray(points) || points.length === 0) {
      throw new Error('points must be a non-empty array');
    }
    var minX = Infinity;
    var maxX = -Infinity;
    var minY = Infinity;
    var maxY = -Infinity;
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      assertFiniteNumber('points[' + i + '].x', p.x);
      assertFiniteNumber('points[' + i + '].y', p.y);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    var width = Math.max(maxX - minX, MIN_SPAN);
    var height = Math.max(maxY - minY, MIN_SPAN);
    return { minX: minX, maxX: maxX, minY: minY, maxY: maxY, width: width, height: height };
  }

  /**
   * Uniform scale + centered fit of world bounds into a map rect.
   * Canvas y grows down; path y is up — the transform flips y.
   */
  function makeFitTransform(bounds, rect, pad) {
    if (!bounds || typeof bounds !== 'object') {
      throw new TypeError('bounds required');
    }
    assertRect(rect);
    var padding = pad == null ? DEFAULT_PAD : pad;
    assertFiniteNumber('pad', padding);
    if (padding < 0) throw new Error('pad must be >= 0');
    if (padding * 2 >= rect.w || padding * 2 >= rect.h) {
      throw new Error('pad leaves no drawable area inside rect');
    }

    var innerW = rect.w - padding * 2;
    var innerH = rect.h - padding * 2;
    var bw = Math.max(bounds.width, MIN_SPAN);
    var bh = Math.max(bounds.height, MIN_SPAN);
    var scale = Math.min(innerW / bw, innerH / bh);
    var usedW = bw * scale;
    var usedH = bh * scale;
    var ox = rect.x + padding + (innerW - usedW) / 2;
    var oy = rect.y + padding + (innerH - usedH) / 2;

    return {
      scale: scale,
      ox: ox,
      oy: oy,
      usedW: usedW,
      usedH: usedH,
      minX: bounds.minX,
      minY: bounds.minY,
      maxY: bounds.maxY,
      flipY: true,
    };
  }

  /** Map a world (x, y) into minimap pixel space. */
  function worldToMap(transform, x, y) {
    if (!transform || typeof transform !== 'object') {
      throw new TypeError('transform required');
    }
    assertFiniteNumber('x', x);
    assertFiniteNumber('y', y);
    assertFiniteNumber('transform.scale', transform.scale);
    assertFiniteNumber('transform.ox', transform.ox);
    assertFiniteNumber('transform.oy', transform.oy);
    assertFiniteNumber('transform.minX', transform.minX);
    var mx = transform.ox + (x - transform.minX) * transform.scale;
    var my;
    if (transform.flipY) {
      assertFiniteNumber('transform.maxY', transform.maxY);
      my = transform.oy + (transform.maxY - y) * transform.scale;
    } else {
      assertFiniteNumber('transform.minY', transform.minY);
      my = transform.oy + (y - transform.minY) * transform.scale;
    }
    return { x: mx, y: my };
  }

  /**
   * Layout a path into a minimap rectangle.
   * Markers are placed by arc length s (works when worldX repeats or decreases).
   *
   * @returns {{
   *   course: Array<{x:number,y:number,s:number}>,
   *   start: {x:number,y:number},
   *   finish: {x:number,y:number},
   *   markerAt: function(number): {x:number,y:number},
   *   bounds: object,
   *   transform: object,
   *   finishS: number
   * }}
   */
  function layout(path, rect, opts) {
    assertPath(path);
    assertRect(rect);
    opts = opts || {};
    var samples = sampleWorldPoints(path, opts.sampleCount);
    var bounds = boundsOfPoints(samples);
    var transform = makeFitTransform(bounds, rect, opts.pad);
    var course = [];
    for (var i = 0; i < samples.length; i++) {
      var sp = samples[i];
      var mp = worldToMap(transform, sp.x, sp.y);
      course.push({ x: mp.x, y: mp.y, s: sp.s });
    }
    var finishS = path.finishS;

    function markerAt(s) {
      assertFiniteNumber('s', s);
      var clamped = s;
      if (clamped < 0) clamped = 0;
      if (clamped > finishS) clamped = finishS;
      var wp = path.point(clamped);
      return worldToMap(transform, wp.x, wp.y);
    }

    return {
      course: course,
      start: course[0],
      finish: course[course.length - 1],
      markerAt: markerAt,
      bounds: bounds,
      transform: transform,
      finishS: finishS,
    };
  }

  function tickSegment(a, b, halfLen) {
    var len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    var dx = (b.x - a.x) / len;
    var dy = (b.y - a.y) / len;
    var px = -dy * halfLen;
    var py = dx * halfLen;
    return { x0: a.x - px, y0: a.y - py, x1: a.x + px, y1: a.y + py };
  }

  /**
   * Canvas-free HUD plan for a path-mode minimap.
   * Owns marker inclusion (hideOpponent) and tick geometry so TrainGame only strokes.
   *
   * @param {object} path TrackPath-like
   * @param {{x:number,y:number,w:number,h:number}} rect panel content rect
   * @param {{
   *   playerS:number,
   *   rivalS:number,
   *   hideOpponent?:boolean,
   *   lightHud?:boolean,
   *   playerColor?:string,
   *   rivalColor?:string
   * }} state
   * @param {object} [opts] layout options (sampleCount, pad)
   */
  function planHud(path, rect, state, opts) {
    assertRect(rect);
    if (!state || typeof state !== 'object') {
      throw new TypeError('state must be an object');
    }
    assertFiniteNumber('playerS', state.playerS);
    assertFiniteNumber('rivalS', state.rivalS);
    var laid = layout(path, rect, opts);
    var course = laid.course;
    var ticks = [];
    if (course.length >= 2) {
      ticks.push(tickSegment(course[0], course[1], 5));
      ticks.push(tickSegment(course[course.length - 1], course[course.length - 2], 5));
    }
    var markers = [];
    if (!state.hideOpponent) {
      var rival = laid.markerAt(state.rivalS);
      markers.push({
        x: rival.x,
        y: rival.y,
        role: 'rival',
        color: state.rivalColor || '#3498db',
      });
    }
    var player = laid.markerAt(state.playerS);
    markers.push({
      x: player.x,
      y: player.y,
      role: 'player',
      color: state.playerColor || '#e74c3c',
    });
    return {
      panel: {
        x: rect.x - 6,
        y: rect.y - 4,
        w: rect.w + 12,
        h: rect.h + 10,
        fill: state.lightHud ? 'rgba(20,16,28,0.72)' : 'rgba(0,0,0,0.45)',
      },
      course: course,
      ticks: ticks,
      markers: markers,
      layout: laid,
      finishS: laid.finishS,
    };
  }

  return {
    sampleWorldPoints: sampleWorldPoints,
    boundsOfPoints: boundsOfPoints,
    makeFitTransform: makeFitTransform,
    worldToMap: worldToMap,
    layout: layout,
    planHud: planHud,
    DEFAULT_SAMPLES: DEFAULT_SAMPLES,
    DEFAULT_PAD: DEFAULT_PAD,
  };
});
