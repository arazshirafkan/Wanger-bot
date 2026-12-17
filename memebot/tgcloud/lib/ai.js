/*
 * AI with Google Gemini (free tier), one call per uploaded meme:
 *   - keyword suggestions (mostly Persian), offered on the keywords question (Phase 6);
 *   - OCR: the text inside the image or video, stored in memes.ocr and indexed for search;
 *   - Phase 7: speech — the words said in a voice meme or a short video (memes.speech, indexed),
 *     and Finglish spellings of the main keywords (memes.ai_alt, indexed, never shown);
 *   - a "may be inappropriate" flag (memes.ai_flag / ai_reason) shown to admins on the queue card;
 *     a flagged meme always waits for approval (except a staff upload outside bulk mode).
 * What is sent: a photo size of at most AI_IMG_MAX px; voice messages and short videos whole (so the
 * AI can listen); the thumbnail of GIFs, longer videos and animated stickers; static stickers as
 * they are. The file type is read from the bytes (old memes are analysed from their file_id).
 * The API key lives in the database (kv secret:gemini, set with the owner's /aikey), never in code.
 * Quotas: at most AI_DAILY calls per day. A 429 pauses AI: for Google's per-minute limit as long as
 * Google asks (≤ AI_RPM_PAUSE_MAX s), for the daily one AI_PAUSE s. Any failure just means "no AI":
 * an upload never fails because of it. Gemini answers in ~2–8 s.
 * Privacy: the file is sent to Google (on the free tier Google may use it to improve its
 * products); the help text says so.
 */
import { api, fetch } from 'sdk';
import {
  AI_ALT_MAX, AI_DAILY, AI_IMG_MAX, AI_MAX_BYTES, AI_MODEL, AI_OCR_MAX, AI_PAUSE, AI_RPM_PAUSE_MAX, AI_SPEECH_MAX, AI_SUGGEST, AI_URL,
  AI_USER_DAILY, AI_VIDEO_MAX, AI_VIDEO_SECONDS, AI_VOICE_MAX,
} from './config.js';
import { bumpDay, sumsSince } from './statsstore.js';
import * as store from './store.js';
import { LINK_RE, base64, cut, tehranDay } from './util.js';

const KEY = 'secret:gemini';

export const getKey = async () => {
  const r = await store.kvGet(KEY);
  return r && r.value ? r.value : null;
};
export const setKey = (key, t) => store.kvSet(KEY, key, t);

/* AI status for the settings screen: { key, paused, pauseLeft, today }. */
export async function aiStatus(nowSec) {
  const pause = await store.kvGet('ai:pause');
  const left = pause && pause.n > nowSec ? pause.n - nowSec : 0;
  return { key: !!(await getKey()), paused: left > 0, pauseLeft: left, today: (await sumsSince(tehranDay(nowSec))).ai || 0 };
}

const fits = (f, max) => !!(f && f.file_id && !(f.file_size > max));
const thumbOf = (m) => m && (m.thumbnail || m.thumb);
const thumbPick = (m, mime) => (fits(thumbOf(m), AI_MAX_BYTES) ? { fileId: thumbOf(m).file_id, mime, max: AI_MAX_BYTES } : null);

/* What to show the AI for a message's meme: { fileId, mime, max } or null. */
export function pickMedia(msg) {
  if (Array.isArray(msg.photo) && msg.photo.length) {
    const sizes = msg.photo.filter((f) => fits(f, AI_MAX_BYTES)).sort((a, b) => Math.max(a.width, a.height) - Math.max(b.width, b.height));
    const fit = sizes.filter((s) => Math.max(s.width, s.height) <= AI_IMG_MAX);
    const best = fit.length ? fit[fit.length - 1] : sizes[0];
    return best ? { fileId: best.file_id, mime: 'image/jpeg', max: AI_MAX_BYTES } : null;
  }
  if (msg.voice) return fits(msg.voice, AI_VOICE_MAX) ? { fileId: msg.voice.file_id, mime: msg.voice.mime_type || 'audio/ogg', max: AI_VOICE_MAX } : null;
  if (msg.sticker) {
    if (!msg.sticker.is_animated && !msg.sticker.is_video && fits(msg.sticker, AI_MAX_BYTES)) return { fileId: msg.sticker.file_id, mime: 'image/webp', max: AI_MAX_BYTES };
    return thumbPick(msg.sticker, 'image/webp');
  }
  if (msg.animation) return thumbPick(msg.animation, 'image/jpeg');
  const v = msg.video;
  if (v) {
    if (fits(v, AI_VIDEO_MAX) && (v.duration || 0) <= AI_VIDEO_SECONDS && /^video\/(mp4|webm|quicktime)$/.test(v.mime_type || 'video/mp4')) {
      return { fileId: v.file_id, mime: v.mime_type || 'video/mp4', max: AI_VIDEO_MAX };
    }
    return thumbPick(v, 'image/jpeg');
  }
  return null;
}

