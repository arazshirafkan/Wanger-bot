// 📚 The feature catalog: the landing page's areas (site-strings.js) and every fun feature by its group (the media endpoint,
// in the member's language), filtered here as the member types. Add-links come from the fragment, as on the landing page.
(function () {
  const S = window.AEGIS_SITE || {};
  const LANGS = ['fa', 'en', 'ar', 'ru', 'uk', 'uz', 'zh', 'tr', 'id', 'fr', 'es', 'de', 'pt'];
  const CORE = ['security', 'locks', 'setup', 'mod', 'notes', 'channel', 'social', 'tools', 'gift', 'fun'];
  const tg = window.Telegram && window.Telegram.WebApp;
  const hash = new URLSearchParams(location.hash.slice(1));
  const BOT = /^[A-Za-z0-9_]{5,32}$/.test(hash.get('bot') || '') ? hash.get('bot') : '';
  const RIGHTS = /^[a-z_+]{1,200}$/;
  const $ = (id) => document.getElementById(id);
  let lang = 'en';
  let cats = [];

  function html(tag, cls, text, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  const fold = (s) => String(s || '').toLowerCase().replace(/[\u064B-\u0652\u200C\u200F]/g, '').replace(/ي/g, 'ی').replace(/ك/g, 'ک');

  function texts() {
    const d = S[lang] || S.en || {};
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' || lang === 'ar' ? 'rtl' : 'ltr';
    for (const el of document.querySelectorAll('[data-s]')) el.textContent = d[el.dataset.s] || (S.en || {})[el.dataset.s] || '';
    $('q').placeholder = d.cat_search || '';
    return d;
  }

  function render() {
    const d = texts();
    const q = fold($('q').value.trim());
    const hit = (...parts) => !q || parts.some((p) => fold(p).includes(q));
    let shown = 0;
    const core = $('core');
    core.replaceChildren();
    for (const k of CORE) {
      if (!d[`f_${k}_t`] || !hit(d[`f_${k}_t`], d[`f_${k}`])) continue;
      const s = html('section', null, null, core);
      html('h2', null, d[`f_${k}_t`], s);
      html('p', null, d[`f_${k}`], s);
      shown += 1;
    }
    const fun = $('fun');
    fun.replaceChildren();
    for (const c of cats) {
      const feats = c.feats.filter((f) => hit(f.n, f.d, f.cmds.join(' '), c.name));
      if (!feats.length) continue;
      const box = html('section', 'cat', null, fun);
      html('h3', null, c.name, box);
      for (const f of feats) {
        const row = html('div', 'feat', null, box);
        const head = html('div', null, null, row);
        html('b', null, `${f.e} ${f.n}`, head);
        if (f.priv) html('span', 'tag', d.cat_priv || '', head);
        html('p', null, f.d, row);
        html('code', null, f.cmds.map((x) => `/${x}`).join('  '), row);
        shown += 1;
      }
    }
    $('none').hidden = shown > 0;
  }

  function pick(server) {
    const wanted = [server, hash.get('lang'), tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.language_code, navigator.language];
    for (const w of wanted) {
      const l = String(w || '').toLowerCase().slice(0, 2);
      if (LANGS.includes(l) && S[l]) return l;
    }
    return 'en';
  }

  if (BOT) {
    const g = RIGHTS.test(hash.get('g') || '') ? `&admin=${hash.get('g')}` : '';
    const c = RIGHTS.test(hash.get('c') || '') ? `&admin=${hash.get('c')}` : '';
    for (const [id, url] of [['a-group', `https://t.me/${BOT}?startgroup=aegis${g}`], ['a-channel', `https://t.me/${BOT}?startchannel${c}`]]) {
      const a = $(id);
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      if (tg && tg.openTelegramLink) a.addEventListener('click', (ev) => { ev.preventDefault(); tg.openTelegramLink(url); });
    }
  } else $('cta').hidden = true;

  $('q').addEventListener('input', render);
  lang = pick();
  render();
  if (tg) {
    tg.ready();
    tg.expand();
  }
  if (tg && tg.Serverless) {
    tg.Serverless.call('media', { action: 'catalog' }, (err, d) => {
      $('loading').hidden = true;
      if (err) return;
      cats = d.cats || [];
      lang = pick(d.lang);
      render();
    });
  } else $('loading').hidden = true;
})();
