// The living tree: a planet seen from above. The first cell is at its middle and time goes outward, so
// today is the rim; every creature is a point, joined to its parent. Pinch, wheel or
// drag to move; tap a creature for its card; the slider replays the planet's history. No library, one canvas.
(function () {
  'use strict';
  const app = window.Telegram && window.Telegram.WebApp;
  const $ = (id) => document.getElementById(id);
  const canvas = $('sky');
  const g = canvas.getContext('2d');
  const call = (name, input) => new Promise((resolve, reject) => {
    app.Serverless.call(name, input, (err, result) => (err ? reject(err) : resolve(result)));
  });

  const nodes = new Map();
  let texts = {};
  let lang = 'en';
  let t0 = 0;
  let now = 0;
  let shown = 0; // the moment on screen
  let playing = false;
  let picked = null;
  let radius = 300; // of the rim
  const view = { x: 0, y: 0, k: 1 };
  let dirty = true;
  const COLUMN = 90;

  function add(list) {
    for (const [id, parent, hatched, dies, species, kin, gen, face, mine] of list) {
      if (!nodes.has(id)) nodes.set(id, { id, parent, hatched, dies, species, kin, gen, face, mine, kids: [], x: 0, y: 0 });
    }
    for (const c of nodes.values()) c.kids = [];
    const roots = [];
    for (const c of nodes.values()) {
      const p = nodes.get(c.parent);
      if (p) p.kids.push(c);
      else roots.push(c);
    }
    layout(roots);
  }

  /** Leaves side by side around the planet, a parent at the middle of its children's angle; distance = time. */
  function layout(roots) {
    const byTime = (a, b) => a.hatched - b.hatched || a.id - b.id;
    const order = [];
    let leaves = 0;
    const stack = roots.sort(byTime).reverse().map((c) => [c, false]);
    while (stack.length) {
      const [c, done] = stack.pop();
      if (done) c.turn = (c.kids[0].turn + c.kids[c.kids.length - 1].turn) / 2;
      else if (!c.kids.length) c.turn = leaves++;
      else {
        c.kids.sort(byTime);
        stack.push([c, true]);
        for (let i = c.kids.length - 1; i >= 0; i -= 1) stack.push([c.kids[i], false]);
        continue;
      }
      order.push(c);
    }
    radius = Math.max(260, (leaves * COLUMN) / (2 * Math.PI));
    for (const c of order) {
      c.a = ((c.turn + 0.5) / leaves) * 2 * Math.PI - Math.PI / 2;
      c.r = radius * Math.sqrt((c.hatched - t0) / Math.max(3600, now - t0)); // sqrt: equal time, equal area
      c.x = c.r * Math.cos(c.a);
      c.y = c.r * Math.sin(c.a);
    }
    dirty = true;
  }

  function fit() {
    const w = innerWidth;
    const h = innerHeight - 80;
    view.k = Math.min(1.2, (Math.min(w, h - 60) / 2 - 22) / radius);
    view.x = w / 2;
    view.y = h / 2 + 16;
    dirty = true;
  }

  const hue = (species) => (species * 137.5 + 100) % 360;
  const color = (c, alive) => (alive ? `hsl(${hue(c.species)} 62% 68%)` : `hsl(${hue(c.species)} 20% 52%)`);

  function paint() {
    const ratio = Math.min(3, window.devicePixelRatio || 1);
    const w = innerWidth;
    const h = innerHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    const sx = (c) => c.x * view.k + view.x;
    const sy = (c) => c.y * view.k + view.y;
    g.strokeStyle = 'rgb(255 255 255 / .1)';
    g.lineWidth = 1;
    g.beginPath(); // the rim: the moment on screen
    g.arc(view.x, view.y, radius * view.k * Math.sqrt((shown - t0) / Math.max(3600, now - t0)), 0, 7);
    g.stroke();
    g.lineWidth = Math.max(0.6, Math.min(2, view.k * 2));
    for (const c of nodes.values()) {
      const p = nodes.get(c.parent);
      if (!p || c.hatched > shown) continue;
      const [ax, ay, bx, by] = [sx(p), sy(p), sx(c), sy(c)];
      if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > w || Math.max(ay, by) < 0 || Math.min(ay, by) > h) continue;
      g.strokeStyle = c.dies > shown ? `hsl(${hue(c.species)} 34% 46%)` : 'rgb(255 255 255 / .24)';
      g.beginPath();
      g.moveTo(ax, ay);
      const mid = ((p.r + c.r) / 2) * view.k;
      g.bezierCurveTo(view.x + mid * Math.cos(p.a), view.y + mid * Math.sin(p.a), view.x + mid * Math.cos(c.a), view.y + mid * Math.sin(c.a), bx, by);
      g.stroke();
    }
    const faces = view.k > 0.75;
    const r = Math.max(1, Math.min(5, 6 * view.k));
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `${Math.min(15, 11 * view.k)}px ui-monospace, Menlo, Consolas, monospace`;
    // The dead first, so that the living are never hidden.
    for (const c of [...nodes.values()].sort((a, b) => (a.dies > shown) - (b.dies > shown))) {
      const x = sx(c);
      const y = sy(c);
      if (c.hatched > shown || x < -60 || x > w + 60 || y < -20 || y > h + 20) continue;
      const alive = c.dies > shown;
      g.fillStyle = color(c, alive);
      if (faces) {
        const width = g.measureText(c.face).width;
        g.fillStyle = '#0d1412';
        g.fillRect(x - width / 2 - 2, y - 9, width + 4, 18);
        g.fillStyle = color(c, alive);
        g.fillText(c.face, x, y);
      } else {
        g.beginPath();
        g.arc(x, y, r + (alive ? 1.2 : 0) + (view.k > 0.15 ? Math.min(3, Math.log10(1 + c.kin)) : 0), 0, 7);
        g.fill();
      }
      if (c.mine || c === picked) {
        g.strokeStyle = c === picked ? '#fff' : '#f2d27a';
        g.lineWidth = 1.5;
        g.beginPath();
        if (faces) g.ellipse(x, y, 40 * Math.min(1.3, view.k), 14, 0, 0, 7);
        else g.arc(x, y, r + 5, 0, 7);
        g.stroke();
      }
    }
  }

  // ---------- time ----------
  const slider = $('time');
  const at = (v) => t0 + ((now - t0) * v) / 1000;
  function setTime(value) {
    slider.value = value;
    shown = at(value);
    $('when').textContent = new Date(shown * 1000).toLocaleDateString(lang === 'fa' ? 'fa-IR' : lang, { month: 'short', day: 'numeric', year: '2-digit' });
    dirty = true;
  }
  function play(on) {
    playing = on;
    $('play').textContent = on ? '❚❚' : '▶';
    if (on && Number(slider.value) >= 1000) setTime(0);
    position = Number(slider.value);
  }
  let position = 1000;
  let last = 0;
  function frame(ms) {
    if (playing) {
      position = Math.min(1000, position + ((ms - last) / 20000) * 1000); // the whole history in 20 seconds
      setTime(position);
      if (position >= 1000) play(false);
    }
    last = ms;
    if (dirty) {
      dirty = false;
      paint();
    }
    requestAnimationFrame(frame);
  }
  slider.addEventListener('input', () => { play(false); setTime(Number(slider.value)); });
  $('play').addEventListener('click', () => play(!playing));

  // ---------- moving ----------
  const fingers = new Map();
  let moved = 0;
  function zoom(x, y, by) {
    const k = Math.max(0.005, Math.min(4, view.k * by));
    view.x = x - ((x - view.x) * k) / view.k;
    view.y = y - ((y - view.y) * k) / view.k;
    view.k = k;
    dirty = true;
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!fingers.size) moved = 0;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture(e.pointerId);
    $('note').style.opacity = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    const dx = e.clientX - f.x;
    const dy = e.clientY - f.y;
    moved += Math.abs(dx) + Math.abs(dy);
    if (fingers.size === 1) {
      view.x += dx;
      view.y += dy;
    } else {
      const other = [...fingers.entries()].find(([id]) => id !== e.pointerId)[1];
      const before = Math.hypot(f.x - other.x, f.y - other.y) || 1;
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y) || 1;
      view.x += dx / 2;
      view.y += dy / 2;
      zoom((e.clientX + other.x) / 2, (e.clientY + other.y) / 2, after / before);
    }
    f.x = e.clientX;
    f.y = e.clientY;
    dirty = true;
  });
  const lift = (e) => {
    const tap = e.type === 'pointerup' && fingers.size === 1 && moved < 8;
    fingers.delete(e.pointerId);
    if (tap) pick(e.clientX, e.clientY);
  };
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.clientX, e.clientY, Math.exp(-e.deltaY / 400)); }, { passive: false });
  addEventListener('resize', () => { dirty = true; });

  // ---------- one creature ----------
  function pick(x, y) {
    let best = null;
    let bestD = 34;
    for (const c of nodes.values()) {
      if (c.hatched > shown) continue;
      const d = Math.hypot((c.x * view.k + view.x - x) * (view.k > 0.75 ? 0.6 : 1), c.y * view.k + view.y - y);
      if (d < bestD) { best = c; bestD = d; }
    }
    picked = best;
    dirty = true;
    if (best) card(best);
    else $('card').hidden = true;
  }
  async function card(c) {
    try {
      const d = await call('one', { id: c.id });
      if (picked !== c) return;
      $('body').textContent = d.body;
      $('species').textContent = d.species;
      $('facts').textContent = d.lines.join('\n');
      $('more').textContent = texts.more;
      $('more').hidden = c.asked || !c.kin;
      $('card').hidden = false;
    } catch (err) {
      note(texts.error);
    }
  }
  $('more').addEventListener('click', async () => {
    const c = picked;
    if (!c) return;
    try {
      const anchor = { x: c.x * view.k + view.x, y: c.y * view.k + view.y };
      const d = await call('kids', { id: c.id });
      c.asked = true;
      add(d.nodes);
      view.x += anchor.x - (c.x * view.k + view.x); // the creature stays where it was on screen
      view.y += anchor.y - (c.y * view.k + view.y);
      $('more').hidden = true;
    } catch (err) {
      note(texts.error);
    }
  });
  $('close').addEventListener('click', () => { picked = null; $('card').hidden = true; dirty = true; });

  function note(s) {
    $('note').textContent = s || '';
    $('note').style.opacity = 1;
  }

  async function start() {
    if (app) {
      app.ready();
      app.expand();
      if (app.disableVerticalSwipes) app.disableVerticalSwipes();
      if (app.setHeaderColor) try { app.setHeaderColor('#0d1412'); app.setBackgroundColor('#0d1412'); } catch (err) { /* an old client */ }
    }
    try {
      const d = await call('tree', {});
      texts = d.text;
      lang = d.lang;
      document.documentElement.lang = lang;
      document.title = texts.title;
      $('note').dir = d.rtl ? 'rtl' : 'ltr';
      now = d.now;
      if (!d.nodes.length) return note(texts.empty);
      t0 = d.nodes.reduce((a, c) => Math.min(a, c[2]), Infinity);
      add(d.nodes);
      fit();
      $('bar').hidden = false;
      setTime(1000);
      note(texts.hint);
    } catch (err) {
      note(texts.error || '⚠️ Could not load. Close and open it again.');
    }
    return null;
  }
  requestAnimationFrame(frame);
  start();
})();
