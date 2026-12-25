/* Channel posts: only the mother bot's hub matters (its config, bans, codes; see lib/mother.js). Others are ignored. */
import { onHubPost } from '../lib/mother.js';

export default async function (post) {
  return (await onHubPost(post)) ? { trace: [], view: 'hub' } : { trace: [], ignored: 'not_hub' };
}
