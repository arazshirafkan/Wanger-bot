/*
 * The gift wall as a picture, drawn on this device with a canvas (the browser shapes every script, Persian and
 * Arabic included, with the device's own fonts). The media endpoint gives the texts ({ action: 'wall' }) and sends
 * the finished picture to the member's own private chat ({ action: 'wall_send' }), where it can be forwarded or saved.
 * Opened as wall?m=yr (the owner's year with gifts) or wall?m=me (the member's own year), &b=1 for the year before,
 * it draws the year's recap the same way ({ action: 'recap' }).
 */
(function () {
  var tg = window.Telegram && window.Telegram.WebApp;
  var $ = function (id) { return document.getElementById(id); };
  var W = 1080;
  var H = 1350;
  var data = null;
  var busy = false;
  var q = new URLSearchParams(location.search);
  var mode = q.get('m') === 'yr' || q.get('m') === 'me' ? q.get('m') : '';
  var back = q.get('b') === '1' ? 1 : 0;

  function fail(err) {
    $('loading').hidden = true;
    $('app').hidden = false;
    $('status').textContent = (err && err.message) || 'Error';
    busy = false;
    $('b-send').disabled = false;
  }

  /* lines of text that fit `width`, at most `max` of them (the last one cut with …) */
  function wrap(g, text, width, max) {
    var words = String(text).split(/\s+/);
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
    if (lines.length > max) {
      lines = lines.slice(0, max);
      lines[max - 1] = lines[max - 1].replace(/\s*\S*$/, '') + ' …';
    }
    return lines;
  }

  function draw(d) {
    var c = $('canvas');
    var g = c.getContext('2d');
    var sky = g.createLinearGradient(0, 0, W, H);
    var tones = d.theme === 'year' ? ['#0f2a3f', '#1f6f5c', '#e0a43a'] : ['#2b1747', '#6b2a6e', '#c2456b'];
    sky.addColorStop(0, tones[0]);
    sky.addColorStop(0.55, tones[1]);
    sky.addColorStop(1, tones[2]);
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    for (var k = 0; k < 40; k++) {
      g.beginPath();
      g.arc((k * 271) % W, (k * 487) % H, 4 + (k % 5) * 3, 0, Math.PI * 2);
      g.fill();
    }
    g.direction = d.rtl ? 'rtl' : 'ltr';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    var font = function (px, bold) { return (bold ? 'bold ' : '') + px + 'px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Arabic", Tahoma, sans-serif'; };
    var y = 110;
    g.fillStyle = '#ffffff';
    g.font = font(64, true);
    wrap(g, d.title, W - 140, 2).forEach(function (l) { g.fillText(l, W / 2, y); y += 80; });
    y += 20;
    g.font = font(150, true);
    g.fillText(d.emoji || '💝', W / 2, y + 60);
    y += 170;
    g.font = font(44, true);
    g.fillText(d.total, W / 2, y);
    y += 60;
    g.font = font(36);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    d.extra.forEach(function (l) { g.fillText(l, W / 2, y); y += 50; });
    y += 20;
    if (d.kinds.length) {
      g.fillStyle = 'rgba(255,255,255,0.12)';
      var rows = Math.ceil(d.kinds.length / 4);
      g.fillRect(90, y, W - 180, rows * 120 + 30);
      g.fillStyle = '#ffffff';
      d.kinds.forEach(function (kd, i) {
        var col = i % 4;
        var row = Math.floor(i / 4);
        var x = 90 + ((W - 180) / 4) * (d.rtl ? 3 - col : col) + (W - 180) / 8;
        var yy = y + 75 + row * 120;
        g.font = font(64);
        g.fillText(kd[0], x, yy - 12);
        g.font = font(30, true);
        g.fillText(kd[1], x, yy + 42);
      });
      y += rows * 120 + 80;
    }
    if (d.friends.length) {
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.font = font(34, true);
      g.fillText(d.text.pic_friends, W / 2, y);
      y += 52;
      g.font = font(32);
      wrap(g, d.friends.map(function (f) { return '\u2068' + f + '\u2069'; }).join(' · '), W - 160, 3).forEach(function (l) { g.fillText(l, W / 2, y); y += 46; });
      y += 20;
    }
    d.notes.forEach(function (n) {
      if (y > H - 230) return;
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.font = 'italic ' + font(32);
      wrap(g, n.e + ' «' + n.text + '»', W - 200, 3).forEach(function (l) { g.fillText(l, W / 2, y); y += 44; });
      g.font = font(28);
      g.fillStyle = 'rgba(255,255,255,0.7)';
      g.fillText('— \u2068' + n.who + '\u2069', W / 2, y);
      y += 60;
    });
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.font = font(30, true);
    g.direction = 'ltr'; /* a @username reads left to right in every language */
    g.fillText('@' + d.bot, W / 2, H - 70);
    return c.toDataURL('image/jpeg', 0.88);
  }

  function start() {
    if (!tg || !tg.Serverless) return fail({ message: 'Open this page from Telegram.' });
    tg.ready();
    tg.expand();
    tg.Serverless.call('media', mode ? { action: 'recap', who: mode, back: back } : { action: 'wall' }, function (err, d) {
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
      tg.Serverless.call('media', { action: 'wall_send', image: $('pic').src, m: mode }, function (err, res) {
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
