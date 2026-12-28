/*
 * Channel data that isn't a setting: join requests Aegis received (aegis_join_requests), subscribers
 * per day (aegis_channel_stats), a channel's discussion group and direct messages chat.
 * Sections: crisis, invites (the invite links Aegis made, free and paid), feeds (📰 RSS / Atom feeds a channel follows).
 */
import { db } from 'sdk';
import { sql } from 'sdk/db';
import { FEEDS_MAX, INVITE_LINKS_MAX, JR_KEEP_SEC, JR_PAGE } from '../config.js';
import { outFetch } from '../core/dedupe.js';
import { nowSec, parseJson } from '../core/util.js';

export const today = (now = nowSec()) => Math.floor(now / 86400);

/* ---------- join requests ---------- */

export async function addRequest(chatId, user, bio, link, query = null) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').slice(0, 128);
  await db.run(sql`UPDATE aegis_join_requests SET status = 'expired', decided_at = ${nowSec()} WHERE chat_id = ${chatId} AND user_id = ${user.id}
    AND status IN ('pending', 'captcha')`);
  const r = await db.run(sql`INSERT INTO aegis_join_requests (chat_id, user_id, name, username, bio, link, query, at)
    VALUES (${chatId}, ${user.id}, ${name}, ${user.username || null}, ${bio ? String(bio).slice(0, 200) : null}, ${link || null}, ${query}, ${nowSec()})
    RETURNING id`);
  return Number(r.rows[0].id);
}

export const request = (id) => db.get(sql`SELECT * FROM aegis_join_requests WHERE id = ${id}`);

export async function openRequest(chatId, userId) {
  return db.get(sql`SELECT * FROM aegis_join_requests WHERE chat_id = ${chatId} AND user_id = ${userId} AND status IN ('pending', 'captcha')
    ORDER BY id DESC LIMIT 1`);
}

/* Records a decision once (a request already decided stays as it was). Gives true if this call decided it. */
export async function decide(id, status, reason, byId) {
  const r = await db.run(sql`UPDATE aegis_join_requests SET status = ${status}, reason = ${reason}, by_id = ${byId}, decided_at = ${nowSec()}
    WHERE id = ${id} AND status IN ('pending', 'captcha')`);
  return r.rowsAffected > 0;
}

export async function setRequestStatus(id, status) {
  await db.run(sql`UPDATE aegis_join_requests SET status = ${status} WHERE id = ${id} AND status IN ('pending', 'captcha')`);
}

export async function pending(chatId, page = 0) {
  const total = (await db.get(sql`SELECT count(*) AS n FROM aegis_join_requests WHERE chat_id = ${chatId} AND status IN ('pending', 'captcha')`)).n;
  const rows = await db.all(sql`SELECT * FROM aegis_join_requests WHERE chat_id = ${chatId} AND status IN ('pending', 'captcha')
    ORDER BY at DESC LIMIT ${JR_PAGE} OFFSET ${page * JR_PAGE}`);
  return { total: Number(total), rows };
}

export async function pendingIds(chatId, limit = 200) {
  return db.all(sql`SELECT id, user_id FROM aegis_join_requests WHERE chat_id = ${chatId} AND status = 'pending' ORDER BY at LIMIT ${limit}`);
}

export async function requestsSince(chatId, since) {
  return Number((await db.get(sql`SELECT count(*) AS n FROM aegis_join_requests WHERE chat_id = ${chatId} AND at >= ${since}`)).n);
}

/* Today's requests by outcome: { pending, approved, declined } (and the other statuses). */
export async function requestStats(chatId, since) {
  const rows = await db.all(sql`SELECT status, count(*) AS n FROM aegis_join_requests WHERE chat_id = ${chatId} AND at >= ${since} GROUP BY status LIMIT 10`);
  const out = { pending: 0, captcha: 0, approved: 0, declined: 0, expired: 0 };
  for (const r of rows) out[r.status] = Number(r.n);
  return out;
}

/* ---------- subscribers per day ---------- */

export async function bump(chatId, field, now = nowSec()) {
  const d = today(now);
  if (field === 'joins') {
    await db.run(sql`INSERT INTO aegis_channel_stats (chat_id, day, joins) VALUES (${chatId}, ${d}, 1)
      ON CONFLICT(chat_id, day) DO UPDATE SET joins = aegis_channel_stats.joins + 1`);
  } else {
    await db.run(sql`INSERT INTO aegis_channel_stats (chat_id, day, leaves) VALUES (${chatId}, ${d}, 1)
      ON CONFLICT(chat_id, day) DO UPDATE SET leaves = aegis_channel_stats.leaves + 1`);
  }
}

