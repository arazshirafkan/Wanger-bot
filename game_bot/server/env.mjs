// The own server's settings, from environment variables (.env.example explains each one). Every problem
// is reported at once, and none of the messages contains a secret.
import path from 'node:path';

export function readEnv(env = process.env) {
  const problems = [];
  const need = (name, hint) => {
    const v = String(env[name] || '').trim();
    if (!v) problems.push(`${name} is missing: ${hint}`);
    return v;
  };
  const int = (name, fallback) => {
    const v = String(env[name] || '').trim();
    if (!v) return fallback;
    if (!/^\d+$/.test(v)) problems.push(`${name} must be a number`);
    return Number(v);
  };

  const token = need('BOT_TOKEN', 'the bot token from @BotFather');
  if (token && !/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) problems.push('BOT_TOKEN does not look like a bot token (123456:ABC…)');

  let publicUrl = null;
  const raw = need('PUBLIC_URL', 'the address of the website, like https://games.example.com');
  if (raw) {
    try {
      publicUrl = new URL(raw);
      const local = ['localhost', '127.0.0.1'].includes(publicUrl.hostname);
      if (publicUrl.protocol !== 'https:' && !(local && publicUrl.protocol === 'http:')) problems.push('PUBLIC_URL must start with https:// (Telegram and Google need it)');
      if (publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) problems.push('PUBLIC_URL must be the address alone, without a path');
    } catch {
      problems.push('PUBLIC_URL is not an address');
    }
  }

  const google = {
    clientId: need('GOOGLE_CLIENT_ID', 'from Google Cloud → APIs & Services → Credentials (sign-in is mandatory)'),
    clientSecret: need('GOOGLE_CLIENT_SECRET', 'next to the client id'),
    /* Google's own addresses (accounts.google.com/.well-known/openid-configuration); the tests use a stand-in */
    authUrl: env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
  };

  const out = {
    token,
    google,
    origin: publicUrl ? publicUrl.origin : '',
    secure: !!publicUrl && publicUrl.protocol === 'https:',
    ownerId: int('OWNER_ID', 0),
    port: int('PORT', 8080),
    host: env.HOST || '0.0.0.0',
    dataDir: path.resolve(env.DATA_DIR || 'data'),
    apiRoot: env.TELEGRAM_API_ROOT || 'https://api.telegram.org',
    contact: String(env.CONTACT || '').trim(),
    trustProxy: env.TRUST_PROXY === '1',
    takeover: env.BOT_TAKEOVER === 'yes',
  };
  return { settings: out, problems };
}
