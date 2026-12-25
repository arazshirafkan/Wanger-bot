// The backup clock: .github/workflows/realms-tick.yml runs it as the owner; nobody else may.
import { EndpointError } from 'sdk';
import { OWNERS } from '../lib/config.js';
import { tick } from '../lib/clock.js';

export default async function (input, ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  if (!user || !OWNERS.includes(Number(user.id))) throw new EndpointError('Not allowed', { code: 'NOT_ALLOWED' });
  return tick();
}
