# 🛡 Aegis — Telegram group & channel management / security bot

Aegis runs entirely on **Telegram Serverless** (code, database, webhook and Mini App are hosted by
Telegram; no VPS, no paid service). **Release 1.0.0** — all 10 phases are built, tested and deployed.

**In one minute**
- Add Aegis to a group or channel as an admin → it registers the chat, says which rights are missing,
  and its admins open the chat's panel with «پیکربندی» / `/config` (or from Aegis's private chat).
- Each chat has its own settings: lists, punishments with undo, warnings, 43 locks, security (anti-link,
  anti-flood, anti-raid, captcha, …), advanced settings, topics, channel tools, statistics, points,
  contests, polls, questions, appeals, 111 fun features (reminders, away notices and translation, fortune telling, symbolic hours, fonts, films, books and poems, personality tests, dreams and puzzles included) and media tools — in 13 languages, every screen and list
  (fa, en, ru, zh, fr, ar, uz, es, uk, id, de, pt, tr — see «13 languages»; Persian and Arabic right-to-left),
  with commands also as typed words in each language.
- The owner (`AEGIS_OWNER_ID`) has the Super Admin panel: statistics, forced join, broadcasts, the
  global switch, and 🛠 Management — every chat, the bot's team with access levels, the sealed audit
  log, system settings, version, health, errors, queues, global backup and restore.

| Phase | Scope | State |
|---|---|---|
| 1 | Core: skeleton, config, DB + migrations, webhook, i18n (5 languages), /start, language picker, user tracking, forced join, owner panel (stats, forced-join channels, broadcast) | ✅ deployed |
| 2 | Adding the bot, configuration & access control: registration + warning, required rights, appoint/edit/remove admins through Aegis, «پیکربندی», access levels, revocation, change log, /shutdown /activate /status | ✅ deployed |
| 3 | Group lists (18), punishments with undo, warnings and step punishments, anti-betrayal, Audit Mode, log channel | ✅ deployed |
| 4 | Group locks: 43 locks (42 + blocked sticker packs, Dec 6), each with its own settings | ✅ deployed |
| 5 | Group security: anti-link, anti-ads/tabchi, anti-flood, anti-raid, captcha, quarantine, emergency lock, read-only, suspicious content, risk score with feedback, federations | ✅ deployed |
| 6 | Advanced group settings (26 + extras: welcome/goodbye, forced join/add for members, scheduled cleanup, night lock, time zone, message length, member reports, event channel, linked-channel posts) and forum topics | ✅ deployed |
| 7 | Channel panel: join requests and joins, members, invite links, impersonation and fakes, admin alerts, post protection (approval, versions, edit history), discussion group, direct messages, crisis/SOS, multi-channel dashboard, backups, extras | ✅ deployed |
| 8 | Reports, stats & social: group statistics and CSV, points, levels and badges, contests, polls, questions to the admins, moderated anonymous Q&A, appeals, review of decisions; channel analytics and health score | ✅ deployed |
| 9 | Fun & media: 30 fun features with per-feature settings and anti-abuse limits; media tools (sticker↔photo, sticker packs, GIF maker, image tools, QR, OCR, PDF check); QR and PDF security checks. **Added after the release:** fortune telling (Hafez with an interpretation of every ghazal, tarot, horoscope, name numbers, coffee cup) and a font tool; then symbolic hours, number meanings, birth, drawn, religious and poetry readings; then /echo, an access mode per group (everyone / special members / admins), a combined-Unicode font page, film lines, book excerpts, film/music/book recommendations, decision and social tools, personality tests, dreams and puzzles; famous poems, virtual travel, a parallel world, crime cases, who am I, treasure and code hunts — 100 fun features | ✅ deployed |
| 10 | Full Super Admin panel & release: global chat management, the bot's team with access levels, a sealed (append-only, hash-chained) audit log, system settings, version, health, errors, queues and timed work, global backup/restore, global stop; security, load and failure-injection tests | ✅ deployed |

Design decisions taken without the master spec (it was never added to the repository) are listed in
[docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md).

Features that can't be built for free on this platform, or only partly, are listed in
[docs/NOT_BUILT.md](docs/NOT_BUILT.md).

The last review (Dec 7) — problems nobody had reported, what is still partial and why, and ideas for Telegram
Stars — is [docs/REPORT.md](docs/REPORT.md).

## After the release — the round of ten improvements

- **📝 Notes, filters and custom commands** (panel → 📝 Notes and filters): `/save name text` (buttons after a
  `---` line), `#name` or `/name` to show it, `/filter "word" reply` for auto-replies (whole words, at most
  one reply every 3 s in a chat), `/stop`, `/notes`, `/filters`; admins need Settings access.
