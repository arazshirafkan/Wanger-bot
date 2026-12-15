// The mother bot's hub (lib/db/mother.js): its gate in private chats, buttons, inline mode and groups,
// batched reports, and posts in other channels. The fake Telegram keeps hub posts in tg.state.hub.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import channelPost from '../../tgcloud/handlers/channel_post.js';
import inlineQuery from '../../tgcloud/handlers/inline_query.js';
import { HUB_CHAT } from '../../tgcloud/lib/db/mother.js';
import { rawDatabase } from '../sdk/db.js';
import { ALICE, BORIS, OWNER, SARA, setup } from '../helpers/harness.js';
import { createWeb, fixture } from '../helpers/web.js';

const G = { id: -100500600, title: 'Test group' };
const PHOTOS = 'https://x.com/SpaceX/status/2112592291147747809';
const MSG = 'به‌روزرسانی تا یک ساعت دیگر';
const NEWBIE = { id: 1009, is_bot: false, first_name: 'New', language_code: 'en' };

let h;
let web;
let updateId = 900_000;
let postId = 1;
beforeEach(() => {
  h = setup();
  web = createWeb({
    'https://cdn.syndication.twimg.com/tweet-result?id=2112592291147747809*': { json: fixture('syn_photos.json') },
    'https://pbs.twimg.com/*': { size: 200000, type: 'image/jpeg' },
  });
});
afterEach(() => { vi.useRealTimers(); });

/** The hub posts so far (from index `from`), as parsed "#wg1 {json}" documents. */
const hubDocs = (from = 0) => h.tg.state.hub.slice(from).filter((c) => c.method === 'sendMessage').map((c) => {
  expect(String(c.params.text).startsWith('#wg1 ')).toBe(true);
  return JSON.parse(c.params.text.slice(5));
});
/** A post the mother bot makes in the hub channel. */
const motherPost = (k, d, to = 'media') => {
  const now = Math.floor(Date.now() / 1000);
  const post = { message_id: postId++, chat: { id: HUB_CHAT, type: 'channel', title: 'Bot hub' }, date: now,
    text: `#wg1 ${JSON.stringify({ b: 'mother', k, to, t: now, d })}` };
  return channelPost(post, { update: { update_id: ++updateId, channel_post: post } });
};
const inline = (from, query) => {
  const iq = { id: `iq${++updateId}`, from, query, offset: '', chat_type: 'private' };
  return inlineQuery(iq, { update: { update_id: updateId, inline_query: iq } });
};
const lastInline = () => h.tg.calls('answerInlineQuery').at(-1).params;
/** The group of groups.test.js: SARA added the bot, X links are on. */
async function withGroup() {
  h.tg.state.groupRoles.set(G.id, { [SARA.id]: 'creator' });
  await h.chatMember({ chat: { ...G, type: 'supergroup' }, from: SARA, date: 0, old_chat_member: { status: 'left' },
    new_chat_member: { status: 'member', user: { id: 9080356648, is_bot: true, first_name: 'Wanger Media' } } });
  h.row(`INSERT INTO settings (key, value, updated_at) VALUES ('platform:x', '{"methods":{"public":true}}', 1) RETURNING key`);
  h.row("UPDATE group_settings SET lang = 'en' WHERE chat_id = ? RETURNING chat_id", G.id);
}

