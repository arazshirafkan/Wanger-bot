// Phase 9 without Telegram: zlib against Node's own, every JPEG and PNG kind against the original
// picture, the encoders read back, QR codes made and read (also after JPEG and rotation), the PDF
// check on crafted PDFs, the fun features' rules, and the words that work as commands.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { toJalali } from '../../tgcloud/lib/core/clock.js';
import { adler32, base64, checkPdf, crc32, deflate, inflate, sha256, unA85, unHex, unLzw, unRunLength } from '../../tgcloud/lib/core/files.js';
import * as img from '../../tgcloud/lib/core/image.js';
import * as fun from '../../tgcloud/lib/engines/fun.js';
import { parseCommand as funCommand } from '../../tgcloud/lib/ui/fun.js';
import { applyOp, parseCommand as mediaCommand, photoSize, stickerPng, stickerWebp } from '../../tgcloud/lib/ui/media.js';

const FX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures');
const read = (f) => new Uint8Array(fs.readFileSync(path.join(FX, f)));
const psnr = (a, b) => {
  let se = 0;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) for (let c = 0; c < 3; c += 1) {
    se += (a.data[i + c] - b.data[i + c]) ** 2;
    n += 1;
  }
  return se ? 10 * Math.log10((255 * 255) / (se / n)) : Infinity;
};

test('zlib: our deflate is read by Node, Node\'s by our inflate; checksums and base64', () => {
  const rnd = (n, k) => {
    const a = new Uint8Array(n);
    let x = 7;
    for (let i = 0; i < n; i += 1) {
      x = (x * 1103515245 + 12345) >>> 0;
      a[i] = (x >>> 24) % k;
    }
    return a;
  };
  for (const data of [new Uint8Array(0), new Uint8Array([1]), rnd(5000, 3), rnd(70000, 200), new TextEncoder().encode('aegis '.repeat(3000))]) {
    const ours = deflate(data);
    assert.deepEqual(new Uint8Array(zlib.inflateSync(Buffer.from(ours))), data);
    assert.deepEqual(inflate(new Uint8Array(zlib.deflateSync(Buffer.from(data)))), data);
    assert.deepEqual(inflate(ours), data);
  }
  assert.ok(deflate(new Uint8Array(100000)).length < 300, 'zeros compress');
  assert.throws(() => inflate(new Uint8Array(zlib.deflateSync(Buffer.alloc(10000))), { max: 1000 }), { message: /too large/ }, 'a zip bomb stops at the limit');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
  assert.equal(adler32(new TextEncoder().encode('Wikipedia')), 0x11E60398);
  assert.equal(base64(new TextEncoder().encode('Ma')), 'TWE=');
});

test('images: every JPEG kind (baseline, progressive, gray, CMYK, restarts) and PNG kind decodes close to the original', () => {
  const ref = img.decodeImage(read('ref.png'));
  assert.equal(ref.w, 96);
  assert.equal(ref.h, 72);
  for (const f of ['base420.jpg', 'prog.jpg', 'restart.jpg', 'cmyk.jpg']) assert.ok(psnr(img.decodeImage(read(f)), ref) > 30, f);
  const gray = img.decodeImage(read('gray.jpg'));
  assert.ok(gray.data[0] === gray.data[1] && gray.data[1] === gray.data[2]);
  assert.equal(psnr(img.decodeImage(read('interlaced.png')), ref), Infinity);
  assert.equal(psnr(img.decodeImage(read('rgb16.png')), ref), Infinity);
  assert.ok(psnr(img.decodeImage(read('pal16.png')), ref) > 20);
  const alpha = img.decodeImage(read('alpha.png'));
  assert.ok(alpha.data[3] < 10 && alpha.data[alpha.data.length - 1] > 245, 'transparency kept');
  assert.throws(() => img.decodeImage(new Uint8Array([1, 2, 3])), /unsupported/);
  assert.throws(() => img.decodeImage(read('base420.jpg'), { maxPixels: 100 }), /too large/);
});

