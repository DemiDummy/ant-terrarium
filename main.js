(function () {
  'use strict';
  const KEY = 'ant-terrarium', STEP = 1 / 30, SPEEDS = [1, 3, 10];
  const $ = id => document.getElementById(id);
  const view = $('view'), root = document.documentElement;

  // ---- wake the old colony, or found a new one
  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY));
      if (!raw) return null;
      const t = new Terrarium(0, raw.sim);
      const away = Math.max(0, (Date.now() - raw.at) / 1000), before = { ...t.stats };
      const steps = Math.min(away, 20 * 60) / STEP;
      for (let i = 0; i < steps; i++) t.step(STEP);
      if (away > 90) {
        const born = t.stats.hatched - before.hatched, sand = t.stats.grains - before.grains;
        t.say(`While you were out: ${sand} loads of sand moved, ${born} ${born === 1 ? 'ant' : 'ants'} hatched.`);
      }
      return t;
    } catch (e) { console.warn('Could not read the saved colony, starting a new one.', e); return null; }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), sim: sim.snapshot() })); } catch (e) { /* private window: the colony just won't persist */ } }

  let sim = load() || new Terrarium();
  const art = new Renderer(view, sim);
  let tool = 'look', chosen = null, speed = 0, paused = false, held = false, handX = 0, mistT = 0, sure = 0;

  // ---- controls
  const toolButtons = [...document.querySelectorAll('[data-tool]')].filter(b => b.tagName === 'BUTTON');
  function setTool(name) {
    tool = name; view.dataset.tool = name;
    for (const b of toolButtons) { const on = b.dataset.tool === name; b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1; }
  }
  toolButtons.forEach((b, i) => {
    b.onclick = () => setTool(b.dataset.tool);
    b.onkeydown = e => {
      const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      const n = toolButtons[(i + d + toolButtons.length) % toolButtons.length];
      setTool(n.dataset.tool); n.focus();
    };
  });
  setTool('look');
  function setPaused(p) { paused = p; $('pause').setAttribute('aria-pressed', p); $('pauseText').textContent = p ? 'Paused' : 'Pause'; }
  $('pause').onclick = () => setPaused(!paused);
  $('speed').onclick = () => { speed = (speed + 1) % SPEEDS.length; $('speedText').textContent = SPEEDS[speed] + '×'; };
  $('scent').onclick = () => { art.showScent = !art.showScent; $('scent').setAttribute('aria-pressed', art.showScent); };
  $('fresh').onclick = () => { // two clicks, because the first colony is gone for good
    if (performance.now() - sure > 3000) { sure = performance.now(); $('freshText').textContent = 'Sure?'; return; }
    sure = 0; $('freshText').textContent = 'New';
    sim = new Terrarium(); art.setSim(sim); chosen = null; shown = null; save();
  };

  const spot = e => { const r = view.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * Terrarium.W, y: (e.clientY - r.top) / r.height * Terrarium.H }; };
  function nearest(x, y) {
    let best = null, bd = 5;
    for (const a of [sim.queen, ...sim.ants]) { const d = Math.hypot(a.x + 0.5 - x, a.y - y) / (a.queen ? 1.6 : 1); if (d < bd) { bd = d; best = a; } }
    return best;
  }
  function use(x, y) {
    if (tool === 'look') chosen = nearest(x, y);
    else if (tool === 'tap') { art.taps.push({ x, y, t: 0 }); if (sim.tap(x, y) > 5) sim.say('Everybody felt that.'); }
    else if (tool === 'mist') { held = true; handX = x; sim.mist(x); sim.mist(x); }
    else if (sim.foods.filter(f => f.kind !== 'seed').length > 11) sim.say('That is plenty of food for now.');
    else sim.dropFood(tool, x, Math.max(1, Math.min(y, sim.topY(x) - 2)));
  }
  view.onpointerdown = e => { const p = spot(e); view.setPointerCapture(e.pointerId); use(p.x, p.y); };
  view.onpointermove = e => { if (held) handX = spot(e).x; };
  view.onpointerup = view.onpointercancel = () => { held = false; };

  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key >= '1' && e.key <= '5') setTool(toolButtons[e.key - 1].dataset.tool);
    else if (e.key === ' ' && document.activeElement.tagName !== 'BUTTON') { e.preventDefault(); setPaused(!paused); }
    else if (e.key === 'Escape') chosen = null;
    else if (e.key === 'n' || e.key === 'N') chosen = sim.pick(sim.ants) || sim.queen;
    else if (e.key === 'q' || e.key === 'Q') chosen = sim.queen;
  });

  // ---- words
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  let shown = null;
  function words() {
    put($('title'), 'Queen ' + sim.queenName + ' & Co.');
    put($('workers'), plural(sim.ants.length, 'worker', 'workers'));
    put($('brood'), sim.brood.length + ' brood');
    put($('larder'), sim.bits.length + ' in the larder');
    put($('day'), 'Day ' + sim.day);
    const last = sim.log[sim.log.length - 1];
    if (last && last !== shown) { shown = last; put($('news'), last.text); }
    if (sure && performance.now() - sure > 3000) { sure = 0; put($('freshText'), 'New'); }
    if (chosen && !chosen.queen && !sim.ants.includes(chosen)) chosen = null;
    $('card').hidden = !chosen;
    if (!chosen) return;
    const a = chosen, d = a.done, mins = Math.floor((sim.time - a.born) / 60), did = [];
    $('card').classList.toggle('right', !!art.loupeRight);
    put($('who'), a.name); put($('doing'), sim.describe(a));
    if (d.grains) did.push(plural(d.grains, 'load of sand', 'loads of sand'));
    if (d.food) did.push(plural(d.food, 'meal', 'meals') + ' brought home');
    if (d.brood) did.push(plural(d.brood, 'baby', 'babies') + ' minded');
    put($('record'), a.queen ? plural(sim.stats.hatched, 'daughter', 'daughters') + ' hatched so far.' : (mins < 1 ? 'Brand new' : plural(mins, 'minute', 'minutes') + ' old') + '. ' + (did.length ? did.join(', ') + '.' : 'No achievements yet.'));
  }

  // ---- the clock
  const smooth = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  let last = performance.now(), owed = 0, wordT = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!paused) {
      if (held && (mistT -= dt) < 0) { mistT = 0.05; sim.mist(handX); }
      owed += dt * SPEEDS[speed];
      const until = performance.now() + 24; // never let a slow machine spiral
      while (owed >= STEP) { sim.step(STEP); owed -= STEP; if (performance.now() > until) owed = 0; }
    }
    const t = sim.tod, dark = 1 - smooth(0.18, 0.3, t) * (1 - smooth(0.74, 0.88, t));
    root.style.setProperty('--dark', dark.toFixed(3));
    root.style.setProperty('--sun', ((t - 0.5) * 60).toFixed(2) + 'vw');
    art.draw(paused ? 0 : dt, dark, chosen);
    if ((wordT -= dt) < 0) { wordT = 0.2; words(); }
    requestAnimationFrame(frame);
  }
  words();
  requestAnimationFrame(frame);
  setInterval(save, 15000);
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  window.terrarium = { get sim() { return sim; }, art };
})();
