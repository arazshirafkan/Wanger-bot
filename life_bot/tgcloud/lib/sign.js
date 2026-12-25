// HMAC-SHA256 in plain JavaScript (the isolate has no crypto), over ASCII strings. Signs what the bot puts into
// inline queries, result ids and buttons, so nobody can invent a parent, a child or a sender.
const K = [];
const H0 = [];
{
  const frac = (x) => ((x - Math.floor(x)) * 0x100000000) | 0;
  for (let n = 2; K.length < 64; n += 1) {
    let prime = true;
    for (let d = 2; d * d <= n; d += 1) if (n % d === 0) prime = false;
    if (!prime) continue;
    if (H0.length < 8) H0.push(frac(Math.sqrt(n)));
    K.push(frac(Math.cbrt(n)));
  }
}

function sha256(bytes) {
  const h = H0.slice();
  const len = bytes.length;
  const msg = bytes.concat([0x80]);
  while (msg.length % 64 !== 56) msg.push(0);
  const bits = len * 8;
  msg.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
  const w = new Array(64);
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < msg.length; o += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = (msg[o + 4 * i] << 24) | (msg[o + 4 * i + 1] << 16) | (msg[o + 4 * i + 2] << 8) | msg[o + 4 * i + 3];
    for (let i = 16; i < 64; i += 1) {
      const s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, x] = h;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (x + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      x = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, x].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
  }
  return h.flatMap((v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
}

const bytesOf = (s) => [...String(s)].map((ch) => ch.charCodeAt(0) & 255);
const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');

export const sha256Hex = (s) => hex(sha256(bytesOf(s)));

/** The first `chars` hex characters of HMAC-SHA256(key, message). */
export function mac(key, message, chars = 10) {
  let k = bytesOf(key);
  if (k.length > 64) k = sha256(k);
  while (k.length < 64) k.push(0);
  const inner = sha256(k.map((b) => b ^ 0x36).concat(bytesOf(message)));
  return hex(sha256(k.map((b) => b ^ 0x5c).concat(inner))).slice(0, chars);
}