test('encoders: JPEG, PNG (truecolor and indexed) and GIF read back', () => {
  const ref = img.decodeImage(read('ref.png'));
  assert.ok(psnr(img.decodeImage(img.encodeJpeg(ref, 90)), ref) > 30);
  assert.equal(psnr(img.decodeImage(img.encodePng(ref)), ref), Infinity);
  const q = img.quantize(ref, 64, { dither: true });
  assert.ok(q.palette.length <= 64);
  assert.ok(psnr(img.decodeImage(img.encodePng(ref, q)), ref) > 25);
  const gif = img.encodeGif([{ img: ref, delay: 50 }, { img: img.invert(ref), delay: 50 }]);
  assert.equal(String.fromCharCode(...gif.subarray(0, 6)), 'GIF89a');
  assert.equal(gif[gif.length - 1], 0x3B);
  assert.equal(gif.filter((b, i) => b === 0x2C && gif[i - 1] === 0).length >= 2, true, 'two image descriptors');
});

test('image tools keep sizes right; a sticker is 512 px on its longer side and under 512 KB', () => {
  const ref = img.decodeImage(read('ref.png'));
  const r = applyOp('r9', ref);
  assert.deepEqual([r.w, r.h], [72, 96]);
  assert.deepEqual([applyOp('hf', ref).w, applyOp('sq', ref).h], [48, 96]);
  const c = applyOp('ci', ref);
  assert.equal(c.w, c.h);
  assert.equal(c.data[3], 0, 'the corner is transparent');
  for (const op of ['g', 'sp', 'iv', 'bl', 'px', 'mi', 'fl']) assert.deepEqual([applyOp(op, ref).w, applyOp(op, ref).h], [96, 72], op);
  const st = stickerPng(ref);
  const back = img.decodeImage(st);
  assert.equal(Math.max(back.w, back.h), 512);
  assert.ok(st.length <= 512 * 1024);
  const stw = stickerWebp(ref);
  assert.ok(stw.length <= 512 * 1024 && String.fromCharCode(...stw.subarray(8, 16)) === 'WEBPVP8L');
  assert.equal(photoSize([{ file_id: 'a', width: 90, height: 60 }, { file_id: 'b', width: 320, height: 213 }, { file_id: 'c', width: 1280, height: 853 },
    { file_id: 'd', width: 2560, height: 1706 }], 800).file_id, 'c', 'the smallest size big enough, never above 1280');
});

test('lossless WEBP: the bytes checked once against libwebp stay the same (a 64-color disc on transparency, palette, LZ77)', () => {
  const w = 120;
  const h = 80;
  const im = img.newImage(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) im.data.set((x - 60) ** 2 + (y - 40) ** 2 < 38 ** 2 ? [x * 2, y * 3, 200 - x, 255] : [0, 0, 0, 0], (y * w + x) * 4);
  }
  const q = img.quantize(im, 64, { dither: true });
  const webp = img.encodeWebp(im, q);
  assert.equal(webp.length, 1832);
  assert.equal(sha256(webp), 'faf8527a39784fea475da6ac4d8e937965f6ccabfabe112a4d8c8d9678b8c571');
  /* tiny palettes bundle pixels: 2 colors put 8 in a byte */
  const two = img.encodeWebp({ w: 13, h: 5 }, { palette: [[0, 0, 0], [255, 255, 255]], indices: new Uint8Array(65).map((_, i) => i & 1), transparent: -1 });
  assert.equal(String.fromCharCode(...two.subarray(0, 4)), 'RIFF');
  assert.equal(two[4] | (two[5] << 8), two.length - 8, 'the RIFF size');
});

