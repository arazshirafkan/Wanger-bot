# AGENTS.md

Orientation for AI coding assistants (and humans) working in this project.
This file is auto-loaded by Claude Code, Cursor, and similar tools — keep it short
and true. For the full SDK reference (db, Bot API, fetch), see
[docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).

## What this project is

A **Telegram Mini App bot** running on Telegram's serverless platform. You write
JavaScript modules (database schema, shared library code, update handlers); the
platform runs them in a V8 isolate. The `tgcloud` CLI syncs this local project
with the bot's cloud environment — think `wrangler`/`vercel` + `drizzle-kit`.

There is no server to run locally and no `node_modules` to import from at runtime:
the only things available inside a module are the platform SDK and other modules
in this project.

## Layout

Everything the platform runs lives in the **`tgcloud/`** folder. The rest of the
project root is yours (a mini-app front-end, config, docs).

| Path                  | What it is                                                        |
|-----------------------|-------------------------------------------------------------------|
| `tgcloud/schema.js`   | Database schema — tables as **named exports**. One file.          |
| `tgcloud/lib/`        | Shared modules. Subdirectories allowed (`lib/internal/util.js`).  |
| `tgcloud/handlers/`   | Update handlers, **one level only**. Names match Telegram Bot API update types (`message`, `callback_query`, …). |
| `tgcloud/endpoints/`  | Functions the Mini App calls (`POST /api/<name>`), **one level only**. |
| `tgcloud.jsonc`       | Project config. Its `"static"` block names the build folder hosted as the Mini App. |
| `docs/`               | Reference docs (this project's, for you). Not deployed.           |
| `.tgcloud/`           | CLI state (credentials, snapshot, cached layout). **Never edit or read from here** — it's gitignored machine state. |

Only `.js` files under `tgcloud/` (`schema.js`, `lib/`, `handlers/`, `endpoints/`) are deployed
as code, plus — when `tgcloud.jsonc` names one — the front-end's build folder as
the Mini App's static files. Everything else (Markdown, config, `.tgcloud/`, the
front-end's sources) is local-only. Module names are relative to `tgcloud/`: the
file `tgcloud/handlers/message.js` is the module `handlers/message`.

## Mini App front-end

If the project root holds a front-end (Vite, React, Vue, …), its **build output**
is deployed next to the bot and served as the Mini App at
`https://app<app_id>.tgcloud.ai/` — `push` prints the exact URL.

- `tgcloud.jsonc` → `{ "static": { "source": "dist" } }` — `source` names the
  build folder; the other keys of the `static` object are the serving config
  (e.g. `"spa": true` serves `index.html` for unknown extension-less paths —
  client-side routing; `immutable`, `headers`, `redirects`). `tgcloud init` writes
  the file when it recognizes the front-end; after that it's a normal project
  file. JSON with comments and trailing commas (a project may use a strict-JSON
  `tgcloud.json` instead — never both). `"static": "dist"` is accepted as a
  shorthand for `{ "source": "dist" }`.
  `"static": false` removes the deployed site on the next push.
- **Build before you push.** `push` uploads the folder as it is on disk; it never
  runs the build. `npm run deploy` (build + push) is the safe default.
- The front-end is ordinary browser code with npm packages — none of the
  `tgcloud/` module rules apply to it, and `tgcloud/` modules can't import it.
  It talks to the bot's code only through **endpoints** (below).
- The site is served from the host root, so the bundler's default `base` (`/`)
  is right. Don't add `X-Frame-Options` or a restrictive `frame-ancestors`:
  Telegram Web opens Mini Apps in an iframe.

## Endpoints — the Mini App's server side

`tgcloud/endpoints/<name>.js` is called by the Mini App as `POST /api/<name>` on
the same host as the static site. Use it for anything the front-end can't do
itself: the database, the Bot API, secrets.

- `export default async function (input, ctx)` — `input` is the JSON body (an
  object); the return value goes back as JSON.
- `ctx.initData` is the Mini App's init data **verified by the platform** (same
  shape as `Telegram.WebApp.initDataUnsafe`): `ctx.initData.user` is the caller.
  There is no `ctx.user`. Invalid init data → `401`, the endpoint never runs.
- Refuse with `throw new EndpointError('Out of stock', { code: 'OUT_OF_STOCK' })`
  (`import { EndpointError } from 'sdk'`) → `400`, the Mini App gets
  `description` + `parameters`. Any other exception → generic `500`; never
  rely on its message reaching the client.
