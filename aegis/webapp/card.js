/*
 * 🪪 A member's /me card in one group as a picture (card?c=<chat id>), drawn on this device with a canvas. The media
 * endpoint gives the caller's own card ({ action: 'card', chat }: level, points, rank, messages, thanks, days in a row,
 * badges) and sends the finished picture to their own private chat ({ action: 'card_send', chat, image }).
 */
(function () {
  var tg = window.Telegram && window.Telegram.WebApp;
  var $ = function (id) { return document.getElementById(id); };
  var chat = Number(new URLSearchParams(location.search).get('c'));
  var W = 1080;
  var H = 1350;
  var data = null;
  var busy = false;

  function fail(err) {
    $('loading').hidden = true;
    $('app').hidden = false;
    $('status').textContent = (err && err.message) || 'Error';
    busy = false;
    $('b-send').disabled = false;
  }

  function fit(g, text, width) {
    var s = String(text);
    while (g.measureText(s).width > width && s.length > 3) s = s.slice(0, -2) + '…';
    return s;
  }

  function draw(d) {
    var c = $('canvas');
    var g = c.getContext('2d');
    var font = function (px, bold) { return (bold ? 'bold ' : '') + px + 'px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", Vazirmatn, Tahoma, sans-serif'; };
    var sky = g.createLinearGradient(0, 0, W, H);
    sky.addColorStop(0, '#16324f');
    sky.addColorStop(0.6, '#2a78d6');
    sky.addColorStop(1, '#6fb3ff');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    g.direction = d.rtl ? 'rtl' : 'ltr';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.font = font(36);
    g.fillText(fit(g, d.title, W - 140), W / 2, 90);
    g.fillStyle = '#ffffff';
    g.font = font(68, true);
    g.fillText(fit(g, '\u2068' + d.name + '\u2069', W - 140), W / 2, 180);
    /* the level in a ring that fills toward the next one */
    var cx = W / 2;
    var cy = 430;
    var r = 170;
    g.lineWidth = 26;
    g.strokeStyle = 'rgba(255,255,255,0.2)';
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = '#ffd166';
    g.lineCap = 'round';
    g.beginPath();
    g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, d.progress));
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = font(110, true);
    g.fillText(d.level, cx, cy - 10);
    g.font = font(32);
    g.fillText(d.text.level, cx, cy + 80);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = font(30);
    g.fillText(d.toNext, cx, cy + r + 60);
    /* five numbers, two rows */
    var tiles = [[d.points, d.text.points], [d.rank, d.text.rank], [d.messages, d.text.messages], [d.thanks, d.text.thanks], [d.streak, d.text.streak]];
    var tw = (W - 120 - 40 * 2) / 3;
    tiles.forEach(function (t, i) {
      var row = i < 3 ? 0 : 1;
      var col = row ? i - 3 : i;
      var count = row ? 2 : 3;
      var left = (W - (count * tw + (count - 1) * 40)) / 2;
      var x = left + (d.rtl ? count - 1 - col : col) * (tw + 40);
      var y = 720 + row * 190;
      g.fillStyle = 'rgba(255,255,255,0.14)';
      g.fillRect(x, y, tw, 160);
      g.fillStyle = '#ffffff';
      g.font = font(54, true);
      g.fillText(t[0], x + tw / 2, y + 62);
      g.font = font(26);
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.fillText(fit(g, t[1], tw - 20), x + tw / 2, y + 122);
    });
    if (d.badges.length) {
      g.fillStyle = '#ffffff';
      g.font = font(32, true);
      g.fillText(d.text.badges, W / 2, 1120);
      g.font = font(30);
      var line = '';
      var lines = [];
      d.badges.forEach(function (b) {
        var next = line ? line + '   ' + b : b;
        if (g.measureText(next).width > W - 140 && line) { lines.push(line); line = b; } else line = next;
      });
      if (line) lines.push(line);
      lines.slice(0, 3).forEach(function (l, i) { g.fillText(l, W / 2, 1170 + i * 44); });
    }
    g.fillStyle = 'rgba(255,255,255,0.8)';
    g.font = font(30, true);
    g.direction = 'ltr';
    g.fillText('@' + d.bot, W / 2, H - 50);
    return c.toDataURL('image/jpeg', 0.9);
  }

  function start() {
    if (!tg || !tg.Serverless || !chat) return fail({ message: 'Open this page from Telegram.' });
    tg.ready();
    tg.expand();
    tg.Serverless.call('media', { action: 'card', chat: chat }, function (err, d) {
      if (err) return fail(err);
      data = d;
      document.documentElement.lang = d.lang;
      document.documentElement.dir = d.rtl ? 'rtl' : 'ltr';
      $('title').textContent = d.text.pic_title;
      $('b-send').textContent = d.text.pic_send;
      $('hint').textContent = d.text.pic_hint;
      $('pic').src = draw(d);
      $('loading').hidden = true;
      $('app').hidden = false;
    });
    $('b-send').onclick = function () {
      if (busy || !data) return;
      busy = true;
      $('b-send').disabled = true;
      $('status').textContent = data.text.pic_sending;
      tg.Serverless.call('media', { action: 'card_send', chat: chat, image: $('pic').src }, function (err, res) {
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