test('QR codes: made and read back at every level, after JPEG compression, rotated, and with the error correction at work', () => {
  for (const [text, lv] of [['https://t.me/aegis', 'L'], ['سلام — Aegis ✅', 'M'], ['x'.repeat(200), 'Q'], ['12345', 'H']]) {
    const code = img.qr.encode(text, lv);
    assert.equal(img.qr.decode(img.qr.render(code, 4, 4)), text, lv);
    const photo = img.decodeImage(img.encodeJpeg(img.rotate(img.qr.render(code, 5, 4), 90), 70));
    assert.equal(img.qr.decode(photo), text, `${lv} jpeg`);
  }
  const code = img.qr.encode('error correction', 'H');
  const damaged = img.qr.render(code, 4, 4);
  for (let y = 60; y < 80; y += 1) for (let x = 60; x < 80; x += 1) damaged.data.set([255, 255, 255, 255], (y * damaged.w + x) * 4);
  assert.equal(img.qr.decode(damaged), 'error correction', 'a white patch is corrected');
  assert.equal(img.qr.decode(img.decodeImage(read('ref.png'))), null, 'no code: null');
  const cw = Uint8Array.from([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17, 196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  const broken = cw.slice();
  broken[3] ^= 0x55;
  broken[20] ^= 0x01;
  assert.ok(img.qr.correct(broken, 10));
  assert.deepEqual(broken, cw);
});

test('the PDF check: JavaScript with an automatic action, hidden names, compressed object streams, embedded files, links', () => {
  const v = (f) => checkPdf(read(f));
  assert.equal(v('clean.pdf').verdict, 'clean');
  assert.equal(v('clean.pdf').pages, 1);
  assert.deepEqual(v('js.pdf').reasons.sort(), ['autoaction', 'javascript']);
  assert.equal(v('js.pdf').verdict, 'danger');
  assert.ok(v('hidden.pdf').reasons.includes('obfuscated') && v('hidden.pdf').reasons.includes('javascript'));
  assert.ok(v('objstm.pdf').reasons.includes('launch'), 'found inside a FlateDecode object stream');
  assert.equal(v('links.pdf').verdict, 'caution');
  assert.deepEqual(v('links.pdf').uris, ['https://evil.example/login']);
  assert.equal(checkPdf(read('ref.png')).pdf, false);
  /* the other filters, each alone and chained (the PDF Reference's own LZW example, ASCII85 «Hello World!») */
  const hex = (u) => Buffer.from(u).toString('hex');
  assert.equal(hex(unLzw(Uint8Array.from([0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01]))), '2d2d2d2d2d412d2d2d42');
  assert.equal(Buffer.from(unA85(Buffer.from('87cURD]i,"Ebo80~>'))).toString(), 'Hello World!');
  assert.equal(hex(unA85(Buffer.from('z!!~>'))), '0000000000', '«z» is four zero bytes; a short last group gives fewer bytes');
  assert.equal(hex(unHex(Buffer.from('48 65 6c6C6F7>'))), '48656c6c6f70', 'an odd last digit is followed by 0');
  assert.equal(hex(unRunLength(Uint8Array.from([2, 1, 2, 3, 254, 9, 128, 7]))), '010203090909');
  assert.equal(unRunLength(Uint8Array.from([129, 0]), 50).length, 50, 'output stops at the limit');
  assert.deepEqual(v('lzw.pdf').reasons.sort(), ['autoaction', 'javascript'], 'JavaScript inside an LZW object stream');
  assert.deepEqual(v('a85.pdf').reasons, ['launch'], 'inside ASCII85 then Flate (short filter names)');
  assert.ok(v('ahx.pdf').reasons.includes('embedded'), 'inside ASCIIHex then Flate, the filter name itself escaped');
  assert.deepEqual([v('crypt.pdf').reasons, v('crypt.pdf').unread], [['unreadable'], 1], 'a filter Aegis cannot read is said so');
});

test('fun rules: settings, stable picks, sums, scrambles, the anti-paste marks, duels, birthdays, the Persian calendar', () => {
  assert.equal(fun.FEATURES.length, 108);
  assert.equal(new Set(fun.CODES).size, 108);
  assert.ok(fun.FEATURES.every((f) => fun.validConf(f.def)), 'every default is valid');
  assert.ok(!fun.validConf('1,a,7,20,0') && !fun.validConf('1,x,10,20,0') && !fun.validConf('1,a,10,20'));
  const c = fun.conf({ fx_dice: '0,d,60,5,2' }, 'dice');
  assert.deepEqual(c, { on: false, who: 'd', cd: 60, daily: 5, reward: 2 });
  assert.equal(fun.encodeConf(c), '0,d,60,5,2');
  assert.equal(fun.conf({}, 'guess').reward, 5, 'defaults when unset');
  assert.equal(fun.hash('a:b:1'), fun.hash('a:b:1'));
  assert.notEqual(fun.hash('a:b:1'), fun.hash('a:b:2'));
  let seed = 1;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 50; i += 1) {
    const q = fun.mathQuestion(rnd, 2);
    const expr = q.text.replace('×', '*').replace('÷', '/').replace('−', '-');
    assert.equal(Function(`return ${expr}`)(), q.answer, q.text);
  }
  for (const w of ['planet', 'ستاره', '一心一意']) {
    const s = fun.scramble(w, rnd);
    assert.notEqual(s, w);
    assert.deepEqual([...s].sort(), [...w].sort());
  }
  const m = fun.marked('The quick brown fox');
  assert.ok(fun.pasted(m));
  assert.ok(!fun.pasted('The quick brown fox'));
  assert.equal(m.replace(new RegExp(fun.PASTE_MARK, 'g'), ''), 'The quick brown fox');
  assert.equal(fun.rpsWinner('r', 's'), 1);
  assert.equal(fun.rpsWinner('r', 'p'), -1);
  assert.equal(fun.rpsWinner('s', 's'), 0);
  assert.equal(fun.tttWinner(['x', 'x', 'x', '', 'o', 'o', '', '', '']), 'x');
  assert.equal(fun.tttWinner(['o', 'x', '', 'x', 'o', '', '', '', 'o']), 'o');
  assert.equal(fun.tttWinner(['x', 'o', 'x', 'x', 'o', 'o', 'o', 'x', 'x']), 'draw');
  assert.equal(fun.tttWinner(['x', '', '', '', '', '', '', '', '']), null);
  assert.deepEqual(fun.parseBirthday('03-21', 'g'), { month: 3, day: 21 });
  assert.equal(fun.parseBirthday('02-30', 'g'), null);
  assert.deepEqual(fun.parseBirthday('12/30', 'j'), { month: 12, day: 30 });
  assert.equal(fun.parseBirthday('07-31', 'j'), null, 'the second half of the Persian year has 30-day months');
  assert.deepEqual(toJalali(2026, 3, 21), [1405, 1, 1]);
  assert.deepEqual(toJalali(2026, 10, 31), [1405, 8, 9]);
});

test('fun and media words work only as the whole message (or with valid arguments); slash commands always', () => {
  assert.equal(funCommand('/dice').code, 'dice');
  assert.equal(funCommand('/hug@AegisBot').sub, 'hug');
  assert.equal(funCommand('/hug@AegisBot').mention, 'aegisbot');
  assert.equal(funCommand('تاس').code, 'dice');
  assert.equal(funCommand('Trivia').code, 'trivia');
  assert.equal(funCommand('dice is fun'), null, 'a sentence is just chat');
  assert.deepEqual(funCommand('choose tea, coffee').args, ['tea,', 'coffee']);
  assert.equal(funCommand('تولد 03-21').code, 'bday');
  assert.equal(funCommand('/nope'), null);
  assert.equal(mediaCommand('/sticker').op, 'st');
  assert.equal(mediaCommand('/qr hello world').args, 'hello world');
  assert.equal(mediaCommand('کیوآر سلام').args, 'سلام');
  assert.equal(mediaCommand('make sticker please'), null);
});

test('prices: tgju and the daily rates read, converted, rounded; amounts as typed', () => {
  const P = fun.prices;
  const ir = P.fromTgju({ current: {
    price_dollar_rl: { p: '2,933,800', dp: 0.21, dt: 'low', ts: '2026-12-06 19:59:55' },
    price_eur: { p: '3,234,000', dp: 0.75, dt: 'high' },
    price_jpy: { p: '1,857,230', dp: 0, dt: '' },
    sekee: { p: '2,629,800,000', dp: 0.03, dt: 'high' },
    'crypto-tether-irr': { p: '3,011,880' },
    'crypto-bitcoin': { p: '46176.61', dp: 6.61, dt: 'high' },
    ons: { p: '3,797.00' },
    price_bad: { p: 'n/a' },
  } });
  assert.equal(ir.r.usd, 2933800);
  assert.equal(ir.r.jpy, 18572.3, 'the yen is quoted per 100');
  assert.deepEqual([ir.ch.usd, ir.ch.eur, ir.ch.jpy], [-0.21, 0.75, undefined]);
  assert.deepEqual(ir.u, { ons: 3797, btc: 46176.61 });
  assert.equal(ir.ts, Date.UTC(2026, 11, 6, 16, 29, 55) / 1000, 'Tehran time is UTC+3:30');
  assert.equal(P.fromTgju({ current: { price_eur: { p: '1' } } }), null, 'no dollar, no list');
  assert.equal(P.fromTgju(null), null);
  const w = P.fromFawaz({ date: '2026-12-06', usd: { eur: 0.9, gbp: 0.8, irr: 1984208, jpy: 160, xau: 0.00025, btc: 0.00002, usdt: 1, zzz: 5 } });
  assert.deepEqual(w.r, { usd: 1, eur: 0.9, gbp: 0.8, jpy: 160, btc: 0.00002, usdt: 1, xau: 0.00025 }, 'only our codes; never the official rial');
  assert.equal(w.date, '2026-12-06');
  assert.deepEqual(P.fromEr({ result: 'success', time_last_update_unix: 1796515351, rates: { USD: 1, EUR: 0.92, IRR: 1776895 } }).r, { usd: 1, eur: 0.92 });
  assert.equal(P.fromEr({ result: 'error' }), null);
  /* conversions */
  assert.equal(P.convert(100, 'usd', 'irt', ir, null), 29338000, '100 dollars in toman');
  assert.equal(P.convert(29338000, 'irt', 'usd', ir, null), 100);
  assert.equal(Math.round(P.convert(1, 'btc', 'irt', ir, null)), Math.round((46176.61 * 2933800) / 10));
  assert.equal(Math.round(P.convert(1, 'gbp', 'irt', ir, w)), Math.round(2933800 / 0.8 / 10), 'through tgju\'s dollar when tgju has no pound');
  assert.equal(P.convert(10, 'eur', 'gbp', null, w).toFixed(4), (10 * 0.8 / 0.9).toFixed(4));
  assert.equal(P.convert(5, 'eur', 'eur', null, null), 5);
  assert.equal(P.convert(1, 'eur', 'zzz', null, w), null);
  /* the list */
  const tIr = P.table('irt', ir, null);
  assert.deepEqual(tIr.fx.map((r) => r.code), ['usd', 'eur', 'jpy']);
  assert.deepEqual(tIr.fx[0], { code: 'usd', v: 293380, mult: 1, unit: 'irt', ch: -0.21 });
  assert.deepEqual(tIr.gold.map((r) => [r.code, r.unit]), [['sekee', 'irt'], ['ons', 'usd']]);
  assert.deepEqual(tIr.crypto.map((r) => [r.code, r.unit]), [['usdt', 'irt'], ['btc', 'usd']]);
  const tEur = P.table('eur', null, w);
  assert.deepEqual(tEur.fx.map((r) => r.code), ['usd', 'gbp', 'jpy'], 'the base itself is not listed');
  assert.deepEqual(tEur.fx[2], { code: 'jpy', v: 0.9 / 160 * 100, mult: 100, unit: 'eur', ch: 0 }, 'a small price is shown per 100');
  assert.deepEqual(tEur.gold.map((r) => r.code), ['ons', 'gram24']);
  assert.equal(P.table('irt', null, w), null);
  assert.equal(P.table('uzs', null, w), null, 'no rate for the base');
  /* reading */
  assert.deepEqual([P.round(262984000), P.round(3.14159), P.round(0.0056249)], [262984000, 3.14, 0.00562]);
  assert.deepEqual(['100', '1,000', '2.5', '2,5', '\u06F2\u066B\u06F5', '0', 'x', '1e5', '1,000,000.5'].map((x) => P.amountOf(x.replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x6F0)))),
    [100, 1000, 2.5, 2.5, 2.5, null, null, null, 1000000.5]);
  assert.equal(P.baseOf({ currency: 'eur', lang: 'fa', lang_set: 1 }, 'fa'), 'eur', 'the member\'s choice');
  assert.equal(P.baseOf({ currency: '', lang: 'de', lang_set: 1 }, 'fa'), 'eur', 'else the language they chose');
  assert.equal(P.baseOf({ currency: '', lang: 'de', lang_set: 0 }, 'fa'), 'irt', 'else the chat\'s');
  assert.equal(P.baseOf(null, 'tr'), 'try');
  assert.ok(P.CHOICES.every((c) => P.FLAG[c]) && P.KNOWN.every((c) => P.FLAG[c]), 'every currency has a flag');
});


