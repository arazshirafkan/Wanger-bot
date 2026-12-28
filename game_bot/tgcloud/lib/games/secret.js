/*
 * Two games of hidden roles. Pure.
 *
 * Wolf in the village (5 to 8): one wolf, two when eight play; a seer, a healer, villagers. At night
 *   everybody chooses somebody: the wolves whom to take, the seer whom to look at, the healer whom to guard,
 *   and villagers whom they suspect (so nobody can tell who is awake). By day the village talks, then votes
 *   one player out; a tie spares everybody. The village wins without wolves, the wolves when they are as many.
 * Council (5 to 8): loyal members and plotters, who know each other. The leader proposes a team, all vote, and
 *   an accepted team works in secret: the loyal help, a plotter may spoil it. Three good works of five and the
 *   loyal win; three spoiled ones, or five teams refused in a row, and the plotters win.
 */
import { perSeat, rules, seatsOf } from './cards.js';
import { clone, logEvent, randInt, shuffle } from './util.js';

const pick = (list, rng) => list[randInt(list.length, rng)];

/* ---------- wolf in the village ---------- */

const TELL = ['suspect', 'trust', 'seer_wolf', 'seer_good'];
const living = (s) => s.active.filter((i) => s.alive[i]);
const wolves = (s) => living(s).filter((i) => s.roles[i] === 'wolf');

