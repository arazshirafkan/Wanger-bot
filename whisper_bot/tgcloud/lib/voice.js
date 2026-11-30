// 🎙 Disguised anonymous voice (the Mini App's voice.html). The visitor records in their own Telegram
// client and the voice is changed there — higher, lower or robotic — before anything leaves the phone;
// only the changed recording reaches the bot, through the voiceSend endpoint. The bot first puts it in
// the visitor's own chat (their copy, and a file Telegram knows), then sends it on through the usual
// anonymous-message path (lib/anon.js relayAnon): the same limits, blocks, filters and settings as any
// anonymous voice, and the recipient's inbox. Ogg/Opus is sent as a voice; the WAV fallback (browsers
// without an Opus encoder) as an audio file. The copy carries no caption: relayAnon copies it as it is.
import { InputFile } from 'sdk';
import { relayAnon } from './anon.js';
import { langOf, t } from './i18n.js';
import { clearState, getState, getUser } from './store.js';
import {
  btn, call, describeError, send,
} from './tg.js';
import { base64ToBytes } from './util.js';

const MAX_VOICE_BYTES = 1536 * 1024;
const isOgg = (b) => b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53; // "OggS"
const isWav = (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45;

const UI = ['title', 'intro', 'effect', 'robot', 'high', 'low', 'record', 'stop', 'again', 'send', 'listen', 'processing', 'sending',
  'no_mic', 'unsupported', 'too_short'];

/** { op: 'init', c }: the page's labels, and whether the visitor is still writing to that link. */
export async function voiceInit(userId, input) {
  const user = await getUser(userId);
  if (!user) return { error: 'NO_USER' };
  const lang = langOf(user);
  const st = await getState(user.id);
  const ready = !!st && st.state === 'anon_send' && !!st.data && String(st.data.code || '').toLowerCase() === String(input.c || '').toLowerCase();
  const labels = {};
  for (const k of UI) labels[k] = t(lang, `vc.ui_${k}`);
  labels.open_again = t(lang, 'vc.open_again');
  return { lang, ready, max: 60, labels };
}

/** voiceSend: { c: the link code, audio: base64, duration }. The visitor must still be writing to that link. */
export async function voiceSend(userId, input, ctx) {
  const user = await getUser(userId);
  if (!user || !user.started) return { error: 'NO_USER' };
  const lang = langOf(user);
  Object.assign(ctx, { lang, chatId: user.id, userId: user.id, messageId: null });
  const st = await getState(user.id);
  if (!st || st.state !== 'anon_send' || !st.data || String(st.data.code || '').toLowerCase() !== String(input.c || '').toLowerCase()) {
    return { error: 'OPEN_AGAIN', message: t(lang, 'vc.open_again') };
  }
  const bytes = base64ToBytes(String(input.audio || ''));
  if (!bytes || bytes.length < 64) return { error: 'BAD_AUDIO', message: t(lang, 'vc.failed') };
  if (bytes.length > MAX_VOICE_BYTES) return { error: 'TOO_BIG', message: t(lang, 'vc.too_big') };
  const ogg = isOgg(bytes);
  if (!ogg && !isWav(bytes)) return { error: 'BAD_AUDIO', message: t(lang, 'vc.failed') };
  const field = ogg ? 'voice' : 'audio';
  const duration = Math.max(1, Math.min(60, Math.round(Number(input.duration) || 1)));
  let posted;
  try {
    posted = await call(ctx, ogg ? 'sendVoice' : 'sendAudio', {
      chat_id: user.id,
      [field]: new InputFile(bytes, ogg ? 'voice.ogg' : 'voice.wav', { type: ogg ? 'audio/ogg' : 'audio/wav' }),
      duration,
      ...(ogg ? {} : { title: t(lang, 'vc.audio_title') }),
    }, 'voice_copy');
  } catch (err) {
    console.warn(`disguised voice upload failed: ${describeError(err)}`);
    return { error: 'UPLOAD_FAILED', message: t(lang, 'vc.failed') };
  }
  const media = posted && posted[field];
  if (!media || !media.file_id) return { error: 'UPLOAD_FAILED', message: t(lang, 'vc.failed') };
  const message = { message_id: posted.message_id, chat: { id: user.id, type: 'private' }, from: { id: user.id, is_bot: false }, [field]: media };
  const r = await relayAnon(ctx, user, message, st);
  if (r.error) {
    if (r.error.clear) await clearState(user.id);
    return { error: 'REFUSED', message: t(lang, r.error.key, r.error.vars) };
  }
  await clearState(user.id);
  const code = st.data.code;
  await send(ctx, 'anon_sent', t(lang, 'vc.sent'), [[btn(t(lang, 'a.btn_again'), `aw:${code}`), btn(t(lang, 'a.btn_own_link'), 'al')]], user.id);
  return { ok: true, message: t(lang, 'vc.sent') };
}
