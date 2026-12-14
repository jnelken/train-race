#!/usr/bin/env node
// Headless smoke test for a train-race level file (themes/<id>.js).
//   node smoke.js themes/<id>.js [more theme files...]
// Loads sprites, path modules, themes/registry.js, the given theme file(s), then game.js
// (stubbed DOM) in one vm context, and drives every def hook against a fake game and a
// Proxy canvas context to surface ReferenceErrors / TypeErrors / NaNs without a browser.
// Exit code 1 on any failure.
const vm = require('vm');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const files = process.argv.slice(2).map((f) => (path.isAbsolute(f) ? f : path.join(ROOT, f)));
if (!files.length) {
  console.error('usage: node smoke.js <theme.js> ...');
  process.exit(2);
}

function makeCtx() {
  const handler = {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (
        prop === 'createLinearGradient' ||
        prop === 'createRadialGradient' ||
        prop === 'createPattern'
      ) {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return () => undefined;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  };
  return new Proxy({ canvas: { width: 800, height: 400 } }, handler);
}

const sandbox = {
  console,
  Math,
  Date,
  JSON,
  Array,
  Object,
  Number,
  String,
  Set,
  Map,
  Float32Array,
  Uint8ClampedArray,
  setTimeout,
  clearTimeout,
  requestAnimationFrame: () => 0,
  performance: { now: () => Date.now() },
  document: {
    addEventListener() {},
    getElementById: () => ({
      textContent: '',
      style: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener() {},
      getContext: () => makeCtx(),
      width: 800,
      height: 400,
    }),
    createElement: () => ({
      getContext: () => makeCtx(),
      style: {},
      addEventListener() {},
    }),
    body: { appendChild() {} },
  },
  navigator: { userAgent: 'node' },
  location: { search: '' },
  localStorage: { getItem: () => null, setItem() {} },
  Audio: function () {
    return {
      play() {
        return Promise.resolve();
      },
      pause() {},
      addEventListener() {},
    };
  },
  AudioContext: function () {},
  webkitAudioContext: function () {},
  Image: function () {
    this.src = '';
  },
  HTMLImageElement: function () {},
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);

function load(rel) {
  const p = path.isAbsolute(rel) ? rel : path.join(ROOT, rel);
  vm.runInContext(fs.readFileSync(p, 'utf8'), sandbox, { filename: p });
}

load('sprites.js');
load('track-path.js');
load('track-motion.js');
load('path-stations.js');
load('path-race-state.js');
load('path-minimap.js');
load('path-render.js');
load('themes/registry.js');

for (const f of fs.readdirSync(path.join(ROOT, 'themes'))) {
  if (f === 'registry.js') continue;
  const full = path.join(ROOT, 'themes', f);
  if (files.some((x) => path.resolve(x) === full)) continue;
  try {
    load('themes/' + f);
  } catch (e) {
    /* a sibling level in progress must not break this one */
  }
}
for (const f of files) load(f);
load('game.js');

const defs = vm.runInContext('THEME_DEFS', sandbox);
const fail = [];
const note = (id, msg) => {
  fail.push(`[${id}] ${msg}`);
};

const targets = files
  .map((f) => {
    const src = fs.readFileSync(path.resolve(f), 'utf8');
    const m = src.match(/id:\s*'([^']+)'/);
    return m ? m[1] : null;
  })
  .filter(Boolean);

function fakeGame(def, finishX) {
  const g = {
    canvas: { width: 800, height: 400 },
    cameraX: 0,
    cameraY: 0,
    finishLineWorldX: finishX,
    raceStarted: true,
    gameState: { time: 0, isRunning: true, distance: 0 },
    train: { worldX: 0, vx: 4.5, s: 0, elev: 0, angle: 0, carts: [] },
    opponent: { worldX: 0, vx: 4.5, s: 0, elev: 0, angle: 0, carts: [] },
    theme: def.id,
    def,
    terrain: def.terrain ? def.terrain(finishX) : null,
    path: null,
    getElevation(x) {
      return this.terrain ? this.terrain.elevation(x) : 0;
    },
    getSlope(x) {
      return this.terrain ? this.terrain.slope(x) : 0;
    },
    hasElevatedTrack() {
      return !!this.terrain;
    },
    usesPath() {
      return !!this.path;
    },
    activeBoostCount() {
      return 1;
    },
    worldToScreen(x) {
      return x - this.cameraX + this.canvas.width / 2 - 160 / 2;
    },
    pathWorldToScreenX(worldX) {
      return this.worldToScreen(worldX) + 80;
    },
    pathDrawY(worldY) {
      const base = typeof sandbox.PATH_DRAW_BASE === 'number' ? sandbox.PATH_DRAW_BASE : 280;
      return base - worldY;
    },
    drawMountain() {},
  };
  if (typeof def.path === 'function') {
    try {
      g.path = def.path(finishX);
    } catch (e) {
      note(def.id, `path(${finishX}) threw: ${e && e.message}`);
    }
  }
  for (const body of [g.train, g.opponent]) {
    body.carts = Array.from({ length: 12 }, (_, i) => ({
      centerX: 0,
      elev: 0,
      vy: 0,
      airborne: false,
      angle: 0,
      s: 0,
      _i: i,
    }));
  }
  return g;
}

