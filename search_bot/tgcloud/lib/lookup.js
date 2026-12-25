// What Telegram says about a chat, and the language of a text.
import { call, isApiError, retryAfter } from './core/tg.js';

/**
 * Telegram's facts about a public chat: { chatId, username, title, kind, members, description } or { error }.
 * The bot isn't a member there, so the username is asked rather than the id. getChat takes channels and supergroups; for a bot's username it may fail, so a
 * bot is taken with its name only (or picked with the button, which gives its id); guess: Telegram told nothing.
 */
export async function lookUp(c, { username, chatId }) {
  let chat;
  try {
    chat = await call(c, 'getChat', { chat_id: username ? `@${username}` : chatId }, 'look_up');
  } catch (err) {
    if (isApiError(err) && err.code === 429) return { error: 'busy', wait: retryAfter(err) };
    if (username && /bot$/i.test(username)) return { chatId: null, username, title: username, kind: 3, members: null, description: '', guess: true };
    return { error: err.code === 400 || err.code === 403 ? 'not_found' : 'busy' };
  }
  const isBot = chat.type === 'private' && /bot$/i.test(chat.username || '');
  if (!isBot && chat.type !== 'channel' && chat.type !== 'supergroup') return { error: 'not_public' };
  let count = null;
  if (!isBot) {
    try {
      count = Number(await call(c, 'getChatMemberCount', { chat_id: chat.id }, 'look_up'));
    } catch {
      count = null;
    }
  }
  return {
    chatId: Number(chat.id), username: chat.username || null, title: String(chat.title || chat.first_name || username || '').slice(0, 128), kind: isBot ? 3 : chat.type === 'channel' ? 1 : 2,
    members: Number.isFinite(count) ? count : null, description: String(chat.description || ''),
  };
}

/** The language of an entry's own words, from its letters: Persian unless it clearly isn't. */
export function langOf(text) {
  const count = (re) => (String(text).match(re) || []).length;
  const arabic = count(/[\u0600-\u06FF]/g);
  const latin = count(/[A-Za-z]/g);
  const cyrillic = count(/[\u0400-\u04FF]/g);
  if (cyrillic > arabic && cyrillic > latin) return 'ru';
  return latin > arabic * 2 ? 'en' : 'fa';
}
