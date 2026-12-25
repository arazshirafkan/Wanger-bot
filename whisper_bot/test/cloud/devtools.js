// Test-only endpoint for test/cloud/run-tests.mjs. The script copies it to
// tgcloud/endpoints/zz_devtools.js for the duration of the run (`npx tgcloud run` executes local
// files without deploying them) and deletes it afterwards, so it is never pushed.
// It reads and writes only test users (ids 990000001-990000999), the bot account used for the 403
// test (the @telegram channel's id: the bot isn't a member there, so copyMessage gets a real 403),
// fake channels (zz_fake_*), broadcasts the run created, and — to restore
// the starting state — a channel row, the join setting and the owner's anonymous-section settings the
// script saved before the test (plus the owner's inbox counters for messages the test users sent them,
// and the confession-channel settings, pointed at the @telegram channel for one scenario).
import { api, db } from 'sdk';
import { sql } from 'sdk/db';
import { LANGS } from '../lib/config.js';
import { createCtx } from '../lib/tg.js';
import { localDay } from '../lib/util.js';
import { wakeSoon } from '../lib/wake.js';

const OWNER_ID = 5557901897;
const TARGET_403 = -1001005640892; // @telegram
const TABLES = ['users', 'kv', 'channels', 'drafts', 'whispers', 'whisper_rcpts', 'snoops', 'blocks', 'user_state', 'broadcasts',
  'anon_msgs', 'anon_blocks', 'anon_words', 'ratings', 'reports', 'strikes', 'link_visits', 'admins', 'confessions', 'cf_comments',
  'rc_queue', 'rc_blocks', 'qboxes', 'qbox_questions', 'intros', 'gboxes', 'gbox_msgs', 'gbox_bans', 'payments', 'daily_stats'];
const CF_KEYS = ['cf_on', 'cf_chat', 'cf_chat_title', 'cf_username', 'cf_lang', 'cf_group', 'cf_group_title', 'cf_langs'];
// The owner's own anonymous-section fields: saved before the run, restored after it.
const OWNER_FIELDS = ['anon_code', 'anon_on', 'a_filter', 'a_links', 'a_text', 'a_silent', 'q_mode', 'q_text'];
const TEST_IDS = [990000001, 990000002, 990000003, 990000004, 990000005, 990000009];
const isTestUser = (id) => Number.isInteger(id) && ((id >= 990000001 && id <= 990000999) || id === TARGET_403);

function testUser(id) {
  const n = Number(id);
  if (!isTestUser(n)) throw new Error(`not a test user: ${id}`);
  return n;
}

function list(values) {
  let acc = null;
  for (const v of values) acc = acc ? sql`${acc}, ${v}` : sql`${v}`;
  return acc;
}

async function bump(key, delta) {
  await db.run(sql`
    INSERT INTO kv (key, value) VALUES (${key}, '0')
    ON CONFLICT(key) DO UPDATE SET value = CAST(max(0, CAST(value AS INTEGER) + ${delta}) AS TEXT)`);
}

async function testWhisperIds(users) {
  const rows = await db.all(sql`SELECT id FROM whispers WHERE sender_id IN (${list(users)}) LIMIT 500`);
  return rows.map((r) => r.id);
}