export async function setMembers(chatId, n, now = nowSec()) {
  await db.run(sql`INSERT INTO aegis_channel_stats (chat_id, day, members) VALUES (${chatId}, ${today(now)}, ${n})
    ON CONFLICT(chat_id, day) DO UPDATE SET members = excluded.members`);
}

/* The last `days` days, newest first. */
export async function series(chatId, days = 8, now = nowSec()) {
  return db.all(sql`SELECT * FROM aegis_channel_stats WHERE chat_id = ${chatId} AND day > ${today(now) - days} ORDER BY day DESC LIMIT ${days}`);
}

/* Joins and leaves summed over the last `days` days (today included). */
export async function flow(chatId, days, now = nowSec()) {
  const r = await db.get(sql`SELECT coalesce(sum(joins), 0) AS j, coalesce(sum(leaves), 0) AS l FROM aegis_channel_stats
    WHERE chat_id = ${chatId} AND day > ${today(now) - days}`);
  return { joins: Number(r.j), leaves: Number(r.l) };
}

/* The member count recorded on or before `days` days ago (0 = unknown). */
export async function membersAgo(chatId, days, now = nowSec()) {
  const r = await db.get(sql`SELECT members FROM aegis_channel_stats WHERE chat_id = ${chatId} AND day <= ${today(now) - days} AND members > 0
    ORDER BY day DESC LIMIT 1`);
  return r ? Number(r.members) : 0;
}

/* ---------- linked chats ---------- */

export async function setLinked(chatId, linkedId) {
  await db.run(sql`UPDATE aegis_chats SET linked_id = ${linkedId || 0} WHERE chat_id = ${chatId}`);
}

export async function rememberDm(dmChatId, channelId) {
  await db.run(sql`INSERT INTO aegis_dm_chats (dm_chat_id, channel_id, at) VALUES (${dmChatId}, ${channelId}, ${nowSec()})
    ON CONFLICT(dm_chat_id) DO UPDATE SET channel_id = excluded.channel_id`);
  await db.run(sql`UPDATE aegis_chats SET dm_chat = ${dmChatId} WHERE chat_id = ${channelId}`);
}

export async function channelOfDm(dmChatId) {
  const r = await db.get(sql`SELECT channel_id FROM aegis_dm_chats WHERE dm_chat_id = ${dmChatId}`);
  return r ? Number(r.channel_id) : 0;
}

/* ---------- the admins' vote on direct messages (setting dm_vote) ---------- */

export const DM_VOTE_SEC = 24 * 3600;
export const dmVotes = {
  /* a vote on one message; 0 when that message already has one */
  async open(channelId, dmChatId, messageId, fromId, now = nowSec()) {
    const r = await db.run(sql`INSERT INTO aegis_dm_votes (channel_id, dm_chat_id, message_id, from_id, at, ends_at)
      VALUES (${channelId}, ${dmChatId}, ${messageId}, ${fromId}, ${now}, ${now + DM_VOTE_SEC}) ON CONFLICT(dm_chat_id, message_id) DO NOTHING RETURNING id`);
    return r.rows && r.rows[0] ? Number(r.rows[0].id) : 0;
  },
  setMsgs: (id, msgs) => db.run(sql`UPDATE aegis_dm_votes SET msgs = ${JSON.stringify(msgs)} WHERE id = ${id}`),
  get: (id) => db.get(sql`SELECT * FROM aegis_dm_votes WHERE id = ${id}`),
  /* the sender's votes still open in this channel (a flood of messages does not flood the admins) */
  openBy: async (channelId, fromId) => Number((await db.get(sql`SELECT count(*) AS n FROM aegis_dm_votes
    WHERE channel_id = ${channelId} AND status = 'open' AND from_id = ${fromId}`)).n),
  openIn: async (channelId) => Number((await db.get(sql`SELECT count(*) AS n FROM aegis_dm_votes WHERE channel_id = ${channelId} AND status = 'open'`)).n),
  /* an admin votes (or changes their vote); gives the new count */
  async cast(id, userId, choice, now = nowSec()) {
    await db.run(sql`INSERT INTO aegis_dm_ballots (vote_id, user_id, choice, at) VALUES (${id}, ${userId}, ${choice}, ${now})
      ON CONFLICT(vote_id, user_id) DO UPDATE SET choice = excluded.choice, at = excluded.at`);
    const rows = await db.all(sql`SELECT choice, count(*) AS n FROM aegis_dm_ballots WHERE vote_id = ${id} GROUP BY choice LIMIT 2`);
    const n = (c) => Number((rows.find((r) => r.choice === c) || { n: 0 }).n);
    const yes = n('y');
    const no = n('n');
    await db.run(sql`UPDATE aegis_dm_votes SET yes = ${yes}, "no" = ${no} WHERE id = ${id} AND status = 'open'`);
    return { yes, no };
  },
  choiceOf: async (id, userId) => ((await db.get(sql`SELECT choice FROM aegis_dm_ballots WHERE vote_id = ${id} AND user_id = ${userId}`)) || {}).choice || '',
  due: (now, limit = 5) => db.all(sql`SELECT * FROM aegis_dm_votes WHERE status = 'open' AND ends_at <= ${now} ORDER BY ends_at LIMIT ${limit}`),
  /* one caller closes a vote: gives false when someone else already did */
  async close(id, status) {
    const r = await db.run(sql`UPDATE aegis_dm_votes SET status = ${status} WHERE id = ${id} AND status = 'open'`);
    return r.rowsAffected > 0;
  },
  setStatus: (id, status) => db.run(sql`UPDATE aegis_dm_votes SET status = ${status} WHERE id = ${id}`),
  /* finished votes and their ballots are kept for 30 days */
  async prune(now) {
    const old = await db.all(sql`SELECT id FROM aegis_dm_votes WHERE status != 'open' AND ends_at < ${now - 30 * 86400} LIMIT 50`);
    for (const r of old) {
      await db.run(sql`DELETE FROM aegis_dm_ballots WHERE vote_id = ${r.id}`);
      await db.run(sql`DELETE FROM aegis_dm_votes WHERE id = ${r.id}`);
    }
  },
};

