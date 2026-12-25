/* Wanger Realms' map. Plain JavaScript, no build step. It only draws and asks: every rule is checked on the
   server (tgcloud/lib/app.js), which also never sends what this player may not know. */
(function () {
  'use strict';
  var tg = window.Telegram && window.Telegram.WebApp;
  var $ = function (id) { return document.getElementById(id); };
  var cv = $('map');
  var g = cv.getContext('2d');
  var S = null; // the server's picture
  var cells = []; // [{ x, y }] centres, hexagon size 1
  var next = []; // neighbours by side
  var index = {};
  var view = { x: 0, y: 0, k: 18 };
  var chosen = -1;
  var shown = null; // owners while last night is replayed
  var flash = {}; // cell -> time it changed hands
  var busy = false;
  var dpr = 1;
  var W = 0;
  var H = 0;
  var calm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var LAND = ['#24506f', '#8fae62', '#4f8452', '#8d8a86', '#6fa3a8'];
  var KEYS = ['land_water', 'land_plain', 'land_forest', 'land_mountain', 'land_mine'];
  var HUE = [4, 28, 48, 135, 212, 282, 22, 220]; // the colours a country can pick
  var SAT = [70, 80, 82, 48, 68, 52, 40, 12];
  // pointy-top hexagon: corner i and i+1 bound side i; the neighbour across each side
  var SIDE = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  var corner = [];
  for (var i = 0; i < 6; i += 1) corner.push([Math.cos(Math.PI / 180 * (60 * i - 30)), Math.sin(Math.PI / 180 * (60 * i - 30))]);

  function build() {
    var R = S.radius;
    cells = []; index = {}; next = [];
    for (var r = -R; r <= R; r += 1) for (var q = -R; q <= R; q += 1) {
      if (Math.abs(q + r) > R) continue;
      index[q + ',' + r] = cells.length;
      cells.push({ q: q, r: r, x: Math.sqrt(3) * (q + r / 2), y: 1.5 * r });
    }
    next = cells.map(function (c) { return SIDE.map(function (d) { var k = index[(c.q + d[0]) + ',' + (c.r + d[1])]; return k === undefined ? -1 : k; }); });
  }

  var ownerOf = function (x) { return (shown || S.owners)[x]; };
  function paint(slot, extra) {
    var c = S.countries[slot];
    var shade = 46 + (slot % 4) * 6;
    return 'hsl(' + HUE[c.color % 8] + ' ' + SAT[c.color % 8] + '% ' + (shade + (extra || 0)) + '%)';
  }

  // ---------- drawing ----------
  var asked = false;
  function redraw() { if (!asked) { asked = true; requestAnimationFrame(draw); } }

  function hex(p, size) {
    g.beginPath();
    for (var i = 0; i < 6; i += 1) g.lineTo(p.x + corner[i][0] * size, p.y + corner[i][1] * size);
    g.closePath();
  }
  var at = function (c) { return { x: (c.x * view.k) + view.x, y: (c.y * view.k) + view.y }; };

  function draw(now) {
    asked = false;
    if (!S) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#14202b';
    g.fillRect(0, 0, W, H);
    var k = view.k;
    var alive = false;
    var seen = [];
    for (var x = 0; x < cells.length; x += 1) {
      var p = at(cells[x]);
      if (p.x < -k || p.y < -k || p.x > W + k || p.y > H + k) continue;
      seen.push([x, p]);
      var land = Number(S.terrain[x]);
      var o = ownerOf(x);
      hex(p, k * 0.98);
      g.fillStyle = LAND[land];
      g.fill();
      if (o >= 0) { hex(p, k * 0.98); g.globalAlpha = 0.86; g.fillStyle = paint(o); g.fill(); g.globalAlpha = 1; }
      if (land > 1) sign(land, p, k, o >= 0);
      if (flash[x]) {
        var age = (now - flash[x]) / 700;
        if (age < 1) { alive = true; hex(p, k * 0.98); g.globalAlpha = 1 - age; g.fillStyle = '#fff'; g.fill(); g.globalAlpha = 1; } else delete flash[x];
      }
    }
    // borders between countries, mine in white
    [false, true].forEach(function (mine) {
      g.beginPath();
      seen.forEach(function (e) {
        var o = ownerOf(e[0]);
        if (o < 0 || (o === S.me.slot) !== mine) return;
        for (var i = 0; i < 6; i += 1) {
          var y = next[e[0]][i];
          if (y >= 0 && ownerOf(y) === o) continue;
          var a = corner[i], b = corner[(i + 1) % 6], s = k * 0.94;
          g.moveTo(e[1].x + a[0] * s, e[1].y + a[1] * s);
          g.lineTo(e[1].x + b[0] * s, e[1].y + b[1] * s);
        }
      });
      g.lineCap = 'round';
      g.lineWidth = Math.max(1, k * (mine ? 0.14 : 0.09));
      g.strokeStyle = mine ? '#fff' : 'rgba(12,20,28,.75)';
      g.stroke();
    });
    // capitals, walls, targets, my move, the chosen cell
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    S.countries.forEach(function (c) {
      if (c.capital < 0) return;
      var p = at(cells[c.capital]);
      if (p.x < -k || p.y < -k || p.x > W + k || p.y > H + k) return;
      g.beginPath(); g.arc(p.x, p.y, k * 0.72, 0, 7); g.fillStyle = 'rgba(16,26,35,.82)'; g.fill();
      g.font = Math.max(9, k * 0.95) + 'px sans-serif';
      g.fillStyle = '#fff';
      g.fillText(c.emblem, p.x, p.y + k * 0.06);
    });
    if (!shown) {
      S.walls.forEach(function (w) {
        var p = at(cells[w[0]]);
        g.fillStyle = '#fff';
        for (var i = 0; i < w[1]; i += 1) g.fillRect(p.x - k * 0.5, p.y + k * (0.42 + i * 0.2), k, k * 0.13);
      });
      S.targets.forEach(function (x) { mark(x, '🎯'); });
      if (S.move && S.move.cell !== null) mark(S.move.cell, { a: '⚔️', d: '🛡', s: '🔭' }[S.move.kind]);
      S.can.a.concat(chosen >= 0 ? [chosen] : []).forEach(function (x) {
        var on = x === chosen;
        hex(at(cells[x]), k * 0.84);
        g.setLineDash(on ? [] : [k * 0.22, k * 0.2]);
        g.lineWidth = Math.max(1, k * (on ? 0.16 : 0.07));
        g.strokeStyle = on ? '#ffd873' : 'rgba(255,216,115,.85)';
        g.stroke();
        g.setLineDash([]);
      });
    }
    if (alive) redraw();
  }
  function mark(x, icon) {
    var p = at(cells[x]);
    g.font = Math.max(10, view.k * 0.9) + 'px sans-serif';
    g.fillStyle = '#fff';
    g.fillText(icon, p.x, p.y);
  }
  /** Small drawings for forest, mountain and mine: shapes are quicker than emoji on a phone. */
  function sign(land, p, k, owned) {
    g.fillStyle = owned ? 'rgba(10,20,16,.42)' : ['', '', '#2f5f3b', '#5f5c59', '#d6f1ee'][land];
    g.beginPath();
    if (land === 2) [[-0.3, 0.1], [0.28, 0.18], [0, -0.22]].forEach(function (d) { tri(p.x + d[0] * k, p.y + d[1] * k, k * 0.24, k * 0.44); });
    else if (land === 3) { tri(p.x - k * 0.14, p.y, k * 0.38, k * 0.66); tri(p.x + k * 0.3, p.y + k * 0.12, k * 0.26, k * 0.42); } else {
      g.moveTo(p.x, p.y - k * 0.32); g.lineTo(p.x + k * 0.26, p.y); g.lineTo(p.x, p.y + k * 0.32); g.lineTo(p.x - k * 0.26, p.y); g.closePath();
    }
    g.fill();
  }
  function tri(x, y, w, h) { g.moveTo(x, y - h / 2); g.lineTo(x + w, y + h / 2); g.lineTo(x - w, y + h / 2); g.closePath(); }

  // ---------- fingers ----------
  var fingers = {};
  var moved = 0;
  var pinch = 0;
  function zoom(px, py, f) {
    var k = Math.min(64, Math.max(Math.min(W, H) / 60, view.k * f));
    f = k / view.k;
    view.x = px - (px - view.x) * f;
    view.y = py - (py - view.y) * f;
    view.k = k;
    keep();
  }
  function keep() { // the map can't be lost off the screen
    var r = S.radius * 1.5 * view.k;
    view.x = Math.min(W / 2 + r, Math.max(W / 2 - r, view.x));
    view.y = Math.min(H / 2 + r, Math.max(H / 2 - r, view.y));
    redraw();
  }
  cv.addEventListener('pointerdown', function (e) {
    if (cv.setPointerCapture) cv.setPointerCapture(e.pointerId);
    fingers[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (Object.keys(fingers).length === 1) moved = 0; else moved = 99;
    pinch = 0;
  });
  cv.addEventListener('pointermove', function (e) {
    var f = fingers[e.pointerId];
    if (!f || !S) return;
    var ids = Object.keys(fingers);
    if (ids.length === 1) {
      view.x += e.clientX - f.x; view.y += e.clientY - f.y;
      moved += Math.abs(e.clientX - f.x) + Math.abs(e.clientY - f.y);
    }
    var cx = 0, cy = 0;
    if (ids.length === 2) { var a0 = fingers[ids[0]], b0 = fingers[ids[1]]; cx = (a0.x + b0.x) / 2; cy = (a0.y + b0.y) / 2; }
    f.x = e.clientX; f.y = e.clientY;
    if (ids.length === 2) {
      var a = fingers[ids[0]], b = fingers[ids[1]];
      var d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      view.x += mx - cx; view.y += my - cy;
      if (pinch) zoom(mx, my, d / pinch);
      pinch = d;
    }
    keep();
  });
  function up(e) {
    var was = fingers[e.pointerId];
    delete fingers[e.pointerId];
    pinch = 0;
    if (was && e.type === 'pointerup' && moved < 9 && S) tap(e.clientX, e.clientY);
  }
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', function (e) { e.preventDefault(); if (S) zoom(e.clientX, e.clientY, Math.exp(-e.deltaY / 400)); }, { passive: false });

  function tap(px, py) {
    if (shown) return;
    var x = (px - view.x) / view.k, y = (py - view.y) / view.k;
    var best = -1, near = 1;
    cells.forEach(function (c, i) { var d = Math.hypot(c.x - x, c.y - y); if (d < near) { near = d; best = i; } });
    choose(best === chosen ? -1 : best);
  }

  // ---------- the sheet ----------
  function num(v) { try { return Number(v).toLocaleString(S.lang === 'fa' ? 'fa-IR' : S.lang === 'ar' ? 'ar-u-nu-latn' : S.lang); } catch (err) { return String(v); } }
  function choose(x) {
    chosen = x;
    $('sheet').hidden = x < 0;
    $('foot').hidden = x >= 0;
    $('hint').hidden = true;
    redraw();
    if (x < 0) return;
    var o = S.owners[x];
    var land = S.text[KEYS[Number(S.terrain[x])]];
    $('where').textContent = S.names[x] + ' · ' + land;
    var lines = [o >= 0 ? S.countries[o].emblem + ' ' + S.countries[o].name + ' · ' + num(S.countries[o].cells) + (S.countries[o].shield ? ' · 🛡 ' + num(S.countries[o].shield) : '') + (S.countries[o].traitor ? ' · 🗡 ' + num(S.countries[o].traitor) : '') : S.text.app_free];
    if (o === S.me.slot) {
      var wall = S.walls.filter(function (w) { return w[0] === x; })[0];
      var def = S.defence.filter(function (w) { return w[0] === x; })[0];
      lines.push(S.text.app_defence + ': ' + num(def ? def[1] : 0) + ' · ' + S.text.app_walls + ': ' + num(wall ? wall[1] : 0));
    }
    if (Number(S.terrain[x]) === 0) lines = [];
    $('who').textContent = lines.join('\n');
    $('who').style.whiteSpace = 'pre-line';
    var box = $('acts');
    box.textContent = '';
    var add = function (kind, label, main) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (main) b.className = 'main';
      b.onclick = function () { send(kind, x); };
      box.appendChild(b);
    };
    if (S.can.a.indexOf(x) >= 0) add('a', S.text.app_attack, true);
    if (S.can.d.indexOf(x) >= 0) add('d', S.text.app_defend, true);
    if (S.can.s.indexOf(x) >= 0) add('s', S.text.app_scout);
    if (S.me.boss && S.can.a.indexOf(x) >= 0) add('target', (S.targets.indexOf(x) >= 0 ? '✅ ' : '') + S.text.app_target);
    if (S.me.boss && S.can.d.indexOf(x) >= 0) add('wall', (S.builds.indexOf(x) >= 0 ? '✅ ' : '') + S.text.app_wall);
  }

  var timer = 0;
  function say(text) {
    $('said').textContent = text;
    $('said').hidden = false;
    clearTimeout(timer);
    timer = setTimeout(function () { $('said').hidden = true; }, 5000);
  }
  function call(name, input, done) {
    tg.Serverless.call(name, input, function (err, res) { done(err, res); });
  }
  function send(kind, x) {
    if (busy) return;
    busy = true;
    Array.prototype.forEach.call(document.querySelectorAll('#acts button, #work'), function (b) { b.disabled = true; });
    call('act', { kind: kind, day: S.day, cell: x }, function (err, res) {
      busy = false;
      $('work').disabled = false;
      if (err) { say(err.type === 'ENDPOINT_ERROR' ? err.message : S.text.app_retry); choose(chosen); return; }
      if (tg.HapticFeedback) tg.HapticFeedback.impactOccurred('light');
      var turned = res.day !== S.day;
      say(res.said);
      if (turned) { load(); return; }
      take(res);
      var keepOpen = kind === 'target' || kind === 'wall';
      choose(keepOpen ? chosen : -1);
    });
  }

  // ---------- the server's answers ----------
  function take(part) {
    Object.keys(part).forEach(function (k) { S[k] = part[k]; });
    S.owners = Array.prototype.map.call(S.owner, function (ch) { return ch.charCodeAt(0) - 49; });
    S.ends = Date.now() + S.left * 1000;
    var me = S.countries[S.me.slot];
    $('mine').textContent = me.emblem + ' ' + me.name;
    $('day').textContent = '📅 ' + num(S.dayNo) + '/' + num(S.days);
    $('coins').textContent = '💰 ' + num(S.me.coins);
    $('now').textContent = S.move ? S.move.text : S.text.mv_none;
    $('work').textContent = S.text.btn_work;
    tick();
    redraw();
  }
  function tick() {
    if (!S || !S.ends) return;
    var s = Math.max(0, Math.round((S.ends - Date.now()) / 1000));
    $('left').textContent = '⏳ ' + num(Math.floor(s / 3600)) + ':' + ('0' + Math.floor(s / 60) % 60).slice(-2).replace(/\d/g, function (d) { return num(d); });
    if (!s && !busy && !shown) { busy = true; setTimeout(function () { busy = false; load(); }, 3000 + Math.random() * 7000); } // the new day, not everyone in the same second
  }
  setInterval(tick, 15000);

  function load() {
    call('world', {}, function (err, res) {
      if (err) {
        $('cover').hidden = false;
        $('why').textContent = err.type === 'ENDPOINT_ERROR' ? err.message : '📡';
        $('retry').hidden = false;
        return;
      }
      var first = !S;
      S = res;
      document.documentElement.lang = res.lang;
      document.documentElement.dir = res.rtl ? 'rtl' : 'ltr';
      if (first) { build(); size(); home(); }
      take({});
      $('cover').hidden = true;
      $('bar').hidden = false;
      $('play').textContent = S.text.app_play;
      $('play').hidden = !S.before || S.before === S.owner;
      choose(-1);
      if (first) { $('hint').textContent = S.text.app_hint; $('hint').hidden = false; setTimeout(function () { $('hint').hidden = true; }, 6000); }
    });
  }
  $('retry').onclick = function () { $('why').textContent = '⏳'; $('retry').hidden = true; load(); };
  $('work').onclick = function () { send('w', null); };

  /** Last night again: the borders as they were, then every cell that changed hands, one country after another. */
  $('play').onclick = function () {
    if (shown) return;
    choose(-1);
    var before = Array.prototype.map.call(S.before, function (ch) { return ch.charCodeAt(0) - 49; });
    var list = [];
    before.forEach(function (o, x) { if (o !== S.owners[x]) list.push(x); });
    list.sort(function (a, b) { return S.owners[a] - S.owners[b] || a - b; });
    shown = before;
    $('play').disabled = true;
    redraw();
    var each = calm ? 0 : Math.min(260, 7000 / list.length);
    var i = 0;
    (function step() {
      if (i >= list.length) { setTimeout(function () { shown = null; $('play').disabled = false; redraw(); }, 900); return; }
      do { shown[list[i]] = S.owners[list[i]]; if (!calm) flash[list[i]] = performance.now(); i += 1; } while (!each && i < list.length);
      redraw();
      setTimeout(step, i === 1 ? 700 : each);
    }());
  };

  function size() {
    dpr = Math.min(3, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    redraw();
  }
  window.addEventListener('resize', size);
  function home() {
    var c = cells[S.countries[S.me.slot].capital] || { x: 0, y: 0 };
    view.k = Math.max(20, Math.min(W, H) / 16);
    view.x = W / 2 - c.x * view.k;
    view.y = H / 2 - c.y * view.k - 20;
  }

  if (!tg || !tg.Serverless) { $('why').textContent = 'Telegram'; return; }
  tg.ready();
  tg.expand();
  if (tg.disableVerticalSwipes) try { tg.disableVerticalSwipes(); } catch (err) { /* an old client */ }
  if (tg.setHeaderColor) try { tg.setHeaderColor('#14202b'); tg.setBackgroundColor('#14202b'); } catch (err) { /* an old client */ }
  load();
}());