/* A stored meme (Phase 7: old memes analysed later): the file itself; its size is checked first. */
export function pickStored(m) {
  const max = { photo: AI_MAX_BYTES, sticker: AI_MAX_BYTES, voice: AI_VOICE_MAX, video: AI_VIDEO_MAX, animation: AI_VIDEO_MAX }[m.kind];
  return max ? { fileId: m.file_id, mime: 'application/octet-stream', max, checkSize: true } : null;
}

/* The file type from its first bytes; null = a format Gemini can't read (e.g. animated .tgs). */
function sniff(b, fallback) {
  const at = (i, s) => Array.from(s).every((c, j) => b[i + j] === c.charCodeAt(0));
  if (b.length < 12) return fallback === 'application/octet-stream' ? null : fallback;
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && at(1, 'PNG')) return 'image/png';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'image/webp';
  if (at(4, 'ftyp')) return at(8, 'qt') ? 'video/quicktime' : 'video/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (at(0, 'OggS')) return 'audio/ogg';
  if (at(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (b[0] === 0x1f && b[1] === 0x8b) return null;
  return fallback === 'application/octet-stream' ? null : fallback;
}

/* Is AI usable right now? Returns the key, or null. */
export async function ready(settings, nowSec) {
  if (!settings.ai) return null;
  const key = await getKey();
  if (!key) return null;
  const pause = await store.kvGet('ai:pause');
  if (pause && pause.n > nowSec) return null;
  if (((await sumsSince(tehranDay(nowSec))).ai || 0) >= AI_DAILY) return null;
  return key;
}

/* Checks a key with a free metadata request: 'ok' | 'rejected' | 'unknown' (network trouble). */
export async function checkKey(key) {
  try {
    const res = await fetch(`${AI_URL}/${AI_MODEL}`, { headers: { 'x-goog-api-key': key } });
    if (res.ok) return 'ok';
    return [400, 401, 403].includes(res.status) ? 'rejected' : 'unknown';
  } catch (err) {
    return 'unknown';
  }
}

const PROMPT = 'You label memes for a Persian (Farsi) meme search bot. Look at the image or video, listen to any audio, and return JSON. '
  + `keywords: up to ${AI_SUGGEST} short search keywords people would type to find this meme — mostly Persian, `
  + 'plus names of well-known people, characters, films or games as they are usually written; no hashtags, no links. '
  + 'text: all readable text in the image or video exactly as written (any language), or "" if none. '
  + 'speech: the words spoken or sung in the audio exactly as said, in the original language and script, or "" if there is no speech. '
  + `latin: up to ${AI_ALT_MAX} Finglish spellings (Persian written in Latin letters the way Iranians type it, e.g. "khande", "dashi") `
  + 'of the most important Persian keywords; [] if none. '
  + 'nsfw: true if it may be inappropriate for a general audience (nudity or sexual content, graphic '
  + 'violence or gore, hate symbols). reason: if nsfw, a few English words why, else "".';

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    keywords: { type: 'ARRAY', items: { type: 'STRING' } },
    text: { type: 'STRING' },
    speech: { type: 'STRING' },
    latin: { type: 'ARRAY', items: { type: 'STRING' } },
    nsfw: { type: 'BOOLEAN' },
    reason: { type: 'STRING' },
  },
  required: ['keywords', 'text', 'speech', 'nsfw'],
};

const oneLine = (s, max) => cut(String(s || '').replace(/\s+/g, ' ').trim(), max);

