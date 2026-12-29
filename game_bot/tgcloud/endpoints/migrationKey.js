import { endpoint } from '../lib/endpoint.js';
import { getSettings, setSetting } from '../lib/store.js';

export default endpoint(async () => {
  const settings = await getSettings();
  let secret = settings.migration_secret;
  if (!secret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    secret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    await setSetting('migration_secret', secret);
  }
  return { secret, warning: 'Copy this key into the standalone service secret MIGRATION_SECRET. Never commit or share it.' };
}, { join: false, owner: true });
