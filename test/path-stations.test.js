'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createPolylinePath } = require('../track-path.js');
const TrackMotion = require('../track-motion.js');
const PST = require('../path-stations.js');
const PRS = require('../path-race-state.js');

const { advanceS, trailS, stationPose } = TrackMotion;

function approxEqual(a, b, tol = 1e-6) {
  assert.ok(Math.abs(a - b) <= tol, `expected ${a} ≈ ${b} (tol ${tol})`);
}

function readGameConst(name) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*(-?[0-9]+(?:\\.[0-9]+)?)\\s*;');
  const m = src.match(re);
  assert.ok(m, `game.js must declare numeric const ${name}`);
  return Number(m[1]);
}

function makeLoopPath() {
  const R = 50;
  const cx = 100;
  const cy = 50;
  const N = 128;
  const pts = [];
  for (let i = 0; i <= N; i++) {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / N;
    pts.push({ x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) });
  }
  return createPolylinePath([
    { x: 0, y: 0 },
    { x: cx, y: 0 },
    ...pts,
    { x: cx + 2 * R + 40, y: 0 },
  ]);
}

function makeBackTrackPath() {
  return createPolylinePath([
    { x: 0, y: 0 },
    { x: 80, y: 0 },
    { x: 80, y: 40 },
    { x: 20, y: 40 },
    { x: 20, y: 80 },
    { x: 120, y: 80 },
  ]);
}

describe('PathStations DEFAULTS drift guard', () => {
  it('mirrors station literals from game.js', () => {
    approxEqual(PST.DEFAULTS.STATION_BEHIND, readGameConst('STATION_BEHIND'));
    approxEqual(PST.DEFAULTS.STATION_AHEAD, readGameConst('STATION_AHEAD'));
    approxEqual(PST.DEFAULTS.FINISH_STOP_DIST, readGameConst('FINISH_STOP_DIST'));
  });
});

describe('withLeadOut', () => {
  it('keeps finishS and extends length along a flat spur', () => {
    const base = makeBackTrackPath();
    const finishS = base.finishS;
    const lead = 400;
    const extended = PST.withLeadOut(base, lead);
    approxEqual(extended.finishS, finishS);
    approxEqual(extended.length, finishS + lead);
    const mid = extended.point(finishS + lead / 2);
    const end = extended.point(finishS + lead);
    assert.ok(Number.isFinite(mid.x) && Number.isFinite(mid.y));
    assert.ok(Number.isFinite(end.x) && Number.isFinite(end.y));
    // After the join, the spur is flat for upright station braking.
    approxEqual(extended.incline(finishS + lead - 20), 0, 1e-3);
    approxEqual(extended.tangent(finishS + lead - 20).y, 0, 1e-3);
  });

  it('joins the lead-out without a sharp tangent kink at finishS', () => {
    const base = createPolylinePath([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 160, y: 80 }, // steep approach into finish
    ]);
    const extended = PST.withLeadOut(base, 300);
    const before = extended.tangent(extended.finishS - 1e-6);
    const after = extended.tangent(extended.finishS + 1e-6);
    const dot = before.x * after.x + before.y * after.y;
    assert.ok(dot > 0.98, `tangent continuity at finishS: dot=${dot}`);
  });

  it('is a no-op when leadOutDist is 0', () => {
    const base = makeLoopPath();
    assert.equal(PST.withLeadOut(base, 0), base);
  });
});

describe('buildStations / platformSamples', () => {
  it('places finish sign at finishS and stop past the line', () => {
    const base = makeLoopPath();
    const stopDist = 900;
    const ahead = 260;
    const extended = PST.withLeadOut(base, stopDist + ahead);
    const stations = PST.buildStations(extended, {
      finishStopDist: stopDist,
      stationBehind: 1100,
      stationAhead: ahead,
    });
    approxEqual(stations.finish.signS, extended.finishS);
    approxEqual(stations.finish.stopS, extended.finishS + stopDist);
    assert.ok(stations.finish.s1 <= extended.length + 1e-9);
    assert.equal(stations.start.stopS, 0);
    assert.ok(PST.inStation(stations.finish.stopS, stations.finish));
  });

  it('platformSamples stay monotone in s on a back-tracking path', () => {
    const base = makeBackTrackPath();
    const extended = PST.withLeadOut(base, 500);
    const stations = PST.buildStations(extended, { finishStopDist: 300, stationAhead: 80, stationBehind: 200 });
    const samples = PST.platformSamples(extended, stations.finish.s0, stations.finish.s1, 10);
    assert.ok(samples.length >= 2);
    for (let i = 1; i < samples.length; i++) {
      assert.ok(samples[i].s >= samples[i - 1].s - 1e-9);
    }
  });
});