export const wolf = rules({
  SEATS: 8,
  MIN_SEATS: 5,
  BOT_FILL: 6,
  TURN_SEC: 30,
  LOOSE: true,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 8, 5);
    const roles = shuffle(['wolf', 'seer', 'healer'].concat(active.length === 8 ? ['wolf'] : []).concat(Array(8).fill('villager')).slice(0, active.length), rng);
    const s = { active, roles: perSeat(8, active, (i) => roles[active.indexOf(i)]), alive: perSeat(8, active, () => 1), day: 0, seen: perSeat(8, active, () => []), guarded: -1, turn: -1, w: null, log: [], seq: 0 };
    night(s);
    return s;
  },
  clock: (s) => `${s.day}${s.phase}`,
  turnSec: (s) => ({ night: 30, day: 90, vote: 30 }[s.phase]),
  waiting: (s) => (s.w ? [] : living(s).filter((i) => s.picks[i] === null)),
  act(state, seat, a, rng = Math.random) {
    if (state.w) return { error: 'GAME_OVER' };
    if (!state.alive[seat]) return { error: 'YOU_ARE_OUT' };
    const s = clone(state);
    const someone = Number.isInteger(a?.seat) && !!s.alive[a.seat];
    if (s.phase === 'day') {
      if (a?.type !== 'say' && a?.type !== 'ready') return { error: 'BAD_ACTION' };
      if (a.type === 'say' || a.tell) {
        const about = a.type === 'say' ? a.seat : a.about;
        if (!Number.isInteger(about) || !s.alive[about] || about === seat || !TELL.includes(a.tell)) return { error: 'BAD_ACTION' };
        if (s.log.filter((e) => e.type === 'say' && e.seat === seat && e.day === s.day).length >= 3) return { error: 'SAID_ENOUGH' };
        logEvent(s, { type: 'say', seat, about, tell: a.tell, day: s.day });
      }
      if (a.type === 'ready') {
        if (s.picks[seat] !== null) return { error: 'ALREADY_CHOSEN' };
        s.picks[seat] = 1;
      }
    } else {
      if (s.picks[seat] !== null) return { error: 'ALREADY_CHOSEN' };
      if (s.phase === 'vote') {
        if (a?.type !== 'vote' || (a.seat !== -1 && (!someone || a.seat === seat))) return { error: 'BAD_ACTION' };
      } else {
        if (a?.type !== 'pick' || !someone) return { error: 'BAD_ACTION' };
        const role = s.roles[seat];
        if (a.seat === seat && role !== 'healer') return { error: 'NOT_YOURSELF' };
        if (role === 'wolf' && s.roles[a.seat] === 'wolf') return { error: 'NOT_A_WOLF' };
        if (role === 'healer' && s.guarded === a.seat) return { error: 'NOT_TWICE' };
        if (role === 'seer') s.seen[seat].push([a.seat, s.roles[a.seat] === 'wolf' ? 1 : 0]);
      }
      s.picks[seat] = a.seat;
    }
    if (!wolf.waiting(s).length) next(s, rng);
    return { state: s };
  },
  expire(state, rng = Math.random) {
    if (state.w) return null;
    const s = clone(state);
    next(s, rng);
    return s;
  },
  auto(s, seat, rng = Math.random) {
    const me = s.roles[seat];
    const others = living(s).filter((i) => i !== seat);
    const known = s.seen[seat].filter(([i, w]) => w && s.alive[i]).map(([i]) => i);
    const good = s.seen[seat].filter(([, w]) => !w).map(([i]) => i);
    /* how suspicious each one looks from what was said */
    const talk = {};
    for (const i of others) talk[i] = rng() * 1.2;
    for (const e of s.log) {
      if (e.type !== 'say' || talk[e.about] === undefined || e.seat === seat) continue;
      talk[e.about] += { suspect: 0.5, trust: -0.5, seer_wolf: 5, seer_good: -2.5 }[e.tell];
    }
    for (const i of good) if (talk[i] !== undefined) talk[i] -= 9;
    for (const i of known) if (talk[i] !== undefined) talk[i] += 30;
    if (me === 'wolf') for (const i of others) if (s.roles[i] === 'wolf') talk[i] -= 8;
    const worst = others.slice().sort((x, y) => talk[y] - talk[x])[0];
    if (s.phase === 'vote') return { type: 'vote', seat: talk[worst] > 0.4 ? worst : -1 };
    if (s.phase === 'day') {
      if (me === 'seer' && (known.length || (good.length && rng() < 0.5))) return { type: 'ready', tell: known.length ? 'seer_wolf' : 'seer_good', about: known.length ? known[0] : good.find((i) => s.alive[i]) ?? worst };
      if (rng() < 0.65) return { type: 'ready', tell: 'suspect', about: worst };
      return { type: 'ready' };
    }
    if (me === 'wolf') {
      const prey = others.filter((i) => s.roles[i] !== 'wolf');
      const seer = s.log.filter((e) => e.type === 'say' && e.tell.startsWith('seer') && prey.includes(e.seat)).map((e) => e.seat)[0];
      const mate = s.active.find((i) => i !== seat && s.roles[i] === 'wolf' && s.alive[i] && s.picks[i] !== null);
      return { type: 'pick', seat: mate !== undefined ? s.picks[mate] : seer !== undefined && rng() < 0.45 ? seer : pick(prey, rng) };
    }
    if (me === 'healer') {
      const free = living(s).filter((i) => i !== s.guarded);
      const seer = s.log.filter((e) => e.type === 'say' && e.tell.startsWith('seer') && free.includes(e.seat)).map((e) => e.seat)[0];
      return { type: 'pick', seat: seer !== undefined && rng() < 0.75 ? seer : pick(free, rng) };
    }
    if (me === 'seer') return { type: 'pick', seat: pick(others.filter((i) => !s.seen[seat].some(([x]) => x === i)).concat(others.slice(0, 1)), rng) };
    return { type: 'pick', seat: worst };
  },
  /* the dead are silent, and nobody talks at night */
  chatOk: (s, seat) => !!s.w || (!!s.alive[seat] && s.phase !== 'night'),
  view(state, seat) {
    const s = clone(state);
    if (state.w) return s;
    const me = state.roles[seat];
    s.roles = state.roles.map((r, i) => (i === seat || (r && !state.alive[i]) || (me === 'wolf' && r === 'wolf') ? r : r ? '?' : null));
    s.seen = state.seen.map((l, i) => (i === seat ? l : null));
    s.picks = state.picks.map((p, i) => (i === seat || p === null || (me === 'wolf' && state.phase === 'night' && state.roles[i] === 'wolf') ? p : -2));
    s.guarded = me === 'healer' ? state.guarded : -1;
    return s;
  },
});
function night(s) {
  s.day += 1;
  s.phase = 'night';
  s.picks = perSeat(8, s.active, () => null);
  logEvent(s, { type: 'night', day: s.day });
}
function most(list, rng) {
  const n = {};
  for (const x of list) n[x] = (n[x] || 0) + 1;
  const top = Math.max(0, ...Object.values(n));
  const best = Object.keys(n).filter((x) => n[x] === top).map(Number);
  return { best, one: best.length ? pick(best, rng) : -1 };
}
function fall(s, seat) {
  s.alive[seat] = 0;
}
function judged(s) {
  const w = wolves(s).length;
  const rest = living(s).length - w;
  if (w && w < rest) return false;
  const side = w ? 'wolf' : 'village';
  s.w = s.active.filter((i) => (s.roles[i] === 'wolf') === (w > 0));
  logEvent(s, { type: 'end', side });
  return true;
}
function next(s, rng) {
  s.log = s.log.slice(-28);
  if (s.phase === 'night') {
    const by = (role) => living(s).filter((i) => s.roles[i] === role && s.picks[i] !== null).map((i) => s.picks[i]);
    const prey = most(by('wolf'), rng).one;
    const guard = by('healer')[0] ?? -1;
    s.guarded = guard;
    const dead = prey >= 0 && prey !== guard ? prey : -1;
    /* what the village dreamt: whom the most villagers suspect */
    const dream = most(by('villager'), rng);
    if (dead >= 0) fall(s, dead);
    logEvent(s, { type: 'dawn', dead, role: dead >= 0 ? s.roles[dead] : '', saved: prey >= 0 && prey === guard, dream: dream.best.length === 1 && dream.best[0] !== dead ? dream.best[0] : -1 });
    if (judged(s)) return;
    s.phase = 'day';
  } else if (s.phase === 'day') s.phase = 'vote';
  else {
    const votes = s.picks.map((p) => (p === null ? -1 : p));
    const m = most(votes.filter((v, i) => v >= 0 && s.alive[i]), rng);
    const out = m.best.length === 1 ? m.best[0] : -1;
    if (out >= 0) fall(s, out);
    logEvent(s, { type: 'out', seat: out, role: out >= 0 ? s.roles[out] : '', votes });
    if (judged(s)) return;
    night(s);
    return;
  }
  s.picks = perSeat(8, s.active, () => null);
}

