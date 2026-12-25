/*
 * 😂 The meme maker: the photo of a media job (meme?j=<job>) with a top and a bottom line, white letters with a black edge,
 * drawn on this device with a canvas (the browser shapes every script with the device's fonts). The media endpoint gives
 * the photo and the texts ({ action: 'meme', job }) and sends the finished picture to the member's own private chat
 * ({ action: 'meme_send', job, image }). Nothing is drawn or kept on a server.
 */
(function () {
  var tg = window.Telegram && window.Telegram.WebApp;
  var $ = function (id) { return document.getElementById(id); };
  var job = Number(new URLSearchParams(location.search).get('j'));
  var MAX = 1280;
  var photo = null;
  var data = null;
  var busy = false;
  var RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

  function fail(err) {
    $('loading').hidden = true;
    $('app').hidden = false;
    $('status').textContent = (err && err.message) || 'Error';
    busy = false;
    $('b-send').disabled = false;
  }

  function wrap(g, text, width) {
    var words = String(text).split(/\s+/).filter(Boolean);
    var lines = [];
    var line = '';
    for (var i = 0; i < words.length; i++) {
      var next = line ? line + ' ' + words[i] : words[i];
      if (g.measureText(next).width > width && line) {
        lines.push(line);
        line = words[i];
      } else line = next;
    }
    if (line) lines.push(line);
    return lines.slice(0, 4);
  }

  function draw() {
    if (!photo) return;
    var c = $('canvas');
    var k = Math.min(1, MAX / Math.max(photo.naturalWidth, photo.naturalHeight));
    var W = Math.round(photo.naturalWidth * k);
    var H = Math.round(photo.naturalHeight * k);
    c.width = W;
    c.height = H;
    var g = c.getContext('2d');
    g.drawImage(photo, 0, 0, W, H);
    var px = Math.round((Number($('size').value) / 100) * Math.min(W, H * 1.2));
    g.font = 'bold ' + px + 'px Impact, "Arial Black", system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", Vazirmatn, Tahoma, sans-serif';
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, px / 7);
    g.strokeStyle = '#000000';
    g.fillStyle = '#ffffff';
    var put = function (text, fromTop) {
      if (!text.trim()) return;
      g.direction = RTL.test(text) ? 'rtl' : 'ltr';
      var lines = wrap(g, text, W * 0.92);
      var step = px * 1.12;
      var y = fromTop ? px * 0.2 : H - px * 0.25 - step * lines.length;
      g.textBaseline = 'top';
      lines.forEach(function (l, i) {
        g.strokeText(l, W / 2, y + i * step);
        g.fillText(l, W / 2, y + i * step);
      });
    };
    put($('top').value, true);
    put($('bottom').value, false);
  }

  function start() {
    if (!tg || !tg.Serverless || !job) return fail({ message: 'Open this page from Telegram.' });
    tg.ready();
    tg.expand();
    tg.Serverless.call('media', { action: 'meme', job: job }, function (err, d) {
      if (err) return fail(err);
      data = d;
      document.documentElement.lang = d.lang;
      document.documentElement.dir = d.rtl ? 'rtl' : 'ltr';
      $('title').textContent = d.text.meme_title;
      $('l-top').textContent = d.text.meme_top;
      $('l-bottom').textContent = d.text.meme_bottom;
      $('l-size').textContent = d.text.meme_size;
      $('b-send').textContent = d.text.pic_send;
      $('hint').textContent = d.text.pic_hint;
      photo = new Image();
      photo.onload = function () {
        draw();
        $('loading').hidden = true;
        $('app').hidden = false;
      };
      photo.onerror = function () { fail({ message: '⚠️' }); };
      photo.src = 'data:' + d.mime + ';base64,' + d.image;
    });
    ['top', 'bottom', 'size'].forEach(function (id) { $(id).addEventListener('input', draw); });
    $('b-send').onclick = function () {
      if (busy || !data) return;
      busy = true;
      $('b-send').disabled = true;
      $('status').textContent = data.text.pic_sending;
      tg.Serverless.call('media', { action: 'meme_send', job: job, image: $('canvas').toDataURL('image/jpeg', 0.9) }, function (err, res) {
        if (err) return fail(err);
        busy = false;
        $('b-send').disabled = false;
        $('status').textContent = res.text;
        if (tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
      });
    };
  }
  start();
})();