export async function migrate(oldId, newId) {
  for (const t of ['aegis_join_requests', 'aegis_channel_stats']) await db.run(sql`UPDATE ${sql.raw(t)} SET chat_id = ${newId} WHERE chat_id = ${oldId}`);
  await db.run(sql`UPDATE aegis_chats SET linked_id = ${newId} WHERE linked_id = ${oldId}`);
}

export async function sweep(now) {
  const r = await db.run(sql`DELETE FROM aegis_join_requests WHERE id IN (SELECT id FROM aegis_join_requests WHERE status NOT IN ('pending', 'captcha')
    AND at < ${now - JR_KEEP_SEC} LIMIT 500)`);
  await db.run(sql`DELETE FROM aegis_channel_stats WHERE rowid IN (SELECT rowid FROM aegis_channel_stats WHERE day < ${today(now) - 400} LIMIT 500)`);
  return r.rowsAffected;
}

/* ========== merged from engines/crisis.js ========== */
/*
 * A channel's crisis mode (aegis_crises): one row per crisis, with what was changed and saved so
 * «End crisis» can put it back (settings, demoted admins and their rights, the discussion group's lock).
 */
export const crisis = (() => {
async function active(chatId) {
  return db.get(sql`SELECT * FROM aegis_crises WHERE chat_id = ${chatId} AND ended_at = 0 ORDER BY id DESC LIMIT 1`);
}

async function last(chatId) {
  return db.get(sql`SELECT * FROM aegis_crises WHERE chat_id = ${chatId} ORDER BY id DESC LIMIT 1`);
}

/* Starts one (only if none is active). Gives the id, or 0 when one already runs. */
async function start(chatId, byId, saved) {
  if (await active(chatId)) return 0;
  const r = await db.run(sql`INSERT INTO aegis_crises (chat_id, by_id, saved, started_at) VALUES (${chatId}, ${byId}, ${JSON.stringify(saved)}, ${nowSec()}) RETURNING id`);
  return Number(r.rows[0].id);
}

async function update(id, saved, report) {
  await db.run(sql`UPDATE aegis_crises SET saved = ${JSON.stringify(saved)}, report = ${JSON.stringify(report)} WHERE id = ${id}`);
}

/* Ends it once. Gives the row (with saved parsed) or null. */
async function end(id, byId) {
  const r = await db.run(sql`UPDATE aegis_crises SET ended_at = ${nowSec()}, ended_by = ${byId} WHERE id = ${id} AND ended_at = 0`);
  if (!r.rowsAffected) return null;
  const row = await db.get(sql`SELECT * FROM aegis_crises WHERE id = ${id}`);
  return { ...row, saved: parseJson(row.saved, {}), report: parseJson(row.report, {}) };
}

async function migrate(oldId, newId) {
  await db.run(sql`UPDATE aegis_crises SET chat_id = ${newId} WHERE chat_id = ${oldId}`);
}

return { active, last, start, update, end, migrate };
})();

