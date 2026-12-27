/* Draws a Terrarium onto a canvas. One cell is S pixels. */
(function () {
  'use strict';
  const { W, H, AIR, STONE } = Terrarium;
  const S = 8, PW = W * S, PH = H * S, NT = 256;

  // Sand strata, top to bottom. The glass behind the tunnels is lit from outside.
  const STRATA = [[88, 62, 42], [206, 158, 92], [184, 118, 52], [146, 72, 44], [92, 70, 78]];
  const GLOW = [250, 236, 200];
  const ROCK = [128, 128, 126];
  const FOOD = { crumb: '#e2a955', berry: '#c22a4c', seed: '#8a6a2e' };
  const TAU = Math.PI * 2;

  function noiseTile(rng, period) { // tileable value noise, NT × NT
    const g = new Float32Array(period * period).map(rng), out = new Float32Array(NT * NT), k = period / NT;
    for (let y = 0; y < NT; y++) for (let x = 0; x < NT; x++) {
      const fx = x * k, fy = y * k, x0 = fx | 0, y0 = fy | 0, x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
      let u = fx - x0, v = fy - y0; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      out[y * NT + x] = (g[y0 * period + x0] * (1 - u) + g[y0 * period + x1] * u) * (1 - v) + (g[y1 * period + x0] * (1 - u) + g[y1 * period + x1] * u) * v;
    }
    return out;
  }

  class Renderer {
    constructor(canvas, sim) {
      canvas.width = PW; canvas.height = PH;
      this.ctx = canvas.getContext('2d');
      this.soil = Object.assign(document.createElement('canvas'), { width: PW, height: PH });
      this.sctx = this.soil.getContext('2d');
      this.img = this.sctx.createImageData(PW, PH);
      let s = 7;
      const rng = () => (s = (s * 16807) % 2147483647) / 2147483647;
      this.nA = noiseTile(rng, 64); this.nB = noiseTile(rng, 64); this.nC = noiseTile(rng, 16);
      this.grain = new Float32Array(NT * NT).map(rng);
      this.pal = new Float32Array(256 * 3);
      for (let i = 0; i < 256; i++) {
        const c = STRATA[Math.min(4, i / 40 | 0)], shade = 0.88 + (i % 40) / 40 * 0.24;
        for (let k = 0; k < 3; k++) this.pal[i * 3 + k] = c[k] * shade;
      }
      this.tiles = new Uint8Array(W * H);
      this.blur = new Float32Array(W * H);
      this.back = this.paintFarm();
      this.showScent = false; this.taps = []; this.t = 0;
      this.setSim(sim);
    }
    setSim(sim) {
      this.sim = sim;
      sim.dirty.clear();
      this.stones = new Float32Array(W * H); // stones never move, so soften them once
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (sim.cells[(y + dy) * W + x + dx] === STONE) n += (2 - Math.abs(dx)) * (2 - Math.abs(dy));
        this.stones[y * W + x] = n / 16;
      }
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.blurAt(x, y);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) this.paintTile(x, y);
      this.sctx.putImageData(this.img, 0, 0);
    }

    // ---------------------------------------------------------------- soil
    blurAt(x, y) {
      const s = this.sim, q = (a, b) => s.solid(a, b) ? 1 : 0;
      this.blur[y * W + x] = (4 * q(x, y) + 2 * (q(x - 1, y) + q(x + 1, y) + q(x, y - 1) + q(x, y + 1)) + q(x - 1, y - 1) + q(x + 1, y - 1) + q(x - 1, y + 1) + q(x + 1, y + 1)) / 16;
    }
    paintTile(cx, cy) {
      const { sim, blur, nA, nB, nC, grain, pal } = this, { cells, tint, moist, ground } = sim, d8 = this.img.data;
      for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
        const X = cx * S + px, Y = cy * S + py, ni = (Y & 255) * NT + (X & 255);
        const a = nA[ni] - 0.5, b = nB[ni] - 0.5, g = grain[ni];
        const gx = Math.max(0, Math.min(W - 1.001, (X + 0.5) / S - 0.5 + a * 1.1)), gy = Math.max(0, Math.min(H - 1.001, (Y + 0.5) / S - 0.5 + b * 1.1));
        const x0 = gx | 0, y0 = gy | 0, u = gx - x0, v = gy - y0, i0 = y0 * W + x0;
        const up = blur[i0] * (1 - u) + blur[i0 + 1] * u, dn = blur[i0 + W] * (1 - u) + blur[i0 + W + 1] * u;
        const den = up * (1 - v) + dn * v + (g - 0.5) * 0.09;
        let sol = (den - 0.42) / 0.1; sol = sol < 0 ? 0 : sol > 1 ? 1 : sol;
        const below = cy + 0.5 > ground[cx] + a * 2;
        const o = (Y * PW + X) * 4;
        if (sol === 0 && !below) { d8[o + 3] = 0; continue; }

        // Which grain is this? Nudge the lookup so strata edges look sifted, not ruled.
        let tx = Math.round(gx + (g - 0.5) * 1.8), ty = Math.round(gy + (grain[(ni * 7 + 13) & 65535] - 0.5) * 1.8);
        tx = tx < 0 ? 0 : tx >= W ? W - 1 : tx; ty = ty < 0 ? 0 : ty >= H ? H - 1 : ty;
        let ti = ty * W + tx;
        if (cells[ti] === AIR && ty < ground[tx]) { for (let n = 0; n < 3 && cells[ti] === AIR && ti + W < W * H; n++) ti += W; }
        // Pebbles get a smooth outline of their own.
        const qx = Math.max(0, Math.min(W - 1.001, (X + 0.5) / S - 0.5 + (nC[ni] - 0.5) * 0.9)), qy = Math.max(0, Math.min(H - 1.001, (Y + 0.5) / S - 0.5));
        const j = (qy | 0) * W + (qx | 0), qu = qx % 1, qv = qy % 1, is = k => this.stones[k];
        const sup = is(j) * (1 - qu) + is(j + 1) * qu, sdn = is(j + W) * (1 - qu) + is(j + W + 1) * qu, stone = sup * (1 - qv) + sdn * qv;
        const near = Math.round(gy) * W + Math.round(gx), rock = stone > 0.44;
        const wet = 1 - moist[near] * 0.42, rise = dn - up;
        let r, gr, bl, f;
        if (rock) { f = 0.84 + nC[ni] * 0.28 + (sdn - sup) * 0.32 + g * 0.06; r = ROCK[0] * f; gr = ROCK[1] * f; bl = ROCK[2] * f; }
        else {
          const p = tint[ti] * 3;
          f = (0.8 + g * 0.3 + nC[ni] * 0.14) * wet * (1 + rise * 0.55 * (1.2 - den));
          if (g > 0.985) f *= 1.35; else if (g < 0.02) f *= 0.6;
          r = pal[p] * f; gr = pal[p + 1] * f; bl = pal[p + 2] * f;
        }
        let alpha = 255;
        if (below) {
          if (sol < 1) { // the far pane, with the tunnel walls shading it
            const p = tint[near] * 3, edge = 1 - Math.max(0, den) * 0.75 - Math.max(0, -rise) * 0.25, k = 0.24;
            const h = edge * (0.97 + g * 0.05), q = sol, z = 1 - q;
            r = r * q + (GLOW[0] * (1 - k) + pal[p] * k) * h * z;
            gr = gr * q + (GLOW[1] * (1 - k) + pal[p + 1] * k) * h * z;
            bl = bl * q + (GLOW[2] * (1 - k) + pal[p + 2] * k) * h * z;
          }
        } else alpha = sol * 255;
        d8[o] = r; d8[o + 1] = gr; d8[o + 2] = bl; d8[o + 3] = alpha;
      }
    }
    refreshSoil() {
      const { sim, tiles } = this;
      if (!sim.dirty.size) return;
      const list = [];
      for (const i of sim.dirty) {
        const x = i % W, y = (i / W) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H) this.blurAt(x + dx, y + dy);
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H || tiles[yy * W + xx]) continue;
          tiles[yy * W + xx] = 1; list.push(yy * W + xx);
        }
      }
      sim.dirty.clear();
      for (const i of list) {
        const x = i % W, y = (i / W) | 0;
        tiles[i] = 0;
        this.paintTile(x, y);
        this.sctx.putImageData(this.img, 0, 0, x * S, y * S, S, S);
      }
    }

    // ---------------------------------------------------------------- the moulded plastic farm
    paintFarm() {
      const c = Object.assign(document.createElement('canvas'), { width: PW, height: PH }), g = c.getContext('2d');
      const base = 372;
      const hills = (y, amp, col, ph) => {
        g.fillStyle = col; g.beginPath(); g.moveTo(0, PH);
        for (let x = 0; x <= PW; x += 12) g.lineTo(x, y - Math.sin(x * 0.0042 + ph) * amp - Math.sin(x * 0.011 + ph * 2) * amp * 0.3);
        g.lineTo(PW, PH); g.fill();
      };
      hills(base - 40, 26, '#8cc48f', 1);
      const tree = (x, y, r) => { g.fillRect(x - r * 0.12, y - r, r * 0.24, r * 1.3); g.beginPath(); g.arc(x, y - r * 1.5, r * 0.75, 0, TAU); g.arc(x - r * 0.55, y - r * 1.1, r * 0.55, 0, TAU); g.arc(x + r * 0.55, y - r * 1.1, r * 0.55, 0, TAU); g.fill(); };
      g.fillStyle = '#8cc48f';
      tree(95, base - 50, 34); tree(152, base - 48, 25); tree(1340, base - 52, 28); tree(700, base - 32, 24);
      hills(base, 12, '#5fa86b', 4);
      g.fillStyle = '#5fa86b';
      // barn
      const bx = 300, by = base + 4;
      g.beginPath(); g.moveTo(bx, by); g.lineTo(bx, by - 78); g.lineTo(bx + 24, by - 116); g.lineTo(bx + 70, by - 138); g.lineTo(bx + 116, by - 116); g.lineTo(bx + 140, by - 78); g.lineTo(bx + 140, by); g.fill();
      g.beginPath(); g.moveTo(bx + 140, by); g.lineTo(bx + 140, by - 66); g.lineTo(bx + 226, by - 66); g.lineTo(bx + 238, by - 40); g.lineTo(bx + 238, by); g.fill();
      // silo
      g.fillRect(bx - 56, by - 122, 42, 126); g.beginPath(); g.arc(bx - 35, by - 122, 21, Math.PI, 0); g.fill();
      g.strokeStyle = '#8cc48f'; g.lineWidth = 3; g.strokeRect(bx + 46, by - 54, 48, 54);
      g.beginPath(); g.moveTo(bx + 46, by - 54); g.lineTo(bx + 94, by); g.moveTo(bx + 94, by - 54); g.lineTo(bx + 46, by); g.stroke();
      g.strokeRect(bx + 58, by - 102, 24, 20);
      for (let y = by - 104; y < by; y += 22) { g.beginPath(); g.moveTo(bx - 56, y); g.lineTo(bx - 14, y); g.stroke(); }
      // windmill
      const mx = 1120, my = base - 150;
      g.strokeStyle = g.fillStyle = '#5fa86b'; g.lineWidth = 5;
      g.beginPath(); g.moveTo(mx - 28, base + 6); g.lineTo(mx - 4, my); g.moveTo(mx + 28, base + 6); g.lineTo(mx + 4, my);
      for (let k = 0; k < 4; k++) { const y = base - k * 36, w = 27 - k * 6; g.moveTo(mx - w, y); g.lineTo(mx + w - 5, y - 34); }
      g.stroke();
      g.lineWidth = 3;
      for (let k = 0; k < 10; k++) {
        const a = k / 10 * TAU + 0.15;
        g.beginPath(); g.moveTo(mx + Math.cos(a) * 8, my + Math.sin(a) * 8); g.lineTo(mx + Math.cos(a - 0.17) * 42, my + Math.sin(a - 0.17) * 42); g.lineTo(mx + Math.cos(a + 0.17) * 42, my + Math.sin(a + 0.17) * 42); g.fill();
      }
      g.beginPath(); g.moveTo(mx, my - 3); g.lineTo(mx + 62, my - 18); g.lineTo(mx + 62, my + 14); g.fill();
      // fence
      g.lineWidth = 5; g.beginPath();
      for (let x = 640; x < 1010; x += 34) { g.moveTo(x, base + 14); g.lineTo(x, base - 34); }
      g.moveTo(632, base - 24); g.lineTo(1000, base - 24); g.moveTo(632, base - 8); g.lineTo(1000, base - 8); g.stroke();
      tree(1420, base + 2, 44); tree(1250, base, 26); tree(40, base + 2, 40);
      return c;
    }

    // ---------------------------------------------------------------- residents
    ant(g, a) {
      const s = S * a.size, sim = this.sim, ph = a.phase * 2.2, idle = a.moving ? 0 : 1, t = this.t + a.id;
      g.save();
      g.translate((a.x + 0.5) * S, (a.y + 0.5) * S);
      if (a.dead) g.rotate(Math.PI); else g.rotate(Math.atan2(-a.dx, a.dy));
      const f = Math.abs(a.face) < 0.15 ? (a.face < 0 ? -0.15 : 0.15) : a.face;
      g.translate(0, S * 0.5);
      g.scale(f * s / 8, s / 8);
      const dark = a.queen ? '#4a1c12' : a.hue < 0.5 ? '#2c140e' : '#371a10', far = a.queen ? '#6b3524' : '#583425';
      const hatch = a.queen || a.dead ? 1 : Math.min(1, (sim.time - a.born) / 40);
      const body = hatch < 1 ? `rgb(${190 - 146 * hatch | 0},${130 - 110 * hatch | 0},${80 - 66 * hatch | 0})` : dark; // new workers are pale

      const legs = (off, col, w) => {
        g.strokeStyle = col; g.lineWidth = w; g.lineCap = g.lineJoin = 'round';
        g.beginPath();
        for (let k = 0; k < 3; k++) {
          const p = ph + off + k * Math.PI, hip = k * 3 - 0.5, sw = Math.sin(p) * 2.7 * (1 - idle), lift = Math.max(0, Math.cos(p)) * 2 * (1 - idle);
          const foot = [-8, 2.5, 11][k] + sw, knee = [-4.5, 1.5, 7][k] + sw * 0.5;
          g.moveTo(hip, -5); g.lineTo(knee, -8.4 - lift * 0.5); g.lineTo(foot, a.dead ? -10 : -lift);
        }
        g.stroke();
      };
      legs(Math.PI, far, 1.1);
      g.fillStyle = body;
      const gl = a.queen ? 12 : 7.6, gh = a.queen ? 5.4 : 4.9, breathe = 1 + Math.sin(t * 2) * 0.02;
      g.beginPath(); g.ellipse(-4 - gl, -6.4, gl * breathe, gh * breathe, -0.12, 0, TAU); g.fill();
      g.beginPath(); g.ellipse(-3.2, -5.6, 1.8, 1.7, 0, 0, TAU); g.fill();
      g.beginPath(); g.ellipse(2.4, -6.4, 5, 3, -0.1, 0, TAU); g.fill();
      const nod = Math.sin(t * (idle ? 1.7 : 6)) * 0.5;
      g.beginPath(); g.ellipse(10.4, -7.4 + nod, 4.3, 3.6, 0.25, 0, TAU); g.fill();
      if (a.queen) { g.strokeStyle = '#8d4a2c'; g.lineWidth = 1; g.beginPath(); for (let k = 0; k < 4; k++) { g.moveTo(-9 - k * 4.2, -11); g.quadraticCurveTo(-10.6 - k * 4.2, -6, -9 - k * 4.2, -2); } g.stroke(); }
      g.fillStyle = 'rgba(255,226,190,.38)';
      g.beginPath(); g.ellipse(-5 - gl, -8.8, gl * 0.5, 1.1, -0.12, 0, TAU); g.fill();
      g.beginPath(); g.ellipse(10.6, -9.4 + nod, 1.6, 0.7, 0.2, 0, TAU); g.fill();
      legs(0, body, 1.3);
      g.strokeStyle = body; g.lineWidth = 1; g.beginPath();
      for (let k = 0; k < 2; k++) {
        const w = Math.sin(t * (idle ? 3.1 : 9) + k * 1.9) * 1.8;
        g.moveTo(12.6, -9.6 + nod); g.lineTo(16 + k * 0.8, -14.4 + k + w * 0.3); g.lineTo(21 + k, -11.6 + k * 1.4 + w);
      }
      g.moveTo(14, -6 + nod); g.lineTo(16.6, -5.2 + nod);
      g.stroke();
      const c = a.carry;
      if (c && !c.ref) {
        if (c.what === 'grain') { const p = c.tint * 3; g.fillStyle = `rgb(${this.pal[p] | 0},${this.pal[p + 1] | 0},${this.pal[p + 2] | 0})`; }
        else g.fillStyle = FOOD[c.kind];
        g.beginPath(); g.arc(18.4, -6 + nod, 3.4, 0, TAU); g.fill();
        g.strokeStyle = 'rgba(40,20,10,.4)'; g.lineWidth = 0.7; g.stroke();
      }
      g.restore();
    }
    broodling(g, b) {
      g.save(); g.translate((b.x + 0.5) * S, (b.y + 0.62) * S); g.rotate(b.rot * 0.25 - 0.7);
      g.lineWidth = 0.8; g.strokeStyle = 'rgba(110,80,50,.65)';
      g.fillStyle = b.stage === 'pupa' ? '#ead3a0' : '#fffaf0';
      const grow = b.stage === 'larva' ? 0.7 + Math.min(1, b.age / 50) * 0.55 : 1;
      g.beginPath();
      if (b.stage === 'egg') g.ellipse(0, 0, 3.1, 2.1, 0, 0, TAU);
      else if (b.stage === 'larva') { g.arc(0, 0, 4 * grow, 0.5, 4.2); g.quadraticCurveTo(-0.5, -1, 3.5 * grow, 1.9 * grow); g.closePath(); }
      else g.ellipse(0, 0, 6, 3.3, 0, 0, TAU);
      g.fill(); g.stroke();
      if (b.stage === 'pupa') { g.fillStyle = `rgba(70,35,20,${Math.min(0.55, b.age / 70)})`; g.beginPath(); g.ellipse(2.8, 0, 1.8, 1.9, 0, 0, TAU); g.ellipse(-2, 0, 3, 2.2, 0, 0, TAU); g.fill(); }
      g.restore();
    }
    food(g, f) {
      const k = Math.sqrt(Math.max(0.12, f.amt / f.max));
      g.save(); g.translate((f.x + 0.5) * S, (f.y + 1) * S);
      if (f.kind === 'berry') {
        const r = 17 * k;
        g.fillStyle = '#c22a4c'; g.beginPath(); g.arc(0, -r + 1, r, 0, TAU); g.fill();
        g.fillStyle = '#e4597a'; g.beginPath(); g.ellipse(-r * 0.35, -r * 1.4, r * 0.3, r * 0.2, -0.6, 0, TAU); g.fill();
        if (k > 0.6) { g.fillStyle = '#3f8f46'; g.beginPath(); for (let n = -2; n <= 2; n++) { g.moveTo(0, -2 * r + 2); g.quadraticCurveTo(n * 3 - 2, -2 * r - 5, n * 5.5, -2 * r + 1 + Math.abs(n)); } g.fill(); }
      } else if (f.kind === 'crumb') {
        const r = 15 * k;
        g.fillStyle = '#d99b48'; g.beginPath();
        for (let n = 0; n < 9; n++) { const a = n / 9 * TAU + f.rot, q = r * (0.82 + 0.2 * Math.sin(f.rot * 5 + n * 2.4)); g.lineTo(Math.cos(a) * q * 1.15, Math.sin(a) * q * 0.78 - r * 0.7); }
        g.closePath(); g.fill();
        g.fillStyle = '#5a321c'; for (let n = 0; n < 4; n++) { g.beginPath(); g.arc(Math.cos(n * 2 + f.rot) * r * 0.55, Math.sin(n * 2.6 + f.rot) * r * 0.35 - r * 0.7, 2.4 * k, 0, TAU); g.fill(); }
      } else {
        g.rotate(f.rot * 0.1); g.fillStyle = '#7a5a26'; g.beginPath(); g.ellipse(0, -3, 5.4, 3.3, 0, 0, TAU); g.fill();
        g.strokeStyle = '#c9a860'; g.lineWidth = 1; g.beginPath(); g.moveTo(-4, -3.6); g.quadraticCurveTo(0, -5.4, 4, -3.6); g.stroke();
      }
      g.restore();
    }
    plant(g, p) {
      const base = (this.sim.topY(p.x) + 1.4) * S, h = p.h * S, old = Math.max(0, Math.min(1, (p.age - p.life + 200) / 200));
      const leaf = `hsl(${108 - old * 55},${46 - old * 8}%,${31 + old * 10}%)`, stem = `hsl(${96 - old * 45},40%,${27 + old * 8}%)`;
      const sway = Math.sin(this.t * 0.7 + p.phase) * h * 0.02;
      g.save(); g.translate((p.x + 0.5) * S, base); g.lineCap = 'round';
      const n = p.kind === 'grass' ? 6 : 4;
      for (let k = 0; k < n; k++) {
        const s = k - (n - 1) / 2, len = h * (1 - Math.abs(s) * (p.kind === 'grass' ? 0.13 : 0.2) - ((k * 37) % 7) * 0.015), tx = s * h * (p.kind === 'grass' ? 0.13 : 0.2) + p.lean * h * 0.08 + sway * (1 + k * 0.2);
        if (p.kind === 'grass') {
          const w = Math.min(4.5, h * 0.05 + 1);
          g.fillStyle = k % 2 ? leaf : stem;
          g.beginPath(); g.moveTo(s * 3 - w, 0); g.quadraticCurveTo(s * 5 - w, -len * 0.65, tx, -len); g.quadraticCurveTo(s * 5 + w, -len * 0.55, s * 3 + w, 0); g.fill();
          if (k === 2 && p.h > p.max * 0.7) { g.fillStyle = '#b8944a'; for (let m = 0; m < 6; m++) { g.beginPath(); g.ellipse(tx + (m % 2 ? 4 : -4) * (1 - m * 0.1), -len + 6 + m * 6, 2.6, 5, m % 2 ? 0.5 : -0.5, 0, TAU); g.fill(); } }
        } else {
          g.strokeStyle = stem; g.lineWidth = Math.min(3, 1 + h * 0.012);
          g.beginPath(); g.moveTo(s * 2, 0); g.quadraticCurveTo(s * 3, -len * 0.6, tx, -len); g.stroke();
          const r = Math.min(11, 2 + h * 0.055);
          if (k === 1 && p.h > p.max * 0.7) {
            for (let m = 0; m < 13; m++) { const a = m * 2.4, q = Math.sqrt(m) * 2.5; g.fillStyle = m % 3 ? '#f3e8ee' : '#d99ab8'; g.beginPath(); g.arc(tx + Math.cos(a) * q, -len - 4 + Math.sin(a) * q * 0.85, 3.1, 0, TAU); g.fill(); }
          } else for (let m = 0; m < 3; m++) {
            const a = -Math.PI / 2 + (m - 1) * 1.75 + s * 0.12;
            g.fillStyle = m === 1 ? leaf : stem; g.beginPath(); g.ellipse(tx + Math.cos(a) * r * 0.8, -len + Math.sin(a) * r * 0.62, r, r * 0.72, a, 0, TAU); g.fill();
          }
        }
      }
      g.restore();
    }

    scene(g) {
      const s = this.sim;
      g.drawImage(this.back, 0, 0);
      for (const p of s.plants) this.plant(g, p);
      g.drawImage(this.soil, 0, 0);
      if (this.showScent) {
        g.fillStyle = '#e8308c';
        for (let i = 0; i < W * H; i++) if (s.trail[i] > 0.06) { g.globalAlpha = Math.min(0.75, 0.15 + s.trail[i] * 0.14); g.beginPath(); g.arc((i % W + 0.5) * S, ((i / W | 0) + 0.5) * S, 2.6, 0, TAU); g.fill(); }
        g.globalAlpha = 1;
      }
      for (const b of s.bits) {
        g.fillStyle = FOOD[b.kind]; g.beginPath(); g.arc((b.x + 0.5) * S + Math.cos(b.rot), (b.y + 0.62) * S, 3.7, 0, TAU); g.fill();
        g.strokeStyle = 'rgba(60,30,15,.45)'; g.lineWidth = 0.8; g.stroke();
      }
      for (const f of s.foods) this.food(g, f);
      for (const b of s.brood) if (!b.held) this.broodling(g, b);
      for (const c of s.corpses) this.ant(g, { ...c, dead: true, id: 0, dx: 0, dy: 1, size: 0.95, phase: 0, hue: 0, moving: false, carry: null, born: 0, y: c.y - (c.held ? 1.2 : 0) });
      this.ant(g, s.queen);
      for (const a of s.ants) this.ant(g, a);
      for (const b of s.brood) if (b.held) this.broodling(g, b);
      for (const r of s.grains) { const p = r.tint * 3; g.fillStyle = `rgb(${this.pal[p] | 0},${this.pal[p + 1] | 0},${this.pal[p + 2] | 0})`; g.fillRect(r.x * S + 1.5, r.y * S + 1.5, 5, 5); }
      g.strokeStyle = 'rgba(120,175,205,.85)'; g.lineWidth = 2; g.lineCap = 'round'; g.beginPath();
      for (const d of s.drops) { g.moveTo(d.x * S, d.y * S); g.lineTo(d.x * S, d.y * S - 5 - d.vy * 0.12); }
      g.stroke();
    }
    draw(dt, dark, chosen) {
      const g = this.ctx;
      this.t += dt;
      this.refreshSoil();
      g.clearRect(0, 0, PW, PH);
      this.scene(g);
      if (dark > 0.01) { g.globalCompositeOperation = 'source-atop'; g.fillStyle = `rgba(18,28,84,${dark * 0.43})`; g.fillRect(0, 0, PW, PH); g.globalCompositeOperation = 'source-over'; }
      for (let n = this.taps.length - 1; n >= 0; n--) {
        const p = this.taps[n]; p.t += dt;
        if (p.t > 0.7) { this.taps.splice(n, 1); continue; }
        g.strokeStyle = `rgba(255,255,255,${0.8 * (1 - p.t / 0.7)})`; g.lineWidth = 4;
        for (const k of [1, 0.55]) { g.beginPath(); g.arc(p.x * S, p.y * S, 20 + p.t * 260 * k, 0, TAU); g.stroke(); }
      }
      if (chosen) this.loupe(g, chosen, dark);
    }
    // A magnifying glass held up to whoever was clicked.
    loupe(g, a, dark) {
      const ax = (a.x + 0.5) * S, ay = (a.y + 0.5) * S, R = 126, right = this.loupeRight = this.loupeRight ? !(ax > PW * 0.6 && ay < 330) : ax < PW * 0.4 && ay < 330;
      const lx = right ? PW - R - 26 : R + 26, ly = R + 24, zoom = 3.1;
      g.save();
      g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 3; g.beginPath(); g.arc(ax, ay, 27, 0, TAU); g.stroke();
      g.strokeStyle = 'rgba(30,60,40,.8)'; g.lineWidth = 1; g.beginPath(); g.arc(ax, ay, 29.5, 0, TAU); g.stroke();
      g.beginPath(); g.arc(lx, ly, R, 0, TAU); g.save(); g.clip();
      g.fillStyle = '#f3dc9a'; g.fillRect(lx - R, ly - R, R * 2, R * 2);
      g.translate(lx, ly); g.scale(zoom, zoom); g.translate(-ax, -ay);
      this.scene(g);
      g.restore();
      g.beginPath(); g.arc(lx, ly, R, 0, TAU);
      if (dark > 0.01) { g.fillStyle = `rgba(16,24,62,${dark * 0.2})`; g.fill(); }
      g.lineWidth = 13; g.strokeStyle = '#1d5c35'; g.stroke();
      g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.arc(lx, ly, R + 3, 3.4, 4.9); g.stroke();
      g.restore();
    }
  }
  window.Renderer = Renderer;
  Renderer.S = S;
})();