/* ---------- council ---------- */

export const TEAMS = { 5: [2, 3, 2, 3, 3], 6: [2, 3, 4, 3, 4], 7: [2, 3, 3, 4, 4], 8: [3, 4, 4, 5, 5] };
/* with seven and eight members the fourth work needs two spoilers */
export const spoilers = (s) => (s.active.length >= 7 && s.works.length === 3 ? 2 : 1);
const REFUSED = 5;

export const council = rules({
  SEATS: 8,
  MIN_SEATS: 5,
  BOT_FILL: 5,
  TURN_SEC: 60,
  LOOSE: true,
  REFUSED,
  create(opts, rng = Math.random) {
    const active = seatsOf(opts, 8, 5);
    const bad = shuffle(active, rng).slice(0, active.length >= 7 ? 3 : 2);
    const s = { active, spies: perSeat(8, active, (i) => (bad.includes(i) ? 1 : 0)), leader: pick(active, rng), works: [], refused: 0, phase: 'team', team: [], picks: perSeat(8, active, () => null), turn: -1, w: null, log: [], seq: 0 };
    logEvent(s, { type: 'leader', seat: s.leader });
    return s;
  },
  clock: (s) => `${s.works.length}${s.refused}${s.phase}`,
  turnSec: (s) => ({ team: 75, vote: 40, work: 30 }[s.phase]),
  waiting(s) {
    if (s.w) return [];
    if (s.phase === 'team') return [s.leader];
    return (s.phase === 'vote' ? s.active : s.team).filter((i) => s.picks[i] === null);
  },
  size: (s) => TEAMS[s.active.length][Math.min(4, s.works.length)],
  act(state, seat, a) {
    if (state.w) return { error: 'GAME_OVER' };
    if (!council.waiting(state).includes(seat)) return { error: 'NOT_NOW' };
    const s = clone(state);
    if (s.phase === 'team') {
      const t = a?.type === 'team' && Array.isArray(a.seats) ? [...new Set(a.seats)] : [];
      if (t.length !== council.size(s) || !t.every((i) => s.active.includes(i))) return { error: 'BAD_TEAM' };
      s.team = t.sort((x, y) => x - y);
      s.phase = 'vote';
      logEvent(s, { type: 'team', seat, team: s.team });
      return { state: s };
    }
    if (s.phase === 'vote') {
      if (a?.type !== 'vote') return { error: 'BAD_ACTION' };
      s.picks[seat] = a.yes ? 1 : 0;
    } else {
      if (a?.type !== 'work') return { error: 'BAD_ACTION' };
      if (!a.ok && !s.spies[seat]) return { error: 'LOYAL_HELP' };
      s.picks[seat] = a.ok ? 1 : 0;
    }
    if (!council.waiting(s).length) count(s);
    return { state: s };
  },
  auto(s, seat, rng = Math.random) {
    const spy = s.spies[seat];
    const doubt = suspicion(s, seat, rng);
    const size = council.size(s);
    const calm = s.active.filter((i) => i !== seat).sort((x, y) => doubt[x] - doubt[y]);
    if (s.phase === 'team') return { type: 'team', seats: [seat].concat(spy ? calm.filter((i) => !s.spies[i]) : calm).slice(0, size) };
    if (s.phase === 'vote') {
      if (s.refused >= REFUSED - 1) return { type: 'vote', yes: !spy || rng() < 0.4 };
      if (spy) return { type: 'vote', yes: s.team.some((i) => s.spies[i]) ? rng() < 0.85 : rng() < 0.35 };
      /* a loyal member agrees when the team is about as good as the best one they can think of */
      const sum = (l) => l.reduce((n, i) => n + doubt[i], 0);
      return { type: 'vote', yes: sum(s.team) <= sum([seat].concat(calm).slice(0, size)) + (s.works.length ? 0.25 : 0.9) + rng() * 0.12 };
    }
    /* a plotter spoils it, unless that would be too plain */
    const mates = s.team.filter((i) => s.spies[i]).length;
    const spoil = spy && !(rng() < (s.works.length === 0 ? 0.5 : s.active.length >= 7 ? 0.35 : 0.1)) && !(mates > spoilers(s) && s.team.find((i) => s.spies[i]) !== seat && rng() < 0.7);
    return { type: 'work', ok: !spoil };
  },
  view(state, seat) {
    const s = clone(state);
    if (state.w) return s;
    s.spies = state.spies.map((x, i) => (i === seat || (state.spies[seat] === 1 && x !== null) ? x : x === null ? null : -1));
    s.picks = state.picks.map((p, i) => (i === seat || p === null ? p : -1));
    return s;
  },
});
/* How likely each one is a plotter for `seat`: every possible group of plotters, weighed by what the works showed. */
function suspicion(s, seat, rng) {
  const others = s.active.filter((i) => i !== seat);
  const many = s.active.length >= 7 ? 3 : 2;
  const groups = [];
  for (let m = 0; m < 1 << others.length; m += 1) { const g = others.filter((_, k) => m & (1 << k)); if (g.length === many) groups.push(g); }
  const doubt = {};
  for (const i of s.active) doubt[i] = i === seat ? -9 : rng() * 0.08;
  let all = 0;
  const seen = groups.map((g) => {
    let p = 1;
    for (const w of s.works) {
      const k = w.team.filter((i) => g.includes(i)).length;
      p *= w.bad > k ? 0 : w.bad ? 1 : 0.35 ** k;
    }
    /* who agreed to a team that failed is a little more suspicious */
    for (const e of s.log) if (e.type === 'votes' && e.ok && s.works.some((w) => w.failed && w.team.join() === e.team.join())) p *= 1.15 ** e.yes.filter((i) => g.includes(i)).length;
    all += p;
    return p;
  });
  if (all) groups.forEach((g, k) => { for (const i of g) doubt[i] += seen[k] / all; });
  return doubt;
}
function lead(s) {
  s.leader = s.active[(s.active.indexOf(s.leader) + 1) % s.active.length];
  s.phase = 'team';
  s.team = [];
  logEvent(s, { type: 'leader', seat: s.leader });
}
function won(s, spies) {
  s.w = s.active.filter((i) => !!s.spies[i] === spies);
  logEvent(s, { type: 'end', side: spies ? 'plot' : 'loyal' });
}
function count(s) {
  s.log = s.log.slice(-24);
  const picks = s.picks;
  s.picks = perSeat(8, s.active, () => null);
  if (s.phase === 'vote') {
    const yes = s.active.filter((i) => picks[i]);
    const ok = yes.length * 2 > s.active.length;
    logEvent(s, { type: 'votes', yes, ok, team: s.team });
    if (ok) { s.phase = 'work'; s.refused = 0; return; }
    s.refused += 1;
    if (s.refused >= REFUSED) { won(s, true); return; }
    lead(s);
    return;
  }
  const bad = s.team.filter((i) => !picks[i]).length;
  const failed = bad >= spoilers(s);
  s.works.push({ team: s.team, bad, failed });
  logEvent(s, { type: 'work', bad, failed, team: s.team });
  if (s.works.filter((w) => w.failed).length >= 3) { won(s, true); return; }
  if (s.works.filter((w) => !w.failed).length >= 3) { won(s, false); return; }
  lead(s);
}