describe('the mother bot hub', () => {
  it('says hello on the first served update, then sends activity, new users and a heartbeat in batches', async () => {
    await h.onboard(ALICE, 'en');
    const all = hubDocs();
    expect(all[0]).toMatchObject({ b: 'media', to: 'mother', k: 'hello' });
    expect(all.some((d) => d.k === 'hb' && d.d.v)).toBe(true);

    h.advance(121);
    let from = h.tg.state.hub.length;
    await h.send(ALICE, '/start');
    expect(hubDocs(from).some((d) => d.k === 'use')).toBe(true);

    from = h.tg.state.hub.length;
    await h.send(NEWBIE, '/start'); // a brand-new user
    expect(hubDocs(from)).toEqual([]); // within two minutes nothing more is posted
    h.advance(121);
    await h.send(ALICE, '/start');
    const use = hubDocs(from).find((d) => d.k === 'use');
    expect(use.d.u).toContainEqual([NEWBIE.id, 1, 1]);
    expect(use.d.u).toContainEqual([ALICE.id, 1, 0]);
  });

  it('closing the bot stops messages, buttons and inline mode for users, never for staff, in their language', async () => {
    await h.onboard(ALICE, 'en');
    await h.onboard(OWNER, 'en');
    let from = h.tg.state.hub.length;
    expect(await motherPost('cfg', { v: 2, mode: 'closed', msg: MSG })).toMatchObject({ view: 'hub' });
    expect(hubDocs(from).map((d) => [d.k, d.d.v])).toEqual([['ack', 2]]);

    const r = await h.send(ALICE, '/start');
    expect(r.view).toBe('mother_closed');
    expect(h.lastScreen(ALICE.id).text).toBe(`🔧 ${MSG}`);
    expect((await h.press(ALICE, 'h', { messageId: 7 })).view).toBe('mother_closed');
    await inline(ALICE, PHOTOS);
    expect(lastInline()).toMatchObject({ results: [], cache_time: 0, button: { text: `🔧 ${MSG}`, start_parameter: 'inline' } });
    expect((await h.send(OWNER, '/start')).view).not.toMatch(/^mother_/);

    await motherPost('cfg', { v: 3, mode: 'closed' }, 'music');
    expect((await h.send(ALICE, '/start')).view).toBe('mother_closed'); // a post for another bot changes nothing

    await motherPost('cfg', { v: 4, mode: 'closed' }); // no words of the team's own: ours, in each language
    await h.send(ALICE, '/start');
    expect(h.lastScreen(ALICE.id).text).toBe('🔧 The bot is down for maintenance and updates for a while. Please come back a little later.');
    await h.send(BORIS, '/start');
    expect(h.lastScreen(BORIS.id).text).toMatch(/^🔧 Бот временно недоступен/);

    from = h.tg.state.hub.length;
    await motherPost('cfg', { v: 5, mode: 'off' });
    expect(hubDocs(from).map((d) => [d.k, d.d.v])).toEqual([['ack', 5]]);
    expect((await h.send(ALICE, '/start')).view).not.toMatch(/^mother_/);
  });

  it('a ban stops that user (never the owner) until it is lifted; slow mode holds private messages back', async () => {
    await h.onboard(ALICE, 'en');
    await h.onboard(OWNER, 'en');
    await motherPost('ban', { u: [ALICE.id, OWNER.id], until: 0 });
    expect((await h.send(ALICE, '/start')).view).toBe('mother_ban');
    expect(h.lastScreen(ALICE.id).text).toBe('⛔ Your access to this bot is restricted.');
    expect((await h.send(OWNER, '/start')).view).not.toMatch(/^mother_/);
    await motherPost('unban', { u: [ALICE.id, OWNER.id] });
    expect((await h.send(ALICE, '/start')).view).not.toMatch(/^mother_/);

    await motherPost('cfg', { v: 6, mode: 'slow', slow: 30 });
    h.advance(31);
    expect((await h.send(ALICE, '/start')).view).not.toMatch(/^mother_/);
    expect((await h.send(ALICE, '/start')).view).toBe('mother_slow');
    expect(h.lastScreen(ALICE.id).text).toBe('⏳ The bot is busy right now. Please try again in 30 seconds.');
    await inline(ALICE, PHOTOS); // inline queries are never slowed down (one comes with every keystroke)
    expect(lastInline().button.text).not.toMatch(/^⏳/); // the bot's own answer for this link, not the mother's
  });

  it('in groups its ban and closed mode skip a link silently; slow mode never holds a link back', async () => {
    await withGroup();
    await motherPost('ban', { u: [ALICE.id], until: 0 });
    h.resetCalls();
    expect((await h.sendGroup(ALICE, G, PHOTOS)).ignored).toBe('mother_ban');
    const sentToGroup = () => h.tg.calls().filter((c) => Number(c.params.chat_id) === G.id && /^(send|copy)/.test(c.method));
    expect(sentToGroup()).toEqual([]); // nothing in the group
    await motherPost('unban', { u: [ALICE.id] });

    await motherPost('cfg', { v: 7, mode: 'slow', slow: 30 });
    const served = await h.sendGroup(ALICE, G, PHOTOS);
    expect(served.ignored).toBeUndefined();
    expect(sentToGroup().length).toBeGreaterThan(0); // the media went to the group

    await motherPost('cfg', { v: 8, mode: 'closed' });
    h.advance(120);
    expect((await h.sendGroup(BORIS, G, PHOTOS)).ignored).toBe('mother_closed');
  });

  it('posts from other channels, other bots or without the prefix change nothing', async () => {
    const before = h.rows('SELECT key, value FROM mother_hub ORDER BY key');
    const post = (chat, text) => channelPost({ message_id: postId++, chat, date: 1, text }, { update: { update_id: ++updateId } });
    expect(await post({ id: -1001234567890, type: 'channel' }, '#wg1 {"b":"mother","k":"cfg","to":"media","d":{"mode":"closed"}}')).toMatchObject({ ignored: 'not_hub' });
    expect(await post({ id: HUB_CHAT, type: 'channel' }, 'hello everyone')).toMatchObject({ view: 'hub' });
    expect(await post({ id: HUB_CHAT, type: 'channel' }, '#wg1 {"b":"music","k":"cfg","to":"media","d":{"mode":"closed"}}')).toMatchObject({ view: 'hub' });
    expect(h.rows('SELECT key, value FROM mother_hub ORDER BY key')).toEqual(before);
    expect(h.tg.state.hub).toEqual([]);
  });

  it('reports handler errors and users who blocked the bot in the next batch', async () => {
    await h.onboard(ALICE, 'en');
    rawDatabase().prepare('ALTER TABLE users RENAME TO users_hidden').run();
    expect((await h.send(ALICE, '/start')).ok).toBe(false);
    rawDatabase().prepare('ALTER TABLE users_hidden RENAME TO users').run();

    await h.onboard(SARA, 'fa');
    h.tg.unreachable(SARA.id);
    await h.send(SARA, '/start');

    h.advance(121);
    const from = h.tg.state.hub.length;
    await h.send(ALICE, '/start');
    const docs = hubDocs(from);
    const err = docs.find((d) => d.k === 'err');
    expect(err.d.e.some(([sig, text, n]) => /^handlers\/message: /.test(sig) && /no such table: users/.test(text) && n === 1)).toBe(true);
    expect(docs.find((d) => d.k === 'blk').d.u).toContain(SARA.id);
  });
});