- Front-end call: `Telegram.WebApp.Serverless.call('<name>', input, (err, result) => …)`
  from the official `telegram-web-app.js` — it sends the init data; `err` has
  `message` (description), `type` (`'ENDPOINT_ERROR'` for your `EndpointError`)
  and `parameters`. Don't hand-roll `fetch` + init data.
- Names: letters, digits, `_`, not starting with a digit (`getProfile`).
  Scaffold with `npx tgcloud add endpoints/<name>`; test with
  `npx tgcloud run endpoints/<name> '{}' --ctx '{ initData: { user: { id: 1 } } }'`.

## Module system — the rules that bite

- **Import project modules by relative path WITH the `.js` extension; import
  the SDK by name.** (from `tgcloud/handlers/message.js`:)
  - ✅ `import { users } from '../schema.js'`
  - ✅ `import { addItem } from '../lib/cart.js'`
  - ✅ `import { db, api, fetch } from 'sdk'` / `import { eq, sql } from 'sdk/db'`
  - ❌ `import { users } from '../schema'` → a relative import must end in `.js`
  - ❌ `import x from '../../src/x.js'` → nothing outside `tgcloud/` is reachable
  - A module's *name* is its path inside `tgcloud/` without `.js` (`lib/cart`);
    `tgcloud run` takes it, and `from 'lib/cart'` (no extension) also resolves —
    but write relative imports.
- **No filesystem, no npm packages** at runtime. Only `sdk` (and its submodules
  like `sdk/db`) and your own project modules exist.
- A handler module's `export default` is what the platform invokes, with the
  update's **payload** as the first argument — for `handlers/message` that's the
  `Message` (i.e. `update.message`), for `handlers/callback_query` the
  `CallbackQuery`, and so on. The full `Update` (with `update_id`) is on the
  second argument: `ctx.update`. An endpoint's `export default` gets
  `(input, ctx)` — see *Endpoints* above.

## Platform SDK (`import … from 'sdk'`)

- **`db`** — the database (query builder + schema DSL). Full API: [docs/tgcloud-sdk.md](docs/tgcloud-sdk.md).
- **`api`** — the Telegram Bot API. `api.<method>({...})` (e.g. `api.sendMessage`,
  `api.getMe`) returns the **unwrapped** result and **throws `BotApiError`** on
  failure (`import { BotApiError } from 'sdk'`; it has `.code`/`.description`/`.parameters`).
- **`fetch`** — outbound HTTP, web-`fetch`-like (`res.status/ok`, `res.json()`,
  `res.text()`, streaming via `for await`, redirects followed).
- **`EndpointError`** — the one way an endpoint refuses a call (see *Endpoints*).

## Database — the rules that bite

Full API in [docs/tgcloud-sdk.md](docs/tgcloud-sdk.md). The non-obvious parts:

- **Every DB call is async — always `await`.** `.all()`, `.get()`, `.values()`,
  `.run()`, `db.$count()` and the raw `db.run/all/get` all return Promises.
- **No foreign keys.** `.references()` and `foreignKey()` **throw at declaration**
  — the runtime runs with FKs off, so they'd be silently inert. Enforce integrity
  in application code (delete children before parents, etc.).
- **Drops happen only via `.deprecated('reason')`** on a column/table/index.
  Deleting the declaration does *not* drop anything.
- **Type changes aren't automatic** — do them by hand with `db.run(...)`.

## Deploy & migrate workflow

**Deploying never touches the database.** Schema sync is a separate, explicit step.

The CLI is a local dev-dependency, so run it with `npx tgcloud <command>` (or use
the `npm run` scripts in package.json — e.g. `npm run deploy`):

```
npx tgcloud status     # what changed locally vs the cloud
npx tgcloud push       # deploy modules (and the static build) to the cloud
npx tgcloud migrate    # apply tgcloud/schema.js changes to the database (interactive)
npx tgcloud run <module> [args]   # execute a handler or endpoint server-side
npx tgcloud pull       # bring the local project in line with the cloud
npx tgcloud login      # link this project to a bot
npx tgcloud webhook    # show the bot's webhook and whether it matches your handlers
```

After you change `tgcloud/schema.js`, `push` reports what the DB *would* change but applies
nothing — run `npx tgcloud migrate` to actually apply it.

