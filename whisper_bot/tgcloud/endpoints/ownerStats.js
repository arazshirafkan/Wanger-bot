// The owner's dashboard asks for its numbers (lib/dashboard.js). Only the owner and admins with the stats
// permission get them; the caller is the platform-verified initData user.
import { EndpointError } from 'sdk';
import { ownerStats } from '../lib/dashboard.js';

export default async function (input, ctx) {
  const user = ctx && ctx.initData && ctx.initData.user;
  if (!user || !user.id) throw new EndpointError('Open this from the bot', { code: 'NO_USER' });
  const r = await ownerStats(Number(user.id), input || {});
  if (r.error) throw new EndpointError('Not allowed', { code: r.error });
  return r;
}
