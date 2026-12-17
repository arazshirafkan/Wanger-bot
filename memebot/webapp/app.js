/*
 * The meme maker (Mini App). Draws text on a picture in the browser (canvas, Vazirmatn) and saves
 * it through the bot's endpoints (tgcloud/endpoints/maker*.js, lib/maker.js). Opened from the
 * bot's "🎨" buttons; "?m=<meme id>" (or start_param m<id>) remixes that photo meme.
 */
(function () {
  'use strict';
  var tg = window.Telegram && window.Telegram.WebApp;
  var T = {
    fa: {
      title: '🎨 میم\u200Cساز', pick: '🖼 یه عکس انتخاب کن', top: 'متن بالا', bottom: 'متن پایین', size: 'اندازه', white: 'سفید', black: 'مشکی',
      ideas: '✨ ایده\u200Cی کپشن (هوش مصنوعی)', keywords: 'کلمه\u200Cهای کلیدی (برای جستجو)', private: 'فقط برای خودم (خصوصی)', change: 'عوض کردن عکس',
      save: '💾 ذخیره در ربات', saving: 'در حال ذخیره…', done: '✅ میمت ذخیره شد!', share: '📨 فرستادن میم', again: '🎨 یه میم دیگه',
      needKeywords: 'چند کلمه\u200Cی کلیدی بنویس.', needImage: 'اول یه عکس انتخاب کن.', loading: 'یه لحظه…',
      errors: {
        START_BOT: 'اول ربات رو استارت کن.', BANNED: 'دسترسی شما مسدود شده.', KEYWORDS: 'کلمه\u200Cهای کلیدی درست نیست (لینک و یوزرنیم ممنوعه).',
        TOO_BIG: 'عکس خیلی بزرگه.', IMAGE: 'عکس قابل خوندن نیست.', JOIN: 'برای آپلود اول عضو کانال\u200Cهای ربات شو.', LIMIT: 'سهمیه\u200Cی آپلود امروزت تموم شده.',
        DUPLICATE: 'این میم قبلاً ذخیره شده.', AI_LIMIT: 'سهمیه\u200Cی هوش مصنوعی امروزت تموم شده.', NO_AI: 'هوش مصنوعی الان در دسترس نیست.',
        AI_FAIL: 'الان ایده\u200Cای نرسید؛ دوباره امتحان کن.', other: 'یه مشکلی پیش اومد؛ دوباره امتحان کن.'
      }
    },
    en: {
      title: '🎨 Meme maker', pick: '🖼 Pick a photo', top: 'Top text', bottom: 'Bottom text', size: 'Size', white: 'White', black: 'Black',
      ideas: '✨ Caption ideas (AI)', keywords: 'Keywords (for search)', private: 'Only for me (private)', change: 'Change the photo',
      save: '💾 Save to the bot', saving: 'Saving…', done: '✅ Your meme is saved!', share: '📨 Send the meme', again: '🎨 Another meme',
      needKeywords: 'Write a few keywords.', needImage: 'Pick a photo first.', loading: 'One moment…',
      errors: {
        START_BOT: 'Start the bot first.', BANNED: 'You are banned.', KEYWORDS: 'Check the keywords (no links or usernames).',
        TOO_BIG: 'The picture is too big.', IMAGE: 'The picture can\'t be read.', JOIN: 'Join the bot\'s channels first to upload.', LIMIT: 'You reached today\'s upload limit.',
        DUPLICATE: 'This meme is saved already.', AI_LIMIT: 'Your AI allowance for today is used up.', NO_AI: 'The AI is not available right now.',
        AI_FAIL: 'No ideas this time; try again.', other: 'Something went wrong; try again.'
      }
    }
  };
  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('canvas');
  var g = canvas.getContext('2d');
  var user = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
  var lang = user && /^en/i.test(user.language_code || '') ? 'en' : 'fa';
  var L = T[lang];
  var img = null;
  var color = 'white';
  var memeId = null;
  var lastQuery = '';
  var ARABIC = new RegExp('[' + String.fromCharCode(0x600) + '-' + String.fromCharCode(0x6ff) + ']');

  function api(name, input) {
    return new Promise(function (resolve, reject) {
      if (!tg || !tg.Serverless) return reject({ message: 'no Telegram', parameters: {} });
      tg.Serverless.call(name, input, function (err, result) { if (err) reject(err); else resolve(result); });
    });
  }
  function say(text) { $('msg').textContent = text || ''; }
  function errorText(err) {
    var code = err && err.parameters && err.parameters.code;
    return L.errors[code] || L.errors.other;
  }

  function wrap(text, maxWidth) {
    var words = text.split(/\s+/).filter(Boolean);
    var lines = [];
    var line = '';
    words.forEach(function (w) {
      var next = line ? line + ' ' + w : w;
      if (g.measureText(next).width > maxWidth && line) { lines.push(line); line = w; } else { line = next; }
    });
    if (line) lines.push(line);
    return lines;
  }

  function drawText(text, atTop) {
    if (!text) return;
    var w = canvas.width;
    var px = Math.round((w * Number($('size').value)) / 100);
    var lines;
    for (;;) {
      g.font = '800 ' + px + 'px Vazirmatn, Tahoma, sans-serif';
      lines = wrap(text, w * 0.92);
      if (lines.length <= 3 || px <= 12) break;
      px = Math.round(px * 0.88);
    }
    g.direction = ARABIC.test(text) ? 'rtl' : 'ltr';
    g.textAlign = 'center';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, px / 7);
    g.strokeStyle = color === 'white' ? '#000' : '#fff';
    g.fillStyle = color === 'white' ? '#fff' : '#000';
    var lh = px * 1.25;
    var y0 = atTop ? px * 1.15 : canvas.height - px * 0.45 - lh * (lines.length - 1);
    lines.forEach(function (l, i) {
      var y = y0 + i * lh;
      g.strokeText(l, w / 2, y);
      g.fillText(l, w / 2, y);
    });
  }

  function draw() {
    if (!img) return;
    var scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    drawText($('top').value.trim(), true);
    drawText($('bottom').value.trim(), false);
  }

  function useImage(src) {
    var im = new Image();
    im.onload = function () {
      img = im;
      $('pick').classList.add('hidden');
      $('editor').classList.remove('hidden');
      if (tg) tg.MainButton.show();
      say('');
      draw();
    };
    im.onerror = function () { say(L.errors.IMAGE); };
    im.src = src;
  }

  function jpegBase64() {
    var q = 0.9;
    var data = canvas.toDataURL('image/jpeg', q);
    while (data.length > 1350000 && q > 0.4) { q -= 0.1; data = canvas.toDataURL('image/jpeg', q); }
    return data.replace(/^data:image\/jpeg;base64,/, '');
  }

  function save() {
    if (!img) return say(L.needImage);
    var keywords = $('keywords').value.trim();
    if (!keywords) return say(L.needKeywords);
    say(L.saving);
    if (tg) tg.MainButton.showProgress(false);
    var text = ($('top').value + ' ' + $('bottom').value).trim();
    api('makerSave', { image: jpegBase64(), keywords: keywords, text: text, private: $('private').checked }).then(function (r) {
      if (tg) { tg.MainButton.hideProgress(); tg.MainButton.hide(); if (tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success'); }
      lastQuery = 'm' + r.id;
      $('editor').classList.add('hidden');
      $('done').classList.remove('hidden');
      say('');
    }, function (err) {
      if (tg) tg.MainButton.hideProgress();
      say(errorText(err));
    });
  }

  function ideas() {
    say(L.loading);
    api('makerIdeas', { id: memeId, topic: $('keywords').value.trim() }).then(function (r) {
      say('');
      var box = $('ideaList');
      box.innerHTML = '';
      (r.ideas || []).forEach(function (idea) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = idea.bottom ? idea.top + ' / ' + idea.bottom : idea.top;
        b.onclick = function () { $('top').value = idea.top; $('bottom').value = idea.bottom || ''; draw(); };
        box.appendChild(b);
      });
    }, function (err) { say(errorText(err)); });
  }

  function texts() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    $('title').textContent = L.title;
    $('pickText').textContent = L.pick;
    $('top').placeholder = L.top;
    $('bottom').placeholder = L.bottom;
    $('sizeLabel').textContent = L.size;
    $('color').textContent = color === 'white' ? L.white : L.black;
    $('ideas').textContent = L.ideas;
    $('keywords').placeholder = L.keywords;
    $('privateText').textContent = L.private;
    $('change').textContent = L.change;
    $('doneText').textContent = L.done;
    $('share').textContent = L.share;
    $('again').textContent = L.again;
  }

  function start() {
    texts();
    g.fillStyle = '#eee';
    g.fillRect(0, 0, canvas.width, canvas.height);
    ['top', 'bottom', 'size'].forEach(function (id) { $(id).addEventListener('input', draw); });
    $('color').onclick = function () { color = color === 'white' ? 'black' : 'white'; texts(); draw(); };
    $('file').onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { memeId = null; useImage(reader.result); };
      reader.readAsDataURL(f);
    };
    $('change').onclick = function () { $('file').click(); };
    $('ideas').onclick = ideas;
    $('share').onclick = function () { if (tg) tg.switchInlineQuery(lastQuery, ['users', 'groups', 'channels']); };
    $('again').onclick = function () { window.location.reload(); };
    if (tg) {
      tg.ready();
      tg.expand();
      tg.MainButton.setText(L.save);
      tg.MainButton.onClick(save);
    }
    var fromUrl = new URLSearchParams(window.location.search).get('m');
    var fromStart = tg && tg.initDataUnsafe && /^m\d+$/.test(tg.initDataUnsafe.start_param || '') ? tg.initDataUnsafe.start_param.slice(1) : null;
    memeId = /^\d+$/.test(fromUrl || '') ? Number(fromUrl) : fromStart ? Number(fromStart) : null;
    var fontReady = document.fonts && document.fonts.load ? document.fonts.load('800 40px Vazirmatn') : Promise.resolve();
    fontReady.then(function () {}, function () {}).then(function () {
      return api('makerInit', { id: memeId }).then(function (r) {
        if (r.keywords) $('keywords').value = r.keywords;
        if (r.template) useImage('data:' + r.template.mime + ';base64,' + r.template.data);
      }, function (err) { say(errorText(err)); });
    });
  }
  start();
})();