From GitHub: `.github/workflows/whisper-bot.yml` (manual, main only, secret `WHISPER_BOT_TGCLOUD_TOKEN`):
`CHECK_ONLY` compares the live bot with main; `DEPLOY_WHISPER` runs the tests, `migrate --safe --local` and
`push tgcloud` (a targeted push: it never deletes a cloud-only module and leaves the Mini App's static site as it is).

The platform manages the bot's webhook for you, derived from your deployed
`handlers/*`, and refreshes it on `push`. If it ever drifts — e.g. someone called
`setWebhook` with the raw bot token — `npx tgcloud webhook` shows the mismatch and
`npx tgcloud webhook sync` repairs it.

## This bot

@Wanger_Shadowbot, in thirteen languages (`LANGS` in `lib/config.js`: fa en ru ar zh uz es uk fr id de pt tr;
`lib/i18n.js`, one dictionary per language in `lib/i18n/*.js` with identical keys — `npm test` checks keys,
placeholders and Telegram's length limits in all of them). A new string goes into every dictionary. The
first `/start` asks for the language (`/lang` changes it). Forced-join channels (`channels.langs`), the
sponsored line (kv `ad_langs`) and the wall's channel (kv `cf_langs`) can each be set per language. Then three sections:
**whispers** (`@bot text @username` in any chat posts "🔒 یک نجوا برای @username"; only the recipients,
up to 3, and the sender can read it), **anonymous messages** (a personal link `start=a_<code>`) and the
**random chat** — and the **Anonymous Wall** (always on the menu; internally still "confessions": `lib/confess.js`,
tables `confessions`/`cf_comments`, callback codes `cf*`/`co:*`).
The handlers delegate to `lib/router.js`, which documents the order of checks and every `callback_data`.

- **Owner = numeric id `5557901897`** (`lib/config.js`), checked on every admin command and callback.
  **Admins** the owner added (`admins` table, `lib/staff.js`) get only the permissions the owner gave
  them; `getStaff`/`can` are checked on every `/admin`, every `a:*` button (`ADMIN_ACTIONS` in the router)
  and every pending admin input (`STAFF_STATES`). Admins, the wall's settings, the scheduler and the 🩺
  page are the owner's alone; an admin can't ban the owner or another admin.
- **Anonymous Wall** (`lib/confess.js`, `lib/cstore.js`): the author is never shown — not to reviewers, not on
  the post, not to someone messaging them anonymously (`cx_<id>` → their inbox, no profile card;
  `anon_msgs.cf` keeps the author's replies anonymous too). Status changes are compare-and-set. The author
  opens/closes comments and anonymous messages (`co:c`, `co:d`, both: `co:a`/`co:n`). With a discussion
  group (kv `cf_group`, from getChat `linked_chat_id` or the first automatic forward) comments are
  Telegram's own, and `onAutoForward` deletes the group's copy of a post whose author closed them (matched
  by `idx_confessions_post`, or by the `🧱 … #id` header when the copy beats the saved message id); the bot
  must be an admin there with "Delete messages". Without a group, comments are written in the bot.
- **Custom links** (`lib/vanity.js`): a name replaces the code in `users.anon_code` (lowercase, unique;
  lookups fall back to lowercase), so opening a link works unchanged and the old link dies at once.
  Any name Telegram allows in a link (`a-z 0-9 _ -`, 1–`VANITY_MAX` = 59: the start link `a_<name>` and the
  rating button `rt:<name>:<n>` must each stay within 64); `nameOf` tidies a pasted link, an @username,
  spaces, dots, Persian digits and invisible direction marks. The new link is previewed and set only by
  its ✅ (`al:vy:<tag>`, the tag being the name's hash, so an older preview's ✅ is refused): a message sent
  later for something else can't change it. A name is taken if anyone else has it in any letter case
  (`codeTaken`), checked when typed and again in `setAnonCode`, whose unique index turns two people
  asking at the same moment into one "taken" answer, never an error.
- **Introductions** (`lib/intro.js`, table `intros`): only with the sender's consent does either side
  learn anything; a declined or unanswered request tells the asker nothing. Requests quoting a message
  are sent with `secret: true` (kept out of the trace).
- **Random chat extras** (`lib/rchat.js`): interests (`rc_tags`) and "🎯" (`rc_strict`, waits for a shared
  interest) decide who is compatible; low karma (`rc_karma`) is chosen last and pauses between chats;
  usernames are swapped only when both sides set `rc_xid`; one rating per finished chat (`rc_prev`).
- **Sponsored line** (`lib/ads.js`, kv `ad_*`): owner-only, escaped text, https button, once per person
  per `ad_gap` hours (`users.ad_at`, compare-and-set).
- **Weekly recap** (`lib/recap.js` numbers, `lib/weekly.js` screen and Friday push): claimed once a week
  (kv `wk_week`/`wk_cursor`/`wk_lock`, like the daily question), subscribers via `idx_users_weekly`; quiet
  weeks send nothing; the Mini App card kind `wk` shows numbers only. The same claim posts the wall's
  weekly top.
- **Wall topics and counts**: `confessions.topic` (a hashtag), `reactions` (from `handlers/message_reaction_count`,
  wall channel only), `g_comments` (replies to the post's copy in the discussion group).
- **Group anonymous boxes** (`lib/gbox.js`, `lib/gstore.js`, tables `gboxes`/`gbox_msgs`/`gbox_bans`): `/anonbox`
  in a group by an admin who started the bot; only members (getChatMember) may write; the author is never
  shown; decisions are compare-and-set; the post number is taken before posting.
- **⭐ Store** (`lib/stars.js`, table `payments`, `handlers/pre_checkout_query`): off until kv `store_on`; Stars
  invoices (XTR, payload `st:<product>:<user>:<price>`); pre-checkout confirms only that buyer and today's price;
  `successful_payment` is recorded once per charge id (unique) and grants `themes_paid` / `badge` / `noads_until`;
  refunds through `refundStarPayment` take it back; the owner's list never names buyers. Never sell identity.
- **Mother bot hub** (`lib/mother.js`: a copy of `mother_bot/bot/client/mother-client.js`, `BOT_KEY` `whisper`,
  `HUB_CHAT` the private hub channel; table `mother_hub`). `channel_post` reads the hub first. The router asks
  `mother.gate` right after the user is loaded for private messages and buttons, and `mother.peek` (ban and
  maintenance only, no writes: a query comes with every keystroke) for inline queries; the owner and
  admins (`getStaff`) always pass; reading a whisper (`s:…`, `/start w_…`) and `successful_payment` are never held
  back; group messages are not gated. Notices: `mother.ban` / `mother.closed` / `mother.slow` in all thirteen
  languages, or the team's own words (`cfg.msg`). Served messages and buttons and chosen inline results are
  counted (`track`), handler errors reported (`reportError`), and `store.markInactive` (every 403 path) and a
  failed `send` report users who blocked the bot. `HUB_CHAT = 0` disconnects it. The e2e test keeps hub posts
  out of each step's calls (`hubDocs()` reads them).
- **Dashboard** (`lib/dstats.js`, `lib/dashboard.js`, endpoint `ownerStats`, `webapp/stats.*`): `bump()` also adds
  to today's `daily_stats` row for `DAY_KEYS`; `n_dau` counts a person's first update of the day; the endpoint
  is for staff with `st` only and returns numbers only. The cloud cleanup takes test users' share back out.
- **Disguised voice** (`webapp/voice.*`, endpoint `voiceSend`, `lib/voice.js`): the effect (playback rate,
  ring modulation) runs in the visitor's client, Opus comes from WebCodecs and the page writes the Ogg itself
  (WAV fallback); the server uploads it to the visitor's own chat without a caption (relayAnon copies it as is)
  and relays it like any anonymous voice. `voiceSend {op:'init'}` returns the labels and whether the visitor
  still writes to that link. `test/cloud/fixtures/voice.ogg` is a real one from the Chromium test.
- **Menus** (`lib/menu.js`): the main menu always shows the wall, a `web_app` button to `inbox.html`, and the
  panel button for staff. Each private chat gets its own command list (`setMyCommands` with scope `chat`)
  in the language chosen in the bot, `/admin` included for staff; `users.cmd_set` records what was set
  (`fa`, `fa+a`, …) and is cleared when someone becomes or stops being an admin.
- **Random chat** (`lib/rchat.js`): `users.rc_partner` on both rows, a queue per language (`rc_queue`,
  matched on `users.blang`); the bot re-sends everything with `protect_content`, never forwards.
- **Media whispers** (`lib/wmedia.js`) are made in the bot's chat and posted with the inline query
  `mw_<id>`; **time capsules** (`>20:00`) have `whispers.opens_at`. The opt-in **daily question**
  (`lib/daily.js`) goes out from 10:00 Tehran time in chunks that wake the bot.
- **Channel question boxes** (`lib/qbox.js`, `lib/qstore.js`): only an admin of the channel can connect
  it; questions are anonymous like anonymous messages (asker never shown, filters shadowed, blocks via
  anon_blocks); answers are posted to the channel (text, or a Mini App card: `card.js` kind `qb`).
- **Smart filter** (`lib/ai.js`, Gemini through `sdk` fetch): the owner's key lives in kv `ai_key` (entered
  in the bot, the message deleted, never shown or traced). Only the text is sent. It fails open (no key,
  off, daily cap, a pause after errors or slow answers) and never hides self-harm.
- **Mini App inbox** (`webapp/inbox.html`, endpoint `inbox`, `lib/miniinbox.js`): every message must be
  the verified caller's; replies use `relayAnon` (lib/anon.js), the same path as the chat.
- **Whisper content lives only in the db** (`whispers.body`): never in callback_data, the posted message,
  or the handler trace (`secret: true` in `lib/tg.js`: the text, caption and button labels; not where the
  buttons lead). The owner's stats are counts only. Every open by
  a recipient is announced to the sender with its count; people who press without being a recipient
  are "کنجکاو" (never «فضول») and only the sender and the recipients may see who they were.
- **Anonymous messages** (`lib/anon.js`, `lib/astore.js`, `lib/inbox.js`): the content is stored for the
  recipient's inbox only; the sender's id is kept for reply/block/report/anti-spam and is never shown
  to anyone — not the recipient, not in block lists, not in the owner's report review. Buttons carry
  only an opaque 10-character ref. Filtered messages (`lib/filter.js`) go to folder 2 undelivered and the
  sender sees the usual confirmation. Limits are in `lib/config.js`, the checks in `lib/spam.js`.
  A delivered message is only what the sender sent (their text as plain text, or an exact copy of their
  media with its caption), so the recipient can forward it as it is; what it is (`a.new_header`,
  `a.reply_header`, `cf.reply_header`, without the tags) is its first button `ah:<ref>`, which answers
  with an alert (when it came, the question it answers). That label can name the person replying, so the
  delivery and every redraw of its buttons are `secret`. A redraw (reaction, block) keeps the layout the
  message came with: the router sets `ctx.headed` when the pressed message's first button is `ah:`;
  messages from before it have the header in their text and get no first button.
- **Mini App** (`webapp/`, served as static files): the card maker (endpoints `cardData` / `cardSend` via
  `lib/card.js`) draws cards in the user's client and posts the JPEG to their chat (or a question box's
  channel); `inbox.html` is the inbox. Page text from messages is always set as text, never HTML.
- **One draft row per sender** (`drafts`), overwritten on every inline keystroke; its id changes when
  the query changes. `chosen_inline_result` (needs BotFather `/setinlinefeedback`) turns it into a
  whisper; the first button press does it if that update never came.
- **No scheduler, so the bot wakes itself** (`lib/wake.js`): a poll that closes by itself doesn't
  notify the bot (tested), but stopPoll on its own poll brings a `poll` update at once — a fresh run.
  Long work goes in steps: a step that leaves work calls `wakeSoon()` (silent poll in the wake chat,
  stopped and deleted; one pending at a time; capped per hour). Expiry is checked on click, cleanup
  runs in small batches on later updates (`lib/maint.js`), broadcasts are a db queue that wakes itself
  forward. A post in the wake channel (`/admin → ⏱`) ticks an optional outside clock (`channel_post`).
- **Every query is index-backed and LIMITed** (`lib/store.js`); totals are kv counters; the few counts
  (pending confessions, a language's recipients for a broadcast draft) are capped subqueries.
- Handlers return `{ trace }` — every Bot API call with its view name — for `npx tgcloud run`.
- Tests: `npm test` (static checks + local emulation in `test/sdk/`, strict mock in
  `test/mock-telegram.mjs`), `node test/webapp.mjs` (the Mini App in Chromium), `npm run test:cloud`
  (real platform via `tgcloud run`; it temporarily adds `tgcloud/endpoints/zz_devtools.js` — never push
  while it runs), `npm run test:cloud:local` (the cloud runner against a local stand-in of the CLI).
- **Behind an HTTPS proxy** (e.g. a Claude Code cloud session), run the CLI with `NODE_USE_ENV_PROXY=1`:
  Node's built-in fetch ignores `HTTPS_PROXY` otherwise and every command says it can't reach the server.
- Platform facts learned by testing: a never-member gets `400 member not found` from getChatMember;
  `tgcloud run` can't return objects with integer-like keys (use arrays); copyMessage to a channel the
  bot isn't in gives a real `403` (the cloud test's broadcast target).
- **Project root**: the CLI uses the nearest folder with `.tgcloud/`. If the repository root has its
  own `.tgcloud/` (the to-do bot), make sure `whisper_bot/.tgcloud/` exists before any command here,
  or the command acts on the parent project.
