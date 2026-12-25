// The outside clock (.github/workflows/traveler-tick.yml): runs everything that is due. Owner only: called
// with `tgcloud run endpoints/tick '{}' --ctx '{ initData: { user: { id: OWNER } } }'`; a Mini App call
// needs the owner's init data, verified by the platform.
import { EndpointError } from 'sdk';
import { clock } from '../lib/clock.js';
import { newCtx } from '../lib/base.js';
import { OWNERS, TICK_STEPS } from '../lib/config.js';

export default async function (input, ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  if (!user || !OWNERS.includes(Number(user.id))) throw new EndpointError('Forbidden', { code: 'FORBIDDEN' });
  const done = await clock(newCtx(), { steps: TICK_STEPS });
  return { ok: done !== 'error', done };
}
