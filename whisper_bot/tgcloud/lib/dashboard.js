// The owner's dashboard (webapp/stats.html through the ownerStats endpoint): per-day counts for the
// last 7, 30 or 90 days (lib/dstats.js) and the totals the 📊 page shows. Only for the owner and admins
// with the stats permission — numbers only, never a message or a person.
import { DAY_KEYS, series } from './dstats.js';
import { langOf, t } from './i18n.js';
import { can, getStaff } from './staff.js';
import { getUser, stats } from './store.js';

const LABELS = ['title', 'range', 'days', 'today', 'total', 'table', 'day', 'value', 'none', 'failed', 'users', 'active', 'anon', 'whispers', 'stars', 'tile_users', 'tile_active', 'tile_anon', 'tile_stars'];

export async function ownerStats(userId, input) {
  const staff = await getStaff(userId);
  if (!can(staff, 'st')) return { error: 'NOT_ALLOWED' };
  const user = await getUser(userId);
  const lang = langOf(user);
  const days = [7, 30, 90].includes(Number(input && input.days)) ? Number(input.days) : 30;
  const { days: list, series: data } = await series(days);
  const s = await stats();
  const labels = {};
  for (const k of LABELS) labels[k] = t(lang, `ds.${k}`);
  for (const k of DAY_KEYS) labels[`k_${k}`] = t(lang, `ds.k_${k}`);
  return {
    lang,
    days: list,
    keys: DAY_KEYS,
    series: data,
    totals: { users: s.users, active: s.active, anon: s.anon, whispers: s.whispers },
    labels,
  };
}
