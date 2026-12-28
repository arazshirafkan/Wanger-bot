// Tables only the own server has (sign-in); the game's tables are in tgcloud/schema.js. Every secret
// (session, ticket, state) is stored as its SHA-256, so a copy of the database signs nobody in.
import { index, integer, table, text } from './sdk/db.mjs';

/* A Google account and the player it belongs to: a Telegram id, or an id of its own (WEB_ID_MIN and up). */
export const accounts = table('accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  googleSub: text('google_sub').notNull().unique(), /* Google's permanent id; the e-mail address may change */
  email: text('email').notNull(),
  name: text('name'),
  userId: integer('user_id').unique(),
  createdAt: integer('created_at').notNull(),
  lastLogin: integer('last_login').notNull(),
});

/* Browsers signed in to the website. */
export const sessions = table('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  accountId: integer('account_id').notNull(),
  createdAt: integer('created_at').notNull(),
  expiresAt: integer('expires_at').notNull(),
}, (t) => ({
  byAccount: index('idx_sessions_account').on(t.accountId),
}));

/* One-time links from the Mini App to the browser: "whoever opens this links Google to that Telegram id". */
export const authTickets = table('auth_tickets', {
  tokenHash: text('token_hash').primaryKey(),
  userId: integer('user_id').notNull(),
  name: text('name').notNull(),
  lang: text('lang').notNull(),
  expiresAt: integer('expires_at').notNull(),
});

/* Sign-ins on their way through Google: created before the redirect, used up by the callback. */
export const authFlows = table('auth_flows', {
  stateHash: text('state_hash').primaryKey(),
  browserHash: text('browser_hash').notNull(), /* only the browser that started it may finish it */
  nonce: text('nonce').notNull(),
  verifier: text('verifier').notNull(), /* PKCE */
  telegramId: integer('telegram_id'), /* set: link Google to this Telegram account; null: sign in to the website */
  payload: text('payload').notNull(), /* the game to open afterwards */
  lang: text('lang').notNull(),
  expiresAt: integer('expires_at').notNull(),
});
