// /desk, owners only (/admin belongs to the core): reviewing keepsakes, the emergency stop, a look at every
// traveler, the Gemini key, the backup file, and making this copy the main one.
import { kvGet, kvSet } from './core/store.js';
import { describeError } from './core/tg.js';
import { LANG_NAMES } from './core/i18n.js';
import { db, n, sql } from './base.js';
import * as ai from './ai.js';
import * as backup from './backup.js';
import * as items from './items.js';
import { promote, role } from './role.js';

const back = (c) => [c.btn(c.t('btn_back'), 'd:home')];

async function home(c) {
  const r = await role(c);
  const counts = await items.reviewCounts();
  const paused = (await kvGet('tv_paused')) === '1';
  const g = await db.get(sql`SELECT count(*) AS a, COALESCE(sum(lamp IN ('on', 'called')), 0) AS l FROM tv_groups WHERE active = 1`);
  const v = {};
  for (const x of await db.all(sql`SELECT outcome, count(*) AS c FROM tv_visits GROUP BY outcome LIMIT 6`)) v[x.outcome || 'now'] = n(x.c);
  const state = !r.main ? 'role_standby' : !r.ready ? 'role_wait' : paused ? 'role_paused' : 'role_main';
  const text = c.t('desk', {
    role: c.t(state, { bot: r.username ? `@${r.username}` : '—' }), pending: c.num(counts.pending), frozen: c.num(counts.frozen), groups: c.num(n(g.a)), lit: c.num(n(g.l)),
    done: c.num(n(v.done)), shut: c.num(n(v.noshow)), gone: c.num(n(v.gone) + n(v.unsure)), ai: c.t((await ai.isOn()) ? 'on' : 'off'),
  }) + (r.err ? `\n\n⚠️ <code>${c.esc(c.short(r.err, 200))}</code>` : '');
  const kb = [[c.btn(c.t('btn_review'), 'd:next'), c.btn(c.t('btn_where'), 'd:where')]];
  if (r.main) kb.push([c.btn(c.t(paused ? 'btn_resume' : 'btn_pause'), paused ? 'd:go' : 'd:stop')]);
  else kb.push([c.btn(c.t('btn_promote'), 'd:main'), c.btn(c.t('btn_restore'), 'd:restore')]);
  kb.push([c.btn(c.t('btn_backup'), 'd:backup'), c.btn(c.t('btn_ai'), 'd:ai')], [c.menuBtn()]);
  return c.show('desk', text, kb);
}

async function review(c) {
  const it = await items.nextReview();
  if (!it) return c.show('desk_empty', c.t('desk_empty'), [back(c)]);
  const head = it.status === 'frozen' ? c.t('review_reported') : c.t('review_new');
  return c.show('review', `${head}\n${LANG_NAMES[it.lang]} · ${c.t(`btn_${it.kind || 'k0'}`)}\n\n${items.quote(it.lang, it.text)}`, [
    [c.btn(c.t('btn_ok'), `d:ok:${it.id}`), c.btn(c.t('btn_reject'), `d:no:${it.id}`)],
    [c.btn(c.t('btn_block'), `d:ban:${it.id}`)],
    back(c),
  ]);
}

async function where(c) {
  const lit = {};
  for (const r of await db.all(sql`SELECT lang, count(*) AS c FROM tv_groups WHERE active = 1 AND lamp IN ('on', 'called') GROUP BY lang LIMIT 13`)) lit[r.lang] = n(r.c);
  const bag = {};
  for (const r of await db.all(sql`SELECT lang, count(*) AS c FROM tv_items WHERE status = 'bag' GROUP BY lang LIMIT 13`)) bag[r.lang] = n(r.c);
  const icon = { road: '🛤', knock: '🚪', visit: '🏠' };
  const rows = await db.all(sql`SELECT * FROM tv_travelers ORDER BY lang LIMIT 13`);
  const lines = rows.map((r) => `<code>${r.lang}</code> ${icon[r.state]} · 🕯 ${c.num(n(lit[r.lang]))} · 🎒 ${c.num(n(bag[r.lang]))} · 🏠 ${c.num(n(r.opens))}`);
  return c.show('where', lines.join('\n') || '—', [back(c)]);
}

export async function callback(c, [what, id]) {
  if (!c.isOwner) return c.answer(c.t('expired'), true);
  if (what === 'next') return review(c);
  if (what === 'ok' || what === 'no' || what === 'ban') {
    const it = await items.getItem(n(id));
    if (it && ['pending', 'frozen'].includes(it.status)) {
      if (what === 'ok') await items.approve(it.id);
      else await items.erase(c, it);
      if (what === 'ban') await items.block(it.authorId);
    }
    return review(c);
  }
  if (what === 'where') return where(c);
  if (what === 'stop') await kvSet('tv_paused', '1');
  if (what === 'go') await kvSet('tv_paused', '0');
  if (what === 'backup') {
    await backup.sendBackup(c);
    return c.answer(c.t('backup_sent'), true);
  }
  if (what === 'ai') {
    await c.ask('aikey');
    return c.show('ai_ask', c.t('ai_ask'), [[c.btn(c.t('btn_ai_off'), 'd:aioff')], back(c)]);
  }
  if (what === 'aioff') {
    await c.clear();
    await ai.setKey(null);
  }
  if (what === 'main') return c.show('promote_ask', c.t('promote_ask'), [[c.btn(c.t('btn_promote'), 'd:main2')], back(c)]);
  if (what === 'main2') {
    try {
      await promote(c);
    } catch (err) {
      return c.show('promote_failed', `${c.t('promote_failed')}\n<code>${c.esc(c.short(describeError(err), 200))}</code>`, [back(c)]);
    }
  }
  if (what === 'restore') {
    if ((await role(c)).main) return home(c);
    await c.ask('restore');
    return c.show('restore_ask', c.t('restore_ask'), [back(c)]);
  }
  return home(c);
}

export const command = (c) => (c.isOwner ? home(c) : c.send('unknown_command', c.t('unknown_command'), [[c.menuBtn()]]));

export const states = {
  aikey: async (c, msg) => {
    if (!c.isOwner) return null;
    await c.clear();
    const key = String(msg.text || '').trim();
    try {
      await c.call('deleteMessage', { chat_id: c.chatId, message_id: msg.message_id });
    } catch {
      /* the owner can delete it */
    }
    if (!/^[\w-]{20,100}$/.test(key)) return c.send('ai_bad', c.t('ai_bad'), [back(c)]);
    await ai.setKey(key);
    return c.send('ai_ok', c.t('ai_ok'), [back(c)]);
  },
  restore: async (c, msg) => {
    if (!c.isOwner) return null;
    await c.clear();
    if ((await role(c)).main || !msg.document) return c.send('restore_bad', c.t('restore_bad'), [back(c)]);
    try {
      const count = await backup.restoreFile(msg.document.file_id);
      return c.send('restored', c.t('restored', { n: c.num(count) }), [back(c)]);
    } catch (err) {
      return c.send('restore_bad', `${c.t('restore_bad')}\n<code>${c.esc(c.short(describeError(err), 200))}</code>`, [back(c)]);
    }
  },
};
