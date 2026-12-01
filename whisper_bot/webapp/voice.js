// 🎙 A disguised anonymous voice (lib/voice.js on the bot's side). The recording is changed here, in the
// visitor's own Telegram client — higher, lower or robotic — and only the changed audio is sent: the
// original never leaves the phone. Encoded to Opus with the browser's own encoder (WebCodecs) and put
// in an Ogg file written here, so Telegram shows it as a voice message; browsers without an Opus encoder
// send a small WAV instead (it arrives as an audio file).
(function () {
  'use strict';

  var tg = window.Telegram && window.Telegram.WebApp;
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  var code = params.get('c') || '';
  var EFFECTS = ['robot', 'high', 'low'];
  var RATE = { robot: 1.06, high: 1.35, low: 0.76 }; // playback rate: pitch (and pace) of the result
  var state = { effect: 'robot', recorder: null, chunks: [], started: 0, timer: null, raw: null, out: null, file: null, busy: false, max: 60 };
  var L = {};

  function status(t) { $('status').textContent = t || ''; }
  function call(op, input, cb) {
    if (!tg || !tg.Serverless || typeof tg.Serverless.call !== 'function') { cb({ message: 'Open this from the bot' }); return; }
    tg.Serverless.call('voiceSend', input, cb);
  }
  function haptic(kind) { if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred(kind); }

  // ---------- the effect (offline, faster than real time) ----------

  function render(raw, effect) {
    var rate = RATE[effect];
    var length = Math.min(Math.ceil(raw.duration / rate * 48000), state.max * 48000);
    var ctx = new OfflineAudioContext(1, Math.max(1, length), 48000);
    var src = ctx.createBufferSource();
    src.buffer = raw;
    src.playbackRate.value = rate;
    var node = src;
    if (effect === 'robot') { // ring modulation: the voice times a 60 Hz tone
      var ring = ctx.createGain();
      ring.gain.value = 0;
      var osc = ctx.createOscillator();
      osc.frequency.value = 60;
      osc.connect(ring.gain);
      osc.start(0);
      node.connect(ring);
      node = ring;
    }
    var lp = ctx.createBiquadFilter(); // keeps the result soft on the ear
    lp.type = 'lowpass';
    lp.frequency.value = 6000;
    node.connect(lp);
    lp.connect(ctx.destination);
    src.start(0);
    return ctx.startRendering().then(function (buf) {
      var d = buf.getChannelData(0);
      var peak = 0;
      for (var i = 0; i < d.length; i += 1) peak = Math.max(peak, Math.abs(d[i]));
      if (peak > 0) for (var j = 0; j < d.length; j += 1) d[j] = d[j] / peak * 0.89; // about -1 dBFS
      return buf;
    });
  }

  // ---------- Ogg / Opus ----------

  var CRC = (function () {
    var t = new Uint32Array(256);
    for (var i = 0; i < 256; i += 1) {
      var r = i << 24;
      for (var k = 0; k < 8; k += 1) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
      t[i] = r >>> 0;
    }
    return t;
  }());
  function crc32(bytes) {
    var c = 0;
    for (var i = 0; i < bytes.length; i += 1) c = ((c << 8) ^ CRC[((c >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
    return c >>> 0;
  }

  /** One Ogg page holding one packet. */
  function page(type, granule, serial, seq, packet) {
    var segs = [];
    var n = packet.length;
    while (n >= 255) { segs.push(255); n -= 255; }
    segs.push(n);
    var p = new Uint8Array(27 + segs.length + packet.length);
    var v = new DataView(p.buffer);
    p.set([0x4f, 0x67, 0x67, 0x53], 0); // OggS
    p[4] = 0;
    p[5] = type;
    v.setUint32(6, granule % 4294967296, true);
    v.setUint32(10, Math.floor(granule / 4294967296), true);
    v.setUint32(14, serial, true);
    v.setUint32(18, seq, true);
    p[26] = segs.length;
    p.set(segs, 27);
    p.set(packet, 27 + segs.length);
    v.setUint32(22, crc32(p), true);
    return p;
  }

  function opusHead(preSkip) {
    var h = new Uint8Array(19);
    var v = new DataView(h.buffer);
    h.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0); // OpusHead
    h[8] = 1; // version
    h[9] = 1; // mono
    v.setUint16(10, preSkip, true);
    v.setUint32(12, 48000, true);
    v.setInt16(16, 0, true);
    h[18] = 0;
    return h;
  }

  function opusTags() {
    var vendor = 'whisper-bot';
    var t = new Uint8Array(8 + 4 + vendor.length + 4);
    var v = new DataView(t.buffer);
    t.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0); // OpusTags
    v.setUint32(8, vendor.length, true);
    for (var i = 0; i < vendor.length; i += 1) t[12 + i] = vendor.charCodeAt(i);
    v.setUint32(12 + vendor.length, 0, true);
    return t;
  }

  function ogg(packets, head) {
    var serial = (Math.random() * 4294967295) >>> 0;
    var pages = [page(2, 0, serial, 0, head), page(0, 0, serial, 1, opusTags())];
    var granule = 0;
    packets.forEach(function (pk, i) {
      granule += pk.samples;
      pages.push(page(i === packets.length - 1 ? 4 : 0, granule, serial, i + 2, pk.data));
    });
    var size = pages.reduce(function (s, x) { return s + x.length; }, 0);
    var out = new Uint8Array(size);
    var o = 0;
    pages.forEach(function (x) { out.set(x, o); o += x.length; });
    return out;
  }

  /** Opus packets from the browser's encoder, in an Ogg file; null when there is no encoder. */
  function encodeOpus(buf) {
    if (typeof window.AudioEncoder !== 'function' || typeof window.AudioData !== 'function') return Promise.resolve(null);
    var cfg = { codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate: 32000 };
    return AudioEncoder.isConfigSupported(cfg).then(function (s) {
      if (!s || !s.supported) return null;
      return new Promise(function (resolve, reject) {
        var packets = [];
        var head = null;
        var enc = new AudioEncoder({
          output: function (chunk, meta) {
            var data = new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            packets.push({ data: data, samples: Math.round((chunk.duration || 20000) * 48 / 1000) });
            var desc = meta && meta.decoderConfig && meta.decoderConfig.description;
            if (!head && desc) {
              var d = new Uint8Array(desc instanceof ArrayBuffer ? desc : desc.buffer);
              if (d.length >= 19 && d[0] === 0x4f && d[4] === 0x48) head = d.slice(0, 19);
            }
          },
          error: reject,
        });
        enc.configure(cfg);
        var data = buf.getChannelData(0);
        var step = 4800; // 100 ms
        for (var i = 0; i < data.length; i += step) {
          var part = data.subarray(i, Math.min(data.length, i + step));
          enc.encode(new AudioData({
            format: 'f32-planar', sampleRate: 48000, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round(i / 48), data: part,
          }));
        }
        enc.flush().then(function () {
          enc.close();
          resolve(packets.length ? ogg(packets, head || opusHead(312)) : null);
        }, reject);
      });
    }).catch(function () { return null; });
  }

  /** The fallback: 16 kHz mono 16-bit WAV. */
  function encodeWav(buf) {
    var ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(buf.duration * 16000)), 16000);
    var src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    src.start(0);
    return ctx.startRendering().then(function (b) {
      var d = b.getChannelData(0);
      var out = new Uint8Array(44 + d.length * 2);
      var v = new DataView(out.buffer);
      var str = function (o, s) { for (var i = 0; i < s.length; i += 1) out[o + i] = s.charCodeAt(i); };
      str(0, 'RIFF'); v.setUint32(4, 36 + d.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true);
      v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, d.length * 2, true);
      for (var i = 0; i < d.length; i += 1) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
      return out;
    });
  }

  function base64(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  // ---------- recording ----------

  function tick() {
    var sec = Math.floor((Date.now() - state.started) / 1000);
    $('timer').textContent = sec + ' / ' + state.max;
    if (sec >= state.max) stop();
  }

  function start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder !== 'function') { status(L.unsupported); return; }
    navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
      state.chunks = [];
      var rec = new MediaRecorder(stream);
      rec.ondataavailable = function (e) { if (e.data && e.data.size) state.chunks.push(e.data); };
      rec.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        finish(new Blob(state.chunks, { type: rec.mimeType || 'audio/webm' }));
      };
      state.recorder = rec;
      state.started = Date.now();
      rec.start(250);
      state.timer = setInterval(tick, 250);
      $('record').textContent = L.stop;
      $('record').onclick = stop;
      $('send').hidden = true;
      $('play').hidden = true;
      status('');
    }, function () { status(L.no_mic); });
  }

  function stop() {
    if (!state.recorder || state.recorder.state === 'inactive') return;
    clearInterval(state.timer);
    state.recorder.stop();
  }

  function finish(blob) {
    status(L.processing);
    $('record').disabled = true;
    blob.arrayBuffer().then(function (ab) {
      var ac = new (window.AudioContext || window.webkitAudioContext)();
      return ac.decodeAudioData(ab).then(function (raw) { ac.close(); return raw; });
    }).then(function (raw) {
      if (raw.duration < 0.8) throw new Error('short');
      state.raw = raw;
      return process();
    }).catch(function (e) {
      status(e && e.message === 'short' ? L.too_short : L.unsupported);
      reset();
    });
  }

  /** Applies the effect to the recording and encodes it; the result waits for "send". */
  function process() {
    status(L.processing);
    return render(state.raw, state.effect).then(function (out) {
      state.out = out;
      return encodeOpus(out).then(function (o) { return o ? { bytes: o, kind: 'ogg' } : encodeWav(out).then(function (w) { return { bytes: w, kind: 'wav' }; }); });
    }).then(function (file) {
      state.file = file;
      status(L.listen);
      $('play').hidden = false;
      $('send').hidden = false;
      $('again').hidden = false;
      $('record').hidden = true;
      $('record').disabled = false;
    });
  }

  function reset() {
    state.raw = null;
    state.out = null;
    state.file = null;
    $('record').hidden = false;
    $('record').disabled = false;
    $('record').textContent = L.record;
    $('record').onclick = start;
    $('again').hidden = true;
    $('play').hidden = true;
    $('send').hidden = true;
    $('timer').textContent = '';
  }

  function play() {
    if (!state.out) return;
    var ac = new (window.AudioContext || window.webkitAudioContext)();
    var src = ac.createBufferSource();
    src.buffer = state.out;
    src.connect(ac.destination);
    src.onended = function () { ac.close(); };
    src.start(0);
  }

  function send() {
    if (!state.file || state.busy) return;
    state.busy = true;
    $('send').disabled = true;
    status(L.sending);
    call('send', { c: code, audio: base64(state.file.bytes), duration: Math.round(state.out.duration), kind: state.file.kind }, function (err, r) {
      state.busy = false;
      $('send').disabled = false;
      if (err || !r) { status((err && err.message) || '⚠️'); haptic('error'); return; }
      status(r.message || '✅');
      haptic('success');
      $('send').hidden = true;
      $('again').hidden = true;
      if (tg && typeof tg.close === 'function') setTimeout(function () { tg.close(); }, 1500);
    });
  }

  function effects() {
    var box = $('effects');
    box.textContent = '';
    EFFECTS.forEach(function (e) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = L[e];
      b.setAttribute('aria-pressed', String(state.effect === e));
      b.onclick = function () {
        state.effect = e;
        effects();
        if (state.raw) process(); // the same recording, another effect
      };
      box.appendChild(b);
    });
  }

  if (tg) { tg.ready(); tg.expand(); }
  call('init', { op: 'init', c: code }, function (err, r) {
    if (err || !r) { status((err && err.message) || '⚠️'); return; }
    L = r.labels;
    state.max = r.max || 60;
    document.documentElement.lang = r.lang;
    document.documentElement.dir = (r.lang === 'fa' || r.lang === 'ar') ? 'rtl' : 'ltr';
    $('title').textContent = L.title;
    $('intro').textContent = L.intro;
    $('again').textContent = L.again;
    $('send').textContent = L.send;
    $('again').onclick = reset;
    $('play').onclick = play;
    $('send').onclick = send;
    effects();
    reset();
    if (!r.ready) { status(L.open_again); $('record').disabled = true; }
  });

  window.__voice = { state: state, ogg: ogg, crc32: crc32 }; // for the automated test
})();