function place(g, x, oppOff) {
  g.train.worldX = x;
  g.opponent.worldX = x - oppOff;
  g.cameraX = x;
  if (g.path && g.path.finishS > 0) {
    const frac = Math.min(Math.max(x / Math.max(g.finishLineWorldX, 1), 0), 1);
    const s = frac * g.path.finishS;
    g.train.s = s;
    g.opponent.s = Math.max(0, s - 40);
    try {
      const p = g.path.point(s);
      g.train.elev = p.y;
      g.train.angle = Math.atan2(g.path.tangent(s).y, g.path.tangent(s).x);
    } catch (e) {
      /* ignore pose fill failures — speedMult still gets a finite s */
    }
  }
  g.train.carts.forEach((c, i) => {
    c.centerX = x + 80 - (i + 1) * 160;
    c.s = Math.max(0, (g.train.s || 0) - (i + 1) * 80);
  });
  g.opponent.carts.forEach((c, i) => {
    c.centerX = x - oppOff + 80 - (i + 1) * 160;
    c.s = Math.max(0, (g.opponent.s || 0) - (i + 1) * 80);
  });
}

const ThemeKit = vm.runInContext('ThemeKit', sandbox);
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

for (const id of targets) {
  const def = defs[id];
  if (!def) {
    note(id, 'registerTheme was never called with this id');
    continue;
  }
  for (const key of ['name', 'hint', 'sky', 'ground']) {
    if (!def[key]) note(id, `missing def.${key}`);
  }
  try {
    for (const finishX of [20000, 30000]) {
      const g = fakeGame(def, finishX);
      const ctx = makeCtx();
      const mech = def.mechanic;
      g.mechState = mech && mech.init ? mech.init(g) : null;
      if (mech && !mech.speedMult && !mech.physics && !mech.opponentAlpha) {
        note(id, 'mechanic has no speedMult/physics/opponentAlpha');
      }
      const skyStops = typeof def.sky === 'function' ? def.sky(g) : def.sky;
      if (!Array.isArray(skyStops) || !skyStops.length) note(id, 'sky stops invalid');

      if (g.path) {
        if (!finite(g.path.finishS) || g.path.finishS <= 0) {
          note(id, `path.finishS invalid: ${g.path.finishS}`);
        } else {
          const mid = g.path.point(g.path.finishS / 2);
          if (!finite(mid.x) || !finite(mid.y)) note(id, 'path.point mid not finite');
        }
      }

      for (let x = 0; x <= finishX; x += 311) {
        for (const t of [0, 1.7, 3.3, 5.9, 8.2, 13.1, 29.9, 61.3]) {
          g.gameState.time = t;
          place(g, x, x % 600);
          if (mech && mech.speedMult) {
            for (const who of ['player', 'opponent']) {
              for (const px of [x, x + 80, x - 400]) {
                const k = mech.speedMult(g.mechState, px, t, g, who);
                if (!finite(k) || k < 0.02 || k > 2.5) {
                  note(id, `speedMult(${px}, ${t}, ${who}) = ${k} (must be finite, 0.02..2.5)`);
                }
              }
            }
          }
          if (mech && mech.opponentAlpha) {
            const a = mech.opponentAlpha(g.mechState, g);
            if (!finite(a) || a < 0 || a > 1) note(id, `opponentAlpha = ${a}`);
          }
          if (x % 1244 < 311) {
            if (def.drawSky) def.drawSky(ctx, g, 800, 400);
            if (def.drawGround) def.drawGround(ctx, g, 800, 400);
            if (def.drawFx) def.drawFx(ctx, g, 800, 400);
            if (mech && mech.drawZones) {
              mech.drawZones(ctx, g.mechState, g, 'ground');
              mech.drawZones(ctx, g.mechState, g, 'over');
            }
            const layers = def.layers || {};
            for (const name of ['mountains', 'trees', 'rocks']) {
              const L = layers[name];
              if (!L) {
                note(id, `missing layers.${name}`);
                continue;
              }
              for (let i = 0; i < 6; i++) {
                const obj = L.spawn(x + i * 200, g);
                if (!obj || !finite(obj.x)) note(id, `layers.${name}.spawn returned no finite x`);
                L.draw(ctx, obj, 300 + i * 90, g, g.getElevation(x + i * 90));
              }
            }
          }
        }
      }
      if (mech && mech.minimapMarks) {
        const marks = mech.minimapMarks(g.mechState, g);
        if (!Array.isArray(marks)) note(id, 'minimapMarks must return an array');
        else {
          for (const m of marks) {
            if (!finite(m.x0) || !finite(m.x1)) note(id, 'minimapMarks entry without finite x0/x1');
          }
        }
      }
      if (g.terrain) {
        let maxE = 0;
        for (let x = 0; x <= finishX; x += 25) {
          const e = g.terrain.elevation(x);
          if (!finite(e) || e < -0.001) note(id, `elevation(${x}) = ${e} (must be finite and >= 0)`);
          maxE = Math.max(maxE, e);
          if (!finite(g.terrain.slope(x))) note(id, `slope(${x}) not finite`);
        }
        if (Math.abs(g.terrain.elevation(0)) > 1) {
          note(id, `elevation at the start must be ~0, got ${g.terrain.elevation(0)}`);
        }
        if (maxE > 260) {
          note(id, `max elevation ${maxE} px is too high for the opponent to stay on screen`);
        }
      }
    }

    const mech = def.mechanic || {};
    const ctx = makeCtx();
    const g = fakeGame(def, 20000);
    g.mechState = mech.init ? mech.init(g) : null;
    const markSpecs = mech.marks ? [mech.marks] : [];
    if (!markSpecs.length) {
      note(id, 'mechanic.marks is required (every hazard must leave a visible modification on the train)');
    }
    for (const s of markSpecs) {
      const r = ThemeKit.marks[s.kind];
      if (!r) note(id, `ThemeKit.marks.${s.kind} is not defined`);
      else {
        for (let i = 0; i < 20; i++) {
          r(
            ctx,
            {
              x: 10,
              y: 20,
              r: s.r ? s.r[0] + i * 0.3 : 5,
              seed: i * 13.7,
              style: s.style || {},
              hot: s.hot || 0,
              life: s.life || Infinity,
              part: 0,
              born: 0,
              kind: s.kind,
            },
            40 + i,
            30,
            i * 1.3
          );
        }
      }
    }
    const fxSpecs = mech.fx ? (Array.isArray(mech.fx) ? mech.fx : [mech.fx]) : [];
    if (!fxSpecs.length) {
      note(id, 'mechanic.fx is required (every hazard must animate against the trains)');
    }
    for (const s of fxSpecs) {
      const r = ThemeKit.fx[s.kind];
      if (!r) note(id, `ThemeKit.fx.${s.kind} is not defined`);
      else {
        for (let i = 0; i < 20; i++) {
          const life = 1;
          const p = {
            kind: s.kind,
            who: 'player',
            x: 0,
            h: 5 + i,
            vx: -1,
            vy: 2,
            g: 0.2,
            age: i * 0.05,
            life,
            r: 3,
            seed: i * 7.9,
            land: s.land || 'die',
            style: s.style || {},
            landed: i % 4 === 0 && s.land === 'splat',
            landedAt: 0.2,
          };
          r(ctx, p, 100 + i * 3, 200 - i, p.age / life);
        }
      }
    }

    let TrainGame = null;
    try {
      TrainGame = vm.runInContext(
        'typeof TrainGame !== "undefined" ? TrainGame : null',
        sandbox
      );
    } catch (e) {
      TrainGame = null;
    }
    if (TrainGame && TrainGame.prototype && TrainGame.prototype.updateFx) {
      const gm = Object.create(TrainGame.prototype);
      Object.assign(gm, fakeGame(def, 20000));
      gm.mechState = mech.init ? mech.init(gm) : null;
      gm.fxList = [];
      gm.marks = { player: [], opponent: [] };
      gm.def = def;
      for (let step = 0; step < 900; step++) {
        const x = 1500 + step * 6;
        place(gm, x, 150);
        gm.gameState.time = step / 60;
        gm.updateFx(1 / 60);
        if (TrainGame.prototype.updateMarks) gm.updateMarks();
        if (step % 30 === 0) {
          gm.drawHazardFx(ctx, 'player');
          gm.drawHazardFx(ctx, 'opponent');
        }
      }
      if (gm.fxList.length > 420) note(id, `fx particle count ${gm.fxList.length} exceeds the cap`);
    }
  } catch (e) {
    note(
      id,
      `threw: ${e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e}`
    );
  }
}

if (fail.length) {
  const uniq = [...new Set(fail)];
  console.log(`FAIL (${uniq.length})`);
  for (const f of uniq.slice(0, 40)) console.log('  ' + f);
  process.exit(1);
}
console.log(`OK: ${targets.join(', ')}`);
