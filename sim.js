/* The colony. No drawing in here, so it also runs under Node (see test.js). */
(function (root) {
  'use strict';

  const W = 192, H = 120;
  const AIR = 0, SOIL = 1, LOOSE = 2, STONE = 3;
  const DAY = 240;            // seconds in a terrarium day
  const MAX_POP = 110;

  const NAMES = ('Pip Marjoram Dot Clove Biscuit Hazel Tansy Juniper Bean Olive Sorrel Peppercorn Mabel Fig Wren Nettle ' +
    'Truffle Button Saffron Ida Poppy Crumb Thimble Maple Dill Bramble Opal Pickle Fern Agnes Turnip Sesame Lark Nutmeg ' +
    'Posy Quill Radish Beryl Twig Clementine Barley Moss Edith Pebble Rue Acorn Tilly Cricket Plum Sage Hettie Lentil ' +
    'Bristle Yarrow Mint Dulcie Parsnip Cinder Willa Chive Mote Ginger Beatrix Oat Teasel Ruby Bobbin Kale Fennel Winnie ' +
    'Spindle Anise Greta Pumpkin Tuppence Ivy Basil Minnow Cassia Dora Burdock Speck Rosehip Marlow Sprig Trudy Caraway ' +
    'Flint Vera Damson Tuffet Hyssop Nell Pippin Gorse Lottie Quince Sparrow').split(' ');
  const QUEENS = 'Odette Philippa Wilhelmina Cordelia Theodora Marguerite Augusta Henrietta Isolde Leopoldine'.split(' ');

  // ---- static neighbour offsets
  const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

  class Terrarium {
    constructor(seed, saved) {
      this.W = W; this.H = H; this.DAY = DAY;
      this.seed = (seed === undefined ? (Math.random() * 1e9) | 0 : seed) >>> 0;
      const n = W * H;
      this.cells = new Uint8Array(n);
      this.tint = new Uint8Array(n);      // which stratum a grain came from
      this.plan = new Uint8Array(n);      // where the colony wants air
      this.near = new Uint8Array(n);      // 1 = touching a surface, 2 = a short hop from one
      this.occ = new Uint8Array(n);       // larder / nursery slots in use
      this.moist = new Float32Array(n);
      this.trail = new Float32Array(n);
      this.ground = new Float32Array(W);  // original ground line
      this.dirty = new Set();
      this.dist = new Int32Array(n);
      this.prev = new Int32Array(n);
      this.stamp = new Int32Array(n);
      this.stampId = 0;
      this.buckets = Array.from({ length: 64 }, () => []);

      this.time = 0; this.ticks = 0; this.nextId = 1; this.dumped = 0;
      this.ants = []; this.brood = []; this.bits = []; this.foods = []; this.corpses = [];
      this.grains = []; this.drops = []; this.plants = []; this.chambers = []; this.nodes = [];
      this.log = [];
      this.stats = { hatched: 0, died: 0, grains: 0, meals: 0 };
      this.layT = 4; this.hunger = 0; this.todo = 0; this.lastDawn = 0;
      if (saved) this.restore(saved); else this.generate();
    }

    rand() { // mulberry32
      let t = this.seed = (this.seed + 0x6D2B79F5) >>> 0;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    range(a, b) { return a + this.rand() * (b - a); }
    pick(a) { return a[(this.rand() * a.length) | 0]; }
    say(text) { this.log.push({ t: this.time, text }); if (this.log.length > 30) this.log.shift(); }

    // ================================================================ world
    solid(x, y) {
      if (y >= H) return true;
      if (y < 0) return false;
      if (x < 0) return y >= this.ground[0];
      if (x >= W) return y >= this.ground[W - 1];
      return this.cells[y * W + x] !== AIR;
    }
    set(x, y, type) {
      const i = y * W + x;
      if (this.cells[i] === type) return;
      this.cells[i] = type;
      this.dirty.add(i);
      for (let yy = y - 2; yy <= y + 2; yy++) for (let xx = x - 2; xx <= x + 2; xx++) this.updateNear(xx, yy);
    }
    updateNear(x, y) {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const i = y * W + x;
      if (this.cells[i] !== AIR) { this.near[i] = 0; return; }
      let v = 0;
      for (let dy = -2; dy <= 2 && v !== 1; dy++) for (let dx = -2; dx <= 2; dx++) {
        if (!this.solid(x + dx, y + dy)) continue;
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) { v = 1; break; }
        v = 2;
      }
      this.near[i] = v;
    }
    topY(x) { // first solid row under open sky
      x = Math.max(0, Math.min(W - 1, x | 0));
      let y = 0;
      while (y < H && this.cells[y * W + x] === AIR) y++;
      return y;
    }
    elevation(x) { return this.ground[Math.max(0, Math.min(W - 1, x | 0))] - this.topY(x); }

    generate() {
      const p1 = this.rand() * 9, p2 = this.rand() * 9, p3 = this.rand() * 9;
      for (let x = 0; x < W; x++) this.ground[x] = Math.round(43 + Math.sin(x * 0.035 + p1) * 1.8 + Math.sin(x * 0.11 + p2) * 0.7);
      const bands = [0, 4, 21, 37, 55];
      for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
        const i = y * W + x, depth = y - this.ground[x];
        if (depth < 0) continue;
        this.cells[i] = SOIL;
        let k = 0;
        for (let b = 1; b < bands.length; b++) {
          const wob = Math.sin(x * 0.05 + p3 + b * 2) * 2.6 + Math.sin(x * 0.13 + p1 * b) * 1.1;
          if (depth > bands[b] + (b > 1 ? wob : wob * 0.3)) k = b;
        }
        this.tint[i] = k * 40 + this.rand() * 39;
        this.moist[i] = 0.12;
      }
      this.ex = Math.round(this.range(78, 114));
      const ex = this.ex;
      for (let n = 0; n < 13; n++) {
        const sx = this.range(6, W - 6), sy = this.range(60, H - 5), rx = this.range(2.5, 6), ry = this.range(1.8, 3.6);
        if (Math.abs(sx - ex) < 24 && sy < 84) continue;
        for (let y = Math.ceil(sy - ry); y <= sy + ry; y++) for (let x = Math.ceil(sx - rx); x <= sx + rx; x++) {
          if (x < 0 || x >= W || y >= H) continue;
          if (((x - sx) / rx) ** 2 + ((y - sy) / ry) ** 2 <= 1) this.cells[y * W + x] = STONE;
        }
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.updateNear(x, y);

      // The founding burrow: a shaft and one small room for the queen.
      const g = this.ground[ex], side = this.rand() < 0.5 ? -1 : 1;
      this.planLine(ex, g - 1, ex + side * 2, g + 15, 1.7);
      this.planLine(ex + side * 2, g + 15, ex + side * 11, g + 20, 1.7);
      this.planChamber(ex + side * 15, g + 21, 9, 4, 'queen');
      let dug = 0;
      for (let i = 0; i < W * H; i++) if (this.plan[i] && this.cells[i] === SOIL) {
        this.cells[i] = AIR; dug++;
        if (dug % 3 === 0) this.pour(this.tint[i]);
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.updateNear(x, y);
      for (let i = 0; i < 400 && this.grains.length; i++) this.stepGrains(1 / 20);

      const q = this.chambers[0];
      this.queenName = this.pick(QUEENS);
      this.queen = this.makeAnt(Math.round(q.x), this.floorOf(q), true);
      this.queen.name = 'Queen ' + this.queenName;
      for (let i = 0; i < 14; i++) {
        const a = this.makeAnt(Math.round(q.x + this.range(-5, 5)), this.floorOf(q));
        a.born = -this.range(0, 0.55) * a.life;
      }
      for (let i = 0; i < 5; i++) this.layEgg();
      for (let i = 0; i < 9; i++) this.storeBit(this.pick(['seed', 'crumb']));

      for (const fx of [0.1, 0.24, 0.8, 0.93]) this.plants.push(this.makePlant(Math.round(W * fx + this.range(-4, 4)), this.range(0.5, 1)));
      this.dropFood('crumb', ex + (this.rand() < 0.5 ? -1 : 1) * this.range(28, 44));
      this.expand();
      this.say('Queen ' + this.queenName + ' has settled in. Click an ant to meet her.');
    }
    pour(tint) {
      const s = this.rand() < 0.5 ? -1 : 1;
      this.grains.push({ x: this.ex + s * Math.round(this.range(6, 13)), y: this.range(18, 34), vy: 0, tint });
      this.dumped++;
    }

    // ================================================================ blueprints
    stampDisc(cx, cy, r) {
      for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (x < 2 || x >= W - 2 || y < 0 || y >= H - 2) continue;
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) this.plan[y * W + x] = 1;
      }
    }
    planLine(x0, y0, x1, y1, r) {
      const len = Math.hypot(x1 - x0, y1 - y0), nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
      const amp = Math.min(3, len * 0.07), ph = this.rand() * 6, k = this.range(1.5, 2.6);
      for (let d = 0; d <= len; d += 0.5) {
        const t = d / len, o = Math.sin(t * Math.PI * k + ph) * amp * Math.sin(t * Math.PI);
        const x = x0 + (x1 - x0) * t + nx * o, y = y0 + (y1 - y0) * t + ny * o;
        this.stampDisc(x, y, r);
        if (d % 3 === 0) this.nodes.push({ x, y });
      }
    }
    planChamber(cx, cy, rx, ry, kind) {
      const slots = [];
      for (let y = Math.ceil(cy - ry); y <= cy + ry * 0.6; y++) for (let x = Math.ceil(cx - rx); x <= cx + rx; x++) {
        if (x < 2 || x >= W - 2 || y >= H - 2) continue;
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 > 1) continue;
        const i = y * W + x;
        this.plan[i] = 1; slots.push(i);
      }
      slots.sort((a, b) => ((b / W | 0) - (a / W | 0)) || Math.abs(a % W - cx) - Math.abs(b % W - cx));
      this.chambers.push({ x: cx, y: cy, rx, ry, kind, slots, open: false });
    }
    floorOf(c) {
      let y = Math.round(c.y);
      while (y < H - 1 && !this.solid(Math.round(c.x), y + 1)) y++;
      return y;
    }
    expand() { // look for undisturbed ground to put a new room in
      const count = k => this.chambers.filter(c => c.kind === k).length;
      const kind = count('larder') <= count('nursery') ? 'larder' : 'nursery';
      let best = null;
      const deep = Math.min(1, 0.35 + this.chambers.length * 0.12);
      for (let n = 0; n < 90; n++) {
        const rx = this.range(7, 11.5), ry = this.range(3.2, 4.6);
        const cx = this.range(14, W - 14), g = this.ground[cx | 0], cy = this.range(g + 11, g + 14 + (H - 8 - g - 14) * deep);
        let ok = cy < H - 7;
        for (let y = Math.floor(cy - ry - 4); ok && y <= cy + ry + 3; y++) for (let x = Math.floor(cx - rx - 4); x <= cx + rx + 4; x++) {
          if (x < 0 || x >= W || y >= H) continue;
          const i = y * W + x;
          if (this.plan[i] || this.cells[i] === STONE) { ok = false; break; }
        }
        if (!ok) continue;
        for (const nd of this.nodes) {
          const dx = cx - nd.x, dy = cy - nd.y, len = Math.hypot(dx, dy);
          if (dy < 1 || nd.y < this.ground[nd.x | 0] + 7 || len < rx + 5) continue;
          const score = len + (Math.abs(dx) < Math.abs(dy) * 0.4 ? 10 : 0) + this.rand() * 14;
          if (best && score >= best.score) continue;
          let clear = true;
          for (let d = 0; d < len - 1 && clear; d++) {
            const px = nd.x + dx * d / len, py = nd.y + dy * d / len;
            for (let oy = -4; oy <= 4 && clear; oy += 2) for (let ox = -4; ox <= 4; ox += 2) {
              const xx = Math.round(px + ox), yy = Math.round(py + oy);
              if (xx < 0 || xx >= W || yy < 0 || yy >= H) continue;
              const i = yy * W + xx;
              if (this.cells[i] === STONE || (d > 8 && this.plan[i])) { clear = false; break; }
            }
          }
          if (clear) best = { score, nd, cx, cy, rx, ry };
        }
      }
      if (!best) return false;
      this.planLine(best.nd.x, best.nd.y, best.cx, best.cy, 1.6);
      this.planChamber(best.cx, best.cy, best.rx, best.ry, kind);
      this.say(kind === 'larder' ? 'The diggers have started on a new larder.' : 'The diggers have started on a new nursery.');
      return true;
    }
    survey() {
      let todo = 0;
      for (let i = 0; i < W * H; i++) if (this.plan[i] && (this.cells[i] === SOIL || this.cells[i] === LOOSE)) todo++;
      this.todo = todo;
      for (const c of this.chambers) {
        let open = 0;
        for (const i of c.slots) if (this.cells[i] === AIR) open++;
        const was = c.open;
        c.open = open > c.slots.length * 0.7;
        if (c.open && !was && this.time > 5) this.say('A new ' + (c.kind === 'queen' ? 'royal chamber' : c.kind) + ' is open for business.');
      }
      if (todo < 12 && this.chambers.length < Math.min(13, 3 + this.ants.length / 9)) this.expand();
      if (todo === 0 && this.time > 60 && this.rand() < 0.05) this.caveIn();
    }

    caveIn() { // a pinch of sand comes loose from a ceiling, so there is always tidying to do
      const c = this.pick(this.chambers), x0 = Math.round(c.x + this.range(-0.6, 0.6) * c.rx);
      for (let n = 0; n < 9; n++) {
        const x = x0 + Math.round(this.range(-2, 2));
        let y = Math.round(c.y);
        if (this.solid(x, y)) continue;
        while (y > 1 && !this.solid(x, y - 1)) y--;
        // The heap weathers by the same amount, so it never outgrows the tank.
        const hx = Math.round(this.range(3, W - 4)), hy = this.topY(hx);
        if (hy < this.ground[hx] && this.cells[hy * W + hx] === LOOSE) this.dig(hy * W + hx);
        this.grains.push({ x, y, vy: 0, tint: this.tint[(y - 1) * W + x] });
      }
    }

    // ================================================================ route finding
    // Dijkstra over crawlable cells. goal(i) → true ends the search there.
    route(sx, sy, goal) {
      const { near, cells, dist, prev, stamp, buckets } = this, id = ++this.stampId;
      for (const b of buckets) b.length = 0;
      const s = sy * W + sx;
      dist[s] = 0; prev[s] = -1; stamp[s] = id; buckets[0].push(s);
      let live = 1;
      const flip = this.rand() < 0.5 ? 1 : 0;
      for (let d = 0; live > 0; d++) {
        const b = buckets[d & 63];
        for (let q = 0; q < b.length; q++) {
          const i = b[q]; live--;
          if (dist[i] !== d) continue;
          if (goal(i)) {
            const path = [];
            for (let j = i; j !== -1; j = prev[j]) path.push(j);
            return path.reverse();
          }
          const x = i % W, y = (i / W) | 0;
          for (let k = 0; k < 8; k++) {
            const o = N8[k ^ flip], xx = x + o[0], yy = y + o[1];
            if (xx < 0 || xx >= W || yy < 0 || yy >= H) continue;
            const j = yy * W + xx, nr = near[j];
            if (!nr) continue;
            if (k > 3 && cells[y * W + xx] !== AIR && cells[yy * W + x] !== AIR) continue;
            const nd = d + (k > 3 ? 14 : 10) * (nr === 1 ? 1 : 3);
            if (stamp[j] === id && dist[j] <= nd) continue;
            stamp[j] = id; dist[j] = nd; prev[j] = i;
            buckets[nd & 63].push(j); live++;
          }
        }
        b.length = 0;
      }
      return null;
    }
    go(a, goal) {
      const p = this.route(a.cx, a.cy, goal);
      a.path = p; a.pi = 0; a.prog = 0;
      return !!p;
    }
    goNear(a, x, y, r = 1) {
      x = Math.round(x); y = Math.round(y);
      return this.go(a, i => Math.abs(i % W - x) <= r && Math.abs(((i / W) | 0) - y) <= r);
    }
    goSurface(a, x) {
      x = Math.max(2, Math.min(W - 3, Math.round(x)));
      return this.goNear(a, x, this.topY(x) - 1, 1);
    }

    // ================================================================ ants
    makeAnt(x, y, queen) {
      const a = {
        id: this.nextId++, queen: !!queen, name: this.pick(NAMES), cx: x, cy: y, x, y, dx: 0, dy: 1, face: 1, want: 1,
        path: null, pi: 0, prog: 0, phase: this.rand() * 6, pace: this.range(0.88, 1.12), size: queen ? 1.75 : this.range(0.92, 1.08),
        hue: this.rand(), born: this.time, life: this.range(900, 1500), wait: this.rand() * 2, task: null, carry: null, moving: false,
        meet: 0, panic: 0, dir: 0, done: { grains: 0, food: 0, brood: 0 }
      };
      if (!queen) this.ants.push(a);
      return a;
    }
    freeSlot(kind) {
      const order = kind === 'larder' ? ['larder', 'nursery', 'queen'] : ['nursery', 'queen'];
      for (const k of order) for (const c of this.chambers) {
        if (c.kind !== k || !c.open && k !== 'queen') continue;
        const lim = c.slots.length * (k === kind ? 0.6 : 0.22);
        for (let n = 0; n < lim; n++) {
          const i = c.slots[n];
          if (this.cells[i] === AIR && !this.occ[i]) return i;
        }
      }
      return -1;
    }
    storeBit(kind) {
      const i = this.freeSlot('larder');
      if (i < 0) return false;
      this.occ[i] = 1;
      this.bits.push({ x: i % W, y: (i / W) | 0, slot: i, kind, claimed: 0, rot: this.rand() * 6 });
      return true;
    }
    takeBit(b) {
      const n = this.bits.indexOf(b);
      if (n < 0) return false;
      this.bits.splice(n, 1); this.occ[b.slot] = 0;
      return true;
    }
    layEgg() {
      const q = this.queen;
      this.brood.push({
        id: this.nextId++, x: q.cx - Math.sign(q.face || 1) * this.range(1.5, 4), y: q.cy + this.range(-0.1, 0.3), stage: 'egg', age: 0, fed: 0,
        slot: -1, held: false, claimed: 0, rot: this.rand() * 6
      });
    }

    step(dt) {
      this.time += dt; this.ticks++;
      const T = this.ticks;
      this.stepGrains(dt); this.stepDrops(dt); this.stepFoods(dt);
      if (T % 15 === 0) { this.stepSoil(); this.greetings(); }
      if (T % 30 === 0) { this.survey(); this.stepPlants(30 * dt); }
      this.stepBrood(dt); this.stepEconomy(dt); this.stepQueen(dt);
      for (let n = this.ants.length - 1; n >= 0; n--) {
        const a = this.ants[n];
        this.stepAnt(a, dt);
        if (this.time - a.born > a.life) this.die(a, n);
      }
      for (let n = this.corpses.length - 1; n >= 0; n--) {
        const c = this.corpses[n];
        c.age += dt;
        if (c.age > 420) this.corpses.splice(n, 1);
        else if (!c.held) this.settle(c, dt);
      }
      const dawn = Math.floor(this.time / DAY + 0.08);
      if (dawn > this.lastDawn) {
        this.lastDawn = dawn;
        for (let i = 0; i < 46; i++) this.drops.push({ x: this.range(1, W - 1), y: -this.range(0, 40), vy: 12 });
        this.say('Morning. Condensation is dripping off the lid.');
      }
    }
    get tod() { return (this.time / DAY + 0.3) % 1; } // 0 = midnight, .5 = noon
    get day() { return Math.floor(this.time / DAY + 0.3) + 1; }
    get night() { const t = this.tod; return t < 0.22 || t > 0.82; }

    rescue(a) { // buried or dangling: pop out to the nearest foothold
      for (let r = 1; r < 40; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = a.cx + dx, y = a.cy + dy;
        if (x < 0 || y < 0 || x >= W || y >= H || !this.near[y * W + x]) continue;
        a.cx = x; a.cy = y; a.path = null;
        return;
      }
    }
    crawl(a, dt) {
      const p = a.path;
      const speed = (a.queen ? 3 : a.panic > 0 ? 20 : a.carry ? 9.5 : 12.5) * a.pace;
      a.prog += speed * dt;
      a.moving = true;
      while (a.pi < p.length - 1) {
        const i = p[a.pi], j = p[a.pi + 1];
        if (this.near[j] === 0) { a.path = null; a.moving = false; return; }
        const x = i % W, y = (i / W) | 0, xx = j % W, yy = (j / W) | 0, len = xx !== x && yy !== y ? 1.414 : 1;
        if (a.prog < len) { this.glide(a, x + (xx - x) * a.prog / len, y + (yy - y) * a.prog / len, dt, xx - x, yy - y); return; }
        a.prog -= len; a.pi++; a.cx = xx; a.cy = yy;
        if (a.carry && a.carry.what === 'food') this.trail[j] = Math.min(6, this.trail[j] + 1);
      }
      a.path = null; a.prog = 0; a.moving = false;
    }
    glide(a, tx, ty, dt, mx, my) {
      const k = Math.min(1, dt * 13), ox = a.x, oy = a.y;
      a.x += (tx - a.x) * k; a.y += (ty - a.y) * k;
      a.phase += Math.hypot(a.x - ox, a.y - oy) * 2.1 / a.size;
      if (mx || my) {
        const f = mx * a.dy - my * a.dx;
        if (Math.abs(f) > 0.3) a.want = f > 0 ? 1 : -1;
      }
    }
    orient(a, dt) { // legs towards whichever surface she is already on
      let sx = 0, sy = 0;
      const x = Math.round(a.x), y = Math.round(a.y);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        if ((!dx && !dy) || !this.solid(x + dx, y + dy)) continue;
        const l = Math.hypot(dx, dy), ux = dx / l, uy = dy / l;
        const w = (0.12 + Math.max(0, ux * a.dx + uy * a.dy)) / (l * l);
        sx += ux * w; sy += uy * w;
      }
      const l = Math.hypot(sx, sy);
      if (l > 0.02) {
        const k = Math.min(1, dt * 9);
        a.dx += (sx / l - a.dx) * k; a.dy += (sy / l - a.dy) * k;
        const m = Math.hypot(a.dx, a.dy) || 1; a.dx /= m; a.dy /= m;
      }
      a.face += (a.want - a.face) * Math.min(1, dt * 12);
    }

    stepAnt(a, dt) {
      if (this.near[a.cy * W + a.cx] === 0) this.rescue(a);
      if (a.meet > 0) a.meet -= dt;
      if (a.panic > 0) {
        a.panic -= dt;
        if (!a.path) this.go(a, this.randomGoal(14));
      }
      if (a.wait > 0 && a.panic <= 0) { a.wait -= dt; a.moving = false; this.glide(a, a.cx, a.cy, dt, 0, 0); }
      else if (a.path) this.crawl(a, dt);
      else { a.moving = false; this.glide(a, a.cx, a.cy, dt, 0, 0); if (a.panic <= 0) this.think(a); }
      this.orient(a, dt);
      if (a.carry && a.carry.ref) { a.carry.ref.x = a.x; a.carry.ref.y = a.y; }
    }
    randomGoal(n) { let left = 20 + this.rand() * n * 20; return () => --left < 0; }

    drop(a) { // let go of whatever she has, wherever she is
      const c = a.carry; a.carry = null;
      if (!c) return;
      if (c.what === 'grain') this.grains.push({ x: a.cx, y: a.cy, vy: 0, tint: c.tint });
      else if (c.ref) { c.ref.held = false; c.ref.claimed = 0; c.ref.x = a.cx; c.ref.y = a.cy; }
    }
    die(a, n) {
      this.drop(a);
      this.ants.splice(n, 1);
      this.stats.died++;
      this.corpses.push({ x: a.x, y: a.y, name: a.name, age: 0, held: false, claimed: 0, laid: false, face: a.want });
      const d = a.done, best = Math.max(d.grains, d.food, d.brood);
      this.say(a.name + ' has died of old age' + (best < 3 ? '.' : best === d.grains ? ', ' + d.grains + ' loads of sand to her name.'
        : best === d.food ? ', having carried home ' + d.food + ' meals.' : ', having raised ' + d.brood + ' of her sisters.'));
    }

    choose(a) {
      const old = (this.time - a.born) / a.life, r = () => this.rand(), t = this.time;
      if (a.carry) { // interrupted mid-errand: pick up where she left off
        const w = a.carry.what;
        if (w === 'grain') return { type: 'dig', stage: 2 };
        if (w === 'food') return { type: 'forage', stage: 3 };
        this.drop(a);
      }
      if (r() < 0.35) {
        const c = this.corpses.find(c => !c.laid && !c.held && c.claimed < t && c.age > 8);
        if (c) { c.claimed = t + 40; return { type: 'bury', stage: 0, ref: c }; }
      }
      if (r() < (old < 0.4 ? 0.9 : 0.3)) {
        if (this.chambers.some(c => c.kind === 'nursery' && c.open)) {
          const e = this.brood.find(b => b.slot < 0 && !b.held && b.claimed < t && b.age > 5);
          if (e) { e.claimed = t + 40; return { type: 'nurse', stage: 0, ref: e }; }
        }
        const l = this.brood.find(b => b.stage === 'larva' && b.fed < 2 && !b.held && b.claimed < t && b.age > b.fed * 18);
        const f = l && this.bits.find(b => b.claimed < t);
        if (f) { l.claimed = f.claimed = t + 40; return { type: 'feed', stage: 0, ref: l, bit: f }; }
      }
      const diggers = this.ants.filter(b => b.task && b.task.type === 'dig').length;
      const foragers = this.ants.filter(b => b.task && b.task.type === 'forage').length;
      const lean = this.bits.length < this.ants.length * 0.6;
      const wantF = this.ants.length * (this.night ? 0.06 : lean ? 0.5 : 0.25);
      if (foragers < wantF && r() < (old > 0.3 || lean ? 0.7 : 0.15)) return { type: 'forage', stage: 0 };
      if (this.todo > 0 && diggers < this.ants.length * 0.5 && r() < 0.75) return { type: 'dig', stage: 0 };
      return { type: 'rest', stage: 0 };
    }

    think(a) {
      const t = a.task || (a.task = this.choose(a));
      const quit = (wait = 0.3) => { a.task = null; a.path = null; a.wait = wait + this.rand() * 0.4; };
      const w = this;
      switch (t.type) {
        case 'dig': {
          const diggable = i => {
            const x = i % W, y = (i / W) | 0;
            for (let k = 0; k < 4; k++) {
              const xx = x + N8[k][0], yy = y + N8[k][1], j = yy * W + xx;
              if (xx >= 0 && xx < W && yy >= 0 && yy < H && w.plan[j] && (w.cells[j] === SOIL || w.cells[j] === LOOSE)) return j;
            }
            return -1;
          };
          if (t.stage === 0) {
            if (!this.go(a, i => diggable(i) >= 0 && w.rand() < 0.5)) return quit(1.5);
            t.stage = 1; a.wait = 0;
          } else if (t.stage === 1) {
            let j = diggable(a.cy * W + a.cx);
            if (j < 0) return quit(0.1);
            if (!t.bite) { t.bite = 1; a.wait = this.range(0.5, 1.1); a.want = ((j % W) - a.cx) * a.dy - (((j / W) | 0) - a.cy) * a.dx >= 0 ? 1 : -1; return; }
            const tint = this.tint[j];
            for (let n = 0; n < 3 && j >= 0; n++) { this.dig(j); j = diggable(j); }
            a.carry = { what: 'grain', tint };
            t.stage = 2;
          } else if (t.stage === 2) {
            const x = this.dumpSpot();
            if (!this.goSurface(a, x)) { this.drop(a); return quit(1); }
            t.stage = 3;
          } else {
            const near = Math.abs(a.cx - this.ex) < 5 || a.cy > this.ground[a.cx] + 1;
            if (near) { t.stage = 2; if ((t.tries = (t.tries || 0) + 1) > 3) { this.drop(a); return quit(); } return; }
            this.grains.push({ x: a.cx, y: a.cy - 1, vy: 0, tint: a.carry.tint });
            a.carry = null; a.done.grains++; this.stats.grains++; this.dumped++;
            quit(0.1);
          }
          break;
        }
        case 'forage': {
          if (t.stage === 0) {
            // Read the scent at the doorway and pick a side.
            let L = 0, R = 0;
            for (let d = 6; d < 26; d++) for (const s of [-1, 1]) {
              const x = this.ex + s * d, y = this.topY(x) - 1, v = Math.max(this.trail[y * W + x], y > 0 ? this.trail[(y - 1) * W + x] : 0);
              if (s < 0) L += v; else R += v;
            }
            t.scent = L + R > 3 && this.rand() < 0.85;
            t.dir = a.dir || (t.scent ? (this.rand() * (L + R) < L ? -1 : 1) : this.rand() < 0.5 ? -1 : 1);
            a.dir = 0;
            t.reach = this.range(30, 110);
            t.x = this.ex + t.dir * 7;
            if (!this.goSurface(a, t.x)) return quit(1);
            t.stage = 1;
          } else if (t.stage === 1) {
            let best = null, bd = 10;
            for (const f of this.foods) {
              const d = Math.abs(f.x - a.cx);
              if (f.amt > 0 && f.rest && d < bd) { bd = d; best = f; }
            }
            if (best) { t.food = best; t.stage = 2; if (!this.goNear(a, best.x, best.y, 2)) return quit(); return; }
            t.x += t.dir * this.range(4, 9);
            if (Math.abs(t.x - this.ex) > t.reach || t.x < 4 || t.x > W - 5) {
              if (t.turned || this.rand() < 0.5) { t.type = 'rest'; t.stage = 0; return; }
              t.turned = true; t.dir *= -1; t.x = this.ex + t.dir * 8; t.reach = this.range(30, 90);
            }
            if (this.rand() < 0.25) a.wait = this.range(0.2, 0.9); // stop and taste the air
            if (!this.goSurface(a, t.x)) return quit();
          } else if (t.stage === 2) {
            if (!t.food || t.food.amt <= 0) { t.stage = 1; t.x = a.cx; return; }
            if (!t.bite) { t.bite = 1; a.wait = this.range(0.4, 0.9); return; }
            if (Math.abs(t.food.x - a.cx) > 4) return quit(0);
            t.food.amt--; t.more = t.food.amt > 1;
            a.dir = t.more ? Math.sign(t.food.x - this.ex) : 0;
            a.carry = { what: 'food', kind: t.food.kind };
            t.stage = 3;
          } else if (t.stage === 3) {
            const s = this.freeSlot('larder');
            if (s < 0) { a.carry = null; return quit(1); } // full house: she eats it herself
            if (!this.goNear(a, s % W, (s / W) | 0, 2)) return quit(1);
            t.stage = 4;
          } else {
            if (a.carry) {
              if (this.storeBit(a.carry.kind)) { a.done.food++; this.stats.meals++; }
              a.carry = null;
            }
            quit(0.1);
          }
          break;
        }
        case 'nurse': {
          const e = t.ref;
          if (this.brood.indexOf(e) < 0) return quit();
          if (t.stage === 0) { if (!this.goNear(a, e.x, e.y, 1)) return quit(1); t.stage = 1; }
          else if (t.stage === 1) {
            if (e.held) return quit();
            const s = this.freeSlot('nursery');
            if (s < 0) return quit(1);
            this.occ[s] = 1; e.slot = s; e.held = true; a.carry = { what: 'brood', ref: e };
            if (!this.goNear(a, s % W, (s / W) | 0, 1)) { this.occ[s] = 0; e.slot = -1; this.drop(a); return quit(1); }
            t.stage = 2;
          } else {
            const s = e.slot;
            if (Math.abs(s % W - a.cx) > 2 || Math.abs(((s / W) | 0) - a.cy) > 2) { if ((t.tries = (t.tries || 0) + 1) < 4 && this.goNear(a, s % W, (s / W) | 0, 1)) return; }
            a.carry = null; e.held = false; e.x = s % W; e.y = (s / W) | 0; a.done.brood++;
            quit(0.4);
          }
          break;
        }
        case 'feed': {
          if (t.stage === 0) { if (!this.goNear(a, t.bit.x, t.bit.y, 2)) return quit(1); t.stage = 1; }
          else if (t.stage === 1) {
            if (!this.takeBit(t.bit)) return quit();
            a.carry = { what: 'meal', kind: t.bit.kind };
            if (!this.goNear(a, t.ref.x, t.ref.y, 2)) { a.carry = null; return quit(1); }
            t.stage = 2;
          } else {
            if (!t.bite) { t.bite = 1; a.wait = 0.9; return; }
            a.carry = null; t.ref.fed++; t.ref.claimed = 0; a.done.brood++;
            quit(0.3);
          }
          break;
        }
        case 'bury': {
          const c = t.ref;
          if (this.corpses.indexOf(c) < 0) { a.carry = null; return quit(); }
          if (t.stage === 0) { if (!this.goNear(a, c.x, c.y, 2)) return quit(1); t.stage = 1; }
          else if (t.stage === 1) {
            if (c.held) return quit();
            c.held = true; a.carry = { what: 'corpse', ref: c };
            const yard = this.ex < W / 2 ? W - 14 : 14;
            if (!this.goSurface(a, yard + this.range(-8, 8))) { this.drop(a); return quit(1); }
            t.stage = 2;
          } else { this.drop(a); c.laid = true; quit(1.2); }
          break;
        }
        default: { // rest: potter about at home
          if (t.stage === 0) {
            const rooms = this.chambers.filter(c => c.open);
            const c = rooms.length ? this.pick(rooms) : this.chambers[0];
            const x = c.x + this.range(-c.rx, c.rx) * 0.8;
            this.goNear(a, x, c.y + this.range(-1, 1) * c.ry * 0.5, 3);
            t.stage = 1;
          } else quit(this.range(0.8, 4.5));
        }
      }
    }
    dumpSpot() { // keep the spoil heap cone-shaped, and off the doorstep
      const reach = 13 + Math.sqrt(this.dumped) * 1.7, peak = 2 + Math.sqrt(this.dumped) * 0.45;
      for (let n = 0; n < 14; n++) {
        const s = this.rand() < 0.5 ? -1 : 1, d = this.range(6, reach), x = Math.round(this.ex + s * d);
        if (x < 3 || x > W - 4) continue;
        if (this.elevation(x) < Math.min((d - 4) * 0.8, peak * (1 - (d - 6) / (reach - 6)))) return x;
      }
      return Math.max(3, Math.min(W - 4, Math.round(this.ex + (this.rand() < 0.5 ? -1 : 1) * this.range(reach * 0.6, reach * 1.2))));
    }
    dig(i) {
      const x = i % W, y = (i / W) | 0;
      this.set(x, y, AIR);
      for (let dx = -1; dx <= 1; dx++) { // loose sand overhead may give way
        const xx = x + dx, yy = y - 1;
        if (xx < 0 || xx >= W || yy < 0) continue;
        const j = yy * W + xx;
        if (this.cells[j] === LOOSE && !this.solid(xx, yy + 1)) { this.grains.push({ x: xx, y: yy, vy: 0, tint: this.tint[j] }); this.set(xx, yy, AIR); }
      }
    }
    greetings() {
      const A = this.ants;
      for (let i = 0; i < A.length; i++) {
        const a = A[i];
        if (!a.moving || a.meet > 0 || a.panic > 0) continue;
        for (let j = i + 1; j < A.length; j++) {
          const b = A[j];
          if (!b.moving || b.meet > 0 || b.panic > 0 || a.want === b.want || Math.abs(a.x - b.x) > 5 || Math.abs(a.y - b.y) > 3) continue;
          a.wait = b.wait = 0.45; a.meet = b.meet = this.range(6, 14);
          // Smelling food on a sister is a good reason to go the way she came from.
          if (a.carry && a.carry.what === 'food') b.dir = a.dir; else if (b.carry && b.carry.what === 'food') a.dir = b.dir;
          break;
        }
      }
    }

    stepQueen(dt) {
      const q = this.queen, room = this.chambers[0];
      if (this.near[q.cy * W + q.cx] === 0) this.rescue(q);
      if (q.wait > 0) { q.wait -= dt; q.moving = false; this.glide(q, q.cx, q.cy, dt, 0, 0); }
      else if (q.path) this.crawl(q, dt);
      else {
        const x = Math.round(room.x + this.range(-0.55, 0.55) * room.rx);
        let y = Math.round(room.y); while (y < H - 1 && !this.solid(x, y + 1)) y++;
        this.goNear(q, x, y, 0) || this.goNear(q, room.x, room.y, 4);
        q.wait = this.range(5, 14);
      }
      this.orient(q, dt);
      const pop = this.ants.length, all = pop + this.brood.length, store = this.bits.length;
      const rate = pop < 6 ? 12 : store < 3 ? 0 : store > pop * 0.35 ? 9 : 18;
      if (rate && all < MAX_POP) {
        this.layT -= dt * 10 / rate;
        if (this.layT <= 0) { this.layT = 10; this.layEgg(); q.wait = Math.max(q.wait, 1.5); }
      }
    }
    stepBrood(dt) {
      for (let n = this.brood.length - 1; n >= 0; n--) {
        const b = this.brood[n];
        b.age += dt;
        if (b.slot < 0 && !b.held) this.settle(b, dt);
        if (b.stage === 'egg' && b.age > 35) { b.stage = 'larva'; b.age = 0; }
        else if (b.stage === 'larva') {
          if (this.ants.length < 6) b.fed = 2; // the queen feeds the first few herself
          if (b.age > 50 && b.fed >= 2) { b.stage = 'pupa'; b.age = 0; }
          else if (b.age > 260 && !b.held) { if (b.slot >= 0) this.occ[b.slot] = 0; this.brood.splice(n, 1); this.say('A larva went hungry. The larder is bare.'); }
        } else if (b.stage === 'pupa' && b.age > 40 && !b.held) {
          if (b.slot >= 0) this.occ[b.slot] = 0;
          this.brood.splice(n, 1);
          const a = this.makeAnt(Math.max(0, Math.min(W - 1, Math.round(b.x))), Math.round(b.y));
          if (this.near[a.cy * W + a.cx] === 0) this.rescue(a);
          a.x = a.cx; a.y = a.cy; a.wait = 2.5;
          this.stats.hatched++;
          this.say(a.name + ' has hatched' + (this.ants.length % 10 === 0 ? '. That makes ' + this.ants.length + ' workers.' : '.'));
        }
      }
    }
    stepEconomy(dt) {
      this.hunger += this.ants.length * dt / 300;
      if (this.hunger < 1) return;
      this.hunger -= 1;
      const b = this.bits.find(b => b.claimed < this.time);
      if (b) this.takeBit(b);
      else if (this.ants.length > 6 && this.rand() < 0.3) this.pick(this.ants).life -= 200;
    }

    // ================================================================ things that fall
    settle(o, dt) {
      const x = Math.max(0, Math.min(W - 1, Math.round(o.x)));
      let y = Math.round(o.y);
      if (y >= 0 && this.solid(x, y)) { let n = 0; while (this.solid(x, y) && n++ < 60) y--; o.y = y; o.vy = 0; return true; }
      if (this.solid(x, y + 1)) { o.vy = 0; o.y += (y - o.y) * Math.min(1, dt * 10); return true; }
      o.vy = Math.min(45, (o.vy || 0) + 70 * dt);
      o.y += Math.min(0.95, o.vy * dt);
      return false;
    }
    stepGrains(dt) {
      for (let n = this.grains.length - 1; n >= 0; n--) {
        const g = this.grains[n];
        g.vy = Math.min(50, g.vy + 80 * dt);
        let left = g.vy * dt, done = false;
        while (left > 0 && !done) {
          const x = g.x, y = Math.floor(g.y);
          if (y >= 0 && this.solid(x, y)) { g.y = y - 1; if (g.y < 0) done = true; continue; }
          if (!this.solid(x, y + 1)) { const m = Math.min(left, 1); g.y += m; left -= m; continue; }
          // On something. Roll downhill if there is a downhill, away from the door by preference.
          const out = x >= this.ex ? 1 : -1;
          let rolled = false;
          for (const s of Math.abs(x - this.ex) > 9 ? [out, -out] : [out]) {
            const free = (xx, yy) => xx >= 0 && xx < W && !this.solid(xx, yy);
            if (!free(x + s, y)) continue;
            if (free(x + s, y + 1)) { g.x += s; g.y = y + 1; rolled = true; break; }
            if (free(x + 2 * s, y) && free(x + 2 * s, y + 1)) { g.x += 2 * s; g.y = y + 1; rolled = true; break; }
          }
          if (rolled) { g.vy = 12; left -= 1.4; continue; }
          if (y >= 0) { this.tint[y * W + x] = g.tint; this.moist[y * W + x] = 0.05; this.set(x, y, LOOSE); }
          done = true;
        }
        if (done) this.grains.splice(n, 1);
      }
    }
    stepDrops(dt) {
      for (let n = this.drops.length - 1; n >= 0; n--) {
        const d = this.drops[n];
        d.vy = Math.min(75, d.vy + 90 * dt);
        const to = d.y + d.vy * dt, x = Math.max(0, Math.min(W - 1, d.x | 0));
        let hit = -1;
        for (let y = Math.max(0, Math.floor(d.y)); y <= to; y++) if (this.solid(x, y)) { hit = y; break; }
        d.y = to;
        if (hit < 0) continue;
        for (let dy = 0; dy < 3; dy++) for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx, yy = hit + dy;
          if (xx >= 0 && xx < W && yy < H && this.solid(xx, yy)) this.wet(yy * W + xx, 0.2 / (1 + dy * 0.5 + Math.abs(dx) * 0.6));
        }
        this.drops.splice(n, 1);
      }
    }
    wet(i, amount) {
      const was = this.moist[i], now = Math.max(0, Math.min(1, was + amount));
      this.moist[i] = now;
      if ((was * 10 | 0) !== (now * 10 | 0)) this.dirty.add(i);
    }
    stepSoil() { // twice a second: water sinks and dries, scent fades
      const m = this.moist, tr = this.trail;
      for (let y = H - 2; y >= 36 - 20; y--) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (tr[i] > 0) { tr[i] *= 0.988; if (tr[i] < 0.03) tr[i] = 0; }
        if (m[i] < 0.13 || this.cells[i] === AIR) continue;
        const sink = m[i] * 0.03;
        if (this.cells[i + W] !== AIR && m[i + W] < m[i]) { this.wet(i + W, sink); this.wet(i, -sink * 1.06); }
        else this.wet(i, -m[i] * 0.004);
      }
    }

    dropFood(kind, x, y = 2) {
      const amt = { crumb: 16, berry: 26, seed: 3 }[kind];
      this.foods.push({ id: this.nextId++, kind, x: Math.max(4, Math.min(W - 5, x)), y, vy: 0, amt, max: amt, rest: false, age: 0, rot: this.rand() * 6 });
    }
    stepFoods(dt) {
      for (let n = this.foods.length - 1; n >= 0; n--) {
        const f = this.foods[n];
        f.age += dt;
        f.rest = this.settle(f, dt);
        if (f.amt <= 0) { this.foods.splice(n, 1); continue; }
        if (f.kind === 'seed' && f.age > 100 && f.rest && this.canSprout(f.x)) {
          this.foods.splice(n, 1);
          this.plants.push(this.makePlant(Math.round(f.x), 0.04));
          this.say('A forgotten seed has sprouted.');
        }
      }
    }
    makePlant(x, grown) {
      const max = this.range(15, 28);
      return { x, max, h: max * grown, kind: this.rand() < 0.5 ? 'clover' : 'grass', lean: this.range(-1, 1), phase: this.rand() * 6, seedT: this.range(10, 50), age: 0, life: this.range(1300, 2400) };
    }
    canSprout(x) { return this.plants.length < 7 && Math.abs(x - this.ex) > 20 && this.plants.every(p => Math.abs(p.x - x) > 11); }
    stepPlants(dt) {
      for (let n = this.plants.length - 1; n >= 0; n--) {
        const p = this.plants[n], y = Math.min(H - 1, this.topY(p.x) + 2), m = this.moist[y * W + p.x];
        p.age += dt;
        if (p.age > p.life) { p.h -= dt * 0.25; if (p.h < 1) this.plants.splice(n, 1); continue; }
        p.h = Math.min(p.max, p.h + dt * 0.12 * (0.3 + m * 2));
        if (p.h < p.max * 0.7) continue;
        p.seedT -= dt * (0.6 + m * 1.6);
        if (p.seedT <= 0) { p.seedT = 21; if (this.foods.filter(f => f.kind === 'seed').length < 9) this.dropFood('seed', p.x + this.range(-4, 4), Math.max(1, this.topY(p.x) - p.h * 0.8)); }
      }
      if (this.plants.length < 3 && this.rand() < 0.03 * dt) {
        const x = Math.round(this.range(8, W - 8));
        if (this.canSprout(x)) this.plants.push(this.makePlant(x, 0.04));
      }
    }

    // ================================================================ the giant outside
    mist(x) { for (let i = 0; i < 5; i++) this.drops.push({ x: x + this.range(-9, 9), y: this.range(-4, 6), vy: this.range(5, 20) }); }
    tap(x, y) {
      let n = 0;
      for (const a of this.ants) {
        const d = Math.hypot(a.x - x, a.y - y);
        if (d > 34) continue;
        a.panic = this.range(1.5, 3.5) * (1 - d / 60); a.wait = 0; a.path = null; n++;
        if (a.carry && a.carry.what === 'food' && this.rand() < 0.3) a.carry = null;
      }
      return n;
    }
    describe(a) {
      if (a.queen) return a.moving ? 'Pacing the royal chamber.' : 'Laying eggs. She has never once gone upstairs.';
      if (a.panic > 0) return 'Running from an enormous finger.';
      if (a.carry) {
        const c = a.carry;
        if (c.what === 'grain') return 'Hauling sand up to the heap.';
        if (c.what === 'food') return 'Carrying ' + (c.kind === 'berry' ? 'berry' : c.kind === 'seed' ? 'a seed' : 'a crumb') + ' home, leaving a scent trail.';
        if (c.what === 'brood') return 'Moving ' + (c.ref.stage === 'egg' ? 'an egg' : 'a ' + c.ref.stage) + ' to the nursery.';
        if (c.what === 'meal') return 'Bringing dinner to a larva.';
        return 'Carrying ' + c.ref.name + ' to the graveyard.';
      }
      const t = a.task;
      if (!t) return 'Deciding what to do next.';
      if (t.type === 'dig') return a.path ? 'Heading to the dig.' : 'Prising a grain loose.';
      if (t.type === 'forage') return t.stage === 2 ? 'Found something tasty.' : t.scent ? 'Following a scent trail.' : 'Scouting for food.';
      if (t.type === 'nurse') return 'On her way to fetch an egg.';
      if (t.type === 'feed') return 'Fetching a snack for the larvae.';
      if (t.type === 'bury') return 'Going to collect ' + t.ref.name + '.';
      return a.path ? 'Pottering about at home.' : 'Having a sit down.';
    }

    // ================================================================ saving
    snapshot() {
      const rle = arr => { const out = []; let v = arr[0], n = 0; for (let i = 0; i < arr.length; i++) { if (arr[i] === v) n++; else { out.push(v, n); v = arr[i]; n = 1; } } out.push(v, n); return out; };
      const hex = arr => { let s = ''; for (let i = 0; i < arr.length; i++) s += String.fromCharCode(32 + (arr[i] >> 1)); return s; };
      const ant = a => ({ ...a, path: null, task: null, carry: null, panic: 0 });
      return {
        v: 1, seed: this.seed, cells: rle(this.cells), plan: rle(this.plan), tint: hex(this.tint), moist: hex(this.moist.map(m => m * 200)),
        ground: Array.from(this.ground), time: this.time, ticks: this.ticks, nextId: this.nextId, dumped: this.dumped, ex: this.ex, queenName: this.queenName,
        queen: ant(this.queen), ants: this.ants.map(ant), brood: this.brood.map(b => ({ ...b, held: false, claimed: 0 })),
        bits: this.bits.map(b => ({ ...b, claimed: 0 })), foods: this.foods, corpses: this.corpses.map(c => ({ ...c, held: false, claimed: 0 })), plants: this.plants,
        chambers: this.chambers, nodes: this.nodes, stats: this.stats, layT: this.layT, hunger: this.hunger, lastDawn: this.lastDawn
      };
    }
    restore(s) {
      if (s.v !== 1) throw new Error('unknown save');
      const un = (list, arr) => { let k = 0; for (let i = 0; i < list.length; i += 2) { arr.fill(list[i], k, k + list[i + 1]); k += list[i + 1]; } };
      un(s.cells, this.cells); un(s.plan, this.plan);
      for (let i = 0; i < W * H; i++) { this.tint[i] = (s.tint.charCodeAt(i) - 32) << 1; this.moist[i] = ((s.moist.charCodeAt(i) - 32) << 1) / 200; }
      this.ground.set(s.ground);
      for (const k of ['seed', 'time', 'ticks', 'nextId', 'dumped', 'ex', 'queenName', 'queen', 'ants', 'brood', 'bits', 'foods', 'corpses', 'plants', 'chambers', 'nodes', 'stats', 'layT', 'hunger', 'lastDawn']) this[k] = s[k];
      for (const b of this.bits) this.occ[b.slot] = 1;
      for (const b of this.brood) if (b.slot >= 0) { this.occ[b.slot] = 1; b.x = b.slot % W; b.y = (b.slot / W) | 0; }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.updateNear(x, y);
      this.survey();
    }
  }

  Object.assign(Terrarium, { W, H, AIR, SOIL, LOOSE, STONE, DAY });
  if (typeof module !== 'undefined') module.exports = Terrarium; else root.Terrarium = Terrarium;
})(this);
