// The owner's dashboard: per-day numbers from the bot's ownerStats endpoint (lib/dashboard.js) — only
// for the owner and admins with the stats permission, numbers only. One small column chart per
// measure (each has its own scale, so never a shared or second axis), hero tiles for the totals, a
// tooltip per column on hover, tap or keyboard focus, and a table under every chart. Every label is
// set with textContent.
(function () {
  'use strict';

  var tg = window.Telegram && window.Telegram.WebApp;
  var $ = function (id) { return document.getElementById(id); };
  var SVG = 'http://www.w3.org/2000/svg';
  var state = { days: 30, data: null };
  var L = {};
  var lang = new URLSearchParams(location.search).get('l') || 'fa';

  function fmt(n) {
    try { return new Intl.NumberFormat(lang === 'fa' ? 'fa-IR' : lang === 'ar' ? 'ar-u-nu-arab' : lang).format(n); } catch (e) { return String(n); }
  }

  function dayLabel(d, long) {
    var date = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8)), 12));
    try {
      return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR-u-ca-persian' : lang === 'ar' ? 'ar-u-nu-arab' : lang,
        long ? { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' } : { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
    } catch (e) {
      return d.slice(4, 6) + '/' + d.slice(6, 8);
    }
  }

  /** A clean top for the axis: 1, 2 or 5 times a power of ten, at least the largest value. */
  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log(v) / Math.LN10));
    var steps = [1, 2, 5, 10];
    for (var i = 0; i < steps.length; i += 1) if (steps[i] * p >= v) return steps[i] * p;
    return 10 * p;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function svgEl(tag, attrs) {
    var e = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    return e;
  }

  /** A column with a 4px rounded top and a square foot on the baseline. */
  function barPath(x, y, w, h) {
    var r = Math.min(4, w / 2, h);
    return 'M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y
      + 'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z';
  }

  var tip = $('tip');
  var shownAt = 0;
  function showTip(bar, value, day) {
    shownAt = Date.now();
    $('tipv').textContent = fmt(value);
    $('tipd').textContent = dayLabel(day, true);
    tip.hidden = false;
    var r = bar.getBoundingClientRect();
    var t = tip.getBoundingClientRect();
    var x = Math.min(window.innerWidth - t.width - 6, Math.max(6, r.left + r.width / 2 - t.width / 2));
    tip.style.left = x + 'px';
    tip.style.top = Math.max(6, r.top - t.height - 8) + 'px';
  }
  function hideTip() { tip.hidden = true; }

  function chart(key, values, days) {
    var box = el('div', 'chart');
    box.setAttribute('data-key', key);
    var total = values.reduce(function (s, v) { return s + v; }, 0);
    box.appendChild(el('h2', '', L['k_' + key]));
    box.appendChild(el('p', 'sum', L.total.replace('{n}', fmt(total))));
    // drawn at the size it is shown, so 1 unit is 1 pixel and the labels keep their real size
    var W = Math.round(Math.max(280, ($('charts').clientWidth || 360) - 28));
    var H = 160;
    var left = 40;
    var top = 16;
    var bottom = 22;
    var plotW = W - left - 4;
    var plotH = H - top - bottom;
    var max = niceMax(Math.max.apply(null, values));
    var band = plotW / values.length;
    var bw = Math.max(2, Math.min(24, band - 2)); // ≤ 24px, a 2px gap between neighbours
    var svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });
    svg.setAttribute('aria-label', L['k_' + key] + ': ' + L.total.replace('{n}', fmt(total)));
    [0, max].forEach(function (v) {
      var y = top + plotH - (v / max) * plotH;
      svg.appendChild(svgEl('line', { class: 'gridline', x1: left, x2: W - 4, y1: y, y2: y }));
      var t = svgEl('text', { class: 'tick', x: left - 6, y: y + 4, 'text-anchor': 'end' });
      t.textContent = fmt(v);
      svg.appendChild(t);
    });
    values.forEach(function (v, i) {
      var x = left + i * band + (band - bw) / 2;
      var h = (v / max) * plotH;
      var hit = svgEl('rect', { class: 'hit', x: left + i * band, y: top, width: band, height: plotH, tabindex: '0' });
      hit.setAttribute('aria-label', dayLabel(days[i], true) + ': ' + fmt(v));
      var bar = svgEl('path', { class: 'bar', d: h > 0 ? barPath(x, top + plotH - h, bw, h) : '' });
      var on = function () { bar.classList.add('on'); showTip(hit, v, days[i]); };
      var off = function () { bar.classList.remove('on'); hideTip(); };
      hit.addEventListener('pointerenter', on);
      hit.addEventListener('pointerleave', off);
      hit.addEventListener('focus', on);
      hit.addEventListener('blur', off);
      hit.addEventListener('click', on);
      svg.appendChild(hit);
      svg.appendChild(bar);
    });
    // a direct label on today's column only
    var last = values.length - 1;
    var lx = left + last * band + band / 2;
    var ref = Math.max(values[last], last > 0 ? values[last - 1] : 0); // clear of a taller neighbour too
    var ly = top + plotH - (ref / max) * plotH - 5;
    var vl = svgEl('text', { class: 'vlab', x: lx, y: Math.max(12, ly), 'text-anchor': 'middle' });
    vl.textContent = fmt(values[last]);
    svg.appendChild(vl);
    [0, Math.floor(last / 2), last].forEach(function (i, n) {
      var xt = svgEl('text', { class: 'xlab', x: left + i * band + band / 2, y: H - 4, 'text-anchor': n === 0 ? 'start' : n === 2 ? 'end' : 'middle' });
      xt.textContent = i === last ? L.today : dayLabel(days[i]);
      svg.appendChild(xt);
    });
    var plot = el('div', 'plot');
    plot.appendChild(svg);
    box.appendChild(plot);
    var details = el('details');
    details.appendChild(el('summary', '', L.table));
    var table = el('table');
    var head = el('tr');
    head.appendChild(el('th', '', L.day));
    head.appendChild(el('th', '', L.value));
    table.appendChild(head);
    for (var i = days.length - 1; i >= 0; i -= 1) {
      var tr = el('tr');
      tr.appendChild(el('td', '', dayLabel(days[i], true)));
      tr.appendChild(el('td', '', fmt(values[i])));
      table.appendChild(tr);
    }
    details.appendChild(table);
    box.appendChild(details);
    return box;
  }

  function tile(value, label) {
    var t = el('div', 'tile');
    t.appendChild(el('div', 'v', fmt(value)));
    t.appendChild(el('div', 'k', label));
    return t;
  }

  function render() {
    var d = state.data;
    L = d.labels;
    lang = d.lang;
    document.documentElement.lang = d.lang;
    document.documentElement.dir = (d.lang === 'fa' || d.lang === 'ar') ? 'rtl' : 'ltr';
    $('title').textContent = L.title;
    var range = $('range');
    range.textContent = '';
    range.setAttribute('aria-label', L.range);
    [7, 30, 90].forEach(function (n) {
      var b = el('button', '', L.days.replace('{n}', fmt(n)));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(state.days === n));
      b.onclick = function () { state.days = n; load(); };
      range.appendChild(b);
    });
    var stars = d.series.n_stars.reduce(function (s, v) { return s + v; }, 0);
    var tiles = $('tiles');
    tiles.textContent = '';
    tiles.appendChild(tile(d.totals.users, L.tile_users));
    tiles.appendChild(tile(d.totals.active, L.tile_active));
    tiles.appendChild(tile(d.totals.anon, L.tile_anon));
    tiles.appendChild(tile(stars, L.tile_stars));
    var charts = $('charts');
    charts.textContent = '';
    var any = false;
    d.keys.forEach(function (k) {
      if (d.series[k].some(function (v) { return v > 0; })) any = true;
      charts.appendChild(chart(k, d.series[k], d.days));
    });
    $('status').textContent = any ? '' : L.none;
  }

  function load() {
    if (!tg || !tg.Serverless || typeof tg.Serverless.call !== 'function') { $('status').textContent = 'Open this from the bot'; return; }
    $('status').textContent = '…';
    tg.Serverless.call('ownerStats', { days: state.days }, function (err, r) {
      if (err || !r) { $('status').textContent = (state.data && state.data.labels.failed) || ('⚠️ ' + ((err && err.message) || '')); return; }
      state.data = r;
      render();
    });
  }

  if (tg) {
    tg.ready();
    tg.expand();
    document.documentElement.setAttribute('data-theme', tg.colorScheme === 'dark' ? 'dark' : 'light');
    if (typeof tg.onEvent === 'function') {
      tg.onEvent('themeChanged', function () { document.documentElement.setAttribute('data-theme', tg.colorScheme === 'dark' ? 'dark' : 'light'); });
    }
  }
  // a scroll moves the column away from its tooltip — but not the scroll that brought it into view
  document.addEventListener('scroll', function () { if (Date.now() - shownAt > 300) hideTip(); }, { passive: true });
  var resizing = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizing);
    resizing = setTimeout(function () { if (state.data) render(); }, 150);
  });
  load();

  window.__stats = { state: state }; // for the automated test
})();