- **🧙 Setup wizard**: what the group is for (chat, study, shop, a channel's discussion) × how strict
  (relaxed, balanced, strict) → a summary → «Apply» sets security modules, locks and settings through the
  usual logged paths. **📋 Copy settings** from another of your groups (or channels): the same content as a
  backup — settings, configuration lists, locks, security modules; never punishments, notes or anything
  tied to another chat; the target needs Full access and the source is re-checked live.
- **🌐 Shared blacklist** (Security): a newcomer banned or removed in 2 / 3 / 5 other groups that use Aegis
  in the last 90 days is reported or punished. (The CAS list was dropped: its API now needs a key — see NOT_BUILT.)
- **Bot profile**: the description («What can this bot do?») and short description in all 13 languages,
  set once per revision (`DESC_REV`); **a landing page** at `https://app8940801714.tgcloud.ai/about`
  (`webapp/about.html`, texts from `locales/<lang>/site.json`, built into `webapp/site-strings.js`), linked
  from ❓ Help with the add-to-group / add-to-channel links in its `#fragment`.
- **📬 Weekly report** (📊 Statistics → on by default): messages and the trend, members who wrote, joins and
  leaves, the busiest day, automatic and admin punishments, members' reports — privately to the admins with
  Settings access who started Aegis, 7 days after the last one (`aegis_chats.weekly_at`; the first week starts
  when the chat is set up): with the group's first message after that, or from the clock in a quiet group.
- **✨ Inline mode** (`handlers/inline_query.js`): `@bot text` in any chat offers the text in up to 40
  styles (tap one to send it) plus a Hafez reading, a Khayyam quatrain and a famous poem; with no text, a
  hint and the three readings. Off while Aegis is shut down or fun is off globally. **Needs one step in
  @BotFather**: `/setinline` → choose the bot → a placeholder (e.g. «متن…») — the Bot API can't switch it on.
- **📈 Dashboard Mini App** (📊 Statistics → 📈 Dashboard; `webapp/dash.html`, `endpoints/dash.js`): KPI tiles,
  30 days of messages, members who wrote, joins and leaves, messages by hour, most messages, punishments by
  kind, and a table view — plain SVG, Telegram's theme (light/dark), RTL in Persian. The endpoint answers
  only an admin of that group (checked live).
- **📣 /tagall [text]** («تگ همه»): an admin with Settings access mentions the members who wrote in the
  last 7 days (at most 50, 25 a message; once every 30 minutes in a group). Telegram has no «mention
  everyone» and doesn't let bots list members, so members who never wrote can't be tagged.
- **💓 Heartbeat** (`scripts/heartbeat.mjs`; workflow `.github/workflows/aegis-heartbeat.yml`, kept with the
  bot as `ops/heartbeat.yml`): every 10 minutes GitHub Actions signs fresh owner init data with the bot token
  and calls `bcLive { action: 'beat' }`, which runs the timed work at once (broadcast batches, expiries,
  night locks, cleanups, scheduled posts). Init data older than 5 minutes is refused. `/status` shows the
  last beat. **It starts once the repository secret `AEGIS_BOT_TOKEN` (the token from @BotFather) exists**
  (Settings → Secrets and variables → Actions); until then each run skips quietly. Free: the repository is
  public. GitHub may start scheduled runs a few minutes late.
- **🤡 «مسخره‌بازی» (Who's who)** — fun → 💬 Social, off by default, per group: a question with «کی» / who that
  ends in «؟» is answered by tagging random members who wrote here this week, in place of «کی» («کی این کار
  کرد؟» → «‹name› این کار کرد»; «کی عاشق کیه؟» → two people). Its usual switches apply (who, cooldown, daily
  limit). Members opt out with «تگم نکن» (/notag) and come back with «تگم کن» (/tagme) — the «Don't tag me» list.
  «چه کسی», «کدوم یکی», «کدومشون» … count as «کی», and so do who-words of the 13 languages. In a quiet group
  (too few writers this week) the admins, then the asker, stand in. Admins switch it in the group itself with
  «مسخره بازی روشن» / «مسخره بازی خاموش» (/whois on|off); both fun sections have a quick switch on the fun panel.
- **🤖 «از ربات بپرس» (Ask the bot)** — fun → Text, off by default: «ایجیس میدونی …» — the bot's name in any language («Aegis do you know», «Aegis знаешь», its @username …) — (or /know …) sends the
  question to Google's Gemini (with Google Search for fresh facts) and replies with the answer and its sources.
  **Only the group's owner** can switch or tune it. It works once the bot's owner connects a key: management panel
  (/staff) → 🤖 Gemini → 🔑 Send a key — the message with the key is deleted at once, the key is checked and the
  model picked automatically; 🧪 Test and 🗑 Disconnect. At most 300 questions a day for the whole bot (the free
  tier is shared), 500 characters a question; a refused key is reported to the owner. The key never leaves the
  bot's database (not in backups, copies or screens beyond its first and last 4 characters). The key is found
  inside whatever was pasted (quotes, «key:», invisible characters); up to four free Flash models are tried; a key
  that is only out of its free quota right now is saved with a warning; the 🤖 screen shows why the last key was
  refused. The group's owner can also switch it in the group: «ایجیس میدونی روشن» / «ایجیس میدونی خاموش» (/know on|off).
- **🌐 The failure log** — /staff → 🧯 Errors → 🌐: every Bot API call Telegram refused or failed (with its code — a
  5xx is Telegram's or the platform's side), every outside site that failed or was slow, every update Telegram had
  to send again after a platform error; counts for 24 h and 7 days, the most frequent, the newest, a CSV file. Kept
  with no time limit (the newest 100,000 rows). A slow or failing site is skipped for a few minutes so members
  don't wait for it again.
- **My chats in two parts**: 👑 where you're the owner, and 🛡 where you're an admin — with your Aegis level
  (from the rights the owner gave you in Telegram, or a level the owner set) and what each level allows; 🔄
  re-checks admin lists Aegis hasn't read for 10 minutes. Someone who owns nothing lands on the admin part.
  Both parts have 🔄, which also sets up a chat Aegis is in but never set up (below).
- **⏱ The clock** (the whisper_bot way; `core/tg.js`, `lib/jobs.js`). The platform has no scheduler, so:
  **self-wake** — to go on with work it started, Aegis sends a silent poll to the wake chat and stops it at
  once; Telegram then sends a `poll` update, which is a fresh run (at most 600 an hour, one pending at a
  time). **The outside clock** — /staff → ⏱: the owner picks a private channel where Aegis is admin; a free
  cron-job.org job calls a helper bot's `sendMessage` every minute to post «tick» there; Aegis deletes the post
  and runs everything due (the same job can tick whisper_bot). The GitHub heartbeat stays an alternative.
  Without the outside clock, timed work runs on the bot's next update. On the clock now:
  - broadcasts finish by themselves (a full batch per run), copy jobs of a channel's older posts too;
  - **albums** can be broadcast: the parts are collected until none came for 2 s, one preview, sent as one
    album (`copyMessages` / `forwardMessages`; Telegram allows no buttons on albums);
  - **timed punishments end on time**: marked ended, logged, and their notice rewritten («Over», no undo or
    appeal buttons; `aegis_punishments.notice_chat` records where the notice is);
  - in quiet groups: the **weekly report**, **birthdays** (from 8:00 local time; `aegis_chats.fun_due`), the
    daily **reminder about outside admins**; captchas, raid mode, night locks, cleanups, self-destructing
    messages, scheduled posts, contests and games end within a minute;
  - **💾 automatic weekly backup** to the owner's private chat (the same files as /staff → Backups, one per
    run; on by default, off there);
  - **🔔 Symbolic-hour bell** (fun, off by default): the meaning of 11:11 and 22:22 at those times; a bell
    that would be late is skipped. **⚖️ Decision reminder**: «Remind me in 7 / 30 days» under the /decide
    result, sent privately on the day. Both live in `aegis_timers`, the clock's to-do list.
- **🛰 Mother bot** (/staff → 🛰, owner only; `engines/system.js` `mother`): link Aegis to your own bot with
  an HTTPS address and a shared secret (16–256 characters; its message is deleted at once and it's never shown
  again). Aegis then POSTs short JSON reports signed exactly like wanger-news (ADR-058): `{bot: "aegis", version,
  kind, sent_at, payload}` with `X-Wanger-Timestamp`, `X-Wanger-Event` and `X-Wanger-Signature: sha256=<HMAC-SHA256
  of "<timestamp>.<body>">`. Kinds: `ping` (on linking and 🧪), `daily` (users, chats, errors, late jobs — once a
  day), `chat` (Aegis added to / removed from / refused by a chat: id and type), `broadcast` (a finished
  broadcast's numbers), `error` (source and code, at most one per 5 minutes). Counts and ids only, never names,
  message text or secrets. Reports go out after the update's own work, at most 3 per update; a failure is
  remembered and shown on the screen, never in the way.
- **🛰 Commands from the mother bot** (Dec 6): off until the owner switches them on (👁 questions: ping, status,
  errors, a message to the owner; 🎛 control: shut down / activate, pause / resume timed work, suspend / resume a
  chat). Signed with the same secret, either in the mother bot's answer to any report (Aegis polls at most once a
  minute when it has nothing else to send) or at once as an `aegis.cmd.…` post in the clock channel. Fresh within
  5 minutes, each id once, every command audited and control commands told to the owner; results go back in a
  `result` report. «🎲 Make one for me» makes the secret. Protocol and an example receiver: docs/MOTHER_BOT.md.
- Two small modules were merged to stay under the platform's module limit: `engines/crisis.js` is now the
  `crisis` namespace of `engines/channels.js`, `engines/schedules.js` the `schedules` namespace of
  `engines/msglog.js`.
- **⭐ Telegram Stars** (Dec 6; Telegram's own currency, so no payment provider and no fee for Aegis):
  - **Support Aegis** (/staff → ⭐, owner only; `engines/system.js` `stars`): off by default. When on, everyone's
    main menu gets «⭐ Support Aegis» (also `t.me/<bot>?start=support`): three one-time amounts (`sendInvoice`, XTR)
    and an optional monthly support (`createInvoiceLink` with `subscription_period` 30 days, renewed by Telegram).
    `pre_checkout_query` checks the amount is still offered; a `successful_payment` is kept once per charge id
    (`aegis_payments`), the payer is thanked (not on renewals) and the owner told. The screen shows the bot's
    balance (`getMyStarBalance`), 30-day and all-time totals, monthly supporters and the latest payments;
    a payment can be refunded (`refundStarPayment`) or its renewal stopped / resumed (`editUserStarSubscription`).
    Withdrawing Stars (Fragment) is done in Telegram, not in Aegis.
  - **Paid channel links** (channel panel → 🔗 → ⭐ Paid link): `createChatSubscriptionInviteLink`, ⭐ 10–2500 every
    30 days; the Stars go to the channel. Only the name can be changed later (as Telegram allows).
  - **Paid posts** (channel composer → ⭐ Paid): a photo or a video goes out with `sendPaidMedia`; subscribers see a
    blurred preview and pay to open it.
  - **A minimum price for suggested posts** (channel panel → ✉️ direct messages): a suggestion offering fewer
    Stars, or none, is declined with the price in the comment; a price in TON is left to the admins.
  - **💫 Supporter badge** (opt-in): a monthly supporter can show 💫 next to their name in groups' /me and /top
    («💫 Show my badge» after paying, or on the support screen); renewals keep the choice; off again any time.
  - **🎁 Contest gifts** (/staff → ⭐ → 🎁, off by default): the bot's owner — only the owner, as it spends the bot's
    Stars — can attach a Telegram gift to a contest in a group's panel (cheapest first, from `getAvailableGifts`;
    premium-only and sold-out gifts are left out). Publishing is refused while the balance can't pay every winner.
    When it ends each winner gets the gift once (`sendGift`; the receiver can't turn it into Stars); the group sees
    how many were sent and the owner what was spent and what Telegram refused (`aegis_gifts`).
  - The mother bot's `daily` report and `status` command also carry the Stars sums (never who paid).
- **💝 Gifts to the creator** (Dec 24; the gift section of `ui/owner.js`, `engines/system.js` `gifts`; tables `aegis_presents`,
  `aegis_givers`, `aegis_goals`). The heart of it is free and symbolic; Telegram gifts and a group goal are the Stars part.
  - **Symbolic gifts** (free; open by default): everyone's main menu gets «💝 Gift to the creator» (also `/gift`,
    `t.me/<bot>?start=gift`, or typed «هدیه» / «gift» in each language). 20 gifts, each with what it means — a rose, a tulip,
    a bouquet, a sunflower, a cup of tea, chocolate, cake, sweets, a heart, a hug, applause, thanks, a prayer, luck, a dove,
    a sapling, a letter, a trophy, a crown, a diamond — and season gifts around Yalda (Dec 18–23), the new year
    (Dec 24 – Jan 2), Nowruz (Mar 17 – Apr 3) and the owner's birthday, if set (a day either side, by the giver's own
    calendar day). A note of up to 300 characters (no links or @usernames, as notes can reach the wall; a letter needs
    one); named or anonymous (an anonymous giver's name is never shown, not even to the owner — Aegis keeps the id only so
    abuse can be blocked; an anonymous *paid* gift still shows its payer in the bot's Stars records, as its screen says). 3 a day per person by default (1 / 3 / 5 / 10).
  - **The owner's side** (main menu → «💝 Gifts to you», or `/gift`): counts (today, 7 days, ever, people, by kind), new since
    the last look, the inbox (newest first) and each gift's card — ❤️ thank (the giver gets a message), 💌 answer in your own
    words (an anonymous giver stays anonymous), 📌 put the note on the wall, 🚫 block the giver (an anonymous-only giver is
    listed without a name). Settings: open / closed, the daily limit, notes, the wall, be told of every gift / only gifts with
    a note / none, the name givers see (default «the creator of Aegis»), the birthday (Persian or Gregorian dates), the link
    to share. Every change is in the audit log.
  - **🖼 The gift wall** (`/gifts`, `?start=gifts`): totals, gifts by kind, the last goal reached, the friends who chose to be
    named, and the notes the owner pinned (credited to «a friend» unless the giver is named). Being named is opt-in
    («👤 Show my name on the wall») and gives a **💝 badge** next to the name in groups' /me and /top for 30 days after a gift.
  - **🎁 Telegram gifts** (off by default): the giver picks a gift (`getAvailableGifts`; the owner's wish list of up to 6 first,
    premium-only and sold-out ones left out), adds words (90 characters: the gift's text is 128 with the name) and can pay its
    upgrade too; an invoice in Stars, checked again in `pre_checkout_query` (price, stock, still open, still that draft),
    then `sendGift` to the owner's profile. One Telegram refuses is tried again after 5 min, 15 min, 1 h, 3 h and 6 h, then
    refunded by itself (`refundStarPayment`); the giver hears each step. **Only partly possible, and the screens say so**: the
    gift comes from the bot (the giver's name is in its text, or none), and a gift sent by a bot can't be turned into Stars.
  - **🎯 A group goal**: the owner opens Telegram Premium for 3 / 6 / 12 months (Telegram's fixed ⭐ 1000 / 1500 / 2500) or a
    Telegram gift of up to ⭐ 10,000; givers pay shares (⭐ 10, 50, 100, 250, 500 or the rest), shown with a progress bar
    in the menu and on the wall. Reached → sent (`giftPremiumSubscription` / `sendGift`) and every giver told once; refused →
    tried again the same way, then the owner retries or cancels; canceled → every share refunded and everyone told.
  - **«🎁 From my own Telegram»** (off by default; needs the owner's public username): opens the owner's profile, where anyone
    can send a gift in their own name. Aegis doesn't see those.
  - **/paysupport** and **/terms** (Telegram asks bots that take Stars for both): the person's latest payments, a message to
    the owner answered from the bot, and the terms.
  - The minute's sweep (`lib/jobs.js`) does the retries, deliveries and refunds. The mother bot's `daily` report gets
    `gifts_30d`, `gifts_total`, `gift_givers_30d`, `tg_gifts_30d` and `goal` — counts only, never who gave.
  - **More, second round** (Dec 24; tables `aegis_chain`, `aegis_cards`, `aegis_card_signs`, `aegis_admin_gifts`; columns
    `streak`, `best`, `day` on `aegis_givers`). All free, nothing new to pay for:
    - **✨ Gift of the week**: one of 12 gifts (a kite, a lantern, a compass, a key, …) for a week, Monday to Sunday (UTC), on
      the menu with its meaning.
    - **More seasons, by the Persian calendar**: Mehregan (14–17 Mehr), Sadeh / the Little Chelleh (9–11 Bahman),
      Sepandarmazgan (27–30 Bahman) and Teacher's Day (11–13 Ordibehesht), two gifts each, by the giver's own day.
    - **🌱 Levels and 🔥 days in a row**: 🌱 Acquaintance (1 gift), 🌿 Friend (5), 🌳 Companion (15), 🌟 Constant companion (40),
      👑 Legend (100); a new level and the days in a row are shown after a gift, on the menu, on «🌱 Levels», on the owner's
      card (named gifts only) and as an emoji before each name on the wall. A symbol only: they unlock nothing.
    - **🎨 The owner's own gifts** (`/gift` → «🎨 Your own gifts»): typed as `🪔 Lamp — a light on the way`; up to 8 at a time,
      emoji not already a gift, no links; givers see them on the menu with their names; removed ones leave the menu but
      gifts already given keep their name.
    - **🔗 Pass kindness on**: a giver picks a gift and gets a link `t.me/<bot>?start=pf<code>` (and a share button). The first
      person to open it receives the gift and can pass one on; a link made within 7 days of opening one continues the same
      chain. Opens once, within 30 days; 5 links a day. The one who made it hears it arrived (if they have started Aegis).
    - **💌 A group's thank-you card**: `/gift` in a group shows «💌 A thank-you card from this group» (an admin opens it);
      members sign with a button (up to 500), whoever opened it or any admin sends it. The owner gets it in the inbox; ❤️ thank
      and 💌 answer are posted back in the group as a reply to the card. One open card per group, one sent per day; an
      unsent card lapses after 7 days.
    - **💐 A thank-you for an admin**: `/gift` as a reply to an admin's message: the member picks one of 8 gifts, the group
      sees it, the admin is told in private (if they have started Aegis) and their `/me` counts them. 3 a day per member per
      group; the group turns it off in its points panel («Members may give admins gifts»).
    - **🫙 The gratitude jar**: «🫙 The jar» on the owner's screen shows this month (and the month before); at the start of each
      month the jar of the month before comes by itself — counts, the gifts given most, three notes, cards, kindness passed
      on — unless empty or turned off («🫙 Monthly»). Months follow the owner's calendar: Persian for fa, else Gregorian.
    - **🖼 The wall as a picture**: «🖼 As a picture» on the wall opens a Mini App (`webapp/wall.html`) that draws a 1080×1350
      picture **on the person's own device** (canvas, the device's fonts, right-to-left aware) from plain texts the `media`
      endpoint gives (`{action:'wall'}`: never an anonymous giver's name); «📨 Send it to my chat» sends it back through the same
      endpoint (`wall_send`: JPEG/PNG only, ≤ 3 MB, 5 an hour) to the person's own chat, to forward or save. No server draws
      anything and nothing is hosted. The team's media switch doesn't turn it off; a shutdown does.
    - **🔒 Time capsules** (Dec 25; on by default, «🔒 Capsules» on the owner's screen): a symbolic gift can be sealed until
      the next **Nowruz** (1 Farvardin) or the owner's **birthday**, 00:00 by the owner's clock. Until then the owner sees only
      «sealed for Nowruz: n gifts from m people — opens in d days», never who or what; the inbox doesn't show them. The clock
      opens them on the day: each giver is told once, the owner gets one message per opening with «🔓 Open the capsule» (the
      gifts one by one, with their notes). A sealed gift counts at once for the giver's level, days in a row and daily limit.
    - **🎆 The year with gifts**: the Persian year, Nowruz to Nowruz, in the owner's time zone. The owner's «🎆 The year»
      (this year so far and the one before): gifts and givers, first-time givers, notes, the gifts given most, Telegram gifts
      and Stars, group cards, kindness passed on, gifts from capsules; at Nowruz last year's recap comes by itself (unless
      «🎆 Nowruz recap» is off; the first look only remembers the year). Every giver has «🎆 My year» in `/gift`: their own
      share (and what still waits sealed). Both can be drawn as a picture on the device (`wall.html?m=yr` / `?m=me`).
    - **🙏 Thank every giver**: one message from the owner to all givers through the broadcast engine (new audience
      «💝 Givers»: people who gave a symbolic or Telegram gift, started Aegis and haven't blocked it or been blocked from
      giving). A bot can't write to someone who never started it; the screen says so.
- **🧰 Tools** (Dec 24, third round; a new fun group «🧰 Tools», so each has the usual switch, who, cooldown and daily limit):
  - **⏰ Reminders** (`/remind 10m text`, `/remind 2h 30m …`, `/remind 18:30 …`, or the words «یادم بنداز 1 ساعت …» /
    «remind me 1 hour …»; on by default): from a minute to a year ahead; as a reply the text may be left out — the
    reminder then answers that message. The clock delivers it where it was set: in the group with a mention (snooze
    10 min / 1 h / 1 day, or ✅ done — only for the one who set it), or in private. If the group can't have it any more
    (the feature or fun off there, Aegis removed, the chat suspended) it comes privately with a line saying from where.
    `/reminders` lists them (in a group, that group's) with ❌ buttons. At most 20 waiting per person. Stored in
    `aegis_timers` (kinds `remind`, and `rdone` for a day so the snooze buttons still work). Delivered within about a
    minute of the time while the clock ticks.
  - **💤 Away (AFK)** (`/afk reason`, «brb», «afk», «فعلاً نیستم»; groups only, on by default): someone who replies to,
    @mentions or name-links an away member gets one short notice (at most once every 2 minutes per member, 3 per
    message); the member's next message says «Welcome back» with how long. `aegis_afk`, one keyed query per group
    message while the feature is on; rows older than 30 days are cleared.
  - **🌐 Translate** (`/tr [lang]` as a reply, `/tr de text`, or «ترجمه» / «translate» as a reply): through the owner's
    Gemini key (the same daily cap as «Ask the bot», no web search, only the text goes out); into the code given,
    else the member's own language, else the group's. Off by default in groups (Gemini's free quota is shared); always
    on in private.
- **🧹 /purge** (Dec 24; `ui/advanced.js`): as a reply, deletes from that message to the command; `/purge 50` the last 50
  ids. Only the group's creator or an admin who may delete messages in Telegram and has at least View access in Aegis;
  Aegis needs «Delete messages». Up to 1000 at a time, 300 now and the rest by the clock (`aegis_timers` kind `purge`,
  with a wake). In a group with topics Aegis asks first (`pg:<first>:<last>:<at>`, 10 minutes): the Bot API can't tell
  which topic a message is in, so ids from other topics in the range go too. Telegram doesn't let a bot delete messages
  older than 48 hours: those stay. Logged (`chat.purge` in the audit log, the log channel's Locks topic); the «Done»
  notice deletes itself after 15 s.
- **📈 Usage** (Dec 24; `/staff` → 📈 Usage, the viewer level; `aegis_usage`, `engines/system.js` `usage`): how often each
  slash command Aegis knows, each moderation word and each fun feature (by command or word) was used in the last
  7 / 30 / 90 days — the top 25 and the total. Counts only, per day and key; never who or where. Buttons and panels
  aren't counted. Kept 90 days.
- **🖼 Pictures drawn on the device** (Dec 25): no server draws anything; a Mini App draws on a canvas with the device's own
  fonts (every script, right to left too) and «📨 Send it to my chat» sends the finished JPEG through an endpoint to the
  person's **own** private chat, to forward or save (`ui/media.js` `sendPicture`: JPEG or PNG, ≤ 3 MB, 10 an hour per
  person, all kinds together; each one in the audit log as `media.pic`).
  - **😂 Meme maker**: a photo sent to Aegis in private has «😂 Make a meme» (`webapp/meme.html`): a top and a bottom line,
    white letters with a black edge, a size slider; the photo comes from the member's own media job (`media` endpoint,
    `meme` / `meme_send`).
  - **🪪 The /me card as a picture**: `/me` in a group has «🖼 As a picture» → `/start mc_<group>` in private: the
    member's own card there, then `webapp/card.html` draws it (level ring, points, rank, messages, thanks, days in a row,
    badges). Only the caller's own card, only where the group keeps statistics or points (`media` endpoint, `card` /
    `card_send`).
  - **📊 A group's statistics as a picture**: «🖼 Send as a picture» on the dashboard (`webapp/dash.html`) draws the
    headline numbers, the 30 days and the busy hours; the `dash` endpoint checks the admin live again before sending.
- **📚 The feature catalog** (Dec 25; ❓ Help → «📚 All features», `webapp/catalog.html`): the groups-and-channels areas
  (from `site-strings.js`, like the landing page, now also 🧰 Tools and 💝 Gifts) and all 111 fun features by their group
  in the member's language (`media` endpoint, `catalog`), each with its commands and whether it also works in private;
  a search box filters on the device; «Add to a group / channel» use the same rights as the main menu.
- **☕ A coffee cup read from its photo** (Dec 25; `ui/fun.js` `cupReading`, `engines/fun.js` `ai.ask` with an image): the
  photo (the largest size up to 1280 px, ≤ 4 MB, JPEG or PNG) goes once to Google's Gemini with the owner's free key, without
  Google Search; Gemini answers in the member's language, or `NOCUP` when the photo isn't the inside of a cup (Aegis then
  says how to take one). No frightening, medical or money predictions; the reading says it is for fun and that the photo
  went to Google and isn't kept by Aegis. It counts against the coffee feature's cooldown and daily limit and the bot's
  shared Gemini cap of 300 a day. Without a key, /coffee stays the symbolic reading (with a hint once a key is set).
- **📰 RSS feeds for a channel** (Dec 25; 📝 Posts → «📰 RSS feeds», `g:c:<ch>:r…`, `aegis_feeds`, `channels.feeds`,
  `ui/channel.js` `feedStep`): up to 3 RSS or Atom feeds per channel — a feed's address, or a site's address when its page
  names its feed (`<link rel="alternate">`). Items already in the feed when it is added are not posted. The clock checks
  each feed every 15 min / 30 min / 1 h / 3 h / 6 h (two feeds per tick) and posts up to 3 new items each time as text:
  the title in bold, linked to the article, the start of the text (400 characters) and the channel's footer, buttons,
  silent and protected settings, as any post through Aegis. «Always ask» (or the channel's own approval switch) sends
  each item to the approvers instead (origin «feed» in the queue). «🔄 Check now», «📤 Post the latest» (to try a feed),
  ⏸ pause, 🗑 remove (asks first). A feed whose last 6 checks failed is paused and the owner told (the 🚨 alerts).
  Only public http(s) addresses (no localhost or private networks), 2 MB at most, with a generic user agent;
  changes need Settings access and are in the change log (`feed.*`).
- **💡 Did you know?** (Dec 25; `ui/panel.js` `tipOf`, `g:c:tp:<n>`, `tp:on`): a group's or channel's panel ends with one
  of 16 group tips or 8 channel tips (a different one each day and per admin) and «💡 Another tip» / «🙈 Hide tips». Hidden
  per person (`aegis_users.tips`); ❓ Help offers «💡 Show admin tips again».
- **Command menus and descriptions, a few calls at a time** (Dec 24, found by the cloud smoke test): after a deploy with new
  menus, the first private message set all 16 of them in one update and ran past the platform's ~3 s of wall time; the update
  was cut off before it was saved, so it would have been tried again every hour. Menus and descriptions (28 calls) now go four
  calls per private message, menus first, the progress kept in kv (`cmd_prog`, `desc_prog`); a refusal waits an hour and goes
  on from that call.
- `engines/invites.js` is now the `invites` namespace of `engines/channels.js` (the module limit), which made room
  for the `pre_checkout_query` handler.
- **🔒⚙️ Forced-join channels that were never set up** (Dec 6): a channel Aegis checks memberships in (it is an admin
  there) but that no `my_chat_member` update ever registered has no panel in «My chats» and none of a channel's
  protections. The forced-join screen marks it «⚙️ not set up» and «⚙️ Set up N» registers it at the owner's word,
  exactly as when Aegis is added to a channel (default settings, its admins read, the details sent to the owner in
  private, nothing posted in the channel).
- **🩹 Chats missing from «My chats»** (Dec 6, reported by the owner): a group or channel an admin added Aegis to
  while Aegis missed the `my_chat_member` update stayed unregistered, so its owner and admins never saw it in
  «My chats» — whoever started the bot. Now housekeeping asks Telegram about such chats (two per run, each at most
  once a day) and sets them up as if Aegis had just been added (default settings, its admins read; quietly —
  nothing is posted, no one is messaged); one Telegram no longer knows is marked as left. 🔄 in «My chats» does the
  same at once. Admin lists of set-up chats are also read again in housekeeping (the three stalest, each at most
  once an hour), so someone promoted or removed while Aegis missed the update shows up right without opening a
  panel. The defaults include anti-betrayal (5 removals in 60 s → demote), as for any chat Aegis is added to; it
  can be changed in the chat's panel.
- **🌐 13 languages**: Arabic, Uzbek (Latin), Spanish, Ukrainian, Indonesian, German, Portuguese (Brazilian)
  and Turkish joined Persian, English, Russian, Chinese and French. The picker (/start, panel → 🌐) shows all
  13; Telegram's own language picks the first one (`in`/`ms` → Indonesian, `az` → Turkish, `be`/`kk`/`ky`/`tg`
  → Russian, anything else → English). The command menus, the bot's description and the landing page are in
  all 13. The added languages live in `locales/<lang>/` like the others; the platform caps both the number
  of modules and their size (1 MiB), so each is built as a compressed pack placed in the spare room of the
  six string modules and unpacked the first time a text of it is needed (command words, sign and month
  names stay plain in `i18n/strings/more.js`, so reading a message never unpacks anything); **a key they
  don't have yet falls back to English, key by key**, and `npm run locales` prints how much of each is translated. The core namespaces
  (`start`, `lang`, `common`, `join`, `cmd`, `errors`, `app`, `rights`, `levels`, `site`) must be complete
  in every language — the tests fail otherwise. Arabic is right-to-left like Persian; numbers are grouped
  the local way (`1.234.567` in German, Spanish, Indonesian, Portuguese and Turkish). Fun features use each
  language where it has its own data (Wikipedia, the Quran translation, the default time zone) and their
  own translated lists.
  Beyond the core, what members see in a group comes first (Dec 6, 9% of all keys each): moderation and
  warnings, lock and security notices, the captcha, raid and lockdown messages, points, levels, badges,
  /me, /top and contests — and the points words («Punkte geben 10», «dar puntos 10», «puan ver 10», …).
  Then the fun menu (Dec 7): every fun screen, its typed words in each language («würfel», «dado», «zar»,
  «Aegis weißt du …», …) and who-questions («مين …», «¿Quién …?», «Wer …»). Arabic «من» alone is also
  «from», so only «مين» / «مَن» start the who-game — the help screen says so.
  Then everything else (Dec 7): every admin, channel, owner and Super Admin screen and every content list —
  all 13 languages are now at 100%. Typed words match whichever apostrophe is used (Uzbek «oʻ» / «o'» / «o‘»).
- **Dec 7 — gaps that were free to close**:
  - **🐉 The Chinese zodiac by the lunar new year**: a table of its dates for 1900–2100 computed for this project
    (the new moons and the winter solstice in Beijing time, with the leap-month rule) and checked against 71
    published dates; given only a year, the reading says on which day that Chinese year began.
  - **🕐 Time zones with summer time**: 🇪🇺 the EU, 🇺🇸 the US and Canada, 🇪🇬 Egypt, 🇦🇺 south-east Australia and
    🇳🇿 New Zealand, with their rules written into the bot; the night lock, cleanup and scheduled posts keep their
    local time across a change. French, German, Spanish and Ukrainian chats follow the EU by default.
  - **🧩 Stickers without a pack**: Aegis's own lossless WEBP encoder (`core/image.js` encodeWebp, checked pixel for
    pixel against libwebp), so a photo goes out as a sticker even for someone who never opened a private chat.
  - **📄 The PDF check** decodes every stream filter chain (Flate, LZW, ASCII85, ASCIIHex, RunLength).
  - **🕵️ Spy** (/spy), the last game NOT_BUILT still listed as free to build — see the fun list.
  - Ad and scam phrases, thanks words, official-sounding names and duration units («2 Stunden», «1 gün», «٢ ساعة»)
    in all 13 languages.
  - Turkish speaks to the reader with the familiar *sen* everywhere (about 130 screens still used the formal *siz*);
    texts that address two players at once keep the plural.
  - **Fixed** (found while checking): the channel's «scam bio» check on join requests and the «scam» filter for
    direct messages never fired (`.length` of a number); Cyrillic impersonation names («Поддержка»,
    «Администратор») were never caught (the words weren't put through the look-alike mapping the name goes through).
- `engines/members.js` became the `members` namespace of `engines/chats.js` (module limit).

## What Phase 10 does

**🛠 Management** — a button in the owner panel (`/panel`), and for the bot's team `/staff` («ستاد»).
The owner panel itself, broadcasts, forced join and `/status` `/shutdown` `/activate` stay the
owner's alone (numeric id only).

| Section | What it does | Level |
|---|---|---|
| 👥 **All chats** | Every group and channel Aegis knows: filters (all · groups · channels · ⚠️ rights missing · 🚪 left · ⏸ suspended), pages, search by id, @username or title. A chat's details: id, type, Aegis's status and rights, members, admins known, who added it and when, settings changed, active punishments, lockdowns, logged events. | viewer |
| | 🔄 Re-check with Telegram (title, username, members, Aegis's own status and rights) | support |
| | ⏸ **Suspend** / ▶️ resume Aegis in the chat (asks first) · 🚪 **leave** the chat (asks first) · 💾 the chat's configuration backup file · ✉️ post a text message «from the Aegis team» | manager |
| 👮 **Bot team** | Add people by id, @username (if they opened Aegis) or a forwarded message — up to 20; levels 👁 viewer, 🧰 support, 🛡 manager; change or remove (asks first). They are told in private and get /staff in their menu. The level is read **on every press**: a removed member loses access at once. | owner |
| 📜 **Audit log** | Every sensitive action (who, what, which chat, when), filtered (all · people · system), paged; CSV of the latest 5000 (manager). | support |
| 🔏 **Seals** | The log is **append-only in the database** (triggers refuse UPDATE/DELETE) and sealed every 15 minutes in a **SHA-256 hash chain**; «🔍 Verify» re-checks every seal (a changed, deleted or inserted row breaks it); «🔏 Seal now» (manager); with a global log channel set, every seal's hash is also posted there, outside the database. | support |
| ⚙️ **System settings** | New chats on/off (off: Aegis leaves chats it's newly added to, unless the owner or the team added it) · fun features · media tools · error notices to the owner · timed work · the global log channel. Every change is logged. | owner |
| 🏷 **Version** | 1.0.0, phase, release date, data migrations, command menus, the bot, database tables, languages, the Mini App address. | viewer |
| 🩺 **Health** | A verdict and what needs attention: Bot API, webhook (managed by the platform), errors per hour/day, updates left half done, last housekeeping and sweep, forced-join channels where Aegis isn't admin, timed work paused, late items in any queue, the log's database guard, the global switch. | viewer |
| 🧯 **Errors** | Counts for 1 h / 24 h / 7 days, the commonest sources, the list; an error's details with its stack (support). | viewer |
| ⏱ **Queues** | Broadcasts, channel posts waiting or scheduled, night locks and cleanups, post-copy jobs, captchas, lockdowns, contests, polls, games, media jobs, pending inputs — each with how many are late. Manager: ⏸ pause / ▶️ resume timed work, 🧹 run the sweeps now, 🔓 release stuck locks. | viewer |
| 💾 **Backup / restore** | A **global** file (system settings, forced-join channels, the team) and **every chat's configuration** in files of 25 chats; restore from either: the file is checked and summarized, then applied after a confirmation (settings set, missing channels and members added, nothing removed; chats restored 8 per press, only where Aegis is now). | owner |
| ⛔️ **Global switch** | The `/status` screen and shut down / activate (asks first) — unchanged, linked here. | owner |

**Release work**: security tests (authorization matrix, 1200 fuzzed buttons, 500 fuzzed messages,
escaping, the Mini App endpoints' caller checks; a static rule refusing SQL outside the `sql` tag),
load and rate-limit tests (≈ 5,300 updates over 20 groups with budgets per update; what Aegis sends
stays within Telegram's 20 messages/minute per group and 30/second overall; 429 handling;
duplicates), and an error-handling review with **failure injection**: every Bot API method and every
database query of 14 representative updates is made to fail in turn — the handler never throws and a
pressed button is always answered once. See *Error handling* below.

## What Phase 9 does

**🎮 Fun** — 100 features in fourteen groups, each with its own switch, who may use it (everyone or admins), a cooldown
and a daily limit per member, and points for a win (with Phase 8's points). **Each group** also has an
access mode set in the panel: 👥 everyone, 🎟 special members only (the owner and admins choose them
with `/special` / `/unspecial` as a reply, «عضو ویژه» / «حذف ویژه», or in the panel's list), or 👑
the owner and admins only. The chat also has a
limit per minute for all fun commands (beyond it they're ignored), can delete fun replies after a
while, and can exempt its admins from the limits. Commands are slash commands or words (Persian and
the other languages) — words only as the whole message, or with valid arguments.
- **🎲 Dice games** (Telegram's animated dice): /dice, /darts, /basket, /football, /bowling, /slot.
- **🍀 Luck**: /coin, /rand (a range), /choose (options), /ball (a magic 8-ball), /fortune.
- **💬 Social**: /love (a reply: a match percentage, the same all day), /rate, /truth, /dare,
  /wyr (a «would you rather» poll), /hug /pat /highfive /wave /cheer, /couple (of the day).
- **📅 Daily**: /motd (member of the day), /birthday and /birthdays (Gregorian, or the Persian
  calendar for Persian groups; greeted on the first message of the day), /daily (a few points once
  a day), /quote.
- **🧩 Games**: /guess (1–100, higher or lower), /math, /scramble, /typing (a race; pasted text
  carries invisible marks and doesn't count), /trivia (a Telegram quiz; the first right answer
  wins), /click (tap the right emoji first; one wrong tap and you're out).
- **⚔️ Duels**: /rps (against Aegis, or a challenge with hidden picks) and /ttt (tic-tac-toe).
- **🌃 Mafia** (/mafia, 5–15 players): a lobby in the group; secret roles — mafia (1 to 4 by the number of players), a doctor, a detective, citizens — and night moves by buttons in Aegis's private chat (players must have pressed Start there; whoever Aegis can't reach is left out and named); day votes in the group. Phases end when everyone has acted or on the clock (night ≈ 90 s, day ≈ 150 s, a little later when the clock's minute hasn't come yet); the town wins with no mafia left, the mafia when they are as many as the rest, a draw after 10 rounds. Winners get the feature's points.
- **🕵️ Spy** (/spy, or «جاسوس», «шпион», «casus» …; 3–12 players, since Dec 7): the same lobby as Mafia's; everyone gets the same secret place in Aegis's private chat (40 places, in each player's own language) — except the spy, who gets eight places to guess from as buttons. The group asks and answers in the chat and votes by buttons (a vote can be changed). With everyone's vote, or after ≈ 5 min, the most voted is out: not the spy, a tie or no votes — the spy wins; the spy — one last guess (≈ 1 min). The spy may also guess at any time, once: right, the spy wins; wrong, the players win. The spy and the place are shown at the end; winners get the feature's points (2 by default).
- **💱 Currency and gold prices** (/currency, /rates, or words like «قیمت ارز»): the prices in the member's own currency — their choice (a button, kept in private), else their language's (toman for Persian, euro for French, German and Spanish, …). Toman comes from the Tehran free market (tgju.org: currencies with the day's change, coins, gold, Tether, Bitcoin); every other currency from free daily reference rates (gold and crypto included). «/currency 100 usd» converts. The official rial rate is never shown.
- **🌤 Weather** (/weather Tehran, or words like «آب و هوای تهران», «weather in Paris»): now (sky, temperature and feels-like, humidity, wind, sunrise and sunset) and three days (sky, low and high, chance of rain), in the place's local time, from Open-Meteo (free for non-commercial use, CC BY 4.0, no key; metric units). Several places with one name → the biggest first and the others as 📍 buttons; «📌 My city» keeps a place for the member, and /weather alone then shows it. A place nobody knows: the slash command says so, a word stays quiet (it may be ordinary chat). In a group only the asker presses the buttons; Fun panel switch, cooldown and daily limit as for every feature.
  Duels must be accepted; one game of each kind runs at a time; games end lazily when their time is up.
- **🔮 Fortune telling** — /fal (or «فال») opens a menu with a button for each reading; a button
  reads for whoever presses it, with that member's own limits. For fun only, and each reading says so.
  - **📜 /hafez** — a ghazal from Hafez's Divan (all 495, from Ganjoor, public domain), folded in an
    expandable quote, with an **interpretation written for every ghazal** (in Persian), a link to the
    ghazal on Ganjoor and «another ghazal». `/hafez 255` opens a chosen one.
  - **🃏 /tarot** — one card of the 78 Rider–Waite–Smith cards (the public-domain pictures from
    Wikimedia Commons) upright or reversed with its meaning — a reversed card's picture is upside down
    (turned once in the bot, then reused); `/tarot 3` past–present–future;
    `/tarot` and a question gives yes, no or maybe. Meanings in all 13 languages.
  - **✨ /horoscope** — today's reading for a sign (love, work and money, health with stars, advice,
    lucky colour and number), the same for everyone of that sign all day. The sign comes from its
    name in any language, a symbol, a Persian or Gregorian month (`/horoscope مهر`), a birth date
    (`1370/7/15`, `21.03`), the birthday saved in the group, or 12 sign buttons.
  - **🧮 /abjad** (/numerology) — the number of a name: abjad values for Persian/Arabic letters,
    the Pythagorean table for Latin, a Cyrillic table for Russian; reduced to 1–9 (11 and 22 kept as
    master numbers) with its meaning. With no name: the member's own.
  - **☕ /coffee** — a symbolic coffee-cup reading: three of 30 symbols and their meanings, drawn at
    random (it says so). Once the bot's owner has connected Gemini, `/coffee` **as a reply to a photo of
    the cup**, or «☕ Read my coffee cup» under a photo sent in private, has Gemini read that photo
    (Dec 25; see below). **🥠 /fortune** — the fortune cookie.
  - **🍷 /khayyam** and **🏔 /babataher** — a quatrain of Khayyam (all 178) or a dobeyti of Baba
    Taher (all 366), from Ganjoor (public domain), with an **interpretation written for every poem**
    (in Persian), a link to Ganjoor and «another». `/khayyam 30` or `/babataher 249` opens a chosen one.
  - **🍉 /yalda** — the Yalda night fortune (after the release): Hafez as Iranian families read him on
    the longest night, framed for Yalda (a line about the night and its customs, the ghazal with its
    interpretation, a Yalda wish), and **🏺 /kuzeh** («فال کوزه») — the jug fortune, a dobeyti of Baba
    Taher as the custom has it. From 20 Aban it counts the days to Yalda; on 30 Azar it says tonight is
    the night. It works all year; the bare word «یلدا» is not a command (it is also a girl's name).
  - **Birth readings**: **🗓 /birthmonth** (character, love, work, strengths and weaknesses, lucky
    colour, stone, day and number of a sign — from a sign, a Persian or Gregorian month, a birth date
    or the saved birthday, or 12 month buttons); **🐉 /chinese** (the animal and element of a birth
    year — the year starts at the lunar new year (a table for 1900–2100), a Persian year is converted — and how this year treats it:
    same sign, clash, best and good matches); **🧭 /lifepath** (the life path number of a birth date,
    with the sums shown, 11/22/33 kept); **📆 /weekday** (the weekday of a birth date and its meaning).
    Dates are Gregorian (`15.10.1991`, `1991/10/15`) or Persian (`1370/7/23`).
  - **Drawn readings**: **♠️ /cards** (three playing cards for past, present and future, or one);
    **🪨 /runes** (a rune of the Elder Futhark, upright or reversed — the eight symmetric runes never
    reverse — or three); **☯️ /iching** (six three-coin throws make a hexagram of the King Wen order,
    with its changing lines and the hexagram it turns into); **⚄ /dicefortune** (three dice and the
    old meaning of their sum); **🌹 /lenormand** (three of the 36 Lenormand cards read together, or one).
  - **Religious readings**: **📖 /istikhara** (the first verse of a random right-hand page of the
    Medina mushaf, Tanzil's Uthmani text, with a translation fetched from the free api.alquran.cloud
    in the chat's language — the verse alone if it can't be loaded — the traditional way of reading
    it, and a link to the verse on Quran.com; Aegis never gives a verdict of its own); **📿 /tasbih**
    (the prayer-bead way: a random number of beads counted two by two); **🌟 /prophets** (the old
    folk «fal of the prophets»: one of 24 prophets and a message from his story).
- **🕰 Symbolic hours** — **/clock** (/hour) reads the time now (in the chat's time zone) or any time
  sent (`/clock 12:21`) and lists today's next symbolic times; **🪞 /mirror** (the 24 mirror hours
  00:00 … 23:23, each with its meaning), **🔁 /reversed** (12:21, 21:12, 15:51 …), **🔱 /triple**
  (03:33, 04:44 …), **👼 /angel** (111, 222, 777 …), **📈 /sequence** (1234, 2345, 12321 …) and
  **🔂 /repeat** (1111, 2222, 8888 …) list a type, or read the one sent.
- **🔢 Number meanings** — **/number** (/num) gives the meaning of every repeated number from 00 to
  9999 (00, 111, 2222, 1212 …), and for any other number of up to six digits its kind, its digits and
  their root with its meaning.
- **🔠 /font** (/fonts, «فونت») — a sentence (up to 40 characters, or reply to a message) in one
  message with a button per page (◀ ▶ when a page is long; only the one who asked turns pages); every
  line is a copy-on-tap box:
  - **✨ Combinations** (shown first): 36 chosen mixes of a font, marks and a frame
    (`꧁༺ 𝓗𝓮𝓵𝓵𝓸 ༻꧂`, `★彡 𝙃𝙚𝙡𝙡𝙤 彡★`, `➶ 𝐇̲𝐞̲𝐥̲𝐥̲𝐨̲` …) and 16 for Persian (`꧁ سـَِـلـَِـام ꧂` …).
  - **✍️ Telegram**: all 12 of Telegram's styles (bold, italic, underline, strikethrough, spoiler,
    monospace, their combinations, code block, quote), then Telegram's styles over fonts.
  - **🔤 Fonts**: 25 Unicode alphabets — the 13 mathematical ones (bold, italic, script, gothic,
    double-struck, sans, typewriter …), wide, small caps, superscript, subscript, circled, squared,
    parenthesized, flag letters, upside down, mirrored. **🎭 Look-alikes**: 6 sets of letters from
    other scripts (currency, Cyrillic, Asian, Greek, runic, Thai style).
  - **〰️ Lines and marks**: 15 marks on every letter (strokes, slashes, underlines, overlines, waves,
    dots, circles and boxes round letters, glitch) and 6 signs between letters (hearts, stars …).
  - **🌙 Persian**: 16 styles — kashida (also with harakat, waves, flowers, a crown, hearts or stars
    in it), harakat, madda, sukun, shadda or tanwin on every letter, letters apart, spaced.
  - **🖼 Frames**: 30.
  - **🎨 Special** (a page of its own): a folding quote and a code block with colours (Telegram);
    accented letters (`Ḧéĺĺő`), Braille (`⠓⠑⠇⠇⠕`) and four more look-alike sets (Cherokee, Ethiopic,
    Yi, Canadian style); light and full glitch and six more marks (keycaps, diamonds, banned …);
    14 more combinations; 7 more Persian styles (letters apart with harakat, kashida with shadda,
    diamonds, blossoms, sparkles, a wave) and 16 more Persian combinations with new frames.
  - **🧬 Combined Unicode** (a page of its own, Latin text): letters of two Unicode sets in one word,
    in the same weight so they match — Greek capitals with bold italic (`𝜜𝒓𝒂𝒛`), a script, gothic,
    double-struck or circled first letter, two sets by turns (`𝓐𝖗𝓪𝖟`), vowels in another set, up and
    down — 22 mixes.
  247 styles in all.
- **🗣 /echo** («بگو», /say) — Aegis deletes the command and sends the text itself (formatting kept);
  if the command replied to a message, Aegis replies to that message. Off for members by default
  (admins only), like any feature it can be opened to everyone. Logged in the audit log.
- **More luck, social, daily and readings**: /order (/shuffle — a random order), /lottery (draws
  members who wrote in the last 7 days), /vote (a poll: question | option | option), /decide (two
  choices, 8 questions, a suggestion and the case against it), /wheel (= /choose); /deepq, /dateidea,
  /likely (a «who is more likely» poll), /lie (two truths and a lie: the message is deleted and the group
  guesses in a quiz); /challenge (the same all day); /weekly (a sign's week), /universe (a message for
  the day), /lovefal and /jobfal.
- **🎬 Films, books and music**: **/dialogue** — one of 64 famous film lines with who says it, the
  actor, the film and its year; **/bookquote** («تیکه کتاب») — one of 45 excerpts, only from
  public-domain works, with the author, the work and its year; **/movie**, **/music**, **/book** —
  a recommendation from 161 films, 133 pieces of music and 125 books, at random or by genre,
  language, artist or author (`/movie comedy`, `/music queen`, `/book tolstoy`), with buttons to
  browse genres, languages and people; **/poem** («تیکه شعر») — one of 64 famous poems (Persian, English,
  Russian, Chinese, French, German, Spanish, Japanese), only from poets in the public domain, with the poet
  and their years, the poem and its year, and a translation in the chat's language; **/travel** («سفر
  مجازی») — one of 40 strange or wonderful real places with its flag, a fact and an OpenStreetMap link.
- **🧠 Mind and personality**: **/ptest** — 12 short self-tests with buttons (16 types, Enneagram,
  attachment style, self-esteem, introversion, emotional intelligence, love language, risk, decision
  style, jealousy, lifestyle, memory); **/spirit** — symbolic games (spirit animal, aura colour,
  chakras, a past-life story, an energy check); **/match** (two people answer the same 8 questions)
  and **/knowme** (friends guess your 6 answers). Each says it is a self-reflection for fun, not a
  psychological assessment. **/parallel** («دنیای موازی») — who you are in a parallel world today (a job,
  a home, a power, a companion), the same all day.
- **🌙 Dreams**: **/dream** («تعبیر خواب») finds the symbols of a dream (92 in the dictionary, in
  all 13 languages) and gives their symbolic meanings; **/lucid** — a guide to lucid dreaming and an
  exercise for the day; **/dreamlog** — a private dream journal (the last 50 dreams kept; read,
  symbols, delete with a confirmation).
- **🧩 Puzzles**: **/cipher** (a reversed, shifted or numbered word), **/hangman** (letter buttons,
  six mistakes), **/emojimovie** (76 films from emojis, Iranian ones among them), **/flags** (50 flags, names in all 13
  languages), **/riddle** (48), **/story** (a chain story: reply to it with one sentence, 12 at most;
  the starter or an admin ends it), **/memory** (six emojis back in order), **/genie** (think of an
  animal; it asks yes/no questions and guesses), **/escape** (a short text escape room), **/case**
  («پرونده جنایی» — 16 crime cases: the suspects' words, up to three clues, one accusation each),
  **/whoami** («من کی‌ام» — one of 40 famous people from up to four clues), **/treasure** («گنج‌یابی» —
  a 5×5 field, three digs each, the squares say how close the treasure is) and **/codebreak** («شکار کد»
  — four different digits, a hint for every guess). The answer games are a race in groups and also work
  in private; the chain story is for groups. While a game runs, a message that is its answer counts as
  the answer even when it is also a command word.
Some features (dice, luck, quotes, truth or dare, rating, the solo games, fortune telling, symbolic
hours, number meanings and fonts) also work in private. /fal lists every reading; the fun list shows
fortune telling, symbolic hours and number meanings as one line each.

**🖼 Media tools** — everything is computed by Aegis itself (pure JavaScript codecs written for this
project, no paid service): send a photo, sticker, video, GIF or PDF to Aegis in private and pick a
tool, or reply to one in a group with /sticker, /tophoto, /gif, /qr, /readqr, /ocr, /pdf or /tools.
- **Photo → sticker**: a 512 px PNG added to the member's own Aegis sticker pack (made on first
  use, the 120 newest kept), then sent; for someone who never opened a private chat with Aegis (no pack
  is possible) it goes out directly as a lossless WEBP (Aegis's own encoder, since Dec 7).
  **Sticker → photo** (static stickers) or as a file.
- **Image tools**: gray, sepia, invert, blur, pixelate, circle (a PNG with transparency), rotate,
  mirror, flip, square, half size, as a file.
- **GIF maker**: up to 10 photos → an animated GIF (speed 0.5 / 1 / 2 s); a video → a GIF
  (Telegram's kind: an MP4 shown as a GIF); a GIF → a video.
- **QR codes**: /qr text makes one; /readqr reads one in a photo (here, or in the Mini App).
- **Text in images (OCR)**: in the Mini App, with Tesseract.js running on the member's device
  (free, open source; language data downloaded once), in fa / en / ru / zh / fr; the text can be
  copied or sent to the chat.
- **PDF check**: JavaScript, automatic actions, launching programs, embedded files, forms that send
  data, links, encryption and disguised names — read from the raw file and its encoded streams (Flate, LZW,
  ASCII85, ASCIIHex and RunLength, in any chain).
Groups: on by default, for everyone or admins only, with a daily limit per member.

**🔰 Security** gets two more suspicious-content checks: a link hidden in a **QR code** in a photo
(unless its domain is allowed) and a **PDF** that can run code. Both feed the risk score too.

## What Phase 8 does

**Groups** get five new sections in their panel; **channels** get analytics and polls.
- **📊 Statistics** — messages today / 7 days / 30 days, active members, the share of media, joins
  and leaves, punishments, the busiest hours (in the chat's time zone), the last days one by one
  and the most active members; counting can be switched off. CSV of the last 90 days and of the
  members (messages, points, level, thanks, streak, first and last seen). Counting starts when
  Aegis is added — a bot can't read older messages.
- **🏆 Points and badges** (off by default) — 1, 2 or 5 points per message of 3+ characters or
  media, at most once every 0 / 30 / 60 / 300 seconds; a **thanks** (a short reply that only
  thanks, in any of the 13 languages, or 👍 🙏 ❤️ +1) gives the thanked member the same points
  (a giver at most once a minute). Levels: 10, 30, 60, 100… points. Ten automatic badges (first
  message, 100 / 1,000 / 10,000 messages, 10 and 100 thanks, 7- and 30-day streaks, level 10, a
  year in the group) and up to 20 of the group's own badges, given by admins (pick, forward, id or
  @username). Level-ups and new badges are announced in the group (switchable). Members: `/me`
  (their card, or a member's when replying) and `/top` (the leaderboard; by messages when points
  are off) — or the words «امتیاز من», «برترین‌ها», "my points", "leaderboard"… only as the whole
  message. Admins: `/give 10`, `/take 10` as a reply (or «امتیاز بده ۱۰»). Resetting points needs
  Full access and asks first.
- **🎉 Contests** — a **raffle** (members join with a button, only members of the group, winners
  drawn at random), an **activity contest** (who writes most until the end) and a **quiz** (the
  first right answer wins; case and spacing don't matter). 1 h – 7 days, 1 / 3 / 5 / 10 winners;
  end now (asks first) or cancel. Winners are announced in the group and the log channel.
  **🔐 Raffles anyone can check** (commit-reveal with a public beacon): the post shows the SHA-256
  of a secret number and the drand round («quicknet», free, no key) that comes out at the end time.
  At the end Aegis reveals the number and posts a `.txt` proof (the ascending participant ids, the
  drand number, how each winner came out); anyone can repeat it with a SHA-256 tool. A member's id
  is in the toast when they join. drand unreachable: the draw waits up to 10 minutes, then uses the
  secret number only and says so; ended early by an admin: the last round already out.
- **🗳 Polls** — Telegram's own polls sent by Aegis: anonymous or not, several answers, a quiz with
  the right answer, closing after 1 h – 7 days; results kept from Telegram's poll updates; the
  voters of a non-anonymous poll as CSV; stop. In channels polls are always anonymous (Telegram).
- **❓ Questions to the admins** — `/ask` (or «پرسش از مدیران») gives a button to Aegis's private
  chat; the question goes privately to every admin who started Aegis (Answer / Close) and the
  answer comes back privately. One question per member and group every 5 minutes. The panel lists
  open questions and can post «Ask us» buttons in the group.
- **🕶 Anonymous questions** (off by default) — `/anon`: the admins see the question without the
  sender's name and **Publish** it in the group (with or without an answer; Settings level),
  **Reject** it, or **Block the sender** (Full access; the sender stays unknown to them).
- **⚖️ Appeals** — a punished member appeals once per decision: from the button under the
  punishment notice or `/appeal` («اعتراض») in private (warnings, mutes, restrictions, quarantine,
  bans, blacklist bans). Admins who may ban get it with Accept (the punishment is undone) / Reject;
  the member hears the decision.
- **Review of decisions** — with «Review all» (off by default) every punishment given by an admin
  below Full access is sent to the Full admins: Uphold / Overturn (undone; the moderator is told).
  The 🙋 Appeals section lists recent decisions (⚖️ appealed · ✅ upheld · ↩️ overturned) and each
  moderator's record (decisions, appealed, accepted, overturned); any decision can be reviewed there.
- **📈 Channel analytics** — subscribers and their flow (7 and 30 days), posts, **reactions**
  (Telegram's reaction counts on posts) and **comments** (replies in the discussion group) in 14
  days, per post per 1,000 subscribers, the best hour and the best posts, and a **health score**
  0–100 with grade A–E: growth 25, engagement 30, posting 20, safety 25 (Aegis has its rights, no
  admins appointed outside Aegis, no crisis, a protection on). Views aren't available to bots.
  CSV of 90 days. The 📊 channels dashboard shows each channel's health.

## What Phase 7 does

A **channel's panel** has its own sections (the group-only ones — locks, security, advanced
settings, topics — are not shown); the shared ones stay (lists, punishments, anti-betrayal, Audit
Mode, log channel, admins, access levels, language, change log).
- **🛂 Join requests** — every request is checked: VIP → approved; blacklist / ban list, known fakes
  and suspicious names or bios (look-alikes of the channel or its admins, links or invisible
  characters in the name, scam words in the bio, the «names» list) → declined; a burst (10/30/100 a
  minute) → automatic approvals pause for 30 min and the owner is told; then a captcha (in the
  requester's private chat — Telegram allows 5 minutes — or, when the owner made Aegis the
  channel's **guard bot**, as a Mini App) and the rule (admins decide / approve / decline). Every
  request is listed for the admins with approve / decline one or all.
- **👥 Members** — subscribers now, joins and leaves today and in 7 days, recent joins; find
  someone (shared user, forward, id, @username) and remove, ban or unban them.
- **🔗 Invite links** — create links with expiry, member limit or approval; joins and requests are
  counted per link; rename, approval on/off, revoke (asks first); a new primary link.
- **🎭 Fakes** — look-alikes who join are reported or removed; a list of known fake channels and
  accounts (blocked in the discussion group and direct messages, declined when they ask to join).
- **🚨 Alerts** — to the owner (and the log channel): admins appointed / removed / their rights
  changed (with who did it, powerful rights flagged, «appointed outside Aegis»), title and photo
  changes, post edits, Aegis's own rights or removal; the title can be locked (put back).
- **📝 Posts** — an archive with every version of every post; late edits can be put back
  automatically (after 5 min – 1 h, or always); any earlier version can be restored. **Approval
  before publishing**: a post made directly in the channel is removed at once and waits for the
  owner or a Full admin (Publish / Reject in their private chat). Posts **written through Aegis**
  are published now, at a time (up to 30 days), or sent for approval (Settings level).
  **✍️ Admins post through Aegis**: in My chats → 🛡 admin part, a channel where the admin may post (Telegram's
  «Post messages» right, or Settings level) has a ✍️ button. The post goes out as the channel, signed «✍️ ‹name›»
  by default (the admin can turn that off), straight away — or for approval when approval is on. **The channel's
  owner is told of every such post** (who wrote it, who approved it, its start and a link), except their own.
- **💬 Discussion group** — opens the group's own panel (its locks and security are independent),
  and protects comments: comments sent as other channels (deleted, that channel banned),
  look-alikes and known fakes, «first comment» bots (new accounts in the 30 s after a post),
  comments only from subscribers (with a join button).
- **✉️ Direct messages** — in the channel's direct messages: blocked senders, links, scams and
  dangerous files, known fakes and floods are removed; suggested posts with links are declined.
  **📮 Admins vote on publishing** (off by default): every other direct message is copied to the
  channel's admins in private (those who started Aegis, up to 10) with ✅ Publish / ❌ Don't publish;
  an admin can change their vote. After 24 hours it is posted to the channel if ✅ outnumber ❌ — as a
  forward (shows the sender, as their Telegram privacy allows) or a copy posted as the channel — and
  with no votes, a tie or more ❌ nothing happens. The admins' messages then show the result, which also
  goes to the log channel. At most three open votes per sender.
- **✨ Extras** — a footer and link buttons added to every new post, posts that delete themselves
  after 1 h – 1 day, silent and protected publishing for posts sent through Aegis.
- **💾 Backups** — the channel's Aegis settings and lists as a JSON file, restored after a check
  (here or in another channel); a backup chat gets a copy of every new post, and older posts are
  copied there in batches; the post archive as CSV.
- **🆘 Crisis** — one button: revokes the links made through Aegis and makes a new primary link,
  declines new requests, holds every post for approval and puts back late edits, demotes the
  admins appointed through Aegis, locks the discussion group; «End crisis» puts it all back
  (re-appoints those admins with their rights). Each step is also a button of its own.

**📊 Channels dashboard** (from «پیکربندی» / the panel) — every channel you manage: subscribers,
today's joins and leaves, waiting requests and posts, alerts of the last day, crisis and missing
rights at a glance; **post to several channels** at once (published where you have Full access,
sent for approval elsewhere).

## What Phase 6 does

**⚙️ Advanced** (panel → ⚙️ Advanced) — 26 settings in four groups. Admins, VIP and trusted
members are never caught; in **Audit Mode** every rule below only records (log channel), it never
deletes, removes or locks.
- **🧹 Cleanup** — delete Telegram's join / leave / pin / title-and-photo / video-chat notices, the
  commands Aegis acted on, messages of other (non-admin) bots; Aegis's own notices vanish after
  1 min – 1 h.
- **💬 Messages** — Aegis slow mode (10 s – 5 min; a stopped message doesn't restart the wait), max
  lines, max mentions (anti mass-tag), no SHOUTING, no junk (only dots/symbols), edits allowed only
  for 1 min – 1 h (later edits are deleted), members' media vanish after 1 h – 1 day.
- **⌨️ Commands** — rules (`/rules`, «قوانین», a «📖 Rules» button under the welcome that opens them
  in the bot), members' commands on/off (`/rules`, `/admins`, `/mywarns`), answers in the member's
  private chat, `@admin` calls the admins privately (at most every 5 minutes), commands of the
  anonymous admin run only after a real admin confirms them with a button.
- **🚪 Join and identity** — bots added by a member are removed (admins may add bots), what to do
  with join requests when the captcha doesn't handle them (admins decide / approve all / decline
  all), name and username changes announced, the group title put back when someone changes it,
  admins told when a bot is added.

Extras on the same screen:
- **👋 Welcome & goodbye** — own text with `{name}`, `{mention}`, `{group}`, `{count}`, link buttons
  («Text - https://link»), preview, the previous welcome removed; after the captcha when there is
  one; none during a raid.
- **📢 Forced join / add for members** — up to 3 channels or groups members must join before they
  write (Aegis must be an admin there to check), with join buttons and «✅ I joined»; or members
  must add 1–10 people first. This only stops messages — nobody is removed.
- **🌙 Night lock** — the group closes for members every night and its permissions come back in
  the morning; **🧹 scheduled cleanup** up to 5 times a day (messages Aegis saw since the last
  cleanup, at most 48 h — Telegram's limit; admins' messages stay) and «clean now»; both in the
  chat's **🕐 time zone** (fixed offsets, or a region that follows summer time — 🇪🇺 the EU, 🇺🇸 the US and
  Canada, 🇪🇬 Egypt, 🇦🇺 south-east Australia, 🇳🇿 New Zealand; default from the group's language).
- **📏 Message length** (min / max characters), **🚨 member reports** (`/report [reason]` or
  «گزارش» as a reply → the admins privately or the log channel, with 🗑 delete / 🔇 mute 1 d /
  ⛔️ ban / ✅ ignore; handled once; one report a minute per member), **📡 event channel** (joins,
  leaves, admin changes, name changes), **🔗 linked channel** posts kept / unpinned / deleted.

**🗂 Topics** (panel → 🗂 Topics, forum groups) — Telegram can't list a forum's topics to a bot, so
Aegis shows the ones it has seen or made: create, rename, **🎨 icon** (Telegram's own set for topics,
24 to a page; the buttons show each icon's plain emoji, the topic gets Telegram's picture; «no icon»
brings back the default), close / reopen, delete (asks first), **read-only for members** (Aegis
deletes their messages there), and General: close / reopen, hide / show (Telegram gives General no icon).

**Timing**: the night lock, scheduled cleanup and self-destructing messages are checked once a minute —
on time while the outside clock ticks (⏱, see «After the release»), otherwise on the first update Aegis
receives after their time.

## What Phase 5 does

**🔰 Security** (panel → 🔰 Security) — eight modules, each off by default, each with its own
settings; admins, Aegis, the anonymous admin, the linked channel and the VIP and trusted lists are
never caught:
- **Anti-link** — links even when disguised (full-width letters `ｓｐａｍ．ｃｏｍ`, look-alike dots
  `spam。net`, `site(dot)com`, zero-width characters inside, links on inline buttons); the «Allowed
  links» list and links to the group itself pass; everyone or new members only.
- **Anti-ads / tabchi** — a new member's first link, @username, phone or channel forward; the same
  ad posted in other groups that use Aegis (fingerprints kept a day); ad phrases in all 13 languages
  together with a contact.
- **Anti-flood** — n messages in t seconds (3/5/8/12 in 3/5/10/30 s), or the same message 2/3/5
  times; deleted, punished once per window.
- **Anti-raid** — n joins in t seconds → raid mode for 10 min – 6 h: captcha or quarantine for
  everyone joining, an emergency lock, or only an alert; alert in the group and to the creator with
  «🔓 End raid mode».
- **Captcha** — newcomers are muted until they press the shown emoji (or solve a small sum); 1, 3
  or 10 minutes; unsolved → kick, ban or stay muted; admins can approve/remove from the message.
  With **join requests** the captcha goes to the requester's private chat and approves or declines
  the request.
- **Quarantine** — newcomers send text only (or nothing) for 10 min – 1 day; Telegram lifts it.
- **Suspicious content** — invisible characters (bidi overrides, zero-width, Hangul filler — not
  ZWNJ/ZWJ), look-alike letters (`раypal`), scam text («Telegram Support: verify your account»),
  deceptive hidden links, dangerous files (.apk .exe .bat .js .docm …, `photo.jpg.exe`, reversed
  names), the same media 3 times in a day or across groups.
- **Risk score** — adds up 18 signals (e.g. impersonating an admin or Telegram +40, the same ad in
  other groups +45, dangerous file +50, new member with a link +30) for every message and newcomer;
  explains the score to the admins (log channel, or the creator's private chat) and acts above the
  threshold (low/medium/high: 50/90, 40/70, 30/50). **✅ Right / ❌ Wrong** on each alert: wrong
  undoes the punishment; both adjust that group's weights (×1.1 / ×0.8, kept within 0.3–2×), shown
  in «📈 Risk alerts» with a reset.

**🚨 Emergency lock / 📖 read-only** — `/lockdown [duration] [reason]`, `/lockdown off`,
`/readonly [duration]`, `/readonly off` (or «قفل اضطراری», «فقط خواندنی» …), or the panel (asks
first; 10 min, 1 h, 6 h or until ended). Members can't write; the group's permissions are saved and
**restored automatically** when it ends — also when the time runs out.

**🌐 Federation** (panel → 🌐 Federation) — groups sharing one ban list. Create one (you own it)
or join with its code; the owner names federation admins. `/fban` and `/unfban` (reply, @username or
id, with a reason) ban or unban in every member group at once; a fed-banned person is banned again
when they join, write or ask to join any member group. Ban list with unban and CSV export; new
join code, rename, leave, delete (asks first).

## What Phase 4 does

**🔐 Locks** (panel → 🔐 Locks) — 43 locks in four groups:
- **Media (14)**: photos · videos · GIFs · stickers · animated stickers · files · music · voice ·
  video messages · contacts · locations · polls · dice & games · stories.
- **Text and links (13)**: text messages · links · invite links · hidden links · @usernames ·
  member mentions · hashtags · commands for other bots · e-mails · phone numbers · formatting ·
  spoilers · premium emoji.
- **Content (9)**: banned words (the «Banned words» list, «Allowed words» excepted) · blocked sites
  (the «Blocked links» list) · emoji flood · long messages · repeated characters/words · four
  language locks — Persian/Arabic, English/Latin, Russian/Cyrillic, Chinese/Japanese/Korean.
- **Behaviour (6)**: forwards (the «Allowed forward sources» list excepted) · inline bots · posting
  as a channel · bots added by members (removed; «Allowed bots» excepted) · service messages
  (join/leave/pin… notices deleted) · edited messages.

**Each lock has its own settings**: on/off · punishment (none, warning — the step ladder applies —,
mute, restrict, kick, ban) and its duration (10 min, 1 h, 1 d, 7 d, until lifted) · delete or keep
the message · notice in the group (standard, your own text with `{user}` and `{lock}`, or none) ·
log channel on/off · exceptions (admins, Aegis and VIPs always; the trusted list and moderators
switchable; up to 20 members by hand) · sensitivity (low/medium/high, for the 13 locks where it
means something — e.g. links: clickable only / also typed URLs / also disguised «site . com») ·
scope: everyone, or only new members (joined within 1 h / 1 d / 3 d / 7 d — a chat setting) ·
recent catches. «All locks off» asks first and keeps the settings.

**Language locks never delete a mixed-language message because of one foreign word**: a message is
"in" a script only when that script has the clear majority of its letters (70 / 50 / 30 % by
sensitivity) **and** at least two words of it (or the whole message is in it). Links, @usernames,
#tags, commands, e-mails, phone numbers and code don't count as words.

**How a caught message is handled**: delete (if any matching lock says so) → the strongest
punishment of the matching locks (recorded with source «lock», undo button on the notice) → one
notice (the previous lock notice is removed; at most one every 5 s, so a raid can't flood the
group) → log channel (new category «Locks»). Edits are checked again. A message sent as a channel
can only be deleted (Telegram hides the person). In Audit Mode nothing is deleted or punished and
nothing is posted in the group — the catch is recorded and logged.

## What Phase 3 does

**Moderation commands in the group** — `/warn /unwarn /warns /mute /unmute /restrict /unrestrict
/kick /ban /unban`, or plain words in any of the 13 languages («اخطار», «سکوت», «رفع سکوت», «بن»,
«رفع بن» …, «мут», «禁言», «bannir» …). Target: reply to the member's message, or `@username` /
numeric id / a mention; then an optional duration (`30m 2h 1d 1w`, «۲ ساعت», «3 дня», `forever`) and
a reason (≤ 200 characters). Example: reply with `/ban 1d spam links` or «سکوت ۲ ساعت فلود».
- **Who**: the owner; admins with at least View access (warn/unwarn/warns), plus Telegram's «Ban
  users» right for mute/restrict/kick/ban and lifting them; members of the «mod» list (warn,
  unwarn, warns, mute, unmute). Everyone else is ignored without an answer — ordinary members are
  never blocked or answered, and a plain word only counts with a target, so normal chat is safe.
  Re-checked live with Telegram every time.
- **Never a target**: the owner and admins (Telegram forbids it), Aegis itself, yourself, VIP-list
  members; a «mod» can't punish another «mod».
- **Notice** in the group (switchable) with who, what, how long and why, and a **↩️ Undo** button
  (also for the automatic step). With notices off the result goes to the person's private chat.

**Punishments** — warning, mute, restriction (text only), quarantine, kick, ban, blacklist ban,
demotion (anti-betrayal). Each one records the executor, the reason, the source (command, panel,
list, step, blacklist, anti-betrayal, done in Telegram itself) and its status. Every punishment can
be undone except a kick (the member can simply rejoin); timed ones end by themselves in Telegram.
Bans and unbans done **in Telegram itself** by admins are recorded too.

**Warnings and steps** — a ladder on active warnings (default: 3 → mute 1 day, 5 → ban), editable
in the panel as lines like `3 mute 1d` (Persian words work); warnings can expire (never / 1 day /
7 days / 30 days) and are cleared after the last step (switchable).

**Lists** (per chat, panel → 📋 Lists): ⭐ VIP · 🤝 Trusted · 🔇 Muted · 🚧 Restricted · ⛔️ Banned ·
🏴 Blacklist · ⚠️ Warned · 🧪 Quarantine · 👁 Suspicious · 🛡 Moderators · 🤖 Allowed bots ·
🚫 Banned words · ✅ Allowed words · 🔗 Allowed links · ⛓ Blocked links · 📢 Allowed forward sources ·
🎭 Blocked sticker packs · 🏷 Blocked name patterns. Each has add (Telegram's user picker, forwarded
messages, ids/@usernames, up to 50 lines with optional duration and note), remove (asks first),
edit value/note, search, details with its own history, the list's history, and CSV export (UTF-8
with BOM, times in UTC). The punishing lists mirror Telegram (adding mutes/bans, removing lifts);
the blacklist bans again whenever the member joins; the «mod» list grants the moderation commands.
Word/link/sticker/name/bot/forward lists are stored now and used by the locks and filters of later
phases (the panel says so).

**Anti-betrayal** (panel → 🛡) — an admin who removes or demotes N members within a window (default
5 in 1 minute; 3/5/10/20 and 1 min/5 min/10 min/1 h) is demoted if Aegis appointed them (Telegram
allows nothing else), loses the «mod» role, or is reported (owner, admins appointed elsewhere, or
response set to «alert only»). The alert goes to the group (not a channel), the owner's private
chat and the log channel, with **♻️ Unban removed members** and **↩️ Restore admin** (false alarm)
buttons. Turning it off notifies the owner.

**Audit Mode** (panel → 🕵️) — automatic punishments (steps, blacklist on join, anti-betrayal) are
recorded and reported but not carried out; commands and panel actions still work. Turning it on
notifies the owner.

**Log channel** (panel → 📜) — pick a channel or group with Telegram's chat picker (or forward a
post, @username, -100… id); Aegis checks it can post there and that you are an admin there, then
posts punishments, list changes, admin/security events and setting changes (each category
switchable), with a test button.

**Panel → ⚖️ Punishments** — every punishment with executor, source, duration, reason and status,
undo, paging and CSV export. Panel permissions: View browses/searches/exports, Settings changes
lists and warnings (punishing lists also need «Ban users»), Full changes the «mod» list,
anti-betrayal, Audit Mode and the log channel.

## What Phase 2 does

**Adding Aegis to a group or channel** (main menu: «➕ Add to group / channel» — these links already
ask Telegram for the needed admin rights, and Aegis sets them as its default admin rights):
- The chat is registered, its admins are read, and **at once** a warning goes to the group (in the
  group's language) and to the private chat of the admin who added Aegis (in theirs):
  *Telegram lets a bot change or remove only the admins it appointed itself — appoint admins
  through Aegis's panel, otherwise anti-betrayal and admin restrictions can't act on them.* It
  lists the required rights — delete, restrict, ban, invite, pin, promote — with ✅/❌, the admins
  already appointed outside Aegis, and buttons «⚙️ Open private panel» and «🛡 Grant missing
  permissions». In a channel nothing is posted (subscribers would see it): only the private message.
- When Aegis's rights change, a short notice says what's missing (or that all is fine).

**«پیکربندی» / config**
- In a group: an admin gets a button to that group's private panel and «⚡ Quick panel (here)»; «پنل» /
  panel does the same. The **quick panel** turns the reply into ten switches — fun, media tools, welcome,
  removing join/leave messages, the link lock, the night lock, the emergency lock (supergroups), points,
  questions to admins, reports — with ✅/❌. Only the admin who opened it can press (re-checked live,
  Settings access; the emergency lock also needs the right to restrict); each change goes through the
  same code and logs as the private panel; it deletes itself after 5 idle minutes or with ✖️ Close.
  Nothing sensitive (lists, ids, thresholds) is shown in the group.
  An ordinary member gets a short answer that the panel is for admins (at most one every 20 s in a
  chat); anonymous admins are told to use the private chat.
- «راهنما» / help (or `/start`) in a group: what everyone can do there (rules, report, admins, warnings,
  points, questions, fun) and, for admins, the moderation commands and a panel button; «📖 Full help»
  opens the help in private. At most one every 20 s in a chat.
- In private: the list of groups and channels where you're an admin with access.
- Opening a panel goes through the forced-join check (the owner is exempt); a link opened before
  choosing a language or joining is kept and opens afterwards.

**A chat's private panel** — every action re-checks you live with Telegram:
- 🛡 **Permissions**: Aegis's required rights, a grant link, re-check.
- 👮 **Admins**: 👑 owner, ✅ appointed through Aegis, ⚠️ appointed outside Aegis (with how to fix it).
  **Appoint** (pick with Telegram's user picker, a forwarded message, a numeric ID or a known
  @username; choose rights; confirm), **edit rights**, **remove** (asks first). You can never give a
  right you or Aegis don't have; rights you can't give stay as they are; nobody can touch the owner,
  an admin appointed outside Aegis (Telegram forbids it), or an Aegis admin at your level or above
  that you didn't appoint. Basic groups can't appoint (Telegram: supergroups only).
- 🔑 **Access levels**: Full (also admins and access) · Settings · View · None. By default from
  Telegram rights («Add new admins» → Full, «Change info» → Settings, other admins → View); the
  owner sets any level up to Full (asks first for Full), Full admins only below Full.
- 🌐 **Chat language** for everything Aegis posts there · 🔔 **reminder** about admins appointed
  outside Aegis (right after one appears, then at most daily on group activity) · 📜 **change log**.
- **Former admins lose access at once**: on Telegram's chat_member update or on the next re-check
  their cached rights and manual level are deleted (logged).

**Owner** (private chat only): **/status** (state, version, users, chats, broadcast, errors, webhook
queue) · **/shutdown** (asks first; until /activate nobody but the owner is answered, nothing is
posted in groups, broadcasts stop, membership is still recorded; survives deploys) · **/activate**.
Plain words work too: «وضعیت», «خاموش», «فعال‌سازی».

## What Phase 1 does

**For everyone (private chat)**
- `/start` → on first contact a **language picker** (فارسی · English · Русский · 简体中文 · Français);
  change it any time with `/language`. Persian is laid out right-to-left (every line carries a
  right-to-left mark; names and titles are direction-isolated so a Latin name can't flip a line).
- **Forced join**: until the user is a member of every forced-join channel, the bot shows only the
  join buttons, «✅ I joined» and the language picker. A passed check is cached for 5 minutes.
- Commands also work as **plain words in Persian or English** (and Russian/Chinese/French):
  `start/شروع/منو`, `language/زبان`, `help/راهنما`, `cancel/لغو`, owner: `panel/پنل/مدیریت`.

**For the owner (numeric id `AEGIS_OWNER_ID`, default `5557901897`) — `/panel` or «پنل»**
- 📊 **Statistics**: users who started the bot, active (can receive messages), blocked the bot,
  new today (from 00:00 Tehran time) and in the last 7 days, used the bot in 24 h / 7 days, number of
  groups and channels the bot is in, total members across them (`getChatMemberCount`, cached 1 h),
  errors in the last 24 h.
- 🔒 **Forced join**: list with ✅ / ⚠️ (bot is not an admin → that channel is skipped so nobody is
  locked out, and the owner is warned in the panel and by a private message at most every 3 h);
  add by `@username`, `t.me` link, `-100…` id or a forwarded post; remove (with confirmation);
  reorder ⬆️⬇️; turn on/off; max **10**. Defaults: `@HIDE_i_SEEK`, `@Nepenthw_ir`, `@wangerBots`.
- 📣 **Broadcast** to all bot users, or all groups, or all channels:
  1. choose the audience and **copy** (no “forwarded from”, link buttons allowed) or **forward**;
  2. send the message (text, photo, video, file, GIF, audio, voice…; a forwarded post keeps its URL buttons);
  3. optional **link buttons** (`Text - https://…`, `|` between buttons in a row);
  4. exact **preview** + confirm card → **Send**.
  Sending is a **queue** (one runs, others wait), saved after every message (**resumable** —
  a crash never re-sends), honours Telegram's **429 retry_after**, marks users who blocked the bot
  (and chats that removed it) **inactive**, retries a group that became a supergroup at its new id,
  pauses itself if the original message is deleted. **Pause / resume / cancel** (with confirmation),
  a live progress card, and a final report: **sent / failed / blocked**.

> **No scheduler exists on Telegram Serverless**: a running broadcast wakes Aegis itself between batches
> (the clock — see «After the release»), so it finishes with nobody pressing anything. «▶️ Send next
> batch», the **📡 Live sending** Mini App page and other updates still move it too.

## Setup

Requirements: Node.js 22+, a bot with **Serverless** and **CLI Access** enabled in @BotFather.

```bash
cd aegis
npm install
cp .env.example .env          # fill in Aegis_BOT_TGCLOUD_TOKEN (BotFather → bot → Serverless → CLI Access)
npm test                      # locales, static rules, unit, end-to-end, security, load + failure injection
npm run deploy                # locales + env.js → push → migrate --safe → webhook check
npm run test:cloud            # smoke test on the real platform with fake users (cleans up after itself)
```

- `scripts/tg.mjs` passes `Aegis_BOT_TGCLOUD_TOKEN` to the CLI as `TGCLOUD_TOKEN` for that process
  only, and always runs from `aegis/` with its own `aegis/.tgcloud/` — it can never deploy over
  another bot in this repository. Any CLI command: `npm run tg -- status`, `npm run tg -- run …`.
- The token is never committed or deployed. Deployed modules get **no** environment variables on
  this platform, so `AEGIS_OWNER_ID` (not a secret) is written into `tgcloud/lib/env.js` by
  `scripts/gen-env.mjs` during `npm run build` / `npm run deploy`.
- After the first push, put the Mini App address the CLI prints into `APP_URL` in
  `tgcloud/lib/config.js` (currently `https://app8940801714.tgcloud.ai/`).
- **Make Aegis an admin in every forced-join channel** — Telegram only lets a bot check membership
  where it is an admin. Until then those channels are skipped (⚠️ in the panel).
- Webhook: managed by the platform (`https://cloud.telegram.org/app<id>/webhook`), refreshed on push
  from the handlers present (`message`, `edited_message`, `channel_post`, `edited_channel_post`,
  `callback_query`, `my_chat_member`, `chat_member`, `chat_join_request`, `poll`, `poll_answer`,
  `message_reaction_count`).
- In a **channel**, Aegis needs to be an admin with «Post», «Edit» and «Delete messages», «Invite
  users», «Ban users», «Add new admins» (and «Manage direct messages» for direct messages); for the
  join-request Mini App, the owner chooses Aegis as the channel's guard bot in Telegram.
- In groups Aegis should be an **admin**: then Telegram delivers it every message (needed for
  «پیکربندی» as a plain word); without admin rights only `/config` reaches it (privacy mode).

## Database and migrations

75 tables, all prefixed `aegis_` (core: `users`, `chats`, `chat_admins`, `access`, `promotions`,
`join_channels`, `kv`, `states`, `updates`, `audit`, `errors`, `broadcasts`; then each phase's own,
e.g. Phase 6: `msg_log`, `schedules`, `reports`, `member_flags`, `topics`, `anon_cmds`; Phase 7:
`join_requests`, `invite_links`, `channel_stats`, `posts`, `post_versions`, `post_queue`, `crises`,
`backup_jobs`, `dm_chats`; Phase 8: `member_stats`, `stats_day`, `stats_hour`, `badges`, `badge_defs`,
`contests`, `contest_entries`, `polls`, `poll_votes`, `questions`, `qa_blocks`, `appeals`, `reviews`; Phase 9:
`fun_use`, `fun_games`, `birthdays`, `fun_daily`, `media_jobs`, `sticker_packs`; Phase 10: `staff`,
`audit_seals`; after the release: `dreams`, the private dream journal; `dm_votes` and `dm_ballots`, the admins' vote on direct messages; `notes` and `filters`, a group's saved notes and auto-replies; `press_log`, every button press of the last 3 days with what the person saw — for diagnosis; `timers`, the clock's to-do list — symbolic-hour bells and decision reminders) — see `tgcloud/schema.js`.
`aegis_cas` (a cache for the CAS list) is marked `.deprecated()`: the CAS API now needs a key, so the check was removed.

- **Schema** changes: edit `tgcloud/schema.js`, then `npm run deploy` (`tgcloud migrate --safe`
  adds tables/columns/indexes; drops only via `.deprecated()`; type changes are manual).
- **Data** migrations (seeding, backfills): `tgcloud/lib/core/migrations.js`, applied once each,
  in order, on the first update after a deploy (`aegis_kv.data_version`; 3 = the audit log's
  database triggers).

## Engineering notes

- **Idempotent updates**: every `update_id` is recorded; a redelivery is skipped, an update stuck
  "in progress" for 60 s (a dead invocation) is processed again.
- **Error handling** (reviewed in Phase 10): every entry point runs inside `router.run()` — dedupe,
  data migrations, the handler, background jobs — and **nothing escapes it**: a failure is written to
  `aegis_errors` and the console as one JSON line, the owner gets at most one note per 30 minutes
  (can be turned off), the update still returns `{ trace }`, and a pressed button is answered exactly
  once. Bot API calls that may fail without harm use `tryCall` (logged, the flow goes on); a 403 from
  a user marks them as having blocked the bot; a 429 makes a broadcast wait `retry_after`; each
  background job has its own try/catch so one failing job doesn't stop the others. `test/load.mjs`
  proves it by failure injection (every Bot API method, then every database query of 14 typical
  updates, failing in turn). Found and fixed in the review: `getWebhookInfo` is refused to bots on
  Telegram Serverless, so /status and Health now say the webhook is managed by the platform instead of
  «Telegram didn't answer»; a game test that failed 1 time in 100 (secret number 1) was corrected.
- **Security model**: owner = numeric `OWNER_ID`; team levels read fresh on every press; a chat's
  settings only after a live admin re-check in that chat (`ui/guard.js`); ids from callback_data are
  always re-checked; user content is escaped and direction-isolated (`iso()`); SQL only through the
  `sql` tag (parameters), `sql.raw()` only with constants (static rule); the Mini App endpoints act
  only for the user in Telegram's verified init data; risky actions ask first; sensitive ones are
  logged in the append-only, sealed audit log.
- **Audit log** (`aegis_audit`, append-only — database triggers refuse UPDATE/DELETE — and sealed in a SHA-256 hash chain): forced-join changes, broadcasts, chats joined/left,
  registrations, Aegis's rights, admin appointments/edits/removals (and changes made outside Aegis),
  access levels and revocations, chat settings, shutdown/activate, data migrations, and (Phase 10) the
  team, system settings, suspensions, restores and every Management action. A chat's part of it is
  its 📜 change log.
- **Housekeeping** runs on the side of updates (old update ids, expired inputs, stale member counts,
  old security memory, and the audit seals).
- **i18n**: every string lives in `aegis/locales/<lang>/<namespace>.json`; `npm run locales`
  compiles them into `tgcloud/lib/i18n/strings/*.js` (deployed code can't read files).
  `npm test` fails if any key is missing in any language, placeholders differ, HTML is invalid,
  or the code uses a key that doesn't exist.
- **CPU budget**: about 3 s of CPU per update (measured: larger work is stopped with «CPU timer
  exceeded»), and `Date.now()` doesn't move during one. Media work keeps to it: photos are used at
  ≤ 1280 px (Telegram's sizes), GIFs at ≤ 360 px and 10 frames, PDFs up to 20 MB with a limit on
  what is decompressed.
- **Module cap**: the platform refuses a deploy with too many modules (104 were refused, 88 and 94
  deploy). Small modules are merged into sections of a related module — e.g. `engines/social.js`
  exports `stats`, `badges`, `contests`, `polls`, `questions`, `appeals`, each the object a module
  used to be — and `test/static.mjs` fails above 95.
- Only **block comments** in `tgcloud/` (a paste that loses line breaks still works); no globals the
  isolate lacks (`Intl`, timers, `URL`, `Buffer`…) — `test/static.mjs` enforces both.

## Layout

```
aegis/
  tgcloud/
    schema.js                 aegis_* tables
    handlers/                 message, edited_message, channel_post, edited_channel_post, callback_query,
                              my_chat_member, chat_member, chat_join_request, poll, poll_answer,
                              message_reaction_count  → lib/router.js
    endpoints/bcLive.js       owner-only: the live broadcast page's batches
    endpoints/joinGuard.js    the join-request captcha Mini App (Aegis as a chat's guard bot)
    endpoints/media.js        the media Mini App: a member's own photo, and the text read sent back (off with g_media)
    lib/
      router.js               order of checks, callback_data table
      jobs.js                 work on the side of updates (broadcast chunks, housekeeping, timed jobs,
                              scheduled posts, backup copies)
      config.js, env.js       settings; env.js is generated (AEGIS_OWNER_ID)
      core/                   tg (Bot API + trace, the bot itself), kv, dedupe, errors, audit, state, migrations,
                              commands (menus, moderation command parsing), util (+ CSV, UTF-8), msgscan (what
                              a message contains), signals (security), clock (times of day, durations),
                              content (a post's content: read, publish, edit back; link buttons), levels
                              (points, levels, automatic badges, thanks, a channel's health score), files
                              (zlib, base64, the PDF check, SHA-256), image (JPEG/PNG decoders, JPEG/PNG/GIF
                              encoders, colors, image tools, QR codes)
      engines/                users, chats, join, broadcast, rights, admins, system (the global switch, status;
                              Phase 10 sections staff, globals, seals, allChats, globalBackup; health,
                              queues), settings (+ warning steps),
                              lists, punish, betrayal (+ adminActions), logs (+ events), locks, members, guards,
                              feds, msglog, schedules, groupdata, channels, invites, posts, crisis, backup,
                              social (stats, badges, contests, polls, questions, appeals), fun (the 100
                              features, limits, games, birthdays, media jobs, sticker packs; fonts; fal:
                              Hafez, tarot, zodiac, numerology, coffee; numbers: symbolic hours and number
                              meanings; birth; draw: cards, runes, I Ching, dice, Lenormand; faith:
                              istikhara, prayer beads, prophets; poems: Khayyam, Baba Taher; culture:
                              film lines, excerpts, poems, recommendations; tests: questionnaires; dreams:
                              dictionary and journal; puzzles: ciphers, hangman, flags, the genie, escape room, cases, people, places, treasure, codes)
      data/fal.js             generated: the 495 Hafez ghazals with interpretations (compressed), tarot pictures
      data/fal2.js            generated: the Quran pages and surah names; Khayyam and Baba Taher with
                              interpretations (compressed); films, books, poems and music (culture.json)
      ui/                     start, owner, owner_bc, group (in-group messages), moderation (group commands,
                              undo buttons, bans/joins), enforce (locks at work), security (security at
                              work, captcha, lockdowns, federation bans), advanced (advanced settings at
                              work, member commands, reports, night lock, cleanup), welcome, channel
                              (channels at work), social (points, contests, polls, reactions at work; qa:
                              questions, anonymous Q&A, appeals, review), panel + panel_mod + panel_locks +
                              panel_security + panel_fed + panel_adv + panel_topics + panel_channel +
                              panel_posts + panel_social (statistics, points, contests, polls; panelQa;
                              panelAnalytics) (a chat's panel), fun (fun at work + panelFun), media (media
                              tools + panelMedia), dashboard (channels dashboard), guard, admin (🛠 Management
                              and the team panel, the global switch)
      i18n/                   t(), digits, RTL; strings/ is generated from ../../locales
  locales/<lang>/*.json       fa, en, ru, zh, fr, ar, uz, es, uk, id, de, pt, tr
  data/                       hafez.json (Divan of Hafez from Ganjoor + an interpretation per ghazal), tarot.json,
                              quran.json (Tanzil), khayyam.json and babataher.json (Ganjoor + an interpretation per poem),
                              culture.json (film lines, public-domain excerpts and poems, films, music and books to recommend)
  webapp/                     Mini App pages (plain HTML/JS): 📡 live broadcast, join-request captcha, media
                              (OCR with Tesseract.js and QR reading with jsQR, from the jsDelivr CDN)
  scripts/                    tg.mjs (CLI wrapper), build-locales.mjs, build-fal.mjs (data/ → lib/data/fal.js, fal2.js), gen-env.mjs
  test/                       static.mjs, unit/, e2e.mjs (sdk emulation + strict mock Bot API), security.mjs,
                              load.mjs (load, rate limits, 429, failure injection), harness.mjs (their
                              shared setup), cloud/smoke.mjs (the real platform)
  docs/                       NOT_BUILT.md, ASSUMPTIONS.md, REPORT.md, MOTHER_BOT.md, tgcloud-sdk.md (platform SDK reference)
```
