/* Matrices, colours and every piece of geometry that is not soil. World units are soil cells;
   the tank stands with its corner at the origin and the room is built around it. */
(function () {
  'use strict';
  const { W, H, D } = Terrarium, TAU = Math.PI * 2;

  // ---------------------------------------------------------------- maths
  const V = {
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    add: (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k],
    dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
    norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  };
  const M = {
    mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
    persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); },
    ortho(r, t, n, f) { return new Float32Array([1 / r, 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, 2 / (n - f), 0, 0, 0, (f + n) / (n - f), 1]); },
    look(e, at) { const z = V.norm(V.sub(e, at)), x = V.norm(V.cross([0, 1, 0], z)), y = V.cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -V.dot(x, e), -V.dot(y, e), -V.dot(z, e), 1]); }
  };
  const col = hex => [1, 3, 5].map(i => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2)); // to linear light

  // ---------------------------------------------------------------- a tiny modeller
  class Builder { // pos3 normal3 colour3 material1
    constructor() { this.v = []; this.i = []; this.n = 0; }
    vert(p, n, c, m) { this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], m); return this.n++; }
    quad(a, b, c, d, color, mat) {
      const n = V.norm(V.cross(V.sub(b, a), V.sub(d, a))), s = this.n;
      for (const p of [a, b, c, d]) this.vert(p, n, color, mat);
      this.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
    }
    box(x0, y0, z0, x1, y1, z1, color, mat = 0) {
      const p = (x, y, z) => [x ? x1 : x0, y ? y1 : y0, z ? z1 : z0], q = (a, b, c, d) => this.quad(p(...a), p(...b), p(...c), p(...d), color, mat);
      q([0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]); q([1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]);
      q([1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]); q([0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]);
      q([0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]); q([0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]);
    }
    lathe(cx, cz, prof, color, mat = 0, seg = 24) { // prof: [radius, y] from the bottom up
      for (let k = 0; k < prof.length - 1; k++) {
        const [r0, y0] = prof[k], [r1, y1] = prof[k + 1], s = this.n, nl = Math.hypot(y1 - y0, r1 - r0) || 1, ny = (r0 - r1) / nl, nr = (y1 - y0) / nl;
        for (let a = 0; a <= seg; a++) { const t = a / seg * TAU, c = Math.cos(t), z = Math.sin(t); this.vert([cx + c * r0, y0, cz + z * r0], [c * nr, ny, z * nr], color, mat); this.vert([cx + c * r1, y1, cz + z * r1], [c * nr, ny, z * nr], color, mat); }
        for (let a = 0; a < seg; a++) { const i = s + a * 2; this.i.push(i, i + 1, i + 3, i, i + 3, i + 2); }
      }
    }
    ball(c, r, color, mat = 0, seg = 14) {
      const s = this.n, h = seg >> 1;
      for (let j = 0; j <= h; j++) for (let k = 0; k <= seg; k++) {
        const a = j / h * Math.PI, b = k / seg * TAU, n = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)];
        this.vert([c[0] + n[0] * r[0], c[1] + n[1] * r[1], c[2] + n[2] * r[2]], V.norm([n[0] / r[0], n[1] / r[1], n[2] / r[2]]), color, mat);
      }
      for (let j = 0; j < h; j++) for (let k = 0; k < seg; k++) { const i = s + j * (seg + 1) + k; this.i.push(i, i + 1, i + seg + 2, i, i + seg + 2, i + seg + 1); }
    }
    plate(pts, z0, z1, color, mat = 0) { // extruded convex outline, counter-clockwise from the front
      const s = this.n;
      for (const p of pts) this.vert([p[0], p[1], z1], [0, 0, 1], color, mat);
      for (let k = 1; k < pts.length - 1; k++) this.i.push(s, s + k, s + k + 1);
      const b = this.n;
      for (const p of pts) this.vert([p[0], p[1], z0], [0, 0, -1], color, mat);
      for (let k = 1; k < pts.length - 1; k++) this.i.push(b, b + k + 1, b + k);
      for (let k = 0; k < pts.length; k++) { const p = pts[k], q = pts[(k + 1) % pts.length]; this.quad([p[0], p[1], z1], [p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], color, mat); }
    }
  }

  // ---------------------------------------------------------------- the room
  const ROOM = { x0: -200, x1: 390, y0: -84, y1: 250, z0: -120, z1: 440, winY: [36, 214], winZ: [-46, 156] };
  function buildRoom() {
    const shell = new Builder(), b = new Builder(), R = ROOM;
    const wall = col('#efd083'), white = col('#f3eee2'), dado = col('#f7f1df');
    // shell: single-sided, so the camera can sit outside and still see in
    shell.quad([R.x0, R.y0, R.z1], [R.x1, R.y0, R.z1], [R.x1, R.y0, R.z0], [R.x0, R.y0, R.z0], col('#b57a45'), 1);
    shell.quad([R.x0, R.y0, R.z0], [R.x1, R.y0, R.z0], [R.x1, R.y1, R.z0], [R.x0, R.y1, R.z0], wall, 0);
    shell.quad([R.x1, R.y0, R.z0], [R.x1, R.y0, R.z1], [R.x1, R.y1, R.z1], [R.x1, R.y1, R.z0], wall, 0);
    shell.quad([R.x0, R.y1, R.z0], [R.x1, R.y1, R.z0], [R.x1, R.y1, R.z1], [R.x0, R.y1, R.z1], white, 0);
    const [wy0, wy1] = R.winY, [wz0, wz1] = R.winZ, x = R.x0;
    const pane = (y0, y1, z0, z1, c, m) => shell.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], c, m);
    pane(R.y0, wy0, R.z0, R.z1, wall, 0); pane(wy1, R.y1, R.z0, R.z1, wall, 0); pane(wy0, wy1, R.z0, wz0, wall, 0); pane(wy0, wy1, wz1, R.z1, wall, 0);
    shell.quad([x - 6, wy0, wz1], [x - 6, wy0, wz0], [x - 6, wy1, wz0], [x - 6, wy1, wz1], [1, 1, 1], 2);
    // window frame
    const f = (y0, y1, z0, z1, d = 5) => shell.box(x - 6, y0, z0, x + d, y1, z1, white, 0);
    f(wy0 - 6, wy0, wz0 - 8, wz1 + 8, 14); f(wy1, wy1 + 7, wz0 - 8, wz1 + 8); f(wy0, wy1, wz0 - 7, wz0); f(wy0, wy1, wz1, wz1 + 7);
    const my = (wy0 + wy1) / 2, mz = (wz0 + wz1) / 2; f(my - 2, my + 2, wz0, wz1, 1); f(wy0, wy1, mz - 2, mz + 2, 1);
    // curtains
    for (const s of [0, 1]) for (let k = 0; k < 7; k++) { const z = s ? wz1 + 4 + k * 6 : wz0 - 4 - k * 6; b.lathe(x + 10 + (k % 2) * 2.5, z, [[3.9, R.y0 + 8], [3.4, wy1 + 16]], col('#5f9f8c'), 0, 9); }
    b.box(x + 9, wy1 + 15, wz0 - 54, x + 12, wy1 + 18, wz1 + 54, col('#6b4a30'), 0);
    // skirting
    shell.box(R.x0, R.y0, R.z0, R.x1, R.y0 + 13, R.z0 + 2.5, dado, 0); shell.box(R.x1 - 2.5, R.y0, R.z0, R.x1, R.y0 + 13, R.z1, dado, 0); shell.box(R.x0, R.y0, R.z0, R.x0 + 2.5, R.y0 + 13, R.z1, dado, 0);
    // rug
    b.lathe(84, 170, [[132, R.y0 + 0.2], [131, R.y0 + 1.4], [0.01, R.y0 + 1.5]], col('#d9644a'), 3, 64);

    // the sideboard the tank stands on
    const top = -9;
    b.box(-24, top - 5, -20, W + 24, top, D + 20, white, 0);
    b.box(-18, top - 48, -15, W + 18, top - 5, D + 14, col('#e9e2d0'), 0);
    for (let k = 0; k < 3; k++) { const x0 = -14 + k * 64; b.box(x0, top - 44, D + 14, x0 + 60, top - 9, D + 16, white, 0); b.ball([x0 + 30, top - 26, D + 18.5], [2.8, 2.8, 2.8], col('#c8953f'), 5, 12); }
    for (const lx of [-10, W + 10]) for (const lz of [-8, D + 8]) b.lathe(lx, lz, [[2.6, R.y0], [4.6, top - 48]], col('#b98350'), 6, 12);

    // tank frame, in the same green plastic as ever
    const g = col('#1f8a45'), gl = col('#2ba055'), t = 4;
    b.box(-t, -9, -t, W + t, 0, D + t, g, 5);
    for (const [px, pz] of [[-t, -t], [W, -t], [-t, D], [W, D]]) b.box(px, 0, pz, px + t, H + 2, pz + t, g, 5);
    b.box(-t - 1, H + 2, -t - 1, W + t + 1, H + 7, 0.5, gl, 5); b.box(-t - 1, H + 2, D - 0.5, W + t + 1, H + 7, D + t + 1, gl, 5);
    b.box(-t - 1, H + 2, 0, 0.5, H + 7, D, gl, 5); b.box(W - 0.5, H + 2, 0, W + t + 1, H + 7, D, gl, 5);
    for (const p of [[-2, -2], [W + 2, -2], [-2, D + 2], [W + 2, D + 2]]) b.ball([p[0], H + 8, p[1]], [3, 3, 3], gl, 5, 12);

    // the plastic farm, clipped to the back
    farm(b);

    // bookcase
    const bx = 262, bz = R.z0 + 3, wood = col('#a86f3e');
    b.box(bx, R.y0, bz, bx + 100, R.y0 + 196, bz + 3, col('#8a5a32'), 6);
    b.box(bx - 3, R.y0, bz, bx, R.y0 + 198, bz + 34, wood, 6); b.box(bx + 100, R.y0, bz, bx + 103, R.y0 + 198, bz + 34, wood, 6);
    let s = 5; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
    const spines = ['#c4473a', '#2f6f8f', '#e0b04a', '#4f8a5b', '#f0e6d0', '#7a4b7d', '#d9793a', '#28405e'].map(col);
    for (let k = 0; k < 6; k++) {
      const y = R.y0 + 2 + k * 39; b.box(bx, y - 3, bz, bx + 100, y, bz + 33, wood, 6);
      if (k === 5) break;
      let px = bx + 2; const stop = bx + (k % 2 ? 66 : 97);
      while (px < stop) { const w = 3 + rnd() * 5, h = 21 + rnd() * 12; if (px + w > stop) break; b.box(px, y, bz + 6, px + w, y + h, bz + 24 + rnd() * 5, spines[rnd() * 8 | 0], 0); px += w + 0.3; }
      if (k === 1) { b.lathe(bx + 82, bz + 18, [[7, y], [2, y + 3], [2, y + 8]], col('#c8953f'), 5, 14); b.ball([bx + 82, y + 17, bz + 18], [10, 10, 10], col('#4b93ab'), 5, 20); }
      if (k === 3) { b.box(bx + 70, y, bz + 8, bx + 94, y + 12, bz + 26, col('#d9793a'), 0); b.box(bx + 73, y + 12, bz + 10, bx + 91, y + 22, bz + 24, col('#2f6f8f'), 0); }
    }

    // pictures: an ant study, and a sun over a hill
    frame(b, -56, 134, 52, 66, R.z0, (x, y, z) => {
      const k = col('#3a2015'); b.ball([x - 8, y, z], [8, 5.6, 0.6], k, 0); b.ball([x + 2.5, y, z], [4.6, 3, 0.6], k, 0); b.ball([x + 11, y + 1, z], [4.2, 3.8, 0.6], k, 0);
      for (let i = 0; i < 3; i++) for (const q of [-1, 1]) b.plate(q > 0 ? [[x + i * 3, y], [x + i * 3 + 1, y], [x - 7 + i * 9, y + 15]] : [[x + i * 3 + 1, y], [x + i * 3, y], [x - 7 + i * 9, y - 15]], z - 0.4, z, k, 0);
    });
    frame(b, 196, 146, 44, 54, R.z0, (x, y, z) => { b.ball([x + 4, y + 5, z], [9, 9, 0.5], col('#e58a3a'), 0, 24); b.plate([[x - 17, y - 21], [x + 17, y - 21], [x + 17, y - 8], [x + 5, y - 3], [x - 8, y - 5], [x - 17, y - 11]], z - 0.4, z + 0.5, col('#3d8f7c'), 0); });

    // floor lamp
    const lx = 226, lz = -66;
    b.lathe(lx, lz, [[17, R.y0], [17, R.y0 + 2], [2, R.y0 + 5], [1.3, 122]], col('#c8953f'), 5, 20);
    b.lathe(lx, lz, [[27, 104], [17, 140]], col('#fbe9c4'), 4, 28);
    const inner = b.n; b.lathe(lx, lz, [[26.6, 104], [16.6, 140]], col('#fbe9c4'), 4, 28); // inside of the shade
    for (let k = b.i.length - 28 * 6; k < b.i.length; k += 3) { const q = b.i[k]; b.i[k] = b.i[k + 1]; b.i[k + 1] = q; }
    void inner;

    // a pot plant by the window, and a few toys on the rug
    b.lathe(-150, -72, [[17, R.y0], [23, R.y0 + 36], [20.5, R.y0 + 36], [20, R.y0 + 32], [0.01, R.y0 + 32]], col('#3f6f9a'), 5, 24);
    for (let k = 0; k < 13; k++) {
      const a = k * 2.4, r = 14 + (k % 4) * 8, h = 62 + (k * 29) % 52, px = -150 + Math.cos(a) * r, pz = -72 + Math.sin(a) * r, py = R.y0 + 34 + h;
      b.lathe((-150 + px) / 2, (-72 + pz) / 2, [[0.8, R.y0 + 30], [0.6, py - 4]], col('#4d7a3a'), 0, 6);
      b.ball([px, py, pz], [13, 2.6, 9.5], col(k % 3 ? '#3c8546' : '#5a9c4c'), 0, 12);
    }
    b.box(192, R.y0 + 1.5, 196, 214, R.y0 + 23, 218, col('#e0b04a'), 0); b.box(217, R.y0 + 1.5, 204, 237, R.y0 + 21, 224, col('#2f6f8f'), 0); b.box(203, R.y0 + 23, 201, 222, R.y0 + 42, 220, col('#c4473a'), 0);
    b.ball([-22, R.y0 + 17, 214], [15.5, 15.5, 15.5], col('#f0e6d0'), 5, 28); b.lathe(-22, 214, [[15.0, R.y0 + 13], [15.9, R.y0 + 17], [15.0, R.y0 + 21]], col('#c4473a'), 5, 28);
    return { shell, props: b, lamp: [lx, 121, lz] };
  }
  function frame(b, cx, cy, w, h, z, paint) {
    const c = col('#6b4a30'), x0 = cx - w / 2, y0 = cy - h / 2;
    b.box(x0, y0, z, x0 + w, y0 + h, z + 1.6, col('#f8f3e4'), 0);
    b.box(x0 - 3, y0 - 3, z, x0 + w + 3, y0, z + 4, c, 6); b.box(x0 - 3, y0 + h, z, x0 + w + 3, y0 + h + 3, z + 4, c, 6); b.box(x0 - 3, y0, z, x0, y0 + h, z + 4, c, 6); b.box(x0 + w, y0, z, x0 + w + 3, y0 + h, z + 4, c, 6);
    paint(cx, cy, z + 2.4);
  }
  function farm(b) {
    const near = col('#3f9c58'), far = col('#79bd85'), z = -1.2, base = 50;
    const P = (pts, c, dz = 0) => b.plate(pts, z - 0.8 + dz, z + dz, c, 5);
    const disc = (x, y, r, c, dz) => { const p = []; for (let k = 0; k < 16; k++) p.push([x + Math.cos(k / 16 * TAU) * r, y + Math.sin(k / 16 * TAU) * r]); P(p, c, dz); };
    const hill = (y, amp, ph, c, dz) => { for (let k = 0; k < 16; k++) { const f = q => y + Math.sin(q * 0.55 + ph) * amp + Math.sin(q * 1.1 + ph * 2) * amp * 0.3; P([[k * 10, 40], [k * 10 + 10, 40], [k * 10 + 10, f(k + 1)], [k * 10, f(k)]], c, dz); } };
    const tree = (x, y, r, c, dz) => { P([[x - r * 0.14, y - r], [x + r * 0.14, y - r], [x + r * 0.14, y + r], [x - r * 0.14, y + r]], c, dz); disc(x, y + r * 1.5, r * 0.8, c, dz); disc(x - r * 0.6, y + r, r * 0.6, c, dz); disc(x + r * 0.6, y + r, r * 0.6, c, dz); };
    hill(64, 2.6, 1, far, -0.9); tree(14, 68, 4.4, far, -0.9); tree(140, 68, 4, far, -0.9); tree(78, 68, 3.2, far, -0.9);
    hill(base + 9, 1.4, 4, near, 0);
    const bx = 34, by = base + 8;
    P([[bx, by], [bx + 17, by], [bx + 17, by + 10], [bx + 14, by + 14.5], [bx + 8.5, by + 17], [bx + 3, by + 14.5], [bx, by + 10]], near);
    P([[bx + 17, by], [bx + 28, by], [bx + 28, by + 5], [bx + 26.5, by + 8], [bx + 17, by + 8]], near);
    P([[bx - 7, by], [bx - 2, by], [bx - 2, by + 15], [bx - 7, by + 15]], near); disc(bx - 4.5, by + 15, 2.5, near, 0);
    P([[bx + 5.5, by + 1], [bx + 11.5, by + 1], [bx + 11.5, by + 7.5], [bx + 5.5, by + 7.5]], far, 0.2); P([[bx + 7, by + 10.5], [bx + 10, by + 10.5], [bx + 10, by + 13], [bx + 7, by + 13]], far, 0.2);
    const mx = 118, my = by + 19;
    P([[mx - 3.6, by], [mx - 2.9, by], [mx + 0.2, my], [mx - 0.5, my]], near); P([[mx + 2.9, by], [mx + 3.6, by], [mx + 0.5, my], [mx - 0.2, my]], near);
    for (let k = 0; k < 3; k++) P([[mx - 3 + k * 0.8, by + 3 + k * 5], [mx + 3 - k * 0.8, by + 3 + k * 5], [mx + 3 - k * 0.8, by + 3.6 + k * 5], [mx - 3 + k * 0.8, by + 3.6 + k * 5]], near);
    for (let k = 0; k < 10; k++) { const a = k / 10 * TAU, q = (o, r) => [mx + Math.cos(a + o) * r, my + Math.sin(a + o) * r]; P([q(0, 1), q(-0.17, 5.4), q(0.17, 5.4)], near, 0.3); }
    for (let x = 74; x < 104; x += 4.4) P([[x, by - 1], [x + 0.7, by - 1], [x + 0.7, by + 5.5], [x, by + 5.5]], near);
    for (const y of [1.6, 3.9]) P([[73, by + y], [104, by + y], [104, by + y + 0.6], [73, by + y + 0.6]], near);
    tree(149, by + 2, 5, near, 0); tree(8, by + 1, 4.6, near, 0);
  }

  // ---------------------------------------------------------------- ants
  // pos3 normal3 | shade, swing phase, swing weight. x is forward, y up, feet at zero.
  function buildAnt(caste) {
    const v = [], idx = []; let n = 0;
    const ball = (c, r, shade, seg = 10) => {
      const s = n, h = seg * 0.6 | 0;
      for (let j = 0; j <= h; j++) for (let k = 0; k <= seg; k++) {
        const a = j / h * Math.PI, b = k / seg * TAU, m = [Math.cos(a), Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b)], q = V.norm([m[0] / r[0], m[1] / r[1], m[2] / r[2]]);
        v.push(c[0] + m[0] * r[0], c[1] + m[1] * r[1], c[2] + m[2] * r[2], ...q, shade, 0, 0); n++;
      }
      for (let j = 0; j < h; j++) for (let k = 0; k < seg; k++) { const i = s + j * (seg + 1) + k; idx.push(i, i + 1, i + seg + 2, i, i + seg + 2, i + seg + 1); }
    };
    const limb = (a, b, ra, rb, ph, wa, wb, shade) => { // four-sided tube
      const d = V.norm(V.sub(b, a)), u = V.norm(V.cross(d, Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), w = V.cross(d, u), s = n;
      for (const [p, r, q] of [[a, ra, wa], [b, rb, wb]]) for (let k = 0; k < 4; k++) { const t = k / 4 * TAU + 0.78, m = V.add([u[0] * Math.cos(t), u[1] * Math.cos(t), u[2] * Math.cos(t)], w, Math.sin(t)); v.push(p[0] + m[0] * r, p[1] + m[1] * r, p[2] + m[2] * r, ...m, shade, ph, q); n++; }
      for (let k = 0; k < 4; k++) { const e = (k + 1) % 4; idx.push(s + k, s + 4 + e, s + 4 + k, s + k, s + e, s + 4 + e); }
    };
    const Q = caste === 'queen', S = caste === 'soldier', hd = S ? 1.4 : 1;
    if (Q) { ball([-2.05, 0.95, 0], [1.75, 0.82, 0.86], 1, 14); for (let k = 0; k < 4; k++) ball([-0.95 - k * 0.68, 0.96, 0], [0.13, [0.72, 0.84, 0.82, 0.66][k], [0.76, 0.88, 0.86, 0.7][k]], 1.9, 14); }
    else ball([-1.32, 0.82, 0], [0.92, 0.6, 0.64], 1, 12);
    ball([-0.33, 0.68, 0], [0.18, 0.26, 0.2], 1.1, 7);
    ball([0.12, 0.74, 0], [0.42, 0.34, 0.33], 1.15); ball([0.5, 0.78, 0], [0.36, 0.33, 0.31], 1.15);
    const hx = 1.02 + (hd - 1) * 0.5; ball([hx + 0.05, 0.86, 0], [0.5 * hd, 0.4 * hd, 0.47 * hd], 1.05, 12);
    for (const s of [-1, 1]) {
      ball([hx + 0.2 * hd, 0.98 * hd - (hd - 1) * 0.6, s * 0.38 * hd], [0.12, 0.12, 0.08], 0.2, 6);
      limb([hx + 0.42 * hd, 0.76, s * 0.18 * hd], [hx + 0.82 * hd, 0.68, s * 0.07], 0.09 * hd, 0.03, 0, 0, 0, 1.5);
      const e0 = [hx + 0.36 * hd, 1.08, s * 0.15], e1 = [hx + 0.72 * hd, 1.55, s * 0.5], e2 = [hx + 1.4 * hd, 1.2, s * 0.78];
      limb(e0, e1, 0.055, 0.05, s * 1.3, -0.05, -0.5, 1.2); limb(e1, e2, 0.055, 0.065, s * 1.3, -0.5, -1, 1.2);
      for (let k = 0; k < 3; k++) {
        const hip = [[0.55, 0.58, 0.24], [0.22, 0.56, 0.26], [-0.08, 0.56, 0.24]][k], knee = [[1.0, 1.22, 0.86], [0.2, 1.3, 1.02], [-0.68, 1.26, 0.92]][k], foot = [[1.62, 0.02, 1.36], [0.24, 0.02, 1.72], [-1.5, 0.02, 1.5]][k];
        const m = p => [p[0], p[1], p[2] * s], ph = ((k + (s > 0 ? 1 : 0)) % 2) * Math.PI;
        limb(m(hip), m(knee), 0.1, 0.085, ph + 0.01, 0.02, 0.5, 1.15); limb(m(knee), m(foot), 0.08, 0.035, ph + 0.01, 0.5, 1, 1.35);
      }
    }
    return { v: new Float32Array(v), i: new Uint16Array(idx) };
  }
  function buildBall(seg = 10) {
    const b = new Builder(); b.ball([0, 0, 0], [1, 1, 1], [0, 0, 0], 0, seg);
    const v = []; for (let k = 0; k < b.v.length; k += 10) v.push(b.v[k], b.v[k + 1], b.v[k + 2]);
    return { v: new Float32Array(v), i: new Uint16Array(b.i) };
  }

  window.Shapes = { V, M, col, Builder, ROOM, buildRoom, buildAnt, buildBall };
})();