test('weather: places kept small, Open-Meteo read, WMO codes named, a saved city checked', () => {
  const W = fun.weather;
  assert.deepEqual(W.placeOf({ id: 112931, name: 'Tehran', latitude: 35.694389, longitude: 51.421509, admin1: 'Tehran', country: 'Iran', population: 7153309 }),
    { id: 112931, n: 'Tehran', a: 'Tehran', c: 'Iran', lat: 35.6944, lon: 51.4215 });
  assert.equal(W.placeOf({ id: 1, name: 'Nowhere' }), null, 'no coordinates, no place');
  assert.equal(W.placeOf(null), null);
  assert.equal(W.placeOf({ id: 2, name: 'x'.repeat(200), latitude: 1, longitude: 2 }).n.length, 60);
  const f = W.readForecast({
    current: { time: '2026-12-06T21:45', temperature_2m: 7.4, apparent_temperature: 4.1, relative_humidity_2m: 52, weather_code: 3, wind_speed_10m: 11.2, is_day: 0 },
    daily: { time: ['2026-12-06', '2026-12-07', '2026-12-08'], weather_code: [3, 61, null], temperature_2m_max: [12.1, 9.8, 10.2], temperature_2m_min: [3.2, 4.4, 2.9],
      precipitation_probability_max: [5, 80, null], sunrise: ['2026-12-06T06:57', '2026-12-07T06:58', '2026-12-08T06:59'], sunset: ['2026-12-06T16:51', '2026-12-07T16:51', '2026-12-08T16:51'] },
  });
  assert.deepEqual({ ...f, days: f.days.length }, { time: '21:45', temp: 7.4, feels: 4.1, hum: 52, wind: 11.2, code: 3, day: false, days: 3 });
  assert.deepEqual(f.days[0], { code: 3, max: 12.1, min: 3.2, rain: 5, sunrise: '06:57', sunset: '16:51' });
  assert.equal(f.days[1].rain, 80);
  assert.equal(f.days[2].code, null);
  assert.equal(f.days[2].rain, null);
  assert.equal(W.readForecast({ current: {}, daily: { time: [] } }), null, 'no temperature, no forecast');
  assert.equal(W.readForecast(null), null);
  assert.deepEqual(W.sky(0, true), { k: 'clear', e: '☀️' });
  assert.deepEqual(W.sky(0, false), { k: 'clear', e: '🌙' });
  const kinds = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99].map((c) => W.sky(c).k);
  assert.deepEqual([...new Set(kinds)].sort(), W.KINDS.filter((k) => k !== 'unknown').sort(), 'every WMO code has a description, every description a code');
  assert.equal(W.sky(null).k, 'unknown', 'a missing code is not «clear»');
  assert.equal(W.sky(42).k, 'unknown');
  assert.deepEqual(W.saved('{"id":5,"n":"Shiraz","a":"Fars","c":"Iran","lat":29.6,"lon":52.5}'), { id: 5, n: 'Shiraz', a: 'Fars', c: 'Iran', lat: 29.6, lon: 52.5 });
  assert.equal(W.saved(''), null);
  assert.equal(W.saved('{"n":"x"}'), null);
  assert.equal(W.saved('not json'), null);
});

