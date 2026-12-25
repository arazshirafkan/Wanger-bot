// Wanger Realms: every group is a country on a shared, invented map. The shared things (users, /admin, forced
// join, broadcasts, the mother bot, three copies, 13 languages) come from the Wanger core in lib/core/, a
// generated copy: never edit it here. The game: lib/game.js (screens), lib/night.js (the rules of a night),
// lib/rules.js (every number), lib/worlds.js and lib/countries.js (the database).
import { createBot } from './core/app.js';
import * as mother from './core/mother.js';
import { migrate } from './countries.js';
import * as clock from './clock.js';
import { plainContext } from './context.js';
import * as game from './game.js';
import * as owner from './owner.js';
import * as politics from './politics.js';
import * as war from './war.js';
import { texts } from './texts.js';

Object.assign(game.menu, game.actions, war.actions, politics.actions);
Object.assign(game.words, game.commands, war.commands, politics.commands);
const each = (list, wrap) => Object.fromEntries(Object.entries(list).map(([k, fn]) => [k, wrap(fn)]));

const core = createBot({
  texts,
  start: game.start,
  commands: { ...each(game.words, game.inPrivate), ...owner.commands },
  callbacks: { ...each(game.menu, game.inPrivate), ...owner.actions },
  channelPost: clock.onChannelPost,
  message: owner.onMessage,
  group: game.onGroupMessage,
  otherCallback: game.onGroupButton,
});

/** Every update may find that a day has ended or that mail waits. */
async function after() {
  try {
    await clock.pulse();
  } catch (err) {
    console.error('pulse failed:', err);
    await mother.reportError('realms/pulse', err);
  }
}

export const bot = {
  ...core,
  async message(m) {
    // before the core, which leaves out messages "from" bots: an anonymous admin's upgrade comes from one
    if (m && m.chat && (m.migrate_to_chat_id || m.migrate_from_chat_id)) {
      await migrate(m.migrate_from_chat_id || m.chat.id, m.migrate_to_chat_id || m.chat.id);
      return { migrated: true };
    }
    const out = await core.message(m);
    await after();
    return out;
  },
  async callback_query(q) {
    const out = await core.callback_query(q);
    await after();
    return out;
  },
  poll: clock.onPoll,
  async my_chat_member(u) {
    if (!u || !u.chat || u.chat.type === 'private') return core.my_chat_member(u);
    const c = plainContext(u.chat.id, u.from);
    try {
      await game.onGroupMembership(c, u);
    } catch (err) {
      console.error('group membership failed:', err);
      await mother.reportError('handlers/my_chat_member (group)', err);
    }
    return { trace: c.trace };
  },
};