/* ---------- invite links (was engines/invites.js) ----------
 * Invite links created through Aegis (aegis_invite_links). The Bot API can't list a chat's links, so
 * only these are shown; joins and join requests are counted from the invite_link Telegram reports
 * with each join (chat_member) and request (chat_join_request). price: a paid (subscription) link's
 * Stars per 30 days (0 = a free link).
 */
export const invites = (() => {
  async function add(chatId, link, byId) {
    const r = await db.run(sql`INSERT INTO aegis_invite_links (chat_id, link, name, created_by, created_at, expire_at, member_limit, requests, price)
      VALUES (${chatId}, ${link.invite_link}, ${link.name || null}, ${byId}, ${nowSec()}, ${link.expire_date || 0}, ${link.member_limit || 0},
      ${link.creates_join_request ? 1 : 0}, ${Number(link.subscription_price) || 0})
      ON CONFLICT(link) DO UPDATE SET name = excluded.name, expire_at = excluded.expire_at, member_limit = excluded.member_limit, requests = excluded.requests
      RETURNING id`);
    return Number(r.rows[0].id);
  }

  const get = (id) => db.get(sql`SELECT * FROM aegis_invite_links WHERE id = ${id}`);

  async function list(chatId, { live = true } = {}) {
    if (live) {
      return db.all(sql`SELECT * FROM aegis_invite_links WHERE chat_id = ${chatId} AND revoked = 0 ORDER BY created_at DESC LIMIT ${INVITE_LINKS_MAX}`);
    }
    return db.all(sql`SELECT * FROM aegis_invite_links WHERE chat_id = ${chatId} ORDER BY created_at DESC LIMIT ${INVITE_LINKS_MAX}`);
  }

  async function countLive(chatId) {
    return Number((await db.get(sql`SELECT count(*) AS n FROM aegis_invite_links WHERE chat_id = ${chatId} AND revoked = 0`)).n);
  }

  const isExpired = (row, now = nowSec()) => Number(row.expire_at) > 0 && Number(row.expire_at) <= now;

  async function update(id, link) {
    await db.run(sql`UPDATE aegis_invite_links SET name = ${link.name || null}, expire_at = ${link.expire_date || 0}, member_limit = ${link.member_limit || 0},
      requests = ${link.creates_join_request ? 1 : 0} WHERE id = ${id}`);
  }

  async function markRevoked(id) {
    await db.run(sql`UPDATE aegis_invite_links SET revoked = 1 WHERE id = ${id}`);
  }

  /* A join or a request through one of Aegis's links (Telegram may show other links only in part). */
  async function count(chatId, inviteLink, field) {
    if (!inviteLink || !inviteLink.invite_link) return;
    if (field === 'joins') await db.run(sql`UPDATE aegis_invite_links SET joins = joins + 1 WHERE chat_id = ${chatId} AND link = ${inviteLink.invite_link}`);
    else await db.run(sql`UPDATE aegis_invite_links SET asked = asked + 1 WHERE chat_id = ${chatId} AND link = ${inviteLink.invite_link}`);
  }

  /* How a link reads in lists: its name, else the visible part of the link. */
  const label = (link) => (link && (link.name || link.invite_link)) || '';

  async function migrate(oldId, newId) {
    await db.run(sql`UPDATE aegis_invite_links SET chat_id = ${newId} WHERE chat_id = ${oldId}`);
  }

  return { add, get, list, countLive, isExpired, update, markRevoked, count, label, migrate };
})();

/*
 * ---------- 📰 RSS / Atom feeds (aegis_feeds) ----------
 * read(url): fetches a feed (or a web page that names its feed: <link rel="alternate" type="application/rss+xml">) and gives
 * { url, title, items: [{ id, title, link, text }] } newest first, or { error: url | fetch | big | parse }. Only public http(s)
 * addresses; no cookies or keys are ever sent. content(item): the post Aegis writes, { t, e }: the title in bold (a link to
 * the item) and the start of its text.
 */
