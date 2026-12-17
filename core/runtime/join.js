// Forced join: users must be members of the bot's own channels (the owner manages them in /admin, and can
// turn the check off) and of the mother bot's central channels for this bot (lib/core/mother.js). Each
// channel is checked with getChatMember, in parallel. A channel whose check fails for a channel-side
// reason (the bot isn't an admin there, the channel is gone) is skipped, so one broken channel can't lock
// every user out, and the owner is warned at most every few hours. Owners never have to join.
import * as config from '../config.js';
import * as mother from './mother.js';
import * as store from './store.js';
import { dir, pickLang, t } from './i18n.js';
import { esc } from './text.js';
import { btn, call, describeError, isApiError, send, urlBtn } from './tg.js';

const OWNERS = (Array.isArray(config.OWNERS) ? config.OWNERS : []).map(Number);
const WARN_EVERY_SEC = 3 * 3600;

export const isOwner = (userId) => OWNERS.includes(Number(userId));

/** member / administrator / creator count as joined; restricted only while still a member. */
export function isMember(m) {
  if (!m) return false;
  switch (m.status) {
    case 'creator':
    case 'administrator':
    case 'member':
      return true;
    case 'restricted':
      return m.is_member === true;
    default: // left, kicked
      return false;
  }
}

// Errors about the *user* (unknown or invalid id) mean "not a member", not a broken channel.
const USER_ERROR = /user not found|participant_id_invalid|user_id_invalid|user_not_participant/i;

/**
 * Every channel a user must join, without duplicates: the bot's own (unless the owner turned forced join
 * off) and the mother bot's. Each is { kind: 'own'|'central', key, ref (chat id or @username), title, url }.
 */
export async function requiredChannels() {
  const [enabled, own, central] = await Promise.all([store.kvGet('join'), store.listChannels(), mother.requiredChannels()]);
  const out = [];
  const seen = new Set();
  const add = (ch) => {
    const key = String(ch.ref).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (ch.alt) seen.add(String(ch.alt).toLowerCase());
    out.push(ch);
  };
  if (enabled !== '0') {
    for (const c of own) {
      add({ kind: 'own', id: c.id, ref: c.chatId || `@${c.username}`, alt: `@${c.username}`, title: c.title, url: `https://t.me/${c.username}` });
    }
  }
  for (const c of Array.isArray(central) ? central : []) {
    if (!c || (!c.id && !c.u)) continue;
    const u = c.u ? String(c.u).replace(/^@/, '') : '';
    if (seen.has(String(c.id || '').toLowerCase()) || (u && seen.has(`@${u.toLowerCase()}`))) continue;
    add({ kind: 'central', id: c.id || null, ref: c.id || `@${u}`, alt: u ? `@${u}` : null, title: c.t || u || String(c.id), url: c.inv || (u ? `https://t.me/${u}` : null) });
  }
  return out;
}

async function checkOne(ctx, ch, userId) {
  try {
    const m = await call(ctx, 'getChatMember', { chat_id: ch.ref, user_id: userId });
    return isMember(m) ? 'joined' : 'missing';
  } catch (err) {
    if (isApiError(err) && err.code === 400 && USER_ERROR.test(err.description)) return 'missing';
    ch.error = describeError(err);
    return 'skipped';
  }
}

/** { ok, missing: [channels not joined] }. Owners, and a bot with no channels, always pass. */
export async function checkJoin(ctx, userId) {
  if (isOwner(userId)) return { ok: true, missing: [] };
  const channels = await requiredChannels();
  if (!channels.length) return { ok: true, missing: [] };
  const results = await Promise.all(channels.map((ch) => checkOne(ctx, ch, userId)));
  const missing = channels.filter((_, i) => results[i] === 'missing');
  const skipped = channels.filter((_, i) => results[i] === 'skipped');
  if (skipped.length) await warnOwner(ctx, skipped);
  return { ok: missing.length === 0, missing };
}

/** The screen shown to a user who hasn't joined: a link button per channel and "✅ I joined". */
export function joinScreen(lang, missing) {
  const kb = [];
  for (const ch of missing) if (ch.url) kb.push([urlBtn(`📢 ${ch.title}`, ch.url)]);
  kb.push([btn(t(lang, 'btn_joined'), '~j')]);
  const names = missing.map((ch) => `• ${esc(ch.title)}`).join('\n');
  return { text: dir(lang, `${t(lang, 'join_title')}\n\n${names}\n\n${t(lang, 'join_after')}`), kb };
}

/** Tells the main owner which channels can't be checked, at most once per WARN_EVERY_SEC per channel. */
async function warnOwner(ctx, skipped) {
  const owner = OWNERS[0];
  const fresh = [];
  for (const ch of skipped) {
    console.warn(`forced-join check skipped for ${ch.ref}: ${ch.error}`);
    const claimed = ch.kind === 'own'
      ? await store.claimChannelWarning(ch.id, WARN_EVERY_SEC)
      : await store.kvClaim(`warn:${String(ch.ref).toLowerCase()}`, WARN_EVERY_SEC);
    if (claimed) fresh.push(ch);
  }
  if (!fresh.length || !owner) return;
  const saved = await store.userLang(owner);
  const lang = pickLang(saved.lang, saved.tgLang);
  const lines = fresh
    .map((ch) => `• ${esc(ch.title)}${ch.kind === 'central' ? ` ${t(lang, 'join_warn_central')}` : ''} — <code>${esc(ch.error)}</code>`)
    .join('\n');
  await send(ctx, 'owner_join_warning', dir(lang, t(lang, 'join_warn', { lines })), null, owner);
}