test('yalda: the days to the evening of 30 Azar, and /yalda, /kuzeh and «فال کوزه» read', () => {
  const y = fun.fal.toYalda;
  assert.equal(y(9, 30), 0, 'the night itself');
  assert.equal(y(9, 15), 15);
  assert.equal(y(8, 20), 40);
  assert.equal(y(8, 1), 59);
  assert.equal(y(10, 1), -1, 'past: 1 Dey is the morning after');
  assert.equal(y(7, 30), -1);
  assert.deepEqual([funCommand('/yalda').code, funCommand('/yalda').sub], ['yalda', 'yalda']);
  assert.deepEqual([funCommand('/kuzeh').code, funCommand('/kuzeh').sub], ['yalda', 'kuzeh']);
  assert.deepEqual([funCommand('فال کوزه').code, funCommand('فال کوزه').sub], ['yalda', 'kuzeh']);
  assert.equal(funCommand('فال شب یلدا ۱۲').code, 'yalda');
  assert.equal(funCommand('یلدا'), null, 'Yalda is also a name: the word alone is not a command');
});

test('who game: the who-words of every language, Arabic «مين» but not a bare «من»', () => {
  const p = fun.whoGame.parse;
  assert.equal(p('مين عمل هذا؟').people, 1);
  assert.equal(p('مَن كسر الكأس؟').people, 1);
  assert.equal(p('من أين أنت؟'), null, '«من» is also «from»');
  assert.equal(p('من چیکار کنم؟'), null, 'Persian «من» is «I»');
  assert.equal(p('Wer hat das gemacht?').people, 1);
  assert.equal(p('Siapa yang makan kue?').people, 1);
  assert.equal(p('Bunu kim yaptı?').people, 1);
  assert.equal(p('Хто це зробив?').people, 1);
  const q = p('¿Quién hizo esto?');
  assert.equal(q.people, 1, 'Spanish opens a question with «¿»');
  assert.deepEqual(q.parts.slice(0, 2), [{ slot: 0 }, ' '], 'the «¿» is dropped: the answer is a statement');
  assert.deepEqual(p('«Кто» это сделал?').parts.slice(0, 3), ['«', { slot: 0 }, '»']);
});
