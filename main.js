(function () {
  'use strict';
  const KEY = 'ant-terrarium-3d', OLD = 'ant-terrarium', STEP = 1 / 30, SPEEDS = [1, 4, 15];
  const { W, H, D } = Terrarium;
  const $ = id => document.getElementById(id), view = $('view');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---- wake the old colony, or found a new one
  function load() {
    let raw = null;
    try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* nothing readable there */ }
    if (raw) try {
      const t = new Terrarium(0, raw.sim), away = Math.max(0, (Date.now() - raw.at) / 1000), before = { ...t.stats };
      for (let i = Math.min(away, 10 * 60) / STEP; i > 0; i--) t.step(STEP);
      if (away > 90) { const born = t.stats.hatched - before.hatched; t.say(`While you were out: ${t.stats.grains - before.grains} loads of sand moved, ${born} ${born === 1 ? 'ant' : 'ants'} hatched.`); }
      return t;
    } catch (e) { console.warn('Could not read the saved colony, starting a new one.', e); }
    const t = new Terrarium(undefined, null);
    try { // a queen from the flat, first version gets to keep her name
      const old = JSON.parse(localStorage.getItem(OLD));
      if (old && old.sim && old.sim.v === 1) { t.queenName = old.sim.queenName; t.queen.name = 'Queen ' + t.queenName; t.say('Queen ' + t.queenName + ' has moved into the big tank. Drag to look around.'); }
    } catch (e) { /* no old colony */ }
    return t;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), sim: sim.snapshot() })); } catch (e) { /* private window: the colony just won't persist */ } }

  let sim = load(), art;
  try { art = new Renderer(view, sim); }
  catch (e) { console.error(e); $('news').textContent = 'This needs a browser with WebGL 2 turned on.'; return; }
  const loupe = $('loupe').getContext('2d'), HOME = { yaw: 0.42, pitch: 0.2, dist: 330, at: [80, 38, 56] };
  const cam = { yaw: HOME.yaw, pitch: HOME.pitch, dist: HOME.dist, at: HOME.at.slice() }; // where the view is heading; art.view eases after it
  let tool = 'look', chosen = null, riding = false, speed = 0, paused = false, sure = 0, shown = null;

  // ---- controls
  const toolButtons = [...document.querySelectorAll('button[data-tool]')];
  function setTool(name) { tool = name; view.dataset.tool = name; for (const b of toolButtons) { const on = b.dataset.tool === name; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; } }
  toolButtons.forEach((b, i) => {
    b.onclick = () => setTool(b.dataset.tool);
    b.onkeydown = e => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const n = toolButtons[(i + d + toolButtons.length) % toolButtons.length]; setTool(n.dataset.tool); n.focus(); };
  });
  setTool('look');
  function setPaused(p) { paused = p; $('pause').setAttribute('aria-pressed', p); $('pauseText').textContent = p ? 'Paused' : 'Pause'; }
  function choose(a) { chosen = a; if (!a) ride(false); }
  function ride(on) {
    if (on === riding) return;
    riding = on; $('ride').setAttribute('aria-pressed', on); $('ride').textContent = on ? 'Let her go' : 'Go with her';
    if (on) { cam.dist = 34; cam.pitch = 0.35; } else home();
  }
  function home() { riding = false; $('ride').setAttribute('aria-pressed', false); $('ride').textContent = 'Go with her'; const back = art.view.yaw - HOME.yaw; art.view.yaw = HOME.yaw + Math.atan2(Math.sin(back), Math.cos(back)); Object.assign(cam, HOME, { at: HOME.at.slice() }); fit(); }
  const fit = () => { cam.dist = HOME.dist * Math.max(1, 1.45 / (innerWidth / innerHeight)); };
  $('pause').onclick = () => setPaused(!paused);
  $('speed').onclick = () => { speed = (speed + 1) % SPEEDS.length; $('speedText').textContent = SPEEDS[speed] + '×'; };
  $('scent').onclick = () => { art.showScent = !art.showScent; $('scent').setAttribute('aria-pressed', art.showScent); };
  $('home').onclick = home;
  $('ride').onclick = () => ride(!riding);
  $('soil').oninput = e => { art.soil = e.target.value / 100; };
  $('slice').oninput = e => { art.slice = e.target.value / 100; };
  $('fresh').onclick = () => { // two clicks, because the first colony is gone for good
    if (performance.now() - sure > 3000) { sure = performance.now(); $('freshText').textContent = 'Sure?'; return; }
    sure = 0; $('freshText').textContent = 'New';
    sim = new Terrarium(); art.setSim(sim); choose(null); shown = null; save();
  };

  // ---- hands: drag to turn, wheel or pinch to zoom, right-drag to slide, click to use the tool
  const touch = new Map(); let moved = 0, mistAt = null, mistT = 0, pinch = 0, sliding = false;
  const at = e => { const r = view.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  function pickAnt(u, v) {
    let best = null, bd = 30; const r = view.getBoundingClientRect();
    for (const a of [sim.queen, ...sim.ants]) {
      const p = a.px !== undefined && art.project(a.px, a.py, a.pz); if (!p) continue;
      const d = Math.hypot((p[0] - u) * r.width, (p[1] - v) * r.height) / (a.queen ? 1.6 : 1) + p[2] * 0.02; if (d < bd) { bd = d; best = a; }
    }
    return best;
  }
  function use(e) {
    const [u, v] = at(e);
    if (tool === 'look') return choose(pickAnt(u, v));
    const hit = art.hitTank(u, v); if (!hit) return;
    if (tool === 'tap') {
      const ring = Object.assign(document.createElement('i'), { className: 'ring' }); ring.style.left = e.clientX + 'px'; ring.style.top = e.clientY + 'px'; ring.onanimationend = () => ring.remove(); document.body.append(ring);
      if (sim.tap(...hit.glass) > 8) sim.say('Everybody felt that.');
    } else if (tool !== 'mist') {
      if (sim.foods.filter(f => f.kind !== 'seed').length > 11) sim.say('That is plenty of food for now.');
      else sim.dropFood(tool, hit.ground[0], hit.ground[2]);
    }
  }
  view.oncontextmenu = e => e.preventDefault();
  view.onpointerdown = e => {
    view.setPointerCapture(e.pointerId); view.focus({ preventScroll: true });
    touch.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0;
    if (touch.size > 1) { moved = 99; mistAt = null; return; }
    moved = 0; sliding = e.button === 2 || e.button === 1 || e.shiftKey;
    const hit = tool === 'mist' && e.button === 0 && art.hitTank(...at(e));
    if (hit) { mistAt = hit.ground; mistT = 0.06; if (!paused) for (let i = 0; i < 3; i++) sim.mist(mistAt[0], mistAt[2]); }
  };
  view.onpointermove = e => {
    const p = touch.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY;
    if (touch.size === 2) { const [a, b] = [...touch.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(pinch / d); pinch = d; turn(dx / 2, dy / 2); return; }
    if (mistAt) { const hit = art.hitTank(...at(e)); if (hit) mistAt = hit.ground; return; }
    moved += Math.abs(dx) + Math.abs(dy); if (moved < 6) return;
    view.classList.add('turning');
    if (sliding) slide(dx, dy); else turn(dx, dy);
  };
  view.onpointerup = view.onpointercancel = e => {
    if (!touch.delete(e.pointerId)) return;
    view.classList.remove('turning');
    if (e.type === 'pointerup' && !mistAt && moved < 6 && !sliding) use(e);
    mistAt = null;
  };
  view.onwheel = e => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0014)); };
  function turn(dx, dy) { cam.yaw -= dx * 0.006; cam.pitch = clamp(cam.pitch + dy * 0.005, riding ? -1.3 : -0.12, 1.35); }
  function zoom(k) { cam.dist = clamp(cam.dist * k, riding ? 10 : 40, 620); }
  function slide(dx, dy) {
    if (riding) return;
    const k = cam.dist * 0.0011, c = Math.cos(cam.yaw), s = Math.sin(cam.yaw);
    cam.at = [clamp(cam.at[0] - dx * k * c, -10, W + 10), clamp(cam.at[1] + dy * k, 0, H + 10), clamp(cam.at[2] + dx * k * s, -10, D + 10)];
  }
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || document.activeElement.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k >= '1' && k <= '5') setTool(toolButtons[k - 1].dataset.tool);
    else if (k === ' ' && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); setPaused(!paused); }
    else if (k === 'escape') choose(null);
    else if (k === 'n') choose(sim.pick(sim.ants) || sim.queen);
    else if (k === 'q') choose(sim.queen);
    else if (k === 'g' && chosen) ride(!riding);
    else if (k === 'h') home();
    else if (k === '+' || k === '=') zoom(0.85); else if (k === '-') zoom(1.18);
    else if (k.startsWith('arrow')) { e.preventDefault(); turn({ arrowleft: 28, arrowright: -28 }[k] || 0, { arrowup: 24, arrowdown: -24 }[k] || 0); }
  });

  // ---- words
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  function words() {
    put($('title'), 'Queen ' + sim.queenName + ' & Co.');
    put($('workers'), plural(sim.ants.length, 'ant', 'ants')); put($('brood'), sim.brood.length + ' brood'); put($('larder'), sim.bits.length + ' in the larder');
    put($('rooms'), plural(sim.chambers.filter(c => c.open).length, 'room', 'rooms')); put($('day'), 'Day ' + sim.day);
    const last = sim.log[sim.log.length - 1];
    if (last && last !== shown) { shown = last; put($('news'), last.text); }
    if (sure && performance.now() - sure > 3000) { sure = 0; put($('freshText'), 'New'); }
    if (chosen && !chosen.queen && !sim.ants.includes(chosen)) choose(null);
    $('card').hidden = !chosen;
    if (!chosen) return;
    const a = chosen, d = a.done, mins = Math.floor((sim.time - a.born) / 60), did = [];
    put($('who'), a.name + (a.caste === 'soldier' ? ', soldier' : '')); put($('doing'), sim.describe(a));
    if (d.grains) did.push(plural(d.grains, 'load of sand', 'loads of sand'));
    if (d.food) did.push(plural(d.food, 'meal', 'meals') + ' brought home');
    if (d.brood) did.push(plural(d.brood, 'baby', 'babies') + ' minded');
    put($('record'), a.queen ? plural(sim.stats.hatched, 'daughter', 'daughters') + ' hatched so far.' : (mins < 1 ? 'Brand new' + (sim.grown(a) < 1 ? ', still growing' : '') : plural(mins, 'minute', 'minutes') + ' old') + '. ' + (did.length ? did.join(', ') + '.' : 'No achievements yet.'));
  }

  // ---- the clock
  let sharp = Math.min(devicePixelRatio || 1, 2), slow = 0, last = performance.now(), owed = 0, wordT = 0;
  function size() { const w = Math.round(innerWidth * sharp), h = Math.round(innerHeight * sharp); if (view.width !== w || view.height !== h) { view.width = w; view.height = h; } }
  addEventListener('resize', () => { if (!riding) fit(); });
  function frame(now) {
    const real = (now - last) / 1000, dt = Math.min(0.1, real); last = now;
    // Struggling on a sharp screen? Draw fewer pixels.
    if (sharp > 1 && document.visibilityState === 'visible') { slow = real > 0.03 && real < 0.2 ? slow + 1 : Math.max(0, slow - 1); if (slow > 90) { sharp = Math.max(1, sharp - 0.5); slow = 0; } }
    size();
    if (!paused) {
      if (mistAt && (mistT -= dt) < 0) { mistT = 0.06; sim.mist(mistAt[0], mistAt[2]); }
      owed += dt * SPEEDS[speed];
      const until = performance.now() + 22; // never let a slow machine spiral
      while (owed >= STEP) { sim.step(STEP); owed -= STEP; if (performance.now() > until) owed = 0; }
    }
    if (riding && chosen && chosen.px !== undefined) cam.at = [chosen.px, chosen.py + 1, chosen.pz];
    const v = art.view, k = 1 - Math.exp(-dt * (riding ? 6 : 9));
    v.yaw += (cam.yaw - v.yaw) * k; v.pitch += (cam.pitch - v.pitch) * k; v.dist *= Math.pow(cam.dist / v.dist, k); for (let i = 0; i < 3; i++) v.at[i] += (cam.at[i] - v.at[i]) * k;
    art.draw(paused ? 0 : dt, chosen, loupe);
    const p = chosen && !riding && chosen.px !== undefined && art.project(chosen.px, chosen.py, chosen.pz);
    $('mark').hidden = !p; if (p) $('mark').style.transform = `translate(${p[0] * innerWidth}px,${p[1] * innerHeight}px)`;
    if ((wordT -= dt) < 0) { wordT = 0.2; words(); }
    requestAnimationFrame(frame);
  }
  fit(); art.view.dist = cam.dist * 1.25; words();
  requestAnimationFrame(frame);
  setInterval(save, 20000);
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  window.terrarium = { get sim() { return sim; }, art, cam };
})();