describe('advanceS / trailS with lead-out', () => {
  it('can advance past finishS while finished, clamping at length', () => {
    const base = createPolylinePath([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const extended = PST.withLeadOut(base, 50);
    const crossed = advanceS(95, 10, 1, extended);
    assert.equal(crossed.finished, true);
    assert.ok(crossed.s > extended.finishS);
    const capped = advanceS(extended.finishS + 40, 20, 1, extended);
    approxEqual(capped.s, extended.length);
    assert.equal(capped.finished, true);
  });

  it('trailS allows carts into the lead-out up to length', () => {
    const base = createPolylinePath([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    const extended = PST.withLeadOut(base, 40);
    const behind = trailS(extended.finishS + 30, 10, extended);
    approxEqual(behind, extended.finishS + 20);
    approxEqual(trailS(extended.length + 5, 1, extended), extended.length);
  });
});

describe('station arrival race (loop + back-track)', () => {
  function runArrival(racePath, playerSpeed, rivalSpeed) {
    const lead = 900 + 260;
    const pathWithLead = PST.withLeadOut(racePath, lead);
    const stations = PST.buildStations(pathWithLead, {
      finishStopDist: 900,
      stationBehind: 1100,
      stationAhead: 260,
    });
    const lanes = PRS.laneOffsets(13);
    const player = {
      s: 0, worldX: 0, elev: 0, angle: 0, vy: 0, airborne: false, slopeMult: 1,
      finished: false, stopped: false, vx: playerSpeed,
      carts: Array.from({ length: 3 }, () => ({ s: 0, centerX: 0, elev: 0, angle: 0, vy: 0, airborne: false })),
    };
    const rival = {
      s: 0, worldX: 0, elev: 0, angle: 0, vy: 0, airborne: false, slopeMult: 1,
      finished: false, stopped: false, vx: rivalSpeed,
      carts: Array.from({ length: 3 }, () => ({ s: 0, centerX: 0, elev: 0, angle: 0, vy: 0, airborne: false })),
    };
    let result = null;
    const brakes = new Map();

    for (let i = 0; i < 200000; i++) {
      for (const [body, lane, who] of [
        [player, lanes.player, 'player'],
        [rival, lanes.rival, 'opponent'],
      ]) {
        if (!body.finished && PRS.crossedFinish(body, pathWithLead)) {
          body.finished = true;
          const dist = PST.brakeRunDistance(body.s, stations.finish.stopS, 200);
          brakes.set(body, { a: (body.vx * body.vx) / (2 * dist) });
          if (result == null) {
            const other = who === 'player' ? rival : player;
            result = PRS.resultForFinisher(who, other, pathWithLead);
          }
        }
        if (body.finished) {
          const b = brakes.get(body);
          body.vx = Math.max(body.vx - b.a, 0);
          if (body.vx < 0.03) { body.vx = 0; body.stopped = true; }
        }
        PRS.advanceBodyOnPath(body, body.vx, pathWithLead, lane, TrackMotion);
        PRS.spaceCartsOnPath(body, pathWithLead, lane, 160, TrackMotion);
        if (PST.inStation(body.s, stations.finish) || PST.inStation(body.s, stations.start)) {
          const pose = stationPose(pathWithLead, body.s, lane, stations.finish.s0, stations.finish.s1);
          if (PST.inStation(body.s, stations.finish)) approxEqual(pose.angle, 0, 1e-9);
        }
      }
      if (player.stopped && rival.stopped) break;
    }

    assert.ok(player.finished && rival.finished);
    assert.ok(player.stopped && rival.stopped, 'both trains must stop past the line');
    assert.ok(player.s > pathWithLead.finishS, 'player must coast past finishS');
    assert.ok(rival.s > pathWithLead.finishS, 'rival must coast past finishS');
    assert.ok(player.s <= pathWithLead.length + 1e-6);
    assert.ok(Math.abs(player.s - stations.finish.stopS) < 80,
      `player stop ${player.s} not within 80 of stopS ${stations.finish.stopS}`);
    assert.ok(Math.abs(rival.s - stations.finish.stopS) < 80,
      `rival stop ${rival.s} not within 80 of stopS ${stations.finish.stopS}`);
    return { player, rival, result, pathWithLead, stations };
  }

  it('loop path: faster player wins and both stop past finishS', () => {
    const { result, player, pathWithLead } = runArrival(makeLoopPath(), 6, 4);
    assert.equal(result, 'win');
    assert.ok(player.s > pathWithLead.finishS);
  });

  it('back-track path: faster rival yields lose and both stop past finishS', () => {
    const { result, rival, pathWithLead } = runArrival(makeBackTrackPath(), 4, 6);
    assert.equal(result, 'lose');
    assert.ok(rival.s > pathWithLead.finishS);
  });
});

describe('game.js / index.html wiring contracts', () => {
  it('loads path-stations between track-motion and path-race-state', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const iMotion = html.indexOf('src="track-motion.js"');
    const iStations = html.indexOf('src="path-stations.js"');
    const iState = html.indexOf('src="path-race-state.js"');
    assert.ok(iMotion >= 0 && iStations > iMotion && iState > iStations);
  });

  it('wires PathStations into lead-out, stations, brake, and camera', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
    assert.ok(src.includes('const PST ='));
    assert.ok(src.includes('PST.withLeadOut'));
    assert.ok(src.includes('PST.buildStations'));
    assert.ok(src.includes('PST.brakeRunDistance'));
    assert.ok(src.includes('PST.stationContaining'));
    assert.ok(src.includes('drawPathPlatform'));
    assert.ok(src.includes('PRE.pathExtent'));
    // Legacy elevation builder remains.
    assert.match(src, /finishLineWorldX \+ FINISH_STOP_DIST \* this\.speedScale\(\)/);
  });
});