export default async function (input) {
  const now = Math.floor(Date.now() / 1000);
  switch (input.op) {
    case 'wake_now': {
      // The bot wakes itself once (lib/wake.js): a silent poll in the wake chat, stopped and deleted.
      // Telegram then runs the deployed handlers/poll.js, which records wake_last.
      await db.run(sql`UPDATE kv SET value = '' WHERE key = 'wake_poll'`); // a stale one from an earlier run
      const ctx = createCtx({});
      const woke = await wakeSoon(ctx, 'cloud test');
      const pending = await db.get(sql`SELECT value FROM kv WHERE key = 'wake_poll'`);
      return { woke, pending: pending ? pending.value : null, calls: ctx.trace.map((t) => [t.m, t.ok === false ? t.err : 'ok']) };
    }
    case 'wake_last':
      return Number(((await db.get(sql`SELECT value FROM kv WHERE key = 'wake_last'`)) || {}).value || 0);
    case 'me': {
      const me = await api.getMe();
      return { id: me.id, username: me.username, inline: !!me.supports_inline_queries, groups: !!me.can_join_groups };
    }
    case 'bot_texts': {
      // What the bot set (lib/menu.js ensureBotTexts), read back from Telegram: `input.langs` ('' = the
      // default), all of them by default; each language's three reads at once, so a few languages fit
      // in one run (the platform stops a run after about 3 seconds).
      const langs = Array.isArray(input.langs) ? input.langs.filter((l) => l === '' || LANGS.includes(l)) : ['', ...LANGS];
      const read = async (fn) => {
        try {
          return await fn();
        } catch (err) {
          return { error: String((err && (err.description || err.message)) || err) }; // e.g. a 429: that language is reported unread
        }
      };
      return Promise.all(langs.map(async (lang) => {
        const p = lang ? { language_code: lang } : {};
        const [c, d, s] = await Promise.all([
          read(() => api.getMyCommands(p)), read(() => api.getMyDescription(p)), read(() => api.getMyShortDescription(p))]);
        const error = [c, d, s].map((x) => x && x.error).filter(Boolean).join('; ');
        return {
          lang: lang || 'default', commands: Array.isArray(c) ? c.map((x) => x.command) : [], description: d && d.description,
          short: s && s.short_description, ...(error ? { error } : {}),
        };
      }));
    }
    case 'tables': {
      const out = {};
      for (const t of TABLES) {
        try {
          await db.get(sql.raw(`SELECT 1 AS x FROM ${t} LIMIT 1`));
          out[t] = 'ok';
        } catch (err) {
          out[t] = `missing: ${err.message}`;
        }
      }
      return out;
    }
    case 'snapshot':
      return {
        channels: await db.all(sql`SELECT * FROM channels ORDER BY id LIMIT 20`),
        kv: await db.all(sql`SELECT key, value FROM kv WHERE key IN ('join', 'chv', 'seeded', 'bc', 'bot_username', 'n_users', 'n_active', 'n_whispers', 'day')`),
        maxBroadcast: (await db.get(sql`SELECT max(id) AS m FROM broadcasts`) || {}).m || 0,
      };
    case 'real_reachable': {
      // Real users a test broadcast would reach (besides the owner): the runner skips the broadcast if any.
      const rows = await db.all(sql`
        SELECT user_id FROM users WHERE started = 1 AND active = 1 AND banned = 0 AND user_id > 0
          AND (user_id < 990000001 OR user_id > 990000999) AND user_id != ${OWNER_ID}
        ORDER BY user_id LIMIT 5`);
      return rows.map((r) => r.user_id);
    }
    case 'join_cache': {
      const chv = Number(((await db.get(sql`SELECT value FROM kv WHERE key = 'chv'`)) || {}).value || 0);
      for (const id of input.users.map(testUser)) {
        await db.run(sql`UPDATE users SET join_ok = 1, join_until = ${now + 3600}, join_ver = ${chv} WHERE user_id = ${id}`);
      }
      return chv;
    }
    case 'drop_join_cache':
      for (const id of input.users.map(testUser)) await db.run(sql`UPDATE users SET join_until = 0 WHERE user_id = ${id}`);
      return true;
    case 'user':
      return db.get(sql`SELECT * FROM users WHERE user_id = ${testUser(input.user)}`);
    case 'draft_count':
      return (await db.get(sql`SELECT count(*) AS n FROM drafts WHERE sender_id = ${testUser(input.user)}`)).n;
    case 'whisper_count':
      return (await db.get(sql`SELECT count(*) AS n FROM whispers WHERE sender_id = ${testUser(input.user)}`)).n;
    case 'whisper': {
      const w = await db.get(sql`SELECT * FROM whispers WHERE id = ${input.id}`);
      if (!w || !isTestUser(Number(w.sender_id))) return null;
      return {
        ...w,
        rcpts: await db.all(sql`SELECT slot, rid, runame, label, seen_at, opens FROM whisper_rcpts WHERE whisper_id = ${input.id} ORDER BY slot`),
        snoopers: await db.all(sql`SELECT user_id, username FROM snoops WHERE whisper_id = ${input.id} ORDER BY at LIMIT 50`),
      };
    }
    case 'age_whisper': {
      const w = await db.get(sql`SELECT sender_id FROM whispers WHERE id = ${input.id}`);
      testUser(w && w.sender_id);
      // Well in the past: the machine that runs this endpoint and the one that runs the next handler
      // call can disagree about the time by about a minute.
      await db.run(sql`UPDATE whispers SET expires_at = ${now - 600} WHERE id = ${input.id}`);
      return true;
    }
    case 'age_drafts': {
      for (const id of input.users.map(testUser)) {
        await db.run(sql`UPDATE drafts SET updated_at = ${now - 25 * 3600} WHERE sender_id = ${id}`);
      }
      await db.run(sql`UPDATE kv SET value = '0' WHERE key = 'gc_at'`);
      return now; // the server's clock: a cleanup after this moment moved gc_at past it
    }
    case 'gc_at': {
      const r = await db.get(sql`SELECT value FROM kv WHERE key = 'gc_at'`);
      return r ? Number(r.value) : 0;
    }
    case 'seed_403_target': {
      // A queue entry whose copyMessage Telegram answers with a real 403. Counted like a real user, so
      // markInactive's decrement and the cleanup at the end leave the counters exact.
      await db.run(sql`DELETE FROM users WHERE user_id = ${TARGET_403}`);
      await db.run(sql`
        INSERT INTO users (user_id, username, first_name, first_seen, last_seen, active, started)
        VALUES (${TARGET_403}, NULL, 'zz 403 target', ${now}, ${now}, 1, 1)`);
      await bump('n_users', 1);
      await bump('n_active', 1);
      return true;
    }
    case 'bc_start_below': {
      // Lets the draft broadcast's queue start below the (negative) 403 target, so it is sent first.
      const r = await db.run(sql`
        UPDATE broadcasts SET last_user = ${TARGET_403 - 1}
        WHERE id = ${Number(input.id)} AND status = 'draft' AND from_chat = ${OWNER_ID} AND id > ${Number(input.after)}`);
      return r.rowsAffected;
    }
    case 'state': {
      const id = Number(input.user);
      if (!isTestUser(id) && id !== OWNER_ID) throw new Error('not allowed');
      return db.get(sql`SELECT state, data FROM user_state WHERE user_id = ${id}`);
    }
    case 'owner_anon': // the owner's anonymous-section settings, saved before the run and restored after it
      return db.get(sql.raw(`SELECT ${OWNER_FIELDS.join(', ')} FROM users WHERE user_id = ${OWNER_ID}`));
    case 'owner_anon_on': // the owner's link must accept messages for the delivery test
      await db.run(sql`UPDATE users SET anon_on = 1, a_text = 0 WHERE user_id = ${OWNER_ID}`);
      return true;
    case 'restore_owner_anon': {
      const o = input.value;
      if (!o) return false;
      await db.run(sql`
        UPDATE users SET anon_code = ${o.anon_code ?? null}, anon_on = ${o.anon_on ?? 1}, a_filter = ${o.a_filter ?? 1},
          a_links = ${o.a_links ?? 0}, a_text = ${o.a_text ?? 0}, a_silent = ${o.a_silent ?? 0},
          q_mode = ${o.q_mode ?? 0}, q_text = ${o.q_text ?? null}
        WHERE user_id = ${OWNER_ID}`);
      return true;
    }
    case 'unflood': // lets the next anonymous message through the 3-second gap (each `tgcloud run` takes ~1-2 s)
      for (const id of input.users.map(testUser)) await db.run(sql`UPDATE users SET last_anon_at = 0 WHERE user_id = ${id}`);
      return true;
    case 'anon_msgs_to': {
      const id = testUser(input.user);
      return db.all(sql`
        SELECT id, from_id, anon, kind, cat, q, cf, reaction, folder, unread, to_msg FROM anon_msgs
        WHERE to_id = ${id} ORDER BY created_at DESC LIMIT 20`);
    }
    case 'admin_row':
      return db.get(sql`SELECT user_id, perms FROM admins WHERE user_id = ${testUser(input.user)}`);
    case 'rc_of': { // a test user's random-chat state: partner and place in the queue
      const out = [];
      for (const id of input.users.map(testUser)) {
        const u = await db.get(sql`SELECT rc_partner, rc_karma, rc_tags, rc_strict, rc_prev FROM users WHERE user_id = ${id}`);
        const q = await db.get(sql`SELECT lang FROM rc_queue WHERE user_id = ${id}`);
        out.push({
          user_id: id, rc_partner: u ? Number(u.rc_partner) : null, queued: q ? 1 : 0,
          rc_karma: u ? Number(u.rc_karma) : null, rc_tags: u ? u.rc_tags : null, rc_strict: u ? Number(u.rc_strict) : null, rc_prev: u ? Number(u.rc_prev) : null,
        });
      }
      return out;
    }
    case 'rc_prev_set': // as if `user` had just chatted with `partner` (to rate them)
      await db.run(sql`UPDATE users SET rc_prev = ${testUser(input.partner)}, rc_prev_at = ${now} WHERE user_id = ${testUser(input.user)}`);
      return true;
    case 'intros_of':
      return db.all(sql`SELECT id, msg_id, asker_id, sender_id, status FROM intros WHERE asker_id = ${testUser(input.user)} ORDER BY id DESC LIMIT 10`);
    case 'rc_waiting_real': // real people waiting for a random chat: the scenario would match them, so it's skipped
      return (await db.all(sql`
        SELECT lang FROM rc_queue WHERE (user_id < 990000001 OR user_id > 990000999) AND since > ${now - 600} LIMIT 5`)).map((r) => r.lang);
    case 'cf_kv':
      return db.all(sql`SELECT key, value FROM kv WHERE key IN (${list(CF_KEYS)})`);
    case 'cf_setup': // the @telegram channel: the bot can't post there, so an approval is refused for real
      for (const [key, value] of [['cf_on', '1'], ['cf_chat', String(TARGET_403)], ['cf_chat_title', 'zz cloud test'], ['cf_username', ''], ['cf_lang', 'fa']]) {
        await db.run(sql`INSERT INTO kv (key, value) VALUES (${key}, ${value}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
      }
      // no language's own channel during the test (restored with the rest): every post goes to @telegram
      await db.run(sql`DELETE FROM kv WHERE key = 'cf_langs'`);
      return true;
    case 'restore_cf_kv': {
      const saved = new Map((input.kv || []).map((r) => [r.key, r.value]));
      for (const key of CF_KEYS) {
        if (saved.has(key)) await db.run(sql`INSERT INTO kv (key, value) VALUES (${key}, ${saved.get(key)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
        else await db.run(sql`DELETE FROM kv WHERE key = ${key}`);
      }
      return true;
    }
    case 'cf_post_seed': { // an approved wall post of a test user, as if it were post `msg` of the channel
      const r = await db.run(sql`
        INSERT INTO confessions (author_id, body, allow_comments, allow_dm, flags, status, lang, channel_id, channel_msg, decided_at, created_at)
        VALUES (${testUser(input.user)}, 'zz cloud wall post', ${input.comments ? 1 : 0}, 0, NULL, 'approved', 'fa', ${TARGET_403},
          ${Number(input.msg)}, ${Math.floor(Date.now() / 1000)}, ${Math.floor(Date.now() / 1000)})
        RETURNING id`);
      await bump('n_confessions', 1);
      return { id: Number(r.rows[0].id) };
    }
    case 'cmd_reset': { // the next update sets this chat's command menu again (the owner's, or a test user's)
      const id = Number(input.user) === OWNER_ID ? OWNER_ID : testUser(input.user);
      await db.run(sql`UPDATE users SET cmd_set = '' WHERE user_id = ${id}`);
      return db.get(sql`SELECT lang, started, active FROM users WHERE user_id = ${id}`);
    }
    case 'confessions_by':
      return db.all(sql`
        SELECT id, status, allow_comments, allow_dm, flags, channel_msg, topic, reactions, g_comments FROM confessions WHERE author_id = ${testUser(input.user)}
        ORDER BY id DESC LIMIT 10`);
    case 'store_kv': // the store's settings, saved by the store scenario and put back after it
      return db.all(sql`SELECT key, value FROM kv WHERE key IN ('store_on', 'store_p_themes', 'store_p_badge', 'store_p_noads')`);
    case 'restore_store_kv': {
      const saved = new Map((input.kv || []).map((r) => [r.key, r.value]));
      for (const key of ['store_on', 'store_p_themes', 'store_p_badge', 'store_p_noads']) {
        if (saved.has(key)) await db.run(sql`INSERT INTO kv (key, value) VALUES (${key}, ${saved.get(key)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
        else await db.run(sql`DELETE FROM kv WHERE key = ${key}`);
      }
      return true;
    }
    case 'payments_of':
      return db.all(sql`SELECT id, product, stars, status, charge_id FROM payments WHERE user_id = ${testUser(input.user)} ORDER BY id DESC LIMIT 10`);
    case 'user_extras':
      return db.get(sql`SELECT themes_paid, badge, noads_until FROM users WHERE user_id = ${testUser(input.user)}`);
    case 'gbox_seed': { // a test user's group box for a group that doesn't exist: posting there fails for real
      const code = `zz${String(Date.now()).slice(-6)}`;
      await db.run(sql`
        INSERT INTO gboxes (chat_id, title, code, owner_id, approve, open, lang, created_at)
        VALUES (${-1009999000777}, 'zz cloud group', ${code}, ${testUser(input.user)}, 1, 1, 'fa', ${now})`);
      return db.get(sql`SELECT id, code FROM gboxes WHERE code = ${code}`);
    }
    case 'gbox_msg_seed': {
      const r = await db.run(sql`
        INSERT INTO gbox_msgs (box_id, author_id, body, status, created_at) VALUES (${Number(input.box)}, ${testUser(input.user)}, 'zz cloud group message', 'pending', ${now})
        RETURNING id`);
      return { id: Number(r.rows[0].id) };
    }
    case 'gbox_of':
      return {
        box: await db.get(sql`SELECT id, open, approve, n_posts FROM gboxes WHERE id = ${Number(input.box)}`),
        msgs: await db.all(sql`SELECT id, status, num FROM gbox_msgs WHERE box_id = ${Number(input.box)} ORDER BY id LIMIT 10`),
      };
    case 'qbox_seed': { // a test user's question box for the @telegram channel: posting there fails for real (403)
      const owner = testUser(input.owner);
      await db.run(sql`DELETE FROM qboxes WHERE chat_id = ${TARGET_403} AND owner_id BETWEEN 990000001 AND 990000999`);
      const r = await db.run(sql`
        INSERT INTO qboxes (owner_id, chat_id, title, username, code, open, lang, created_at)
        VALUES (${owner}, ${TARGET_403}, 'zz cloud box', NULL, 'zzCloudBx1', 1, 'fa', ${now})
        ON CONFLICT(chat_id) DO NOTHING RETURNING id`);
      return r.rows && r.rows[0] ? Number(r.rows[0].id) : null;
    }
    case 'qbox_flood': { // a test user who asked their 30 questions of the day already (the daily limit, whatever the timing)
      const user = testUser(input.user);
      const box = await db.get(sql`SELECT id, owner_id FROM qboxes WHERE id = ${Number(input.box)}`);
      testUser(box && box.owner_id);
      for (let i = 0; i < 30; i += 1) {
        await db.run(sql`
          INSERT INTO qbox_questions (box_id, from_id, body, status, created_at) VALUES (${box.id}, ${user}, 'zz flood', 'deleted', ${now - 100 - i})`);
      }
      await bump('n_qbq', 30); // the cleanup takes them off again
      return true;
    }
    case 'qbox_questions': {
      const box = await db.get(sql`SELECT id, owner_id FROM qboxes WHERE id = ${Number(input.box)}`);
      if (!box) return [];
      testUser(box.owner_id);
      return db.all(sql`SELECT id, status, answer FROM qbox_questions WHERE box_id = ${box.id} ORDER BY id LIMIT 20`);
    }
    case 'visits': // who opened a test user's link today
      return (await db.all(sql`
        SELECT visitor_id FROM link_visits WHERE owner_id = ${testUser(input.owner)} AND day = ${Number(localDay())} LIMIT 50`)).map((r) => Number(r.visitor_id));
    case 'ratings_of':
      return db.get(sql`SELECT rating_sum, rating_count FROM users WHERE user_id = ${testUser(input.user)}`);
    case 'reports_by': {
      const id = testUser(input.user);
      return db.all(sql`SELECT id, msg_id, status FROM reports WHERE reporter_id = ${id} ORDER BY id LIMIT 20`);
    }
    case 'kv_get':
      return db.all(sql`SELECT key, value FROM kv WHERE key IN (${list(input.keys)})`);
    case 'restore_n_anon': {
      // The run's anonymous messages counted in n_anon: put it back to the starting value plus the real
      // messages sent since then (by anyone but the test users).
      const real = await db.get(sql`
        SELECT count(*) AS n FROM anon_msgs WHERE folder IN (0, 1, 2) AND created_at >= ${Number(input.since)}
          AND from_id NOT IN (${list(TEST_IDS)}) LIMIT 1`);
      const value = Number(input.value || 0) + Number(real.n || 0);
      await db.run(sql`INSERT INTO kv (key, value) VALUES ('n_anon', ${String(value)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
      return value;
    }
    case 'anon_blocks_of_owner':
      return (await db.get(sql`SELECT count(*) AS n FROM anon_blocks WHERE owner_id = ${OWNER_ID} AND blocked_id IN (${list(TEST_IDS)})`)).n;
    case 'clear_owner_state':
      await db.run(sql`DELETE FROM user_state WHERE user_id = ${OWNER_ID}`);
      return true;
    case 'channels':
      return db.all(sql`SELECT id, uname, username, chat_id FROM channels ORDER BY id LIMIT 20`);
    case 'fill_channels': {
      // Fake channels up to the limit, already "warned" so the owner gets no warnings about them.
      const { n } = await db.get(sql`SELECT count(*) AS n FROM channels`);
      const added = [];
      for (let i = Number(n) + 1; i <= input.to; i += 1) {
        const name = `zz_fake_${i}`;
        await db.run(sql`INSERT INTO channels (uname, username, warned_at, created_at) VALUES (${name}, ${name}, ${now}, ${now}) ON CONFLICT(uname) DO NOTHING`);
        added.push(name);
      }
      return added;
    }
    case 'drop_fake_channels':
      return (await db.run(sql`DELETE FROM channels WHERE uname LIKE 'zz_fake_%'`)).rowsAffected;
    case 'restore_channel': {
      const c = input.channel;
      const r = await db.run(sql`
        INSERT INTO channels (uname, username, chat_id, title, warned_at, created_at, joins, langs)
        VALUES (${c.uname}, ${c.username}, ${c.chat_id ?? null}, ${c.title ?? null}, ${c.warned_at ?? 0}, ${c.created_at ?? now},
          ${c.joins ?? 0}, ${c.langs ?? ''})
        ON CONFLICT(uname) DO NOTHING`);
      return r.rowsAffected;
    }
    case 'restore_kv':
      for (const { key, value } of input.kv) {
        if (!['join', 'chv'].includes(key)) continue;
        await db.run(sql`INSERT INTO kv (key, value) VALUES (${key}, ${value}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
      }
      return true;
    case 'bump_chv':
      await bump('chv', 1);
      return true;
    case 'drop_broadcasts': {
      // Only broadcasts this run created (ids above the starting maximum), never a running real one.
      const rows = await db.all(sql`SELECT id, status FROM broadcasts WHERE id > ${Number(input.after)} AND from_chat = ${OWNER_ID} LIMIT 20`);
      for (const b of rows) {
        await db.run(sql`DELETE FROM broadcasts WHERE id = ${b.id}`);
        await db.run(sql`UPDATE kv SET value = NULL WHERE key = 'bc' AND value = ${String(b.id)}`);
      }
      return rows.length;
    }
    case 'cleanup': {
      const users = input.users.map(testUser);
      // What test users added to today's dashboard counts (lib/dstats.js) and the Stars total comes off again.
      {
        const off = 210 * 60;
        const dayStart = Math.floor((now + off) / 86400) * 86400 - off;
        const day = localDay(now);
        const one = async (q) => Number(((await db.get(q)) || {}).n || 0);
        const minus = {
          n_users: await one(sql`SELECT count(*) AS n FROM users WHERE user_id IN (${list(users)}) AND first_seen >= ${dayStart}`),
          n_dau: await one(sql`SELECT count(*) AS n FROM users WHERE user_id IN (${list(users)}) AND last_seen >= ${dayStart}`),
          n_anon: await one(sql`SELECT count(*) AS n FROM anon_msgs WHERE from_id IN (${list(users)}) AND created_at >= ${dayStart}`),
          n_whispers: await one(sql`SELECT count(*) AS n FROM whispers WHERE sender_id IN (${list(users)}) AND created_at >= ${dayStart}`),
          n_confessions: await one(sql`SELECT count(*) AS n FROM confessions WHERE author_id IN (${list(users)}) AND created_at >= ${dayStart}`),
          n_qbq: await one(sql`SELECT count(*) AS n FROM qbox_questions WHERE from_id IN (${list(users)}) AND created_at >= ${dayStart}`),
          n_stars: await one(sql`SELECT coalesce(sum(stars), 0) AS n FROM payments WHERE user_id IN (${list(users)}) AND created_at >= ${dayStart}`),
        };
        for (const [key, n] of Object.entries(minus)) {
          if (n > 0) await db.run(sql`UPDATE daily_stats SET n = max(0, n - ${n}) WHERE day = ${day} AND key = ${key}`);
        }
        const paid = await one(sql`SELECT coalesce(sum(stars), 0) AS n FROM payments WHERE user_id IN (${list(users)}) AND status = 'paid'`);
        if (paid > 0) await bump('n_stars', -paid);
        await db.run(sql`DELETE FROM payments WHERE user_id IN (${list(users)})`);
      }
      const wids = await testWhisperIds(users);
      for (const id of wids) {
        await db.run(sql`DELETE FROM whisper_rcpts WHERE whisper_id = ${id}`);
        await db.run(sql`DELETE FROM snoops WHERE whisper_id = ${id}`);
        await db.run(sql`DELETE FROM whispers WHERE id = ${id}`);
      }
      // Anonymous messages from test users to a real user (the owner): take them off that user's counters.
      const toReal = await db.all(sql`
        SELECT to_id, count(*) AS n, sum(unread) AS u, sum(anon) AS a FROM anon_msgs
        WHERE from_id IN (${list(users)}) AND to_id NOT IN (${list(users)}) GROUP BY to_id LIMIT 20`);
      for (const r of toReal) {
        await db.run(sql`
          UPDATE users SET inbox_size = max(0, inbox_size - ${Number(r.n)}), anon_unread = max(0, anon_unread - ${Number(r.u || 0)}),
            anon_count = max(0, anon_count - ${Number(r.a || 0)})
          WHERE user_id = ${r.to_id}`);
      }
      await db.run(sql`DELETE FROM anon_msgs WHERE from_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM anon_msgs WHERE to_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM anon_blocks WHERE owner_id IN (${list(users)}) OR blocked_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM anon_words WHERE user_id IN (${list(users)})`);
      // ratings given by test users to real users: take them off that user's totals
      const given = await db.all(sql`SELECT target_id, stars FROM ratings WHERE rater_id IN (${list(users)}) AND target_id NOT IN (${list(users)}) LIMIT 50`);
      for (const g of given) {
        await db.run(sql`UPDATE users SET rating_sum = max(0, rating_sum - ${Number(g.stars)}), rating_count = max(0, rating_count - 1) WHERE user_id = ${g.target_id}`);
      }
      await db.run(sql`DELETE FROM ratings WHERE rater_id IN (${list(users)}) OR target_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM reports WHERE reporter_id IN (${list(users)}) OR sender_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM strikes WHERE sender_id IN (${list(users)}) OR by_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM intros WHERE asker_id IN (${list(users)}) OR sender_id IN (${list(users)})`);
      // link visits by test users to real people's links: off those people's counters
      const visits = await db.all(sql`
        SELECT owner_id, day, count(*) AS n FROM link_visits WHERE visitor_id IN (${list(users)}) AND owner_id NOT IN (${list(users)})
        GROUP BY owner_id, day LIMIT 50`);
      for (const v of visits) {
        await db.run(sql`
          UPDATE users SET lv_total = max(0, lv_total - ${Number(v.n)}),
            lv_today = CASE WHEN lv_day = ${Number(v.day)} THEN max(0, lv_today - ${Number(v.n)}) ELSE lv_today END
          WHERE user_id = ${v.owner_id}`);
      }
      await db.run(sql`DELETE FROM link_visits WHERE visitor_id IN (${list(users)}) OR owner_id IN (${list(users)})`);
      // admins, the random chat, confessions and comments of test users
      await db.run(sql`DELETE FROM admins WHERE user_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM rc_queue WHERE user_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM rc_blocks WHERE user_id IN (${list(users)}) OR blocked_id IN (${list(users)})`);
      await db.run(sql`UPDATE users SET rc_partner = 0 WHERE rc_partner IN (${list(users)})`);
      const cfs = (await db.all(sql`SELECT id FROM confessions WHERE author_id IN (${list(users)}) LIMIT 200`)).map((r) => r.id);
      for (const id of cfs) {
        const cms = await db.all(sql`SELECT id FROM cf_comments WHERE confession_id = ${id} LIMIT 500`);
        for (const c of cms) await db.run(sql`DELETE FROM kv WHERE key = ${`cfrep:${c.id}`}`);
        await db.run(sql`DELETE FROM cf_comments WHERE confession_id = ${id}`);
        await db.run(sql`DELETE FROM confessions WHERE id = ${id}`);
      }
      if (cfs.length) await bump('n_confessions', -cfs.length);
      await db.run(sql`DELETE FROM cf_comments WHERE author_id IN (${list(users)})`);
      // group boxes owned by test users (with their messages), test users' messages and bans elsewhere
      const gbs = (await db.all(sql`SELECT id FROM gboxes WHERE owner_id IN (${list(users)}) LIMIT 50`)).map((r) => r.id);
      for (const id of gbs) {
        await db.run(sql`DELETE FROM gbox_msgs WHERE box_id = ${id}`);
        await db.run(sql`DELETE FROM gbox_bans WHERE box_id = ${id}`);
        await db.run(sql`DELETE FROM gboxes WHERE id = ${id}`);
      }
      await db.run(sql`DELETE FROM gbox_msgs WHERE author_id IN (${list(users)})`);
      await db.run(sql`DELETE FROM gbox_bans WHERE user_id IN (${list(users)})`);
      // question boxes of test users (with their questions), and test users' questions to real boxes
      const boxes = (await db.all(sql`SELECT id FROM qboxes WHERE owner_id IN (${list(users)}) LIMIT 50`)).map((r) => r.id);
      let questions = 0;
      for (const id of boxes) {
        questions += (await db.run(sql`DELETE FROM qbox_questions WHERE box_id = ${id}`)).rowsAffected;
        await db.run(sql`DELETE FROM qboxes WHERE id = ${id}`);
        await db.run(sql`DELETE FROM kv WHERE key = ${`qbn:${id}`}`);
      }
      const asked = await db.all(sql`
        SELECT box_id, count(*) AS n FROM qbox_questions WHERE from_id IN (${list(users)}) AND status = 'new' GROUP BY box_id LIMIT 50`);
      for (const a of asked) await db.run(sql`UPDATE qboxes SET asked = max(0, asked - ${Number(a.n)}) WHERE id = ${a.box_id}`);
      questions += (await db.run(sql`DELETE FROM qbox_questions WHERE from_id IN (${list(users)})`)).rowsAffected;
      if (questions) await bump('n_qbq', -questions);
      let removed = 0;
      let reachable = 0;
      for (const id of users) {
        await db.run(sql`DELETE FROM drafts WHERE sender_id = ${id}`);
        await db.run(sql`DELETE FROM blocks WHERE user_id = ${id} OR blocked_id = ${id}`);
        await db.run(sql`DELETE FROM user_state WHERE user_id = ${id}`);
        await db.run(sql`DELETE FROM snoops WHERE user_id = ${id}`);
        const u = await db.get(sql`SELECT first_seen, started, active FROM users WHERE user_id = ${id}`);
        if (u) {
          if (Number(u.first_seen) > 0) removed += 1;
          if (Number(u.started) === 1 && Number(u.active) === 1) reachable += 1;
          await db.run(sql`DELETE FROM users WHERE user_id = ${id}`);
        }
      }
      if (removed) await bump('n_users', -removed);
      if (reachable) await bump('n_active', -reachable);
      if (wids.length) {
        await bump('n_whispers', -wids.length);
        // they were all made today: take them off today's counter too ("YYYYMMDD:n")
        await db.run(sql`
          UPDATE kv SET value = substr(value, 1, 9) || max(0, CAST(substr(value, 10) AS INTEGER) - ${wids.length})
          WHERE key = 'day' AND length(value) > 9`);
      }
      return { removedUsers: removed, removedWhispers: wids.length };
    }
    default:
      throw new Error(`unknown op ${input.op}`);
  }
}