function clean(raw) {
  const keywords = [];
  for (const k of Array.isArray(raw.keywords) ? raw.keywords : []) {
    const w = String(k || '').replace(/[#\n\r\t]/g, ' ').replace(/\s+/g, ' ').trim();
    if (w && !LINK_RE.test(w) && Array.from(w).length <= 40 && !keywords.includes(w)) keywords.push(w);
    if (keywords.length >= AI_SUGGEST) break;
  }
  const alt = [];
  for (const a of Array.isArray(raw.latin) ? raw.latin : []) {
    const w = String(a || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (/^[a-z0-9][a-z0-9 '-]{1,29}$/.test(w) && !alt.includes(w)) alt.push(w);
    if (alt.length >= AI_ALT_MAX) break;
  }
  return {
    ok: true,
    keywords,
    ocr: oneLine(raw.text, AI_OCR_MAX),
    speech: oneLine(raw.speech, AI_SPEECH_MAX),
    alt,
    nsfw: raw.nsfw === true,
    reason: cut(String(raw.reason || '').trim(), 80),
  };
}

/* How long a 429 pauses AI: the delay Google asks for (per-minute limits), or AI_PAUSE for a daily quota. */
function pauseFor(body) {
  const details = (body && body.error && Array.isArray(body.error.details)) ? body.error.details : [];
  let delay = 0;
  let daily = false;
  for (const d of details) {
    if (d && d.retryDelay) delay = parseInt(String(d.retryDelay), 10) || 0;
    for (const v of (d && Array.isArray(d.violations)) ? d.violations : []) {
      if (/per ?day/i.test(`${v.quotaId || ''} ${v.quotaMetric || ''}`)) daily = true;
    }
  }
  if (daily) return AI_PAUSE;
  return Math.min(AI_RPM_PAUSE_MAX, Math.max(15, delay || 60));
}

const fail = (retry) => ({ ok: false, retry });

/* Downloads a file for the AI: { ok: true, bytes, mime } or a failure (see analyze). */
export async function download(media) {
  if (!media) return fail(false);
  let bytes;
  try {
    if (media.checkSize) {
      const info = await api.getFile({ file_id: media.fileId });
      if (!info || info.file_size > media.max) return fail(false);
    }
    bytes = await api.getFileContent(media.fileId);
  } catch (err) {
    console.warn(`AI: could not download the file: ${String((err && err.description) || err)}`);
    return fail(!(err && err.code === 400));
  }
  if (!bytes || !bytes.length || bytes.length > media.max) return fail(false);
  const mime = sniff(bytes, media.mime);
  return mime ? { ok: true, bytes, mime } : fail(false);
}

/* One generateContent call that answers JSON: { ok: true, data } | { ok: true, blocked: true } | a failure. */
async function generate(key, nowSec, parts, schema, temperature) {
  await bumpDay('ai', nowSec);
  let res;
  let body;
  try {
    res = await fetch(`${AI_URL}/${AI_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }],
        generationConfig: { temperature, responseMimeType: 'application/json', responseSchema: schema },
      }),
    });
    body = await res.json();
  } catch (err) {
    console.warn(`AI: request failed: ${String((err && err.message) || err)}`);
    return fail(true);
  }
  if (res.status === 429) {
    await store.kvSet('ai:pause', 'quota', nowSec + pauseFor(body));
    return fail(true);
  }
  const blocked = (body.promptFeedback && body.promptFeedback.blockReason) || (body.candidates && body.candidates[0] && body.candidates[0].finishReason === 'SAFETY');
  if (res.ok && blocked) return { ok: true, blocked: true };
  if (!res.ok || !body.candidates || !body.candidates[0] || !body.candidates[0].content) {
    console.warn(`AI: ${res.status} ${body.error ? String(body.error.message).slice(0, 120) : 'no answer'}`);
    return fail(res.status >= 500 || res.ok);
  }
  try {
    return { ok: true, data: JSON.parse(body.candidates[0].content.parts.map((p) => p.text || '').join('')) };
  } catch (err) {
    return fail(true);
  }
}

/*
 * Analyses one file. Returns { ok: true, keywords, ocr, speech, alt, nsfw, reason }, or
 * { ok: false, retry } — retry = the failure may go away (quota, network); otherwise this file
 * can't be analysed (too big, a format Gemini can't read, a broken file id).
 */
export async function analyze(media, key, nowSec) {
  const f = await download(media);
  if (!f.ok) return f;
  const r = await generate(key, nowSec, [{ inline_data: { mime_type: f.mime, data: base64(f.bytes) } }, { text: PROMPT }], SCHEMA, 0.2);
  if (!r.ok) return r;
  if (r.blocked) return { ok: true, keywords: [], ocr: '', speech: '', alt: [], nsfw: true, reason: 'blocked by the safety filter' };
  return clean(r.data);
}

/* Phase 8: a JSON answer to a prompt (optionally about a file): { ok: true, data } or a failure. */
export async function askJson(key, nowSec, prompt, schema, { media = null, temperature = 0.7 } = {}) {
  const parts = [];
  if (media) {
    const f = await download(media);
    if (f.ok) parts.push({ inline_data: { mime_type: f.mime, data: base64(f.bytes) } });
  }
  parts.push({ text: prompt });
  const r = await generate(key, nowSec, parts, schema, temperature);
  if (!r.ok) return r;
  return r.blocked ? fail(false) : r;
}

/* Phase 8: the AI for one person's request (fortune reading, finder, story, captions):
   { key } when AI is on and they have allowance left today (staff: always), else { why: 'off' | 'limit' }. */
export async function allowance(uid, role, settings, nowSec) {
  const key = await ready(settings, nowSec);
  if (!key) return { why: 'off' };
  if (role) return { key };
  return (await store.consumeAi(uid, tehranDay(nowSec), AI_USER_DAILY)) === null ? { why: 'limit' } : { key };
}