export const feeds = (() => {
  const SEEN_MAX = 80;
  const ITEMS_MAX = 30;
  const BYTES_MAX = 2 * 1024 * 1024;
  const UA = 'Mozilla/5.0 (compatible; AegisBot/1.0)';
  const list = (chatId) => db.all(sql`SELECT * FROM aegis_feeds WHERE chat_id = ${chatId} ORDER BY id LIMIT ${FEEDS_MAX}`);
  const get = (id) => db.get(sql`SELECT * FROM aegis_feeds WHERE id = ${id}`);
  const count = async (chatId) => Number((await db.get(sql`SELECT count(*) AS n FROM aegis_feeds WHERE chat_id = ${chatId}`)).n);
  async function add(chatId, url, title, seen, byId, every, now = nowSec()) {
    const r = await db.run(sql`INSERT INTO aegis_feeds (chat_id, url, title, every, seen, next_at, last_at, created_by, created_at)
      VALUES (${chatId}, ${url}, ${title}, ${every}, ${JSON.stringify(seen.slice(0, SEEN_MAX))}, ${now + every}, ${now}, ${byId}, ${now})
      ON CONFLICT(chat_id, url) DO NOTHING RETURNING id`);
    return r.rows && r.rows[0] ? Number(r.rows[0].id) : 0;
  }
  const due = (now, limit) => db.all(sql`SELECT * FROM aegis_feeds WHERE active = 1 AND next_at <= ${now} ORDER BY next_at LIMIT ${limit}`);
  /* takes a due feed for this check (true once): its next check is set first */
  async function claim(f, now) {
    const r = await db.run(sql`UPDATE aegis_feeds SET next_at = ${now + Number(f.every)} WHERE id = ${f.id} AND next_at = ${Number(f.next_at)}`);
    return r.rowsAffected > 0;
  }
  const checked = (id, seen, n, title, now) => db.run(sql`UPDATE aegis_feeds SET seen = ${JSON.stringify(seen.slice(0, SEEN_MAX))}, posted = posted + ${n},
    fails = 0, last_at = ${now}, title = CASE WHEN ${title} = '' THEN title ELSE ${title} END WHERE id = ${id}`);
  async function failed(id, pauseAt) {
    await db.run(sql`UPDATE aegis_feeds SET fails = fails + 1 WHERE id = ${id}`);
    const f = await get(id);
    if (f && Number(f.fails) >= pauseAt) await db.run(sql`UPDATE aegis_feeds SET active = 0 WHERE id = ${id}`);
    return f ? Number(f.fails) : 0;
  }
  const setEvery = (id, every, now = nowSec()) => db.run(sql`UPDATE aegis_feeds SET every = ${every}, next_at = ${now + every} WHERE id = ${id}`);
  const setAsk = (id, v) => db.run(sql`UPDATE aegis_feeds SET ask = ${v ? 1 : 0} WHERE id = ${id}`);
  const setActive = (id, v, now = nowSec()) => db.run(sql`UPDATE aegis_feeds SET active = ${v ? 1 : 0}, fails = 0, next_at = ${now} WHERE id = ${id}`);
  const remove = (id) => db.run(sql`DELETE FROM aegis_feeds WHERE id = ${id}`);
  const seenOf = (f) => (parseJson(f.seen, []) || []).map(String);

  /* a public http(s) address, or '' (no local, private or numeric-internal hosts) */
  function cleanUrl(raw) {
    let u = String(raw || '').trim().replace(/^<|>$/g, '');
    if (!/^https?:\/\//i.test(u)) u = /^[\w-]+(\.[\w-]+)+(\/|$)/.test(u) ? `https://${u}` : '';
    const m = /^(https?):\/\/([^/?#\s:@]+)(:\d{1,5})?([/?#][^\s]*)?$/i.exec(u);
    if (!m || u.length > 400) return '';
    const host = m[2].toLowerCase();
    if (!host.includes('.') || /(^|\.)(localhost|local|internal|lan|home|onion)$/.test(host)) return '';
    if (/^(\d+\.){3}\d+$/.test(host) && /^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host)) return '';
    return `${m[1].toLowerCase()}://${host}${m[3] || ''}${m[4] || ''}`;
  }

  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const unent = (s) => String(s || '').replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp);/gi, (all, e) => {
    const k = e.toLowerCase();
    if (k[0] !== '#') return ENT[k];
    const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return n > 0 && n < 0x110000 && !(n >= 0xD800 && n < 0xE000) ? String.fromCodePoint(n) : '';
  });
  const uncdata = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  /* the text of an element: CDATA and entities undone, HTML inside it reduced to plain text */
  function plain(raw) {
    const s = unent(uncdata(raw)).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, ' ');
    return unent(s).replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').replace(/[ \t]+/g, ' ')
      .replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
  }
  function tag(block, name) {
    const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
    return m ? m[1] : '';
  }
  function atomLink(block) {
    for (const m of block.matchAll(/<link\b([^>]*)>/gi)) {
      const a = m[1];
      const rel = /\brel\s*=\s*["']([^"']+)["']/i.exec(a);
      const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(a);
      if (href && (!rel || rel[1].toLowerCase() === 'alternate')) return unent(href[1]).trim();
    }
    return '';
  }
  /* a short id for an item */
  function hash(s) {
    let h = 0x811C9DC5;
    for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
    return h.toString(36) + s.length.toString(36);
  }
  function parse(xml) {
    const body = String(xml || '');
    const blocks = [...body.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)].slice(0, ITEMS_MAX).map((m) => m[2]);
    const head = body.slice(0, Math.max(0, body.search(/<(item|entry)\b/i)) || 4000);
    const items = [];
    for (const b of blocks) {
      let link = plain(tag(b, 'link'));
      if (!/^https?:\/\//i.test(link)) link = atomLink(b);
      if (!/^https?:\/\//i.test(link)) link = '';
      const title = plain(tag(b, 'title'));
      const text = plain(tag(b, 'description') || tag(b, 'summary') || tag(b, 'content:encoded') || tag(b, 'content'));
      const key = plain(tag(b, 'guid') || tag(b, 'id')) || link || title;
      if (!key || (!title && !link)) continue;
      items.push({ id: hash(key), title, link, text });
    }
    return { title: plain(tag(head, 'title')).slice(0, 80), items };
  }
  /* where a web page says its feed is (absolute, protocol-relative, root-relative or relative to the page) */
  function feedLinkIn(html, base) {
    for (const m of String(html).matchAll(/<link\b([^>]*)>/gi)) {
      const a = m[1];
      if (!/\btype\s*=\s*["']application\/(rss|atom)\+xml["']/i.test(a)) continue;
      const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(a);
      if (!href) continue;
      const h = unent(href[1]).trim();
      if (/^https?:\/\//i.test(h)) return h;
      const origin = /^(https?:\/\/[^/?#]+)/i.exec(base);
      if (!origin) return '';
      if (h.startsWith('//')) return `${base.split(':')[0]}:${h}`;
      if (h.startsWith('/')) return origin[1] + h;
      return base.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + h;
    }
    return '';
  }
  async function fetchText(url) {
    let res;
    try {
      res = await outFetch(url, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8' }, redirect: 'follow' },
        { source: 'feed', slowMs: 8000, breakSec: 300 });
    } catch {
      return { error: 'fetch' };
    }
    if (!res.ok) return { error: 'fetch', status: res.status };
    if (Number(res.headers.get('content-length') || 0) > BYTES_MAX) return { error: 'big' };
    const text = await res.text().catch(() => null);
    if (text === null) return { error: 'fetch' };
    return { text: text.slice(0, BYTES_MAX) };
  }
  async function read(raw) {
    const url = cleanUrl(raw);
    if (!url) return { error: 'url' };
    const got = await fetchText(url);
    if (got.error) return got;
    let parsed = parse(got.text);
    let at = url;
    if (!parsed.items.length) {
      const other = cleanUrl(feedLinkIn(got.text.slice(0, 200000), url));
      if (!other || other === url) return { error: 'parse' };
      const again = await fetchText(other);
      if (again.error) return again;
      parsed = parse(again.text);
      at = other;
      if (!parsed.items.length) return { error: 'parse' };
    }
    return { url: at, title: parsed.title, items: parsed.items };
  }
  /* cut at a word near n characters (code points), with «…» */
  function clip(s, n) {
    const cp = [...String(s || '')];
    if (cp.length <= n) return cp.join('');
    const cut = cp.slice(0, n).join('');
    const sp = cut.lastIndexOf(' ');
    return `${(sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:!?-]+$/, '')}…`;
  }
  function content(item) {
    const title = clip(item.title || item.link, 200);
    let body = clip(item.text, 400);
    if (body && (body === title || title.startsWith(body.replace(/…$/, '')))) body = '';
    const e = [{ type: 'bold', offset: 0, length: title.length }];
    if (item.link) e.push({ type: 'text_link', offset: 0, length: title.length, url: item.link });
    return { t: body ? `${title}\n\n${body}` : title, e };
  }
  return { list, get, count, add, due, claim, checked, failed, setEvery, setAsk, setActive, remove, seenOf, cleanUrl, parse, read, content, SEEN_MAX };
})();
