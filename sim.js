/* The colony, in three dimensions. No drawing in here; see test.html. */
(function (root) {
  'use strict';

  const W = 160, H = 92, D = 112, N = W * H * D;   // x across, y up, z towards you
  const SY = W, SZ = W * H;
  const AIR = 0, SOIL = 1, LOOSE = 2, STONE = 3;
  const DAY = 300, MAX_POP = 600, MAX_ROOMS = 80;

  const NAMES = ('Pip Marjoram Dot Clove Biscuit Hazel Tansy Juniper Bean Olive Sorrel Peppercorn Mabel Fig Wren Nettle ' +
    'Truffle Button Saffron Ida Poppy Crumb Thimble Maple Dill Bramble Opal Pickle Fern Agnes Turnip Sesame Lark Nutmeg ' +
    'Posy Quill Radish Beryl Twig Clementine Barley Moss Edith Pebble Rue Acorn Tilly Cricket Plum Sage Hettie Lentil ' +
    'Bristle Yarrow Mint Dulcie Parsnip Cinder Willa Chive Mote Ginger Beatrix Oat Teasel Ruby Bobbin Kale Fennel Winnie ' +
    'Spindle Anise Greta Pumpkin Tuppence Ivy Basil Minnow Cassia Dora Burdock Speck Rosehip Marlow Sprig Trudy Caraway ' +
    'Flint Vera Damson Tuffet Hyssop Nell Pippin Gorse Lottie Quince Sparrow').split(' ');
  const QUEENS = 'Odette Philippa Wilhelmina Cordelia Theodora Marguerite Augusta Henrietta Isolde Leopoldine'.split(' ');

  const NB = []; // 6 faces, then 12 edges
  for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const m = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
    if (m === 1 || m === 2) NB.push({ dx, dy, dz, o: dx + dy * SY + dz * SZ, c: m === 1 ? 10 : 14 });
  }
  NB.sort((a, b) => a.c - b.c);
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const X = i => i % W, Y = i => ((i / W) | 0) % H, Z = i => (i / SZ) | 0;
  const at = (x, y, z) => x + y * SY + z * SZ;

  class Terrarium {
    constructor(seed, saved) {
      this.seed = (seed === undefined ? (Math.random() * 1e9) | 0 : seed) >>> 0;
      this.cells = new Uint8Array(N);
      this.tint = new Uint8Array(N);       // which stratum a grain came from
      this.plan = new Uint8Array(N);       // where the colony wants air
      this.near = new Uint8Array(N);       // air you can cling on in
      this.occ = new Uint8Array(N);        // larder / nursery slots in use
      this.parent = new Int32Array(N).fill(-1); // every foothold knows the next step towards the front door
      this.dist = new Int32Array(N);
      this.mark = new Int32Array(N); this.markId = 0; this.markPos = new Int32Array(N);
      this.ground = new Uint8Array(W * D); // original ground level
      this.top = new Uint8Array(W * D);    // first air under open sky
      this.moist = new Float32Array(W * D);
      this.trail = new Float32Array(W * D);
      this.buckets = Array.from({ length: 32 }, () => []);
      this.dirty = new Set();
      this.front = []; this.fieldOld = true; this.fieldAt = -999; this.root = -1;

      this.time = 0; this.ticks = 0; this.nextId = 1;
      this.ants = []; this.brood = []; this.bits = []; this.foods = []; this.corpses = [];
      this.grains = []; this.drops = []; this.plants = []; this.chambers = []; this.nodes = []; this.doors = [];
      this.log = [];
      this.stats = { hatched: 0, died: 0, grains: 0, meals: 0, dug: 0 };
      this.layT = 4; this.hunger = 0; this.todo = 0; this.lastDawn = 0; this.jobs = {}; this.stuck = 0;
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
    solid(x, y, z) {
      if (y < 0) return true;
      if (y >= H) return false;
      if (x < 0 || z < 0 || x >= W || z >= D) return y < this.ground[clamp(x, 0, W - 1) + clamp(z, 0, D - 1) * W];
      return this.cells[at(x, y, z)] !== AIR;
    }
    set(x, y, z, type) {
      const i = at(x, y, z);
      if (this.cells[i] === type) return;
      this.cells[i] = type;
      this.dirty.add(i);
      const c = x + z * W;
      if (type !== AIR) { this.parent[i] = -1; if (y >= this.top[c]) this.top[c] = y + 1; }
      else if (y === this.top[c] - 1) { let t = y; while (t > 0 && this.cells[at(x, t - 1, z)] === AIR) t--; this.top[c] = t; }
      for (let zz = z - 1; zz <= z + 1; zz++) for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) this.updateNear(xx, yy, zz);
      this.fieldOld = true;
    }
    updateNear(x, y, z) {
      if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) return;
      const i = at(x, y, z);
      let v = 0;
      if (this.cells[i] === AIR) {
        scan: for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (this.solid(x + dx, y + dy, z + dz)) { v = 1; break scan; }
        }
      }
      this.near[i] = v;
      if (v && this.parent[i] < 0 && i !== this.root) { // newly opened: borrow a neighbour's directions until the next survey
        for (const n of NB) {
          const xx = x + n.dx, yy = y + n.dy, zz = z + n.dz;
          if (xx < 0 || yy < 0 || zz < 0 || xx >= W || yy >= H || zz >= D) continue;
          const j = i + n.o;
          if (this.near[j] && (this.parent[j] >= 0 && this.parent[j] !== i || j === this.root)) { this.parent[i] = j; break; }
        }
      }
    }
    topAt(x, z) { return this.top[clamp(x | 0, 0, W - 1) + clamp(z | 0, 0, D - 1) * W]; }
    groundAt(x, z) { return this.ground[clamp(x | 0, 0, W - 1) + clamp(z | 0, 0, D - 1) * W]; }
    doorNear(x, z, r) { for (const d of this.doors) if ((d.x - x) ** 2 + (d.z - z) ** 2 < r * r) return d; return null; }

    layers() { // the undisturbed strata, rebuilt from three saved numbers
      const [p1, p2, p3] = this.wave, bands = [0, 4, 17, 30, 43];
      for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
        const c = x + z * W;
        const g = this.ground[c] = Math.round(58 + Math.sin(x * 0.045 + p1) * Math.cos(z * 0.05 + p2) * 2.2 + Math.sin(x * 0.12 + z * 0.09 + p3) * 0.8);
        const lim = bands.map((b, k) => b + (k > 1 ? 1 : 0.3) * (Math.sin(x * 0.05 + z * 0.03 + p3 + k * 2) * 2.4 + Math.sin(z * 0.08 - x * 0.02 + p1 * k) * 2));
        for (let y = 0; y < g; y++) {
          const depth = g - 1 - y;
          let k = 0;
          for (let b = 1; b < 5; b++) if (depth > lim[b]) k = b;
          const h = Math.imul(at(x, y, z) ^ 0x5bd1e995, 0x27d4eb2d) >>> 0;
          this.tint[at(x, y, z)] = k * 40 + (h >>> 8) % 40;
        }
      }
    }
    allNear() {
      for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
        let t = H; while (t > 0 && this.cells[at(x, t - 1, z)] === AIR) t--;
        this.top[x + z * W] = t;
      }
      for (let i = 0; i < N; i++) if (this.cells[i] === AIR) { const x = X(i), y = Y(i), z = Z(i); if (y < 66 || y < this.topAt(x, z) + 14) this.updateNear(x, y, z); }
    }
    generate(old) {
      this.wave = [this.rand() * 9, this.rand() * 9, this.rand() * 9];
      this.layers();
      for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) for (let y = this.ground[x + z * W] - 1; y >= 0; y--) this.cells[at(x, y, z)] = SOIL;
      this.moist.fill(0.12);
      const dx = Math.round(W / 2 + this.range(-14, 14)), dz = Math.round(D / 2 + this.range(-8, 10)), g = this.groundAt(dx, dz);
      for (let n = 0; n < 34; n++) {
        const cx = this.range(4, W - 4), cy = this.range(4, 44), cz = this.range(4, D - 4), rx = this.range(2.5, 6), ry = this.range(2, 4), rz = this.range(2.5, 6);
        if (Math.hypot(cx - dx, cz - dz) < 26 && cy > 22) continue;
        for (let z = Math.ceil(cz - rz); z <= cz + rz; z++) for (let y = Math.ceil(cy - ry); y <= cy + ry; y++) for (let x = Math.ceil(cx - rx); x <= cx + rx; x++) {
          if (x < 0 || y < 0 || z < 0 || x >= W || z >= D) continue;
          if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2 <= 1) this.cells[at(x, y, z)] = STONE;
        }
      }
      // The founding burrow: a shaft and one room for the queen.
      this.doors.push({ x: dx, z: dz, dumped: 0 });
      const a = this.rand() * 6.28, c = Math.cos(a), s = Math.sin(a);
      this.planLine(dx, g + 1, dz, dx + c * 3, g - 13, dz + s * 3, 2.3);
      this.planLine(dx + c * 3, g - 13, dz + s * 3, dx + c * 13, g - 17, dz + s * 13, 2.1);
      this.planChamber(dx + c * 17, g - 17, dz + s * 17, 8.5, 4.4, 8, 'queen');
      let dug = 0;
      for (let i = 0; i < N; i++) if (this.plan[i] && this.cells[i] === SOIL) { this.cells[i] = AIR; dug++; }
      this.allNear();
      for (let n = 0; n < dug / 4; n++) { const p = this.dumpSpot(this.doors[0]); this.grains.push({ x: p.x, y: 80, z: p.z, vy: 0, tint: this.pick([10, 50, 60, 70]) }); this.doors[0].dumped++; if (n % 8 === 0) this.stepGrains(0.4); }
      for (let i = 0; i < 300 && this.grains.length; i++) this.stepGrains(1 / 10);
      this.field(); this.survey();

      const q = this.chambers[0];
      this.queenName = old || this.pick(QUEENS);
      this.queen = this.makeAnt(this.foothold(q.x, q.y - 2, q.z, 6), true);
      this.queen.name = 'Queen ' + this.queenName;
      for (let i = 0; i < 16; i++) {
        const b = this.makeAnt(this.foothold(q.x + this.range(-5, 5), q.y - 2, q.z + this.range(-5, 5), 6));
        b.born = -this.range(0.1, 0.5) * b.life;
      }
      for (let i = 0; i < 6; i++) this.layEgg();
      for (let i = 0; i < 16; i++) this.storeBit(this.pick(['seed', 'crumb']));
      for (let n = 0; n < 60 && this.plants.length < 8; n++) {
        const x = Math.round(this.range(7, W - 7)), z = Math.round(this.range(7, D - 7));
        if (this.canSprout(x, z)) this.plants.push(this.makePlant(x, z, this.range(0.5, 1)));
      }
      this.dropFood('crumb', dx + 26 * (this.rand() < 0.5 ? -1 : 1), dz + this.range(-12, 12));
      this.expand();
      this.say(old ? 'Queen ' + old + ' has moved into the big tank. Drag to look around.' : 'Queen ' + this.queenName + ' has settled in. Drag to look around.');
    }

    // ================================================================ blueprints
    stampBall(cx, cy, cz, r) {
      for (let z = Math.floor(cz - r); z <= cz + r; z++) for (let y = Math.floor(cy - r); y <= cy + r; y++) for (let x = Math.floor(cx - r); x <= cx + r; x++) {
        if (x < 3 || x >= W - 3 || z < 3 || z >= D - 3 || y < 3 || y >= H) continue;
        if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 <= r * r) this.plan[at(x, y, z)] = 1;
      }
    }
    planLine(x0, y0, z0, x1, y1, z1, r) {
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, len = Math.hypot(dx, dy, dz) || 1;
      // two directions to wander in
      let ux = -dz, uy = 0, uz = dx, ul = Math.hypot(ux, uz);
      if (ul < 0.01) { ux = 1; uz = 0; ul = 1; } ux /= ul; uz /= ul;
      const vx = (dy * uz - dz * uy) / len, vy = (dz * ux - dx * uz) / len, vz = (dx * uy - dy * ux) / len;
      const amp = Math.min(3.4, len * 0.09), p = this.rand() * 6, q = this.rand() * 6, k = this.range(1.4, 2.6), m = this.range(1, 2.2);
      for (let d = 0; d <= len; d += 0.5) {
        const t = d / len, env = Math.sin(t * Math.PI) * amp, a = Math.sin(t * Math.PI * k + p) * env, b = Math.sin(t * Math.PI * m + q) * env * 0.6;
        const x = x0 + dx * t + ux * a + vx * b, y = y0 + dy * t + uy * a + vy * b, z = z0 + dz * t + uz * a + vz * b;
        this.stampBall(x, y, z, r * (0.95 + 0.1 * Math.sin(d * 0.9 + p)));
        if (d % 4 === 0) this.nodes.push({ x, y, z });
      }
    }
    planChamber(cx, cy, cz, rx, ry, rz, kind) {
      const slots = [];
      for (let z = Math.ceil(cz - rz); z <= cz + rz; z++) for (let y = Math.ceil(cy - ry * 0.55); y <= cy + ry; y++) for (let x = Math.ceil(cx - rx); x <= cx + rx; x++) {
        if (x < 3 || x >= W - 3 || z < 3 || z >= D - 3 || y < 3) continue;
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + ((z - cz) / rz) ** 2 > 1) continue;
        const i = at(x, y, z);
        this.plan[i] = 1; slots.push([i, y * 4 + Math.hypot(x - cx, z - cz)]); // bottom first, heaped in the middle
      }
      slots.sort((a, b) => a[1] - b[1]);
      this.chambers.push({ x: cx, y: cy, z: cz, rx, ry, rz, kind, slots: slots.map(s => s[0]), size: slots.length, open: false });
      for (let k = 0; k < 8; k++) { const a = k / 8 * 6.283; this.nodes.push({ x: cx + Math.cos(a) * rx * 0.95, y: cy - ry * 0.1, z: cz + Math.sin(a) * rz * 0.95 }); }
    }
    clearRun(a, b, skip) { // is there undisturbed soil all the way along?
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, len = Math.hypot(dx, dy, dz);
      for (let d = 0; d < len; d += 1.5) {
        const px = a.x + dx * d / len, py = a.y + dy * d / len, pz = a.z + dz * d / len, check = d > 7 && d < len - skip;
        for (let oz = -4; oz <= 4; oz += 2) for (let oy = -4; oy <= 4; oy += 2) for (let ox = -4; ox <= 4; ox += 2) {
          const x = Math.round(px + ox), y = Math.round(py + oy), z = Math.round(pz + oz);
          if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) continue;
          const i = at(x, y, z);
          if (this.cells[i] === STONE || (check && this.plan[i])) return false;
        }
      }
      return true;
    }
    expand() { // look for undisturbed ground to put a new room in
      const n = this.chambers.length, count = k => this.chambers.filter(c => c.kind === k).length;
      const kind = n % 6 === 5 ? 'hall' : count('larder') <= count('nursery') ? 'larder' : 'nursery';
      const d0 = this.doors[0], reach = 24 + n * 3.2, big = Math.min(1.25, 0.55 + n * 0.05);
      let best = null;
      for (let t = 0; t < 70; t++) {
        const shy = this.stuck > 4 ? 0.7 : 1, rx = this.range(6.5, 11) * big * shy, ry = this.range(3.6, 5) * (0.75 + big * 0.25) * shy, rz = this.range(6.5, 11) * big * shy;
        const an = this.rand() * 6.283, rr = Math.sqrt(this.rand()) * reach;
        const cx = d0.x + Math.cos(an) * rr, cz = d0.z + Math.sin(an) * rr;
        if (cx < rx + 6 || cx > W - rx - 6 || cz < rz + 6 || cz > D - rz - 6) continue;
        const g = this.groundAt(cx, cz), cy = this.range(Math.max(7, g - 22 - n * 2.2), g - 10);
        let ok = true;
        for (let z = Math.floor(cz - rz - 4); ok && z <= cz + rz + 4; z += 2) for (let y = Math.floor(cy - ry - 3); ok && y <= cy + ry + 3; y += 2) for (let x = Math.floor(cx - rx - 4); x <= cx + rx + 4; x += 2) {
          if (x < 0 || y < 0 || z < 0 || x >= W || y >= H || z >= D) continue;
          const i = at(x, y, z);
          if (this.plan[i] || this.cells[i] === STONE) { ok = false; break; }
        }
        if (!ok) continue;
        const c = { x: cx, y: cy, z: cz, rx, ry, rz };
        const cand = this.nodes.filter(nd => nd.y < g - 7).map(nd => ({ nd, d: Math.hypot(nd.x - cx, (nd.y - cy) * 1.3, nd.z - cz) + this.rand() * 8 })).filter(o => o.d > Math.max(rx, rz) + 5).sort((a, b) => a.d - b.d);
        for (let k = 0; k < 5 && k < cand.length; k++) {
          const score = cand[k].d + rr * 0.15;
          if (best && score >= best.score) break;
          if (this.clearRun(cand[k].nd, c, 0)) { best = { score, nd: cand[k].nd, c }; break; }
        }
      }
      if (!best) { this.stuck++; return false; }
      this.stuck = Math.max(0, this.stuck - 2);
      const { nd, c } = best;
      const others = this.rand() < 0.4 ? this.nodes.filter(o => { const d = Math.hypot(o.x - c.x, o.y - c.y, o.z - c.z); return d > 16 && d < 36 && Math.hypot(o.x - nd.x, o.y - nd.y, o.z - nd.z) > 20; }) : [];
      let link = null;
      for (let k = 0; k < 8 && others.length && !link; k++) { const o = this.pick(others); if (this.clearRun(o, c, 0)) link = o; }
      this.planLine(nd.x, nd.y, nd.z, c.x, c.y, c.z, this.range(1.9, 2.3));
      if (link) this.planLine(link.x, link.y, link.z, c.x, c.y, c.z, 1.9); // a back passage, so the hive loops
      this.planChamber(c.x, c.y, c.z, c.rx, c.ry, c.rz, kind);
      this.fieldOld = true;
      this.say(kind === 'hall' ? 'The diggers are opening up a great hall.' : 'The diggers have started on a new ' + kind + '.');
      return true;
    }
    newDoor() { // a second way out, dug from underneath
      for (let t = 0; t < 60; t++) {
        const nd = this.pick(this.nodes), x = nd.x + this.range(-9, 9), z = nd.z + this.range(-9, 9), g = this.groundAt(x, z);
        if (nd.y > g - 8 || nd.y < g - 34 || x < 24 || x > W - 24 || z < 22 || z > D - 22 || this.doorNear(x, z, 38)) continue;
        if (this.plants.some(p => Math.hypot(p.x - x, p.z - z) < 8)) continue;
        if (!this.clearRun(nd, { x, y: g + 1, z }, 0)) continue;
        this.planLine(nd.x, nd.y, nd.z, x, g + 1, z, 2.3);
        this.doors.push({ x: Math.round(x), z: Math.round(z), dumped: 0 });
        this.fieldOld = true;
        this.say('They are digging another way out.');
        return true;
      }
      return false;
    }
    survey() {
      let todo = 0;
      const { plan, cells } = this;
      for (let i = 0; i < N; i++) if (plan[i] && (cells[i] === SOIL || cells[i] === LOOSE)) todo++;
      this.todo = todo;
      for (const c of this.chambers) {
        let open = 0;
        for (const i of c.slots) if (cells[i] === AIR) open++;
        const was = c.open;
        c.open = open > c.slots.length * 0.75;
        if (c.open && !was && this.time > 5) this.say(c.kind === 'hall' ? 'The great hall is finished.' : 'A new ' + c.kind + ' is open for business.');
      }
      const n = this.chambers.length, pop = this.ants.length;
      if (todo < 40 + pop * 5 && n < Math.min(MAX_ROOMS, 3 + pop / 5) && (this.stuck < 8 || this.rand() < 0.08)) this.expand();
      if (this.doors.length < 1 + (n > 12) + (n > 28) && this.rand() < 0.2) this.newDoor();
      if (todo < 5 && this.time > 90 && this.rand() < 0.12) this.caveIn();
    }
    caveIn() { // a pinch of sand comes loose from a ceiling, so there is always tidying to do
      const c = this.pick(this.chambers), x0 = c.x + this.range(-0.6, 0.6) * c.rx, z0 = c.z + this.range(-0.6, 0.6) * c.rz;
      for (let n = 0; n < 24; n++) {
        const x = Math.round(x0 + this.range(-2.5, 2.5)), z = Math.round(z0 + this.range(-2.5, 2.5));
        let y = Math.round(c.y);
        if (this.solid(x, y, z)) continue;
        while (y < H && !this.solid(x, y + 1, z)) y++;
        if (y >= this.groundAt(x, z)) continue;
        this.grains.push({ x, y, z, vy: 0, tint: this.tint[at(x, y + 1, z)] });
        if (n % 4 === 0) { // the heaps weather by about what will be added to them
          const hx = Math.round(this.range(4, W - 5)), hz = Math.round(this.range(4, D - 5)), hy = this.topAt(hx, hz) - 1;
          if (hy >= this.groundAt(hx, hz) && this.cells[at(hx, hy, hz)] === LOOSE) this.set(hx, hy, hz, AIR);
        }
      }
    }

    // ================================================================ finding the way
    // One shortest-path tree, rooted at the front door, covers every foothold in the
    // tank. A route is: up my branch until it meets yours, then down.
    field() {
      const { near, cells, dist, parent, plan, buckets } = this, d0 = this.doors[0];
      parent.fill(-1);
      this.fieldOld = false; this.fieldAt = this.ticks;
      this.root = -1;
      this.root = this.foothold(d0.x, this.groundAt(d0.x, d0.z) - 5, d0.z, 9, true);
      if (this.root < 0) return;
      dist.fill(1e9);
      for (const b of buckets) b.length = 0;
      const front = this.front = [];
      dist[this.root] = 0; buckets[0].push(this.root);
      let live = 1;
      for (let d = 0; live > 0; d++) {
        const b = buckets[d & 31];
        for (let q = 0; q < b.length; q++) {
          const i = b[q]; live--;
          if (dist[i] !== d) continue;
          const x = i % W, y = ((i / W) | 0) % H, z = (i / SZ) | 0;
          let dig = false;
          for (let k = 0; k < 18; k++) {
            const n = NB[k], xx = x + n.dx, yy = y + n.dy, zz = z + n.dz;
            if (xx < 0 || yy < 0 || zz < 0 || xx >= W || yy >= H || zz >= D) continue;
            const j = i + n.o;
            if (!near[j]) { if (k < 6 && plan[j] && (cells[j] === SOIL || cells[j] === LOOSE)) dig = true; continue; }
            const nd = d + n.c + ((j * 7 ^ j >> 5) & 3); // a little noise, so roads are not ruler-straight
            if (dist[j] <= nd) continue;
            dist[j] = nd; parent[j] = i;
            buckets[nd & 31].push(j); live++;
          }
          if (dig) front.push(i);
        }
        b.length = 0;
      }
    }
    foothold(x, y, z, r = 3, any) { // nearest reachable place to stand
      x = clamp(Math.round(x), 0, W - 1); y = clamp(Math.round(y), 0, H - 1); z = clamp(Math.round(z), 0, D - 1);
      for (let s = 0; s <= r; s++) {
        let best = -1, bd = 1e9;
        for (let dz = -s; dz <= s; dz++) for (let dy = -s; dy <= s; dy++) for (let dx = -s; dx <= s; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) !== s) continue;
          const xx = x + dx, yy = y + dy, zz = z + dz;
          if (xx < 0 || yy < 0 || zz < 0 || xx >= W || yy >= H || zz >= D) continue;
          const i = at(xx, yy, zz), d = dx * dx + dy * dy + dz * dz;
          if (this.near[i] && d < bd && (any || this.parent[i] >= 0 || i === this.root)) { bd = d; best = i; }
        }
        if (best >= 0) return best;
      }
      return -1;
    }
    chain(i) {
      const out = [i];
      while (i !== this.root) {
        i = this.parent[i];
        if (i < 0 || this.cells[i] !== AIR || out.length > 1500) { this.fieldOld = true; return null; }
        out.push(i);
      }
      return out;
    }
    local(from, to, max) { // short hops get a proper search
      const { near, mark, markPos, buckets, dist2 = this.dist2 = new Int32Array(N) } = this, id = ++this.markId;
      for (const b of buckets) b.length = 0;
      mark[from] = id; dist2[from] = 0; markPos[from] = -1; buckets[0].push(from);
      let live = 1, seen = 0;
      for (let d = 0; live > 0; d++) {
        const b = buckets[d & 31];
        for (let q = 0; q < b.length; q++) {
          const i = b[q]; live--;
          if (dist2[i] !== d) continue;
          if (i === to) { const p = []; for (let j = i; j !== -1; j = markPos[j]) p.push(j); return p.reverse(); }
          if (++seen > max) return null;
          const x = i % W, y = ((i / W) | 0) % H, z = (i / SZ) | 0;
          for (let k = 0; k < 18; k++) {
            const n = NB[k], xx = x + n.dx, yy = y + n.dy, zz = z + n.dz;
            if (xx < 0 || yy < 0 || zz < 0 || xx >= W || yy >= H || zz >= D) continue;
            const j = i + n.o, nd = d + n.c;
            if (!near[j] || (mark[j] === id && dist2[j] <= nd)) continue;
            mark[j] = id; dist2[j] = nd; markPos[j] = i; buckets[nd & 31].push(j); live++;
          }
        }
        b.length = 0;
      }
      return null;
    }
    route(from, to) {
      if (from === to) return [from];
      if (Math.abs(X(from) - X(to)) < 11 && Math.abs(Y(from) - Y(to)) < 11 && Math.abs(Z(from) - Z(to)) < 11) { const p = this.local(from, to, 900); if (p) return p; }
      const A = this.chain(from), B = A && this.chain(to);
      if (!B) return null;
      const { mark, markPos } = this, id = ++this.markId;
      for (let k = A.length - 1; k >= 0; k--) { mark[A[k]] = id; markPos[A[k]] = k; }
      for (let k = 0; k < B.length; k++) {
        const b = B[k], x = X(b), y = Y(b), z = Z(b);
        let join = -1;
        if (k % 2 === 0) for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx, yy = y + dy, zz = z + dz;
          if (xx < 0 || yy < 0 || zz < 0 || xx >= W || yy >= H || zz >= D) continue;
          const j = at(xx, yy, zz);
          if (mark[j] === id && (join < 0 || markPos[j] < join)) join = markPos[j];
        } else if (mark[b] === id) join = markPos[b];
        if (join >= 0) { const p = A.slice(0, join + 1); for (let q = k; q >= 0; q--) p.push(B[q]); return p; }
      }
      return A.concat(B.reverse());
    }
    go(a, to) {
      a.roam = null; a.path = null; a.pi = 0; a.prog = 0;
      if (to < 0) return false;
      if (this.parent[a.c] < 0 && a.c !== this.root) { const f = this.foothold(X(a.c), Y(a.c), Z(a.c), 5); if (f < 0) return false; a.c = f; }
      a.path = this.route(a.c, to);
      return !!a.path;
    }
    goNear(a, x, y, z, r = 3) { return this.go(a, this.foothold(x, y, z, r)); }
    goSurface(a, x, z) { x = clamp(Math.round(x), 3, W - 4); z = clamp(Math.round(z), 3, D - 4); return this.goNear(a, x, this.topAt(x, z), z, 2); }

    // ================================================================ ants
    makeAnt(c, queen) {
      if (c < 0) c = this.root;
      const caste = queen ? 'queen' : this.ants.length > 45 && this.rand() < 0.12 ? 'soldier' : 'worker';
      const a = {
        id: this.nextId++, queen: !!queen, caste, name: this.pick(NAMES), c, x: X(c) + 0.5, y: Y(c) + 0.5, z: Z(c) + 0.5,
        fx: this.rand() - 0.5, fy: 0, fz: this.rand() - 0.5, path: null, roam: null, pi: 0, prog: 0, phase: this.rand() * 6, pace: this.range(0.88, 1.12),
        size: queen ? 1.9 : caste === 'soldier' ? this.range(1.35, 1.5) : this.range(0.88, 1.06), hue: this.rand(), born: this.time, life: this.range(1000, 1700),
        wait: this.rand() * 2, task: null, carry: null, moving: false, meet: 0, panic: 0, tip: null, done: { grains: 0, food: 0, brood: 0 }
      };
      if (!queen) this.ants.push(a);
      return a;
    }
    grown(a) { return a.queen ? 1 : Math.min(1, 0.55 + (this.time - a.born) / 100 * 0.45); } // hatchlings start small
    freeSlot(kind) {
      const order = kind === 'larder' ? ['larder', 'hall', 'nursery', 'queen'] : ['nursery', 'queen'];
      let k = 0;
      for (const want of order) {
        for (const c of this.chambers) {
          if (c.kind !== want || (!c.open && want !== 'queen')) continue;
          const lim = c.size * (want === kind ? 0.34 : 0.1);
          for (let n = 0; n < lim; n++) { const i = c.slots[n]; if (this.cells[i] === AIR && !this.occ[i]) return i; }
        }
        k++;
      }
      return -1;
    }
    storeBit(kind) {
      const i = this.freeSlot('larder');
      if (i < 0) return false;
      this.occ[i] = 1;
      this.bits.push({ slot: i, kind, claimed: 0 });
      return true;
    }
    takeBit(b) {
      const n = this.bits.indexOf(b);
      if (n < 0) return false;
      this.bits[n] = this.bits[this.bits.length - 1]; this.bits.pop(); this.occ[b.slot] = 0;
      return true;
    }
    layEgg() {
      const q = this.queen;
      this.brood.push({ id: this.nextId++, x: q.x - q.fx * 4 + this.range(-1.5, 1.5), y: q.y, z: q.z - q.fz * 4 + this.range(-1.5, 1.5), stage: 'egg', age: 0, fed: 0, slot: -1, held: false, claimed: 0, rot: this.rand() * 6 });
    }

    step(dt) {
      this.time += dt;
      const T = ++this.ticks;
      if (this.fieldOld && T - this.fieldAt > 45) this.field();
      this.stepGrains(dt); this.stepDrops(dt); this.stepFoods(dt);
      if (T % 15 === 0) { this.stepSurface(); this.greetings(); this.count(); }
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
        if (c.age > 420) this.corpses.splice(n, 1); else if (!c.held) this.settle(c, dt);
      }
      const dawn = Math.floor(this.time / DAY + 0.08);
      if (dawn > this.lastDawn) {
        this.lastDawn = dawn;
        for (let i = 0; i < 260; i++) this.drops.push({ x: this.range(1, W - 1), y: H + this.range(0, 90), z: this.range(1, D - 1), vy: 12 });
        this.say('Morning. Condensation is dripping off the lid.');
      }
    }
    count() { const j = {}; for (const a of this.ants) if (a.task) j[a.task.type] = (j[a.task.type] || 0) + 1; this.jobs = j; }
    get tod() { return (this.time / DAY + 0.3) % 1; } // 0 = midnight, .5 = noon
    get day() { return Math.floor(this.time / DAY + 0.3) + 1; }
    get night() { const t = this.tod; return t < 0.22 || t > 0.82; }

    crawl(a, dt) {
      const p = a.path;
      a.prog += (a.queen ? 3 : a.panic > 0 ? 24 : a.carry ? 11 : 14) * a.pace * dt;
      a.moving = true;
      while (a.pi < p.length - 1) {
        const i = p[a.pi], j = p[a.pi + 1];
        if (this.cells[j] !== AIR) { a.path = null; a.moving = false; return; }
        const x = X(i), y = Y(i), z = Z(i), dx = X(j) - x, dy = Y(j) - y, dz = Z(j) - z, len = Math.hypot(dx, dy, dz);
        if (a.prog < len) { const t = a.prog / len; this.glide(a, x + dx * t + 0.5, y + dy * t + 0.5, z + dz * t + 0.5, dt); return; }
        a.prog -= len; a.pi++; a.c = j;
        if (a.carry && a.carry.what === 'food') { const c = X(j) + Z(j) * W; if (Y(j) >= this.top[c]) this.trail[c] = Math.min(8, this.trail[c] + 1); }
      }
      a.path = null; a.prog = 0; a.moving = false;
    }
    glide(a, tx, ty, tz, dt) {
      const k = Math.min(1, dt * 11), dx = (tx - a.x) * k, dy = (ty - a.y) * k, dz = (tz - a.z) * k, l = Math.hypot(dx, dy, dz);
      a.x += dx; a.y += dy; a.z += dz;
      a.phase += l * 2.4 / a.size;
      if (l > 0.02) { const q = Math.min(1, dt * 10); a.fx += (dx / l - a.fx) * q; a.fy += (dy / l - a.fy) * q; a.fz += (dz / l - a.fz) * q; }
    }
    wanderStep(a, dt) { // over open ground, one step at a time
      const r = a.roam, v = (a.panic > 0 ? 24 : 13) * a.pace * dt;
      r.ang += (this.rand() - 0.5) * 9 * dt;
      let nx = r.x + Math.cos(r.ang) * v, nz = r.z + Math.sin(r.ang) * v;
      if (nx < 4 || nx > W - 4 || nz < 4 || nz > D - 4) { r.ang = Math.atan2(D / 2 - r.z, W / 2 - r.x) + this.range(-0.9, 0.9); return; }
      const t = this.topAt(nx, nz), here = Y(a.c);
      if (Math.abs(t - here) > 3 || this.doorNear(nx, nz, 4.5)) { r.ang += this.range(1.2, 2.6); return; }
      r.x = nx; r.z = nz; a.moving = true;
      a.c = at(nx | 0, t, nz | 0);
      this.glide(a, nx, t + 0.5, nz, dt);
    }
    startRoam(a, ang) { a.path = null; a.roam = { x: X(a.c) + 0.5, z: Z(a.c) + 0.5, ang }; }

    stepAnt(a, dt) {
      if (this.cells[a.c] !== AIR) { const f = this.foothold(X(a.c), Y(a.c), Z(a.c), 8, true); a.c = f < 0 ? this.root : f; a.path = null; a.roam = null; }
      if (a.meet > 0) a.meet -= dt;
      if (a.panic > 0) {
        a.panic -= dt;
        if (!a.path && !a.roam) { const f = this.foothold(X(a.c) + this.range(-12, 12), Y(a.c) + this.range(-6, 6), Z(a.c) + this.range(-12, 12), 4); if (!this.go(a, f)) a.panic = 0; }
      }
      if (a.wait > 0 && a.panic <= 0) { a.wait -= dt; a.moving = false; this.glide(a, X(a.c) + 0.5, Y(a.c) + 0.5, Z(a.c) + 0.5, dt); }
      else if (a.path) this.crawl(a, dt);
      else {
        if (a.roam) this.wanderStep(a, dt); else { a.moving = false; this.glide(a, X(a.c) + 0.5, Y(a.c) + 0.5, Z(a.c) + 0.5, dt); }
        if (a.panic <= 0) this.think(a, dt);
      }
      if (a.carry && a.carry.ref) { const r = a.carry.ref; r.x = a.x + a.fx * 2.4 * a.size; r.y = a.y + a.fy * 2.4 * a.size + 0.3; r.z = a.z + a.fz * 2.4 * a.size; }
    }
    drop(a) { // let go of whatever she has, wherever she is
      const c = a.carry; a.carry = null;
      if (!c) return;
      if (c.what === 'grain') this.grains.push({ x: X(a.c), y: Y(a.c), z: Z(a.c), vy: 0, tint: c.tint });
      else if (c.ref) { c.ref.held = false; c.ref.claimed = 0; c.ref.x = a.x; c.ref.y = a.y; c.ref.z = a.z; }
    }
    die(a, n) {
      this.drop(a);
      this.ants.splice(n, 1);
      this.stats.died++;
      this.corpses.push({ x: a.x, y: a.y, z: a.z, fx: a.fx, fz: a.fz, name: a.name, size: a.size, age: 0, held: false, claimed: 0, laid: false });
      const d = a.done, best = Math.max(d.grains, d.food, d.brood);
      this.say(a.name + ' has died of old age' + (best < 3 ? '.' : best === d.grains ? ', ' + d.grains + ' loads of sand to her name.'
        : best === d.food ? ', having carried home ' + d.food + ' meals.' : ', having raised ' + d.brood + ' of her sisters.'));
    }

    choose(a) {
      const old = (this.time - a.born) / a.life, r = () => this.rand(), t = this.time, pop = this.ants.length, jobs = this.jobs;
      if (a.carry) { // interrupted mid-errand: pick up where she left off
        const w = a.carry.what;
        if (w === 'grain') return { type: 'dig', stage: 2 };
        if (w === 'food') return { type: 'forage', stage: 3 };
        this.drop(a);
      }
      if (r() < 0.3) {
        const c = this.corpses.find(c => !c.laid && !c.held && c.claimed < t && c.age > 8);
        if (c) { c.claimed = t + 60; return { type: 'bury', stage: 0, ref: c }; }
      }
      if (a.caste !== 'soldier' && r() < (old < 0.4 ? 0.9 : 0.35)) {
        if (this.chambers.some(c => c.kind === 'nursery' && c.open)) {
          const e = this.brood.find(b => b.slot < 0 && !b.held && b.claimed < t && b.age > 5);
          if (e) { e.claimed = t + 60; return { type: 'nurse', stage: 0, ref: e }; }
        }
        const l = this.brood.find(b => b.stage === 'larva' && b.fed < 2 && !b.held && b.claimed < t && b.age > b.fed * 18);
        if (l) {
          let f = null;
          for (let k = 0; k < 12 && this.bits.length; k++) { const b = this.pick(this.bits); if (b.claimed < t) { f = b; break; } }
          if (f) { l.claimed = f.claimed = t + 60; return { type: 'feed', stage: 0, ref: l, bit: f }; }
        }
      }
      const lean = this.bits.length < pop * 0.8;
      const wantF = pop * (this.night ? 0.08 : lean ? 0.5 : this.bits.length > pop * 1.4 ? 0.07 : 0.22), wantD = Math.min(pop * (lean ? 0.42 : 0.6), 4 + this.todo / 18);
      if ((jobs.forage || 0) < wantF && r() < (old > 0.25 || lean ? 0.7 : 0.15)) return { type: 'forage', stage: 0 };
      if (this.todo > 0 && this.front.length && (jobs.dig || 0) < wantD && r() < 0.8) return { type: 'dig', stage: 0 };
      return { type: 'rest', stage: 0 };
    }

    think(a, dt) {
      const t = a.task || (a.task = this.choose(a));
      const quit = (wait = 0.3) => { a.task = null; a.path = null; a.roam = null; a.wait = wait + this.rand() * 0.4; };
      switch (t.type) {
        case 'dig': {
          if (t.stage === 0) { // the closest of a few faces that need work
            let best = -1, bd = 1e9;
            for (let k = 0; k < 7 && this.front.length; k++) {
              const i = this.pick(this.front), d = Math.abs(X(i) - X(a.c)) + Math.abs(Y(i) - Y(a.c)) + Math.abs(Z(i) - Z(a.c)) + this.rand() * 20;
              if (d < bd && this.near[i]) { bd = d; best = i; }
            }
            if (!this.go(a, best)) return quit(1.5);
            t.stage = 1;
          } else if (t.stage === 1) {
            const x = X(a.c), y = Y(a.c), z = Z(a.c), found = [];
            for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
              const xx = x + dx, yy = y + dy, zz = z + dz;
              if (xx < 0 || yy < 0 || zz < 0 || xx >= W || yy >= H || zz >= D) continue;
              const j = at(xx, yy, zz);
              if (this.plan[j] && (this.cells[j] === SOIL || this.cells[j] === LOOSE)) found.push([dx * dx + dy * dy + dz * dz + this.rand(), j]);
            }
            if (!found.length) return quit(0.05);
            found.sort((p, q) => p[0] - q[0]);
            const j = found[0][1];
            if (!t.bite) { a.fx = X(j) - x; a.fy = Y(j) - y; a.fz = Z(j) - z; }
            t.bite = (t.bite || 0) + 1;
            if (t.bite > 1) { // chew off a mouthful
              const tint = this.tint[j], n = Math.min(found.length, a.caste === 'soldier' ? 10 : 6);
              for (let k = 0; k < n; k++) this.dig(found[k][1]);
              this.stats.dug += n;
              if (t.bite > 3) { a.carry = { what: 'grain', tint }; t.stage = 2; return; }
            }
            a.wait = this.range(0.35, 0.7);
          } else if (t.stage === 2) {
            t.door = t.door || this.nearestDoor(a);
            const p = this.dumpSpot(t.door);
            if (!this.goSurface(a, p.x, p.z)) { this.drop(a); return quit(1); }
            t.stage = 3;
          } else {
            const x = X(a.c), z = Z(a.c);
            if (Y(a.c) < this.topAt(x, z) || this.doorNear(x, z, 4.5)) { t.stage = 2; if ((t.tries = (t.tries || 0) + 1) > 3) { this.drop(a); return quit(); } return; }
            for (let k = 0; k < 7; k++) this.grains.push({ x: clamp(x + Math.round(this.range(-1.4, 1.4)), 1, W - 2), y: Y(a.c) + 1 + k, z: clamp(z + Math.round(this.range(-1.4, 1.4)), 1, D - 2), vy: 0, tint: a.carry.tint });
            a.carry = null; a.done.grains++; this.stats.grains++; t.door.dumped += 7;
            quit(0.1);
          }
          break;
        }
        case 'forage': {
          if (t.stage === 0) {
            const d = this.nearestDoor(a, true), ang = this.scentAt(d, a);
            t.scent = ang.scent; t.ang = ang.a;
            if (!this.goSurface(a, d.x + Math.cos(t.ang) * 7, d.z + Math.sin(t.ang) * 7)) return quit(1);
            t.door = d; t.stage = 1;
          } else if (t.stage === 1) {
            if (!a.roam) { this.startRoam(a, t.ang); t.left = this.range(14, 34); t.look = 0; }
            t.left -= dt; t.look -= dt;
            if (t.look > 0) return;
            t.look = 0.12;
            const r = a.roam;
            let best = null, bd = 11;
            for (const f of this.foods) { if (f.amt <= 0 || !f.rest) continue; const d = Math.hypot(f.x - r.x, f.z - r.z); if (d < bd) { bd = d; best = f; } }
            if (best) { t.food = best; t.stage = 2; if (!this.goSurface(a, best.x, best.z)) return quit(); return; }
            const sn = o => { const x = r.x + Math.cos(r.ang + o) * 4, z = r.z + Math.sin(r.ang + o) * 4; return x < 0 || z < 0 || x >= W || z >= D ? 0 : this.trail[(x | 0) + (z | 0) * W]; };
            const l = sn(-0.6), m = sn(0), rr = sn(0.6), out = Math.atan2(r.z - t.door.z, r.x - t.door.x);
            if (Math.max(l, m, rr) > 0.25) {
              t.scent = true; t.left = Math.max(t.left, 4);
              r.ang += l > m && l > rr ? -0.45 : rr > m ? 0.45 : 0;
              if (Math.cos(r.ang - out) < -0.2) r.ang = out; // trails lead away from home
            } else if (t.scent) { t.scent = false; }
            if (this.rand() < 0.012) a.wait = this.range(0.2, 0.8); // stop and taste the air
            if (t.left < 0) { a.roam = null; t.type = 'rest'; t.stage = 0; }
          } else if (t.stage === 2) {
            if (!t.food || t.food.amt <= 0) { t.stage = 1; t.ang = this.rand() * 6.28; return; }
            if (!t.bite) { t.bite = 1; a.wait = this.range(0.4, 0.9); a.fx = t.food.x - a.x; a.fz = t.food.z - a.z; return; }
            if (Math.hypot(t.food.x - a.x, t.food.z - a.z) > 6) return quit(0);
            t.food.amt--;
            a.tip = t.food.amt > 2 ? { x: t.food.x, z: t.food.z } : null;
            a.carry = { what: 'food', kind: t.food.kind };
            t.stage = 3;
          } else if (t.stage === 3) {
            const s = this.freeSlot('larder');
            if (s < 0) { a.carry = null; return quit(1); } // full house: she eats it herself
            if (!this.goNear(a, X(s), Y(s), Z(s), 4)) return quit(1);
            t.stage = 4;
          } else {
            if (a.carry) { if (this.storeBit(a.carry.kind)) { a.done.food++; this.stats.meals++; } a.carry = null; }
            quit(0.1);
          }
          break;
        }
        case 'nurse': {
          const e = t.ref;
          if (this.brood.indexOf(e) < 0) return quit();
          if (t.stage === 0) { if (!this.goNear(a, e.x, e.y, e.z, 3)) return quit(1); t.stage = 1; }
          else if (t.stage === 1) {
            if (e.held) return quit();
            const s = this.freeSlot('nursery');
            if (s < 0) return quit(1);
            this.occ[s] = 1; e.slot = s; e.held = true; a.carry = { what: 'brood', ref: e };
            if (!this.goNear(a, X(s), Y(s), Z(s), 4)) { this.occ[s] = 0; e.slot = -1; this.drop(a); return quit(1); }
            t.stage = 2;
          } else {
            const s = e.slot;
            if (Math.abs(X(s) - X(a.c)) > 5 || Math.abs(Z(s) - Z(a.c)) > 5) { if ((t.tries = (t.tries || 0) + 1) < 4 && this.goNear(a, X(s), Y(s), Z(s), 4)) return; }
            a.carry = null; e.held = false; e.x = X(s) + 0.5; e.y = Y(s) + 0.5; e.z = Z(s) + 0.5; a.done.brood++;
            quit(0.4);
          }
          break;
        }
        case 'feed': {
          if (t.stage === 0) { const s = t.bit.slot; if (!this.goNear(a, X(s), Y(s), Z(s), 4)) return quit(1); t.stage = 1; }
          else if (t.stage === 1) {
            if (!this.takeBit(t.bit)) return quit();
            a.carry = { what: 'meal', kind: t.bit.kind };
            if (!this.goNear(a, t.ref.x, t.ref.y, t.ref.z, 4)) { a.carry = null; return quit(1); }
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
          if (t.stage === 0) { if (!this.goNear(a, c.x, c.y, c.z, 3)) return quit(1); t.stage = 1; }
          else if (t.stage === 1) {
            if (c.held) return quit();
            c.held = true; a.carry = { what: 'corpse', ref: c };
            const gx = this.doors[0].x < W / 2 ? W - 13 : 13;
            if (!this.goSurface(a, gx + this.range(-7, 7), 13 + this.range(-7, 7))) { this.drop(a); return quit(1); }
            t.stage = 2;
          } else { this.drop(a); c.laid = true; quit(1.2); }
          break;
        }
        default: { // rest: potter about at home; soldiers mind the doors
          if (t.stage === 0) {
            t.stage = 1;
            if (a.caste === 'soldier' && this.rand() < 0.5) { const d = this.pick(this.doors), g = this.rand() * 6.28; this.goSurface(a, d.x + Math.cos(g) * 7, d.z + Math.sin(g) * 7); return; }
            const rooms = this.chambers.filter(c => c.open), c = rooms.length ? this.pick(rooms) : this.chambers[0];
            this.goNear(a, c.x + this.range(-c.rx, c.rx) * 0.7, c.y + (this.rand() < 0.75 ? -c.ry * 0.5 : c.ry * 0.8), c.z + this.range(-c.rz, c.rz) * 0.7, 6);
          } else quit(this.range(0.8, 5));
        }
      }
    }
    nearestDoor(a, any) {
      const usable = this.doors.filter(d => this.topAt(d.x, d.z) < this.groundAt(d.x, d.z) - 5);
      if (!usable.length) return this.doors[0];
      if (any && this.rand() < 0.4) return this.pick(usable);
      let best = usable[0], bd = 1e9;
      for (const d of usable) { const q = Math.hypot(d.x - X(a.c), d.z - Z(a.c)); if (q < bd) { bd = q; best = d; } }
      return best;
    }
    scentAt(d, a) { // read the scent around the doorway and pick a heading
      if (a.tip) { const p = a.tip; a.tip = null; return { scent: true, a: Math.atan2(p.z - d.z, p.x - d.x) }; }
      let sum = 0; const w = [];
      for (let k = 0; k < 24; k++) {
        const g = k / 24 * 6.283; let v = 0;
        for (let r = 7; r < 20; r += 3) { const x = Math.round(d.x + Math.cos(g) * r), z = Math.round(d.z + Math.sin(g) * r); if (x >= 0 && z >= 0 && x < W && z < D) v += this.trail[x + z * W]; }
        w.push(v); sum += v;
      }
      if (sum > 4 && this.rand() < 0.8) { let p = this.rand() * sum; for (let k = 0; k < 24; k++) { p -= w[k]; if (p <= 0) return { scent: true, a: k / 24 * 6.283 }; } }
      return { scent: false, a: this.rand() * 6.283 };
    }
    dumpSpot(door) { // keep each heap cone-shaped, and off the doorstep
      const R = 9 + 1.25 * Math.cbrt(door.dumped), P = 2 + R * 0.46;
      let best = null, room = 0;
      for (let n = 0; n < 9; n++) {
        const g = this.rand() * 6.283, d = this.range(6.5, R), x = Math.round(door.x + Math.cos(g) * d), z = Math.round(door.z + Math.sin(g) * d);
        if (x < 4 || z < 4 || x > W - 5 || z > D - 5 || this.doorNear(x, z, 6)) continue;
        const gap = Math.min((d - 5) * 0.8, P * (1 - (d - 6.5) / (R - 6))) - (this.topAt(x, z) - this.groundAt(x, z));
        if (gap > room) { room = gap; best = { x, z }; }
      }
      if (best) return best;
      const g = this.rand() * 6.283;
      return { x: clamp(door.x + Math.cos(g) * R, 5, W - 6), z: clamp(door.z + Math.sin(g) * R, 5, D - 6) };
    }
    dig(i) {
      const x = X(i), y = Y(i), z = Z(i);
      this.set(x, y, z, AIR);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { // loose sand overhead may give way
        const xx = x + dx, zz = z + dz;
        if (xx < 0 || zz < 0 || xx >= W || zz >= D || y + 1 >= H) continue;
        const j = at(xx, y + 1, zz);
        if (this.cells[j] === LOOSE && !this.solid(xx, y, zz)) { this.grains.push({ x: xx, y: y + 1, z: zz, vy: 0, tint: this.tint[j] }); this.set(xx, y + 1, zz, AIR); }
      }
    }
    greetings() {
      const A = this.ants;
      for (let i = 0; i < A.length; i++) {
        const a = A[i];
        if (!a.moving || a.meet > 0 || a.panic > 0) continue;
        for (let j = i + 1; j < A.length; j++) {
          const b = A[j], dx = a.x - b.x;
          if (dx > 4 || dx < -4 || !b.moving || b.meet > 0 || b.panic > 0) continue;
          if (Math.abs(a.y - b.y) > 3 || Math.abs(a.z - b.z) > 4 || a.fx * b.fx + a.fy * b.fy + a.fz * b.fz > -0.2) continue;
          a.wait = b.wait = 0.45; a.meet = b.meet = this.range(8, 18);
          // Smelling food on a sister is a good reason to go where she has been.
          if (a.carry && a.carry.what === 'food') b.tip = a.tip; else if (b.carry && b.carry.what === 'food') a.tip = b.tip;
          break;
        }
      }
    }

    stepQueen(dt) {
      const q = this.queen, c = this.chambers[0];
      if (this.cells[q.c] !== AIR) { const f = this.foothold(X(q.c), Y(q.c), Z(q.c), 8, true); if (f >= 0) q.c = f; q.path = null; }
      if (q.wait > 0) { q.wait -= dt; q.moving = false; this.glide(q, X(q.c) + 0.5, Y(q.c) + 0.5, Z(q.c) + 0.5, dt); }
      else if (q.path) this.crawl(q, dt);
      else { this.goNear(q, c.x + this.range(-0.5, 0.5) * c.rx, c.y - c.ry * 0.55, c.z + this.range(-0.5, 0.5) * c.rz, 4); q.wait = this.range(5, 14); }
      const pop = this.ants.length, all = pop + this.brood.length, store = this.bits.length;
      const best = Math.max(2.2, 8 - this.chambers.length * 0.32); // a bigger hive, a busier queen
      const every = pop < 8 ? 10 : store < 4 ? 0 : best * clamp(pop * 0.4 / store, 1, 7);
      if (every && all < MAX_POP) {
        this.layT -= dt / every;
        if (this.layT <= 0) { this.layT = 1; this.layEgg(); q.wait = Math.max(q.wait, 1.5); }
      }
    }
    stepBrood(dt) {
      for (let n = this.brood.length - 1; n >= 0; n--) {
        const b = this.brood[n];
        b.age += dt;
        if (b.slot < 0 && !b.held) this.settle(b, dt);
        if (b.stage === 'egg' && b.age > 35) { b.stage = 'larva'; b.age = 0; }
        else if (b.stage === 'larva') {
          if (this.ants.length < 8) b.fed = 2; // the queen feeds the first few herself
          if (b.age > 50 && b.fed >= 2) { b.stage = 'pupa'; b.age = 0; }
          else if (b.age > 280 && !b.held) { if (b.slot >= 0) this.occ[b.slot] = 0; this.brood.splice(n, 1); this.say('A larva went hungry. The larder is bare.'); }
        } else if (b.stage === 'pupa' && b.age > 40 && !b.held) {
          if (b.slot >= 0) this.occ[b.slot] = 0;
          this.brood.splice(n, 1);
          const a = this.makeAnt(this.foothold(b.x, b.y, b.z, 6));
          a.wait = 2.5;
          this.stats.hatched++;
          const pop = this.ants.length;
          if (pop % 50 === 0) this.say(a.name + ' has hatched. That makes ' + pop + ' of them.');
          else if (a.caste === 'soldier') this.say(a.name + ' has hatched, and she is a big one.');
          else if (pop < 60 || this.rand() < 0.2) this.say(a.name + ' has hatched.');
        }
      }
    }
    stepEconomy(dt) {
      this.hunger += this.ants.length * dt / 540;
      if (this.hunger < 1) return;
      this.hunger -= 1;
      const b = this.bits.length && this.pick(this.bits);
      if (b && b.claimed < this.time) this.takeBit(b);
      else if (!b && this.ants.length > 10 && this.rand() < 0.3) this.pick(this.ants).life -= 200;
    }

    // ================================================================ things that fall
    settle(o, dt) {
      const x = clamp(o.x | 0, 0, W - 1), z = clamp(o.z | 0, 0, D - 1), y = clamp(Math.floor(o.y), 0, H - 1);
      if (this.solid(x, y, z)) { let t = y; while (this.solid(x, t, z)) t++; o.y = t + 0.5; o.vy = 0; return true; }
      if (this.solid(x, y - 1, z)) { o.vy = 0; o.y += (y + 0.5 - o.y) * Math.min(1, dt * 10); return true; }
      o.vy = Math.min(45, (o.vy || 0) + 70 * dt);
      o.y -= Math.min(0.95, o.vy * dt);
      return false;
    }
    stepGrains(dt) {
      for (let n = this.grains.length - 1; n >= 0; n--) {
        const g = this.grains[n];
        g.vy = Math.min(60, g.vy + 80 * dt);
        let left = g.vy * dt, done = false;
        while (left > 0 && !done) {
          const y = Math.ceil(g.y);
          if (y > H - 1) { g.y -= left; break; }
          if (this.solid(g.x, y, g.z)) { g.y = y + 1; if (g.y > H - 2) done = true; continue; }
          if (!this.solid(g.x, y - 1, g.z)) { const m = Math.min(left, 1); g.y -= m; left -= m; continue; }
          // On something. In the open, roll downhill, and never back down the hole.
          let to = null;
          if (y >= this.topAt(g.x, g.z)) {
            const s = (this.rand() * 8) | 0;
            for (let k = 0; k < 8 && !to; k++) {
              const [dx, dz] = RING[(k + s) & 7], x = g.x + dx, z = g.z + dz, x2 = x + dx, z2 = z + dz;
              if (x < 1 || z < 1 || x > W - 2 || z > D - 2 || this.doorNear(x, z, 5.2)) continue;
              const t = this.topAt(x, z);
              if (t <= y - 2) to = [x, t, z];
              else if (t <= y - 1 && x2 > 0 && z2 > 0 && x2 < W - 1 && z2 < D - 1 && !this.doorNear(x2, z2, 5.2) && this.topAt(x2, z2) <= y - 2) to = [x, t, z];
            }
          }
          if (to) { g.x = to[0]; g.y = Math.max(to[1], y - 1); g.z = to[2]; g.vy = 14; left -= 1.4; continue; }
          this.tint[at(g.x, y, g.z)] = g.tint; this.set(g.x, y, g.z, LOOSE);
          done = true;
        }
        if (done) this.grains.splice(n, 1);
      }
    }
    stepDrops(dt) {
      for (let n = this.drops.length - 1; n >= 0; n--) {
        const d = this.drops[n];
        d.vy = Math.min(80, d.vy + 90 * dt); d.y -= d.vy * dt;
        const x = clamp(d.x | 0, 0, W - 1), z = clamp(d.z | 0, 0, D - 1);
        if (d.y > this.topAt(x, z)) continue;
        for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx, zz = z + dz, q = 1 - Math.hypot(dx, dz) / 4;
          if (q > 0 && xx >= 0 && zz >= 0 && xx < W && zz < D) { const c = xx + zz * W; this.moist[c] = Math.min(1, this.moist[c] + 0.16 * q); }
        }
        this.drops.splice(n, 1);
      }
    }
    stepSurface() { // twice a second: the ground dries, scent fades
      const m = this.moist, t = this.trail;
      for (let c = 0; c < W * D; c++) {
        if (m[c] > 0.12) m[c] -= (m[c] - 0.11) * 0.004;
        if (t[c] > 0) { t[c] *= 0.985; if (t[c] < 0.03) t[c] = 0; }
      }
    }

    dropFood(kind, x, z, y = H - 4) {
      const amt = { crumb: 24, berry: 40, seed: 4 }[kind];
      this.foods.push({ id: this.nextId++, kind, x: clamp(x, 6, W - 6), y, z: clamp(z, 6, D - 6), vy: 0, amt, max: amt, rest: false, age: 0, rot: this.rand() * 6 });
    }
    stepFoods(dt) {
      for (let n = this.foods.length - 1; n >= 0; n--) {
        const f = this.foods[n];
        f.age += dt; f.rest = this.settle(f, dt);
        if (f.amt <= 0) { this.foods.splice(n, 1); continue; }
        if (f.kind === 'seed' && f.age > 100 && f.rest && (this.ticks + f.id) % 30 === 0 && this.canSprout(f.x, f.z)) {
          this.foods.splice(n, 1);
          this.plants.push(this.makePlant(Math.round(f.x), Math.round(f.z), 0.04));
          this.say('A forgotten seed has sprouted.');
        }
      }
    }
    makePlant(x, z, grown) {
      const max = this.range(13, 25);
      return { id: this.nextId++, x, z, max, h: max * grown, kind: this.pick(['grass', 'clover', 'fern']), phase: this.rand() * 6, seedT: this.range(10, 50), age: 0, life: this.range(1500, 2800) };
    }
    canSprout(x, z) { return this.plants.length < 16 && !this.doorNear(x, z, 26) && x > 6 && z > 6 && x < W - 6 && z < D - 6 && this.plants.every(p => Math.hypot(p.x - x, p.z - z) > 15); }
    stepPlants(dt) {
      for (let n = this.plants.length - 1; n >= 0; n--) {
        const p = this.plants[n], m = this.moist[p.x + p.z * W];
        p.age += dt;
        if (p.age > p.life) { p.h -= dt * 0.25; if (p.h < 1) this.plants.splice(n, 1); continue; }
        p.h = Math.min(p.max, p.h + dt * 0.12 * (0.3 + m * 2));
        if (p.h < p.max * 0.7) continue;
        p.seedT -= dt * (0.6 + m * 1.6);
        if (p.seedT > 0) continue;
        p.seedT = 13;
        if (this.foods.reduce((n, f) => n + (f.kind === 'seed'), 0) < 34) this.dropFood('seed', p.x + this.range(-6, 6), p.z + this.range(-6, 6), Math.min(H - 2, this.topAt(p.x, p.z) + p.h * 0.8));
      }
      if (this.plants.length < 12 && this.rand() < 0.02 * dt) {
        const x = Math.round(this.range(8, W - 8)), z = Math.round(this.range(8, D - 8));
        if (this.canSprout(x, z)) this.plants.push(this.makePlant(x, z, 0.04));
      }
    }

    // ================================================================ the giant outside
    mist(x, z) { for (let i = 0; i < 9; i++) this.drops.push({ x: clamp(x + this.range(-10, 10), 1, W - 1), y: H + this.range(-6, 4), z: clamp(z + this.range(-10, 10), 1, D - 1), vy: this.range(5, 20) }); }
    tap(x, y, z) {
      let n = 0;
      for (const a of this.ants) {
        const d = Math.hypot(a.x - x, a.y - y, a.z - z);
        if (d > 38) continue;
        a.panic = this.range(1.5, 3.5) * (1 - d / 60); a.wait = 0; a.path = null; a.roam = null; n++;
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
      if (t.type === 'dig') return a.path ? 'Heading to the dig.' : 'Prising the wall apart.';
      if (t.type === 'forage') return t.stage === 2 ? 'Found something tasty.' : t.scent ? 'Following a scent trail.' : 'Scouting for food.';
      if (t.type === 'nurse') return 'On her way to fetch an egg.';
      if (t.type === 'feed') return 'Fetching a snack for the larvae.';
      if (t.type === 'bury') return 'Going to collect ' + t.ref.name + '.';
      return a.path ? (a.caste === 'soldier' ? 'On patrol.' : 'Pottering about at home.') : 'Having a sit down.';
    }

    // ================================================================ saving
    snapshot() {
      const rle = arr => { const out = []; let v = arr[0], n = 0; for (let i = 0; i < arr.length; i++) { if (arr[i] === v) n++; else { out.push(v, n); v = arr[i]; n = 1; } } out.push(v, n); return out; };
      let loose = '';
      for (let i = 0; i < N; i++) if (this.cells[i] === LOOSE) loose += String.fromCharCode(40 + (this.tint[i] >> 2));
      const ant = a => { // colony facts only; the renderer works out poses for itself
        const o = { ...a, path: null, roam: null, task: null, carry: null, panic: 0 };
        for (const k of POSE) delete o[k];
        return o;
      };
      return {
        v: 2, seed: this.seed, wave: this.wave, cells: rle(this.cells), plan: rle(this.plan), loose, moist: rle(this.moist.map(m => Math.round(m * 20))),
        time: this.time, ticks: this.ticks, nextId: this.nextId, queenName: this.queenName, doors: this.doors, stuck: this.stuck,
        queen: ant(this.queen), ants: this.ants.map(ant), brood: this.brood.map(b => ({ ...b, held: false, claimed: 0 })),
        bits: this.bits.map(b => ({ ...b, claimed: 0 })), foods: this.foods, corpses: this.corpses.map(c => ({ ...c, held: false, claimed: 0 })), plants: this.plants,
        chambers: this.chambers.map(c => ({ ...c, slots: c.slots.slice(0, Math.ceil(c.size * 0.4)) })), nodes: this.nodes.map(n => ({ x: Math.round(n.x), y: Math.round(n.y), z: Math.round(n.z) })),
        stats: this.stats, layT: this.layT, hunger: this.hunger, lastDawn: this.lastDawn
      };
    }
    restore(s) {
      if (s.v !== 2) throw new Error('unknown save');
      const un = (list, arr, k = 1) => { let p = 0; for (let i = 0; i < list.length; i += 2) { arr.fill(list[i] * k, p, p + list[i + 1]); p += list[i + 1]; } };
      un(s.cells, this.cells); un(s.plan, this.plan); un(s.moist, this.moist, 1 / 20);
      this.wave = s.wave; this.layers();
      for (let i = 0, k = 0; i < N; i++) if (this.cells[i] === LOOSE) this.tint[i] = (s.loose.charCodeAt(k++) - 40) << 2;
      for (const k of ['seed', 'time', 'ticks', 'nextId', 'queenName', 'doors', 'stuck', 'queen', 'ants', 'brood', 'bits', 'foods', 'corpses', 'plants', 'chambers', 'nodes', 'stats', 'layT', 'hunger', 'lastDawn']) this[k] = s[k];
      for (const a of [this.queen, ...this.ants]) for (const k of POSE) delete a[k];
      for (const b of this.bits) this.occ[b.slot] = 1;
      for (const b of this.brood) if (b.slot >= 0) { this.occ[b.slot] = 1; b.x = X(b.slot) + 0.5; b.y = Y(b.slot) + 0.5; b.z = Z(b.slot) + 0.5; }
      this.allNear(); this.field(); this.survey();
    }
  }
  const POSE = ['px', 'py', 'pz', 'pf', 'ux', 'uy', 'uz', 'gait', 'lane', 'lift']; // what the renderer keeps on each ant
  const RING = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

  Object.assign(Terrarium, { W, H, D, N, AIR, SOIL, LOOSE, STONE, DAY, X, Y, Z });
  root.Terrarium = Terrarium;
})(this);
