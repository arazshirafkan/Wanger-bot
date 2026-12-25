# Decisions taken without the master spec

`docs/SPEC.md` (the Persian master spec, "the source of truth") was not in the repository when
Phases 1–9 were built (for Phases 3–9 the owner said to build them without the spec). Where the build instructions did not settle a detail, the choice below
was made. Each is easy to change once the spec says otherwise — nothing here drops, merges or
renames a feature from the instructions.

## Phase 1

| Topic | Decision |
|---|---|
| "Active" users | Two numbers: *active* = started the bot and not blocked (can receive messages), plus *used the bot* in the last 24 h / 7 days. |
| "New this week" | The last 7 days (rolling), not the calendar week. "Today" starts at 00:00 Asia/Tehran. |
| Forced-join cache | A passed check is trusted for 5 minutes; a failed one is never cached. |
| Broadcast queue | One broadcast runs (or is paused) at a time; others wait as "queued" and start in order. The owner is not a recipient (they see the preview). |
| Broadcast buttons | Link (URL) buttons only, typed as `Text - link`, `\|` between buttons in a row; at most 8 rows × 4. |
| Command aliases | Every command also works as a plain word in every language (Persian and English always, in every chat). The eight languages added after the release have their own words for the private menu, moderation, security, member commands, notes, questions and media tools — two words where one common word could start an ordinary sentence. A unit test fails if one word stands for two different commands in any language, or if a group word is longer than the three words the parsers read. |

## Phase 2

| Topic | Decision |
|---|---|
| Access levels | Four levels per chat: **Full** (everything, including admins and access) · **Settings** (change settings) · **View** (read only) · **None** — plus the chat's owner above them. Only Telegram admins have any level. |
| Default level | From Telegram rights: «Add new admins» → Full; «Change info» → Settings; any other admin → View; bots → None. A manual level overrides it. |
| Who changes levels | The owner: anyone up to Full (Full asks for confirmation). Full admins: only admins below Full, and only to levels below Full. Nobody changes their own level or the owner's. |
| Who manages admins | Full level **and** Telegram's own «Add new admins» right (or being the owner) — the same rule Telegram applies to people. |
| Anti-escalation | Nobody can give a right they (or Aegis) don't have; such rights keep their current value when someone edits an admin. An Aegis admin at your level or above can only be edited by whoever appointed them, or by the owner. |
| Where the "added" warning goes | Group: in the group and in the adder's private chat. Channel: only the adder's private chat (a channel post would reach every subscriber). |
| «پیکربندی» in a group | Admins get a button to the private panel. (Changed later, at the owner's request:) ordinary members get a short answer that the panel is for admins, at most one every 20 s per chat so it can't be used to spam; «پنل» / panel works the same way, and «راهنما» / help or `/start` give the group help (at most one every 20 s per chat). «منو» / «شروع» as plain words are not taken as /start in a group (everyday words). Anonymous admins are asked to use the private chat. |
| Group language | The language of the admin who added Aegis, changeable in the panel (Settings level). |
| Persistent reminder | Admins appointed outside Aegis are always listed in the panel; in the group a reminder is posted right after such an admin appears (at most every 10 minutes) and then once a day while any remain — with the group's activity, or from the clock in a quiet group. Admins with Settings level can switch the group reminder off. |
| Former admins | Revoked the moment Telegram reports the change (chat_member) or at the next live re-check: cached rights and manual level are deleted and the revocation is logged. |
| /shutdown | Asks for confirmation. While shut down Aegis answers only the owner, posts nothing, pauses broadcasts, and still records membership changes quietly. Button presses by others get a short "paused for maintenance" notice. |
| /status | State (and for how long), version/phase/data version, reachable users, groups/channels/registered chats, broadcast state, errors in 24 h and the last one, the webhook's pending updates and last delivery error. |

## Phase 3

| Topic | Decision |
|---|---|
| The 18 lists | VIP, Trusted, Muted, Restricted, Banned, Blacklist, Warned, Quarantine, Suspicious, Moderators («mod»), Allowed bots, Banned words, Allowed words, Allowed links, Blocked links, Allowed forward sources, Blocked sticker packs, Blocked name patterns. Per chat, up to 2,000 entries each, up to 50 added per message. |
| Punishing lists | Muted / Restricted / Banned / Blacklist / Quarantine mirror Telegram: adding punishes, removing lifts, and punishments given by command appear in them. «Warned» is a view of members with active warnings (adding warns, removing clears). |
| Restriction vs. mute vs. quarantine | Mute: nothing can be sent. Restriction: text only (no media, stickers, polls, links previews). Quarantine: muted until an admin releases it (no default end). Blacklist: banned now and again on every join. |
| Default durations | A command without a duration means «until lifted» (Telegram: forever). Durations from 1 minute to 366 days (Telegram's limits). |
| Who may moderate | The owner: everything. Admins with at least View: warn/unwarn/warns; with Telegram's «Ban users» right also mute, restrict, kick, ban and lifting. «mod» list members (not admins): warn, unwarn, warns, mute, unmute. Nobody can do through Aegis what Telegram wouldn't let them do. |
| Protected members | The owner and admins (Telegram forbids restricting them), Aegis, the person themselves, VIP-list members; «mod» members can't punish each other. |
| Plain-word commands | Count only with a target (reply, @username, id, mention), so chat that happens to start with «بن» or "warn" is ignored. Ordinary members are never answered. |
| Undo | Every punishment except a kick, from the notice's button (creator; admins with «Ban users»; «mod» members for warnings and mutes; restoring a demoted admin needs Full and «Add new admins») or from the panel (Settings level + the same Telegram right). |
| Default steps | 3 warnings → mute 1 day; 5 → ban. Warnings never expire by default; they are cleared after the last step (switchable). |
| Audit Mode semantics | Applies to punishments Aegis decides **on its own**: warning steps, blacklist on join, anti-betrayal. They are recorded (status «audit only») and reported, not done. A command or panel action is a human decision and is carried out. Off by default. |
| Anti-betrayal | Counts bans/kicks of members and demotions of admins, per admin, in a sliding window (default 5 in 60 s; choices 3/5/10/20 and 1 min/5 min/10 min/1 h). One incident per burst. Response «demote» (default) or «alert only». Changing it needs Full; turning it off (or Audit Mode on) notifies the owner privately. |
| Log channel | Any channel/group where Aegis can post **and** the person setting it is an admin (so logs can't be sent to someone else's chat); not the group itself. Categories: punishments, lists, admins & security, settings — all on by default. |
| Telegram-side bans | Recorded as punishments (source «in Telegram»), shown in the Banned list, undoable from the panel; an unban in Telegram closes them. The blacklist entry stays (it is Aegis's own rule). |
| Names of members | Aegis keeps the name of members it punishes or sees punished, so lists, notices and logs show names instead of ids. |
| Exports | CSV, UTF-8 with BOM (opens correctly in spreadsheet apps), times in UTC, sent to the person's private chat. Exports are logged. |

## Phase 4

| Topic | Decision |
|---|---|
| The 43 locks | **Media 14**: photo, video, GIF, sticker, animated/video sticker, file, music, voice, video message, contact, location/venue, poll, dice/game emoji, story. **Text & links 13**: text messages, links, invite links, hidden (text) links, @usernames, mentions of members without username, hashtags/cashtags, commands for other bots, e-mail, phone numbers, formatting, spoilers, premium emoji. **Content 10**: banned words, blocked sites, blocked sticker packs (Dec 6), emoji flood, long messages, repeated characters/words, Persian/Arabic script, Latin script, Cyrillic script, CJK. **Behaviour 6**: forwards, inline bots, posting as a channel, adding bots, service messages, edited messages. |
| Defaults | Every lock off; when turned on: delete, no punishment, standard notice, logged, trusted and moderators exempt, sensitivity medium, everyone. |
| Always exempt | Admins (from the admin list, kept current by Telegram's updates), Aegis, the anonymous admin, the linked channel's own posts, VIP-list members. The service lock applies to every service message regardless of who caused it. |
| Several locks match | The message is deleted if any of them says delete; the strongest punishment wins (ban > kick > restrict > mute > warning); one notice (the strongest lock's text); one log line naming all of them. |
| Who may set locks | Settings level; choosing mute, restrict, kick or ban also needs Telegram's «Ban users» (or being the creator). |
| Language rule | Script share of letters ≥ 70 / 50 / 30 % (low / medium / high) **and** at least two words in that script, or ≥ 90 % of the message; links, usernames, tags, commands, e-mails, phones and code are ignored. One foreign word in a mixed message never triggers. |
| Sensitivity meanings | Links / blocked sites: clickable only · + typed URLs · + disguised domains. Hidden links: deceptive only · any. Commands: only addressed to other bots · any not Aegis's. Banned words: whole words · + stretched («spaaam») · anywhere. Emoji: > 10 / 6 / 3. Long: > 2000 / 1000 / 500 characters. Repeat: 15/10/6 same characters or 6/4/3 same words in a row. Forwards: channels · + groups and bots · everything. |
| Notices | Standard text, or the admins' own (≤ 300 characters, `{user}` and `{lock}` filled in, HTML escaped). Each new lock notice deletes the previous one; at most one per 5 s per chat. |
| Bots lock | Removes bots added by non-admins (kick: ban + unban), except usernames on «Allowed bots»; the lock's punishment applies to the person who added them. |
| Edits | Every edit is checked against the content locks; the edit lock deletes any edited message. |
| Audit Mode | Locks are automatic, so in Audit Mode nothing is deleted or punished and nothing is posted in the group; the catch is recorded («audit only») and logged. |

## Phase 5

| Topic | Decision |
|---|---|
| Modules | Eight, all off by default: anti-link, anti-ads/tabchi, anti-flood, anti-raid, captcha, quarantine, suspicious content, risk score — plus emergency lock, read-only mode and federations. |
| Order | Locks run first, then security, then commands (a message a lock or security deletes is not executed as a command). Exempt: admins, Aegis, the anonymous admin, the linked channel's posts, VIP and trusted lists. |
| Defaults | Anti-link: delete, no punishment. Anti-ads: delete + mute 1 day, «new» = 10 min. Flood: 5 messages in 5 s or the same message 3×, delete + mute 10 min, punished once per window. Raid: 10 joins in 60 s → captcha for 30 min. Captcha: emoji buttons, 3 min, unsolved → kick, 2 tries. Quarantine: text only for 1 h. Suspicious: all checks, delete. Risk: medium (alert 40, act 70), mute 1 day. |
| Who may | Module settings: Settings level (punishments above a warning also need «Ban users»). Emergency lock / read-only: anyone with «Ban users» or the creator (command or panel). Captcha approve/remove and ending a lock from its message: admins with «Ban users». Risk feedback: Settings level. Federation create/join/leave: Full level; manage: its owner; /fban /unfban: owner and fed admins. |
| Restoring permissions | Before locking, the chat's permissions are read and saved; the same permissions are set back when the last lock ends (several locks at once restore only once, to the original). |
| Risk signals and weights | 18 signals with fixed default points (see `core/signals.js`); feedback multiplies the weights of that alert's signals ×1.1 (right) or ×0.8 (wrong), bounded 0.3–2×, per group, resettable. «Wrong» also undoes the punishment. |
| Audit Mode | Security is automatic, so in Audit Mode nothing is deleted, punished, locked or captcha'd; it is recorded and logged. Commands (/lockdown, /fban) are human decisions and still work. |
| Federations | One federation per group; up to 50 groups and 20 admins per federation; joining needs the owner's join code and the group's own Full admin; a fed ban bans at once in every member group where Aegis can ban, and again on join/message/join request. |
| Memory | Flood counters, media and ad fingerprints are kept 1 day; risk alerts 30 days; finished captchas 7 days. |

## Phase 6

| Topic | Decision |
|---|---|
| The 26 advanced settings | **Cleanup 8**: delete join notices, leave notices, pin notices, title/photo notices, video-chat notices, commands Aegis acted on, other bots' messages; Aegis's notices vanish after (off / 1 min / 5 min / 15 min / 1 h). **Messages 7**: slow mode (off / 10 s / 30 s / 1 min / 5 min), max lines (10 / 20 / 50), max mentions (3 / 5 / 10), no CAPITALS, no junk, edits allowed for (1 min / 5 min / 1 h), members' media vanish after (1 h / 6 h / 1 day). **Commands 6**: rules, rules button under the welcome, members' commands, answer in private, `@admin` calls admins, anonymous admin's commands. **Join & identity 5**: remove members' bots, join requests (admins decide / approve all / decline all), name-change alerts, title lock, bot-added alerts. |
| The 26th setting | Was planned as the CAS spam-list check; CAS now needs a personal API key (see NOT_BUILT), so «Remove members' bots» took its place: a bot added by a non-admin is banned at once (so it can't simply be re-added), the admins are told; admins may add bots. (The Phase 4 bots lock does the same per lock settings, with exceptions and a punishment for the adder; this setting is the simple switch.) |
| Defaults | Everything off except: rules button, members' commands, `@admin` calls, bot-added alerts, removing the previous welcome, reports (to the admins privately), event types (once an event channel is set). Join requests: the admins decide. Linked-channel posts: kept. Time zone: from the group's language. |
| Extras | Welcome and goodbye (own text ≤ 1000 / 500 characters with `{name}` `{mention}` `{group}` `{count}`, link buttons as in broadcasts, previous welcome removed, after the captcha, none during a raid, no goodbye for someone an admin removed). Forced join: up to 3 channels/groups where Aegis is an admin, a passed check trusted 10 min. Forced add: 1, 2, 3, 5 or 10 people (counted from Telegram's «X added Y» notices since Phase 6). Scheduled cleanup: up to 5 times a day; what: everything / media only / notices only. Night lock: one window a day, may cross midnight. Message length: min 2/3/5/10, max 200/500/1000/2000/4000 characters (the minimum applies to text messages only). |
| Exempt | Admins, VIP and trusted members are never caught by these rules; Aegis's own messages and the linked channel's posts neither. |
| Order | Locks → service-message handling (topics, forced-add counting, title lock, linked posts, notice deletion) → security → advanced message rules (bots, edits, read-only topics, forced join, forced add, slow mode, length, lines, mentions, CAPS, junk) → member and moderation commands. The first rule that deletes a message ends the checks for it. |
| Notices | All advanced rules share the locks' rolling notice (each new one deletes the previous, at most one per 5 s per chat), and are logged to the log channel under «locks». |
| Reports | `/report [reason]` (or «گزارش» …) as a reply; one per member per minute; not on admins, Aegis or oneself; the /report message is deleted; the admins get the reported text (≤ 300 characters), a link to the message (supergroups) and buttons; the first admin to act closes it for everyone; mute = 1 day; mute/ban need «Ban users». |
| Who may | Changing any advanced setting or topic: Settings level. Viewing: View level. Confirming an anonymous admin's command: any admin (it runs with their own access). Handling a report: admins with «Ban users» for mute/ban, any admin for delete/ignore. |
| Times | 24 fixed UTC offsets, plus 10 zones with summer time whose rules are written into the bot (EU at 00/01/02, US and Canada Eastern to Pacific, Egypt, south-east Australia, New Zealand: «region:standard offset»); a time planned across a change keeps its local time. «auto» follows the group's language (French, German and Spanish: the EU at +01:00, Ukrainian: the EU at +02:00, the others a fixed offset). Times are entered as «03:00, 15:30» or «۳:۰۰ و ۱۵» (Persian digits and «و» understood); the night window as «23:00 - 07:00» (or «تا»). |
| Topics | Topics Aegis has seen or created are listed; «read-only» is Aegis's own (members' messages there are deleted), closing uses Telegram's close. Delete asks first. |
| Audit Mode | Every advanced rule that deletes, removes, locks or restores the title only records and logs. Human actions (reports, «clean now», confirming an anonymous command) still work. |

## Phase 7

| Topic | Decision |
|---|---|
| Channel panel | Own sections: join requests, members, invite links, fakes, posts, alerts, discussion group, direct messages, extras, backups, crisis; shared: lists, punishments, anti-betrayal, Audit Mode, log channel, admins, access levels, language, change log. Group-only sections are hidden for channels. A 📊 channels dashboard lists every channel a person manages. |
| Join requests | Order: VIP (approve) → blacklist / ban list → known fakes → suspicious name or bio → burst limit → captcha → the rule. Defaults: the admins decide, suspicious names declined, burst limit 30 a minute (pause 30 min), captcha off. Captcha mode and time come from the security captcha settings (button by default, 3 min, at most 5 min — Telegram's limit). As guard bot Aegis answers within Telegram's 10 seconds (Mini App, or «queue» to leave it to the admins). In Audit Mode Aegis doesn't decline on its own. |
| Look-alikes | A name whose letters (after look-alike folding) equal the channel's title or an admin's name, a username that folds to the channel's username, links or invisible characters in the name, look-alike letters, scam words in the bio, a name containing an entry of the «names» list. Joins: reported (default) or removed (kick: the person can come back). |
| Alerts | To the log channel (category admin / security, when set) and the creator's private chat. Powerful rights: add admins, change info, delete messages, ban users, invite users. Changes made through Aegis's panel are not alerted (they are in the change log). Edit alerts are off by default; admin, info and Aegis-rights alerts on. |
| Posts | Archive on by default, 90 days, 20 versions per post. Edit lock off by default; when on, an edit later than the grace time (default 5 min) is put back to the version before it. Approval off by default; approvers are the creator and Full admins; Settings admins writing through Aegis need approval. Scheduled posts: up to 30 days ahead, in the channel's time zone. Waiting queue: 50 posts. |
| Discussion group | Its protections are settings of the channel, applied in the linked group (learned from getChat or the first automatic forward). «First comment» bots: comments within 30 s after a post from accounts that joined the group less than a day ago (or never seen joining). Admins of the group or the channel, VIP and trusted members are exempt. |
| Direct messages | Rules (when the filter is on): blocked senders (blacklist or ban list), suggested posts with links (declined), known fakes, scams or dangerous files, links, more than 10 messages a minute. Offending messages are deleted; scam alerts go to the owner. |
| Crisis | Needs Full access (demoting also needs «Add new admins» for the person and Aegis). Saves the request rule, approval, edit lock and grace time, and each demoted admin's rights; «End crisis» restores those and unlocks the discussion group. |
| Backups | A JSON file of the settings (not the log or backup chats, not locked titles), configuration lists (not punishment lists) and, for groups, locks and security. Restoring needs Full access, checks the kind of chat and the version, validates every value again, and asks first. Copying older posts: 50 ids per step, once a minute or per button. |
| Members | Remove = kick (ban and unban), ban and unban go through the punishment engine (logged, reversible). Needs Settings level and «Ban users» (or the creator). |
| Invite links | Named «Aegis N»; expiry never / 1 h / 1 d / 7 d; limit none / 1 / 10 / 100 / 1000; approval and a limit can't be combined (Telegram). 50 live links per channel. |
| Dashboard | Channels where the person has View access; member counts refreshed when older than an hour (5 per view). Cross-posting: up to 10 channels, each checked live. |

## Phase 8

| Topic | Decision |
|---|---|
| Statistics | On by default for every registered group: per member (messages, points, thanks, streak, first and last seen), per day (messages, media, active members, joins, leaves; kept 400 days) and per hour of the day (in the chat's time zone). Only members' messages with content count (not bots, not messages sent as a channel, not service messages); a message removed by a lock or the security never counts. |
| Points | Off by default. 1 point per message (choices 1 / 2 / 5) of at least 3 characters or with media, at most once a minute (choices 0 / 30 / 60 / 300 s). A thanks gives the thanked member as many points as a message, a giver at most once a minute, never to bots or oneself. Level n needs 5·n·(n+1) points (max level 100). Admins give or take 1–1000 points as a reply. Announcements on by default. |
| Badges | Ten automatic badges (checked at level-ups and at 1, 100, 1,000, 10,000 messages, every 50 messages and at 7- and 30-day streaks) and up to 20 of the group's own (an emoji and a name up to 24 characters), given by Settings admins; removing one removes it from everyone. |
| Contests | Settings level. Default 1 day and 1 winner. Raffles: only current members (checked live), at most 5000 entries; drawn from a secret number (its SHA-256 posted at the start), drand's quicknet round at the end time and the ascending ids — the proof file is posted with the result; drand unreachable → the sweep waits up to 10 minutes, then draws without it. Activity: every counted message of a member is a point; ties go to who wrote first. Quiz: messages during the quiz are attempts (they count as taking part). A discarded draft disappears; a cancelled contest stays listed. |
| Polls | Settings level. Up to 10 answers (Telegram allows 12), 300-character question, 100-character answers, duplicates dropped. Anonymous by default. Closing time none / 1 h / 1 d / 3 d / 7 d. A quiz has exactly one right answer and no multiple answers. |
| Questions | On by default; anonymous questions off. A question goes to at most 10 admins who started Aegis (View level or more). Answering and closing: View; publishing: Settings; blocking: Full. One question per member and group every 5 minutes; 1000 characters. |
| Appeals | On by default. Warnings, mutes, restrictions, quarantine, bans and blacklist bans can be appealed (not kicks or demotions), once per punishment, while it is active. Deciding needs «Ban users» (or the creator). |
| Review | «Review all» off by default; it sends punishments given with Aegis's commands by admins below Full access to the Full admins who started Aegis. From the panel a Full admin can uphold or overturn any recent decision (30 days). Overturning undoes the punishment and tells the moderator. |
| Health score | Growth 25 (net subscribers in 7 days: +2 % or more → 25, none → 15, −2 % or worse → 0), engagement 30 (reactions + comments per post per 1,000 subscribers in 14 days: 20 or more → 30), posting 20 (days with a post in the last 14: 10 or more → 20), safety 25 (Aegis has its rights 10, no admins appointed outside Aegis 5, no crisis 5, a protection on 5). Grades A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40, E. |
| Command words | Words work only as the whole message (so ordinary chat is never taken for a command): «امتیاز من» / "my points", «برترین‌ها» / "leaderboard", «امتیاز بده ۱۰» / "give points 10", «پرسش از مدیران» / "ask the admins", «سوال ناشناس» / "anonymous question", «اعتراض» / "appeal" (private), and the same in Russian, Chinese and French. |
| Module cap | The platform refused a deploy of 104 modules. Small modules were merged (no behaviour change): duration → clock, csv → util, health → levels, modparse → commands, steps → settings, buttons → content, bot → tg, admin_actions → a section of betrayal, the six Phase 8 data modules → sections of engines/social.js, ui/qa → a section of ui/social.js, panel_qa and panel_analytics → sections of panel_social.js. 88 modules now; the static test fails above 95. |

## Phase 9

| Topic | Decision |
|---|---|
| The 30 fun features | Without the spec's list, Aegis's own 30 in six groups. **Dice** (Telegram's animated dice): dice, darts, basketball, football, bowling, slot machine. **Luck**: coin flip, random number, choose for me, magic 8-ball, fortune cookie. **Social**: love meter, rate anything, truth, dare, would-you-rather poll, actions (hug, pat, high-five, wave, cheer), couple of the day. **Daily**: member of the day, birthdays, daily bonus, quote. **Games**: guess the number, quick math, word scramble, typing race, trivia quiz, quick click. **Duels**: rock-paper-scissors, tic-tac-toe. |
| Spy (Dec 7) | No spec. 3–12 players, one spy; the place is one of 40 everyday places (airport, bank, beach … amusement park), written for this project in all 13 languages, each player reading it in their own language; the spy chooses among eight (the right one and seven others at random). Talk ≈ 5 min with the vote open all the time; a single top name is out (a tie or no votes: nobody — the spy wins); the spy's last chance ≈ 1 min. Any guess ends the game. Ended by hand: the spy and the place are shown, nobody gets points. Points (2 by default) to every winner. Same lobby, rules for who may start and the games table as Mafia. |
| Mafia (after the release) | No spec. 5–15 players; mafia 1 (5–6 players), 2 (7–9), 3 (10–12), 4 (13–15), one doctor (may protect themselves), one detective (answered at once, privately); the rest citizens. The mafia's victim is their most chosen (a tie: at random). A day vote needs a single top name with more votes than «skip»; otherwise nobody is out. Night ≈ 90 s, day ≈ 150 s, lobby 10 min, 10 rounds then a draw. Whoever opened the game or an admin can start, cancel or end it. The game's points (5 by default) go to every member of the winning side, the dead too. Uses the games table — no new table. |
| Currency prices (after the release) | The owner asked for prices «in the currency of the language the member chose». A member's own choice (the 💱 button; kept only when chosen in private) comes first, then the language they chose, then the chat's. Language → currency: fa toman, en US dollar, ru ruble, zh yuan, fr/es/de euro, uz som, uk hryvnia, id rupiah, pt Brazilian real, tr lira; Arabic is spoken in many countries, so it starts with the US dollar and the button offers riyal, dirham, dinar and Egyptian pound. Toman: tgju.org's free-market JSON (rial ÷ 10, a few minutes late, the day's change from tgju); the official rate (about two-thirds of the market's) is never used. Other currencies: fawazahmed0's currency-api (daily; jsDelivr, then pages.dev), then open.er-api.com — daily, so no change is shown. Cache: 5 minutes for tgju, an hour for the daily rates; a copy up to two days old is shown with a warning when the sources are down. A group answer uses the asker's currency, and only the asker can press its buttons; there a choice changes that message only. It is a fun feature (switch, who, cooldown 30 s, 10 a day) in a new group «🧭 Handy info». |
| Weather (after the release) | Open-Meteo for both the place search (geocoding) and the forecast: free without a key for non-commercial use (CC BY 4.0, credited under every forecast), names in the member's language where it has them. Metric units only (°C, km/h). No cache: each request is one search and one forecast, already held back by the feature's cooldown and daily limit. A member keeps one city (`aegis_users.city`, JSON of id, name, region, country and coordinates); saving works from a group too, since the city is the member's own. A word followed by more than three words is ordinary chat, not a place. |
| Yalda night fortune (after the release) | The owner asked for «the Yalda fal Iranians take». The custom is reading Hafez with a wish on the night of 30 Azar, so /yalda is a Hafez reading framed for Yalda (one of seven lines about the night, a wish at the end); the jug fortune (fal-e kuzeh, a token drawn from a jug while a dobeyti is recited — a custom of Yalda in some regions and of Chaharshanbe Suri) uses the 366 dobeytis of Baba Taher already in the project. It stays in the /fal menu all year rather than appearing only near Yalda (no scheduler, and people also read it for fun); the countdown starts 40 days before. The date is the Jalali 30 Azar in the chat's time zone. The bare word «یلدا» is not a command, since Yalda is a common name. |
| Per-feature settings | One setting each: on/off, who (everyone or admins), cooldown 0 / 10 / 30 / 60 / 120 / 300 s, daily limit per member 0 (none) / 3 / 5 / 10 / 20 / 30 / 50, points for a win 0 / 1 / 2 / 5 / 10 (games and dice; needs Phase 8 points on). All on by default with modest limits (e.g. dice 30 s and 20 a day; guess 5 points). |
| Chat-wide limits | Fun on by default; at most 10 fun commands a minute in a chat (choices 5 / 10 / 20 / 30 / off), silently ignored beyond; fun replies can delete themselves after 1 min / 5 min / 1 h; admins skip the per-member limits (switchable). A refused command answers once with the wait or «enough for today» (also within the chat limit). |
| Words as commands | Only as the whole message, or followed by valid arguments (e.g. «انتخاب کن چای، قهوه»); otherwise the message is ordinary chat. Everyday words were avoided (e.g. Russian «хочу правду» rather than «правда»). |
| Fairness and stability | Love meter, ratings, the couple and the member of the day come from a hash of the people/text and the local day, so they don't change when asked again the same day. The couple/member of the day are picked among members who wrote in the last 7 days (Phase 8 counts). |
| Games | One game of each kind per chat at a time. Guess: 10 min, one guess per member every 3 s, «higher/lower» replies. Math, scramble, typing: 3 min. Trivia: Telegram's quiz, open 60 s; the first right answer (from the poll answers) wins. Quick click: 2 min, a wrong tap puts the member out. Duels: must be accepted; 10 min; picks in rock-paper-scissors are hidden until both chose. Content (questions, words, sentences, dares…) per language in `locales/<lang>/funlist.json`. |
| Typing race anti-cheat | The sentence shown carries invisible word joiners (U+2060); a pasted copy contains them and is ignored. |
| Birthdays | Month-day in the chat's calendar: Persian (Jalali) for Persian chats, Gregorian otherwise (switchable). Greeted once a year on the first message of the local day; `/birthday off` removes it. |
| Daily bonus | 1–10 points once per local day; needs points on. |
| Media tools | On in groups by default, for everyone, 10 uses per member per day (3 / 5 / 10 / 20 / 50), 5 s between uses; private chats: 50 a day, 2 s apart. Only the member who asked can press a tool's buttons. Jobs (the file a tool works on) are kept a day. |
| Sticker packs | One pack per member, named `a<id>_by_<bot>`, title «My Aegis stickers»; stickers 512 px PNG, ≤ 256 colors (dithered) to stay under 512 KB; the 120 newest kept (the oldest is removed when full). |
| Image sizes | Tools use Telegram's photo size closest to 800 px (≤ 1280 px), output JPEG quality 88; circles as PNG files; GIF frames ≤ 360 px, up to 10, 0.5 / 1 / 2 s each, one shared palette with ordered dithering. |
| OCR and QR in the Mini App | Tesseract.js 5.1.1 and jsQR 1.4.0 from jsDelivr (Apache-2.0), run on the member's device; languages by the member's language (+ English). The endpoint gives a photo only to the member whose job it is. |
| Security checks | Two more checks in «suspicious content», on by default whenever the module is on: QR codes in photos whose link is not on the allowed-links list, and PDFs with JavaScript, launch actions, embedded files or rich media. Signals for the risk score: «qr_link» 40, «pdf_active» 50. |
| Module cap | 94 modules after Phase 9 (6 new: core/files, core/image, engines/fun, ui/fun, ui/media, endpoints/media). |


### After the release — fortune telling and fonts (the owner's request)

| Topic | Decision |
|---|---|
| Six more features | Group **🔮 Fortune telling** (`fal`): Hafez, tarot, horoscope, name numbers, coffee cup, and the fortune cookie moved here from Luck. Group **🔠 Text**: fonts. 36 features in eight groups; each has the same settings as the others. Defaults: on, everyone, 30 s cooldown and 10 a day (coffee 60 s / 5, fonts 10 s / 20). |
| The words | «فال» alone opens the /fal menu (it used to be the fortune cookie, which is now «فال کلوچه» / «فال شیرینی»). Persian: «فال حافظ», «فال تاروت» / «تاروت», «طالع» / «طالع بینی» / «فال روزانه» / «فال ماه تولد», «ابجد» / «فال اسم» / «عدد اسم», «فال قهوه», «فونت» / «فونت ساز»; the other languages have their own words. |
| Buttons | A reading's button runs the command again for **whoever presses it**, under that member's own cooldown and daily limit (shown as an alert instead of a message); the sign button only changes the buttons of that message. |
| Hafez text | The 495 ghazals of Ganjoor's edition of the Divan (the Qazvini–Ghani numbering, `ganjoor.net/hafez/ghazal/sh<n>`), with their diacritics, public domain. Stored compressed (raw deflate + base64, 10 chunks of 50) in `lib/data/fal.js`, built from `data/hafez.json` by `scripts/build-fal.mjs` (checked by `npm test`); a reading inflates one chunk. |
| Hafez interpretations | One interpretation per ghazal (131–241 characters), written for this project in Persian — the usual way a «فال حافظ» is read: what the ghazal says to the one who made a wish. In other languages the poem and its interpretation stay Persian, with a label saying so. |
| Tarot | The Rider–Waite–Smith deck (Pamela Colman Smith, 1909, public domain): the 500 px pictures on Wikimedia Commons, sent by URL (Telegram fetches them); a text reading if the picture can't be sent. A card is reversed 3 times in 10. Yes/no: upright yes, reversed no; the High Priestess, the Wheel of Fortune, the Hanged Man and the Moon say «maybe». Names and upright/reversed meanings written for this project, in all 13 languages. |
| Horoscope | Not astronomical: general texts (20 for love, 20 for work and money, 12 for health, 20 pieces of advice, 12 colours) picked by a hash of the sign and the local day, so a sign reads the same for everyone all day and changes the next day. Tropical zodiac dates; Persian chats show the Persian month (Farvardin = Aries … Esfand = Pisces). A date without a year uses the group's birthday calendar; a first number above 12 is the day (`21.03`). |
| Name numbers | Abjad: the standard values (ا 1 … غ 1000; پ چ ژ گ count as ب ج ز ک, ة as ه, ى/ئ as ی); diacritics, ZWNJ and kashida ignored. Latin: the Pythagorean table (A = 1 … I = 9, J = 1 …). Cyrillic: the 33 Russian letters in order, 1–9 repeating. The script most of the name is in decides the table. Reduced digit by digit to 1–9, stopping at 11 and 22. |
| Coffee cup | 30 symbols in all 13 languages; three different ones drawn at random. The reading says it is symbolic. |
| Fonts | Input: up to 40 characters (or the text of the replied message), control and direction characters removed. **One message** with a button per page — ✨ combinations (first), ✍️ Telegram, 🔤 fonts, 🎭 look-alikes, 〰️ lines and marks, 🌙 Persian, 🖼 frames — showing only the pages that apply to the text; a page longer than about 3,600 characters is split, with ◀ ▶. The text is read back from the message's first line (between direction isolates), so nothing is stored; only the member the message answers can turn pages. Telegram styles are HTML (they stay when forwarded or copied inside Telegram); everything else is in copy-on-tap code boxes. 12 Telegram styles + 6 over Latin fonts + 4 over Persian styles; 25 Unicode alphabets; 6 look-alike sets (only left-to-right letters, so a word is never turned around); 15 combining marks and 6 signs between letters; 16 Persian styles (kashida with or without marks/signs, marks on every letter, ZWNJ between letters, spaces); 30 frames; 36 Latin and 16 Persian combinations chosen to look good. Fonts and marks leave Persian letters alone, and Persian styles leave Latin alone, so mixed text works. |
| Fonts — the 🎨 Special page | Added later as a page of its own (the owner's choice), so the other pages stay as they were: Telegram's folding quote and a code block with a language (Python, for its colours); accented letters, English Braille (digits after ⠼), Cherokee, Ethiopic, Yi and Canadian-syllabics look-alikes (left-to-right scripts only); glitch text in two strengths — marks above, through and below each letter, drawn from a seed of the text so the same text always gives the same glitch; six more marks; 14 Latin and 16 Persian combinations with 12 new frames; 7 more Persian styles. 225 styles in all. |
| Module cap | 94 modules: `lib/data/fal.js` is new; `engines/events.js` was merged into `engines/logs.js` (section `events`). |

### After the release — more readings, symbolic hours, number meanings (the owner's request)

| Topic | Decision |
|---|---|
| 22 more features | Fortune telling (`fal`, now 20 readings): birth month, Chinese zodiac, life path, weekday of birth; playing cards, runes, I Ching, dice fortune, Lenormand; istikhara with the Quran, istikhara with prayer beads, the prophets' fortune; Khayyam, Baba Taher. New group **🕰 Symbolic hours** (`hours`): the hour now, mirror, reversed, triple, angel numbers, sequences, repeating numbers. New group **🔢 Number meanings** (`numbers`). 58 features in ten groups, the same settings as the others; defaults on, everyone, 30 s / 10 a day (the hours and numbers 10 s / 20; istikhara, prayer beads and prophets 60 s / 5). Fun lists show fortune telling, hours and numbers as one line each; /fal lists every reading with a button. |
| Symbolic hours | Mirror = hh:hh (24), reversed = hh:(hh backwards) (13), triple = minutes repeating the hour's last digit (13), all computed from the clock so no list is typed in by hand. The 24 mirror-hour meanings are the owner's own texts (Persian, used word for word; translated for the other languages). «The hour now» uses the chat's time zone (Phase 6), or the language's default. A time is `11:11`, `۱۱:۱۱`, `11.11` or `1111`. |
| Number meanings | Every repeated number 00–99, 000–999 and 0000–9999 has its own meaning (by its digit), plus 1010, 1212, 1122, 1221 and ten sequences (123 … 12321). Any other number up to six digits gets its kinds (rising, falling, palindrome, pairs …), its digits and their root (1–9) with that number's meaning. |
| Birth readings | Dates: `d.m.y`, `y/m/d`; a year below 1700 is Persian and converted to Gregorian (round-trip checked against `core/clock.js` for 1300–1480 AP). Birth month: the tropical sign of the date (or of a month or sign name, or the saved birthday), with character, love, work, strengths, weaknesses, lucky colour, stone, day and number. Chinese zodiac: the year starts at the lunar new year, from a table of its dates for 1900–2100 (the second new moon after the winter solstice in Beijing time, with the leap-month rule and Beijing local time before 1929, computed for this project and checked against 71 published dates; outside the table, 4 February); a year given alone says on which day that Chinese year began; element by the year's last digit; how this year treats the sign (the same sign, a clash, the best trine, a good match, neutral). Life path: the digits of the whole date reduced, keeping 11, 22 and 33. |
| Drawn readings | Playing cards: 52 cards, each with its own meaning. Runes: the 24 Elder Futhark runes; the eight that look the same upside down are never reversed, the others reversed 3 times in 10. I Ching: the three-coin method (heads 3, tails 2 — 6 and 9 change), the King Wen number from the two trigrams, the 64 hexagram names and readings, and the hexagram the changing lines lead to. Dice fortune: the old reading of the sum of three dice (3–18). Lenormand: the 36 cards, three read together. All texts written for this project, in all 13 languages. |
| Istikhara with the Quran | The usual method: a random right-hand (odd) page of the 604-page Medina mushaf and the first verse on it. Text: Tanzil (tanzil.net), Uthmani, copied as published (the basmala that opens a surah is not shown as part of its first verse). Translation fetched once per reading from the free api.alquran.cloud — fa: Makarem Shirazi, en: Saheeh International, ru: Kuliev, fr: Hamidullah, zh: Ma Jian; if it can't be loaded the verse is shown alone. Aegis shows the verse, the traditional way of reading it (mercy and good news: good; punishment and warning: better not; neither: in between) and a link to Quran.com — **it never gives a verdict of its own**. |
| Prayer beads and the prophets | Prayer beads: a random number of beads (1–99) counted two by two; one left is «good», two «better not» (the common rule). The prophets' fortune: one of 24 prophets named in the Quran with a short message from his story (a folk custom; it says so). |
| Khayyam and Baba Taher | The 178 quatrains of Khayyam (`ganjoor.net/khayyam/robaee/sh<n>`) and the 366 dobeytis of Baba Taher (`ganjoor.net/babataher/2beytiha/sh<n>`) as Ganjoor publishes them, public domain, with an interpretation of every poem written for this project in Persian (52–119 characters, the way a «فال» is read). Stored compressed in `lib/data/fal2.js` (chunks of 60), built from `data/khayyam.json` and `data/babataher.json`. |
| Module cap | 95 modules: `lib/data/fal2.js` (the Quran pages, surah names, Khayyam and Baba Taher) is new. The platform refused 104; 95 is the limit `test/static.mjs` now enforces. |

### After the release — /echo, access modes, films and books, tests, dreams, puzzles (the owner's request and list)

The owner sent a long list of entertainment ideas (written for another bot's plan). Everything that fits
Aegis and is free was built **into Aegis**; nothing outside `aegis/` was touched. Ideas that repeat an
existing feature were not built twice (see NOT_BUILT.md for the full list and reasons).

| Topic | Decision |
|---|---|
| 35 more features | 93 features in fourteen groups. New groups: **🎬 Films, books and music** (`culture`), **🧠 Mind and personality** (`mind`), **🌙 Dreams** (`dream`), **🧩 Puzzles** (`puzzle`). Added to old groups: /echo (Text); /order, /lottery, /vote, /decide (Luck; /wheel became a word for /choose); /deepq, /dateidea, /likely, /lie (Social); /challenge (Daily); /weekly, /universe, /lovefal, /jobfal (Fortune telling). Defaults: on, everyone, 30–60 s cooldown and 5–30 a day; the race games give 1–2 points for a win. |
| Access mode per group | Each of the 14 groups has a mode (`fcat_<group>`, default «everyone»): everyone · special members only · the owner and admins only. It is checked before the feature's own «who» setting, so both apply. Special members are a new member list, `fun` (🎟, no effect of its own), filled by the owner and admins with `/special` / `/unspecial` («عضو ویژه» / «حذف ویژه») as a reply, or in the panel. Admins always pass. A button pressed by someone the mode excludes gets an alert; a command is ignored quietly (no reply in the chat). |
| /echo («بگو») | Up to 4,000 characters (the only fun command allowed past 300). The command message is deleted (Aegis needs «delete messages»; without it the command stays), the text is sent with its formatting (entities shifted), as a reply to the message the command replied to — not to a forum topic's root. Default **admins only**, because a member could otherwise make Aegis «say» anything; an admin can open it to everyone. Each echo is written to the audit log with who sent it. |
| Film lines | 64 short famous lines (one sentence or two), each with the character, the actor, the film and its year — quotations with their source, never longer passages or scripts. The line is shown in its original language; a chat in another language also sees a translation written for this project, and a link to search the film on IMDb. |
| Book excerpts («تیکه کتاب») | 45 excerpts, **only from works in the public domain**: the author died before 1956 (life + 70) and the work was published before 1930 (the United States' rule) — or the work is Iranian (Iran protects life + 50 and Iranian works are not protected in the United States); `npm test` checks every excerpt against this rule. Each names the author, the work and its year; a chat in another language also sees a translation written for this project. |
| Recommendations | Built-in lists — 161 well-known films, 133 songs and pieces, 125 books — each with its genres, original language and director, artist or author. `/movie`, `/music`, `/book` pick at random, by a genre, a language or a person given as text (in any of the 13 languages), or by buttons. Only titles and facts are stored, no copyrighted content. No outside service, so the lists don't grow by themselves. |
| Personality tests | 12 short self-tests (6–12 questions with buttons): 16 types (four axes, MBTI-style, not the official MBTI), Enneagram, attachment style, self-esteem, introversion, emotional intelligence, love language, risk, decision style, jealousy, lifestyle, memory. Each result says it is a self-reflection for fun, **not a psychological assessment**. Answers live in the buttons' data (nothing stored); only the one who started a test can answer it. |
| Spiritual games | Spirit animal, aura colour, chakras, a past-life story (built from parts), an energy check — symbolic and imaginative, and each says so. /match: one person answers 8 questions, a second answers the same ones, Aegis counts what matches. /knowme: one person answers 6 questions about themself, then friends guess. |
| Dreams | A dictionary of 92 symbols, each with keywords in all 13 languages (Persian suffixes such as «ام»/«م»/«ها» allowed; keywords of two letters or fewer only as whole words) and a symbolic meaning; the meanings are general, from common dream-symbol traditions, and the reply says so. /lucid: a guide and one of several exercises, the same all day. |
| The dream journal | Private chats only (a group never sees it). A new table `aegis_dreams` (user, time, text up to 1,000 characters); the last 50 dreams per member are kept, older ones deleted; «delete all» asks first. Nothing else reads it. |
| Puzzles | Cipher: a word from the language's word list, reversed, shifted one letter in the alphabet, or as letter numbers (Chinese: reversed only). Hangman: the word's letters and others of the alphabet, 21 buttons at most, six mistakes. Emoji films: 76 films from the film list (Iranian, Asian and European ones among them); the title in its original language, English or Persian wins, also without «The» or the part after a colon. Flags: 50 countries, any of their names in the 13 languages. Riddles: 48 classic ones without wordplay that only works in one language (an answer inside a sentence counts). Chain story: replies to the story message, 12 sentences of up to 200 characters, one hour; the starter or an admin ends it. Memory: a sequence of six from nine emojis, then tapped back in order. The genie: 32 animals and 12 yes/no questions, each next question chosen to split the animals still possible; three guesses. Escape room: nine rooms with choices, one way out. The race games run one of each kind per chat; the genie, memory and escape room keep their state in the buttons (nothing stored). |
| Seven more (the owner's second request) | /poem, /travel (Films, books and music), /parallel (Mind), /case, /whoami, /treasure, /codebreak (Puzzles): 100 features. Defaults on, everyone, 30–60 s and 5–20 a day; the four games give 2 points for a win. |
| Famous poems | 64 short passages (one to eight lines) from 64 well-known poems: 21 Persian, 14 English, 8 Russian, 10 Chinese, 8 French, one German, one Spanish, one Japanese. The same public-domain rule as the excerpts (checked by `npm test`). Hafez, Khayyam and Baba Taher are left out because they have their own readings; poems already among the excerpts (Saadi's «Bani Adam», the Masnavi's opening, Pushkin's «I remember a wondrous moment», Dante) are not repeated. Shown as written, with a translation written for this project in the chat's language, the poet's years (BC shown as such) and the poem's year when known. |
| Crime cases | 16 short cases written for this project: a story, three suspects with what they say, three clues, the culprit and why. The clues are opened one by one by anyone; each member accuses once (a wrong accusation puts them out of that case); 15 minutes. In every case one statement is contradicted by a clue, so it can be solved. |
| Who am I | 40 famous people (Iranian and world history, science, art, exploration), four clues each from hard to easy, opened with a button; the first accepted name (any of the 13 languages, inside a sentence if it is one word) wins; 5 minutes. |
| Treasure hunt and code hunt | Treasure: a 5 × 5 field, the distance counts the squares around as 1 (🔥 1 · ♨️ 2 · 🌫 3 · 🧊 4); three digs per member; 10 minutes. Code hunt: four different digits; 🎯 right place, 🔄 right digit elsewhere; one guess per member every 3 seconds; 15 minutes. |
| Virtual travel and the parallel world | 40 real places (10 of them in Iran) with a fact (written for this project), their flag and an OpenStreetMap link (free, no key). The parallel world picks one of 12 jobs, homes, powers, companions and twists by a hash of the member and the day. |
| Answers that are also command words | While a game runs in the chat, a message that is one of its answers (scramble, cipher, typing, emoji films, flags, riddles, who am I) is not treated as a command word, so «ساعت» answers a riddle instead of opening /clock. Slash commands always run. |
| Module cap | Still 95 modules: everything new went into existing modules (`engines/fun.js`, `ui/fun.js`, `data/fal2.js`). |

### After the release — the admins' vote on direct messages (the owner's request)

| Topic | Decision |
|---|---|
| What is voted on | With «📮 Admins vote on publishing» on (off by default), every direct message to the channel that the filters (if on) let through and that Aegis can post — text, photo, video, GIF, file, audio, voice, video note, sticker — except admins' own messages and suggested posts. At most three open votes per sender, so a flood of messages doesn't flood the admins. |
| Who votes, where | The channel's human admins who have started Aegis in private (a bot can't write first), at most 10: each gets a copy of the message and a vote message with ✅ / ❌. Only current admins of the channel can vote; an admin can change their vote until the end. If no admin can be reached, the log channel says so and nothing is published. |
| The result | After 24 hours: published if ✅ > ❌; with no votes, a tie or more ❌, nothing happens (the message stays in the direct messages). The result is applied by the clock's once-a-minute sweep: on time while the outside clock ticks, otherwise on Aegis's first activity after the 24 hours. |
| How it is published | «Publish as»: a forward (the default — Telegram shows the sender as their privacy settings allow) or a copy posted as the channel. The channel's «silent» and «protected» publishing settings apply. If Telegram refuses (e.g. Aegis can't post), the admins and the log channel see why. |
| Storage | Two new tables, `aegis_dm_votes` (one per message) and `aegis_dm_ballots` (one per admin and vote); finished votes are deleted after 30 days. |

### After the release — the quick panel in groups (the owner's request)

| Topic | Decision |
|---|---|
| Why not the full panel in the group | Everything a bot posts in a group is visible to every member: the full panel would show the locks that are off, flood limits, the lists with names and ids, access levels and the change log, and its text prompts would have to be typed in the group. So the full panel stays private, and the group gets a quick panel of low-risk switches. |
| What it has | Fun, media tools, welcome, removing join/leave messages (both switches together), the link lock, the night lock (with its saved hours), the emergency lock (supergroups only), points, questions to admins, reports. |
| Who can use it | «⚡ Quick panel (here)» opens it for the admin who presses (Settings access or more); after that only that admin can press, re-checked live with Telegram on every press; the emergency lock also needs the right to restrict members. |
| How changes are made | Through the same functions as the private panel (settings, the locks engine, the night-lock planner, the emergency lock with its announcement and «end now» button), so the change log, audit and log channel are the same. |
| Clean-up | It deletes itself 5 minutes after the last press (the self-destructing message log, pushed back on each use), or at once with ✖️ Close. |

### After the release — the round of ten improvements (the owner's «add all of them»)

- **Notes and filters**: admins with Settings access manage them; members' plain words that look like a
  command are just messages; a filter answers whole words only, at most once every 3 s in a chat.
- **Setup wizard**: four group types × three strictness levels; a preset changes only what its summary lists
  and goes through the usual logged paths. **Copy settings** needs Full access on the target (like
  restoring a backup) and Settings on the source, both checked live; it copies what a backup holds.
- **Shared blacklist**: 2 other groups by default (choices 2 / 3 / 5), 90 days, active bans and kicks only;
  off by default; «report only» until an admin picks a punishment.
- **Weekly report**: on by default; to admins with Settings access who started Aegis (at most 10); the
  first week starts at the first message after the feature arrived, so nobody gets a report at once.
- **Bot descriptions** are written in all 13 languages and English is the default for other languages.
- **Landing page**: the add-links carry the same admin rights Aegis asks for elsewhere; without a bot name
  in the link the page hides the buttons and says to open it from Aegis.
- **Inline mode**: 40 styles at most, the readings random each time (personal cache of 5 s).
- **Dashboard**: dates in UTC (the stats tables count UTC days); groups only.
- **/tagall**: 7 days, 50 members, 25 a message, 30 minutes between uses; the caller isn't tagged.
- **Heartbeat**: every 10 minutes (the repository is public, so Actions minutes are free); init data must be
  at most 5 minutes old; it signs as the owner because only the owner endpoint may run timed work.
- **Per-chat throttles** live in the chat's own `aegis_chat_settings` rows (keys starting with «_»), never in
  the bot-wide `aegis_kv`.
- **«مسخره‌بازی»** (the owner's request): off by default in every group; members who wrote in the last 7 days,
  others than the asker when there are enough; members can opt out (a list admins can see) — it repeats what
  people type about other members, so the opt-out and the admins' switch are the safeguards; it answers only
  plain questions with «کی»/who and a question mark, never commands; limits are silent (a pattern, not a command).
  When fewer others wrote this week than the question needs, non-bot admins and then the asker fill in (people
  may repeat). The typed switch «مسخره بازی روشن/خاموش» needs Settings level; a member typing it gets no answer.
- **«از ربات بپرس»** (the owner's request): off by default; only the group's creator may change it (it spends the
  bot owner's shared quota); it isn't copied between groups or restored from backups; groups only; Gemini 2.5
  Flash when the key offers it (else the best «flash» text model), with Google Search and no «thinking» for
  quick answers, falling back to a plain request; 300 questions a day for the whole bot, 500 characters each.
  Key checks (after «the key isn't accepted»): the key is taken out of the pasted text; preview, experimental and
  «thinking» models are skipped; a model that runs out of room on the test is asked again with more; a 404 model
  makes Aegis pick another, also later on a real question; a quota error on the test still saves the key (with a
  warning); the reason of the last refusal is kept (without the key) and shown on the 🤖 screen.
- **Reversed tarot pictures**: Aegis downloads the card from Wikimedia Commons once, turns it 180° with its own
  JPEG codec and uploads it; Telegram's file id is kept, so later readings of that card cost nothing. If the
  download fails (Wikimedia sometimes answers 429), that reading shows the upright picture with the «reversed» label.
- **Admins' channel posts** (the owner's request): «may post» = Full level, or Telegram's «Post messages» right
  (or owner) with approval off; with approval on, or with Settings level only, the post goes for approval. A post by
  anyone but the owner is signed by default (text and captions only — stickers, polls and dice can't carry it). The
  owner is told when it is published, not when it waits, and not about a post the owner approved or wrote.
- **«Ask the bot» by the bot's name** (Dec 6, the owner's request): «ایجیس میدونی …» replaces «ربات میدونی …»; in
  every language the bot's name plus «do you know» (Aegis do you know, Эгида ты знаешь, Aegis你知道, إيجيس هل تعرف …,
  a comma after the name allowed); the bot's @username or its Telegram name at the start counts as the name; a
  Chinese question may follow the name without a space. «ربات میدونی» is now an ordinary message.
- **The failure log** (Dec 6, «keep every error from now on»): `aegis_fail_log` keeps every failed Bot API call
  (except answers that are part of normal work: «not modified», «query too old», a member who blocked the bot,
  «message to delete not found»), every outside site that failed, answered 5xx/429 or was slow, and every update
  Telegram delivered again. No time limit; beyond 100,000 rows the oldest go. The same failure within a minute is
  one row with a count. /staff → 🧯 → 🌐 shows it; the CSV holds the newest 5,000 rows. The platform answers
  getWebhookInfo with 403 «restricted», so Telegram's own delivery errors (a 502 from the platform) are seen
  only as the redelivery that follows them; `npx tgcloud webhook` shows the last one.
- **Slow outside sites**: the platform's fetch can't be cut short (no timers, no AbortController, a `timeout`
  option is ignored — checked live). So each call is timed; a 5xx, an unreachable site or a call over twice its
  limit (Gemini 40 s, the mother bot 6 s, the others 8–10 s; a 429 from Wikimedia too) makes Aegis skip that host
  for 1–5 minutes and use the fallback at once (no translation, the upright tarot picture, «no answer» for
  Gemini, the mother bot's report kept for later). The owner's own test of the mother bot always tries.
- **My chats** (the owner's request): two parts, owner and admin; levels and what they allow are explained there;
  enforcement is unchanged (every screen re-checks the level live; group commands follow Telegram rights).
  A chat Aegis is in but never set up (a missed `my_chat_member`) is set up by housekeeping or 🔄 with the same
  defaults as a chat Aegis is added to — Aegis being an admin there means someone chose to add it.
- **Buttons pressed outside a private message** (found in production: presses on an *inline message* come with
  `inline_message_id` and no `message`, and were dropped silently): such a press is handled like one in the
  private chat, with the same checks. **Since Dec 5** that same message is edited in place (`inline_message_id`):
  on Dec 3 every press of the owner came in this way, so each screen arrived as a new message and the panel
  looked broken. Only Aegis puts these buttons on a message and its inline results carry none, so the message
  is one Aegis sent to that person. If the edit fails (a screen with a Mini App button — Telegram allows those in
  private chats only — or a message Telegram no longer lets Aegis edit), the screen goes to the person's
  private chat as a new message, as before. A private-chat button
  pressed in a group (a copy) gets a notice to open the private chat; a language button still saves the
  language. The owner's and the team's buttons stay silent for anyone else.
- **The press log** (`aegis_press_log`, 3 days): every button press with what the person saw («shown» /
  «silent») and the Bot API calls that failed; `aegis_updates.kind` keeps each update's type. For diagnosis
  only — no message text is kept.

## Phase 10

| Topic | Decision |
|---|---|
| Who sees the Super Admin panel | Kept to the build rule: only `AEGIS_OWNER_ID` opens the owner panel (/panel) and uses /status, /shutdown, /activate, broadcasts and forced join. The new management sections (🛠 Management, button in the owner panel) are the owner's; the **bot's team** (up to 20 people the owner adds) opens the same sections through /staff («ستاد», "team"), limited by level. |
| Team levels | 👁 **viewer**: all chats (list, filters, search, details), version, health, errors (list), queues. 🧰 **support**: + re-check a chat with Telegram, an error's details, the audit log and verifying its seals. 🛡 **manager**: + suspend / resume / leave a chat (asks first), a chat's configuration backup file, a text message to a chat, the log as CSV (latest 5000), seal now, pause / resume timed work, run the sweeps now, release stuck locks. 👑 **owner** only: the team, system settings, global backup and restore, the global switch. New members start as viewer. The level is read from the database on every press and every input, so a removed or lowered member loses access at once. |
| Telling team members | A new member who has opened Aegis gets a private note with their level and an «Open the team panel» button, and /staff in their command menu (setMyCommands for that chat); removed, they are told and their menu goes back to the public one. Nobody outside the team gets any answer from team buttons (a silent answer, like owner buttons). |
| Suspending a chat | Stored in aegis_kv `g_suspended` (up to 300 chats), read once per update with the other settings (no extra query). While suspended Aegis ignores the chat's messages, edits, posts, reactions, join requests (a guard bot's query is passed to the admins) and buttons (a toast), and the chat's panel says it is suspended; membership changes are recorded quietly; timed items already due still run. Nothing is posted in the chat. |
| System settings | `g_new_chats` (Aegis leaves a group/channel it is newly added to, after a short notice, unless the owner or a team member added it), `g_fun`, `g_media` (fun / media tools off everywhere; each chat's own settings are kept; the QR and PDF security checks keep working), `g_err_notify` (the owner's private error notices), `g_jobs` (timed work: broadcast chunks and the once-a-minute sweeps; housekeeping and seals keep running). All on by default; every change is logged. `g_log_chat`: a channel for the seals (Aegis must be able to post there; a test post confirms it). |
| Sealed audit log | Every housekeeping run (≤ every 15 min) seals the new rows: up to 1000 rows per seal, 3 seals per run; hash = SHA-256(previous hash + one JSON array per row: id, time, actor, chat, action, target, details). The first seal's previous hash is 64 zeros. Verify re-checks 40 seals per press (≈ 40,000 rows, measured at ~0.25 s of CPU on the platform for 80,000) and reports a broken chain, a gap, a deleted/added row or a changed row. Data migration 3 installs triggers refusing UPDATE and DELETE on `aegis_audit` and `aegis_audit_seals` (only a seal's «posted to the channel» message id may be filled in later). |
| Health | Bot API answers (getMe); webhook — on this platform «managed by Telegram Serverless», since getWebhookInfo is refused to bots; errors in 1 h / 24 h (10+ in an hour is a problem); updates left half done; last housekeeping and sweep; forced-join channels where Aegis isn't admin; timed work paused; late items (5+ min past their time) in any queue; the log's database guard; the global switch. |
| Global backup | Two kinds of JSON file: «global» (system settings, forced join on/off and its channels, the team) and «chats» (the same per-chat configuration backup as each chat's own, for every chat Aegis is in, 25 chats per file, the next part offered under each file). Restore checks the file (≤ 1 MB, `aegis: "global-backup"`, version 1), shows what it holds and asks; settings are set, missing channels and team members are added (nothing removed; nobody becomes owner; the global switch is never restored); chats are restored 8 per press, only where Aegis is now. A checked file waits 30 minutes for the confirmation. |
| Message a chat | Text only, under «📢 Message from the Aegis team» in the chat's language; logged with the chat. |
| Errors and versions | Errors: counts for 1 h / 24 h / 7 days, the five commonest sources in 7 days, 8 per page, details with the first 900 characters of the stack (support and up). Version: 1.0.0, phase 10, release date, data migrations (3 of 3), command menus revision 4, the bot, tables (from sqlite_master), languages, the Mini App address. |
| Security tests | `test/security.mjs`: the authorization matrix (owner-only buttons; every team button at every level; a chat's panel and moderation for people who aren't its admins), 1200 fuzzed callback_data values, 500 fuzzed messages, escaping, and the Mini App endpoints' caller checks. `test/static.mjs` refuses SQL outside the `sql` tag and `sql.raw()` with anything but string constants. |
| Load tests | `test/load.mjs` (local emulation): 150 members, 20 groups, ~5,300 updates. Budgets per update (about twice the worst seen): group/private message ≤ 12 Bot API calls and ≤ 140 queries; button ≤ 8 calls / 60 queries; join ≤ 6 / 60; p95 ≤ 80 queries. What Aegis sends: ≤ 20 messages a minute into one group and ≤ 30 a second overall, also during a raid. |
| Module cap | Still 94 modules: `ui/system.js` was merged into the new `ui/admin.js`; the data side went into `engines/system.js` (sections `staff`, `globals`, `seals`, `allChats`, `globalBackup`) and SHA-256 into `core/files.js`. |

## After the release — the clock

| Topic | Assumption |
|---|---|
| Birthdays in a quiet group | Greeted from 08:00 in the chat's time zone (a message earlier in the day greets them at once). |
| A bell that would be late | Skipped, not posted late: «11:11» at 11:40 means nothing. |
| Automatic backups | Weekly, to the owner's private chat (Telegram keeps the files); on by default; the first one a week after it starts. |
| The end of a timed punishment | Logged as «ended on time» and its notice rewritten without buttons; nobody is pinged in the group. |
| Decision reminders | 7 or 30 days, privately; at most 10 waiting per member. |


## After the release — the mother bot

| Topic | Assumption |
|---|---|
| Protocol | The one wanger-news already speaks to the owner's mother bot (its `adapters/mother.py`, ADR-058), so one receiver serves both: same document shape, headers and signature; `bot` is `"aegis"`. `sent_at` ends in `Z` (wanger-news writes `+00:00`); both are ISO 8601 UTC. |
| What is sent | Counts and ids only. Errors: the source and the error's code (e.g. `TypeError`, `400`), never its message — a Bot API message can quote user text. Chats: id and type, never the title. |
| Daily report | Once every 24 hours on whichever update comes first (the first one right after linking); if the mother bot doesn't accept it, it is tried again an hour later. Not sent while the team has paused timed work. |
| The secret | 16–256 printable ASCII characters without spaces; kept in `aegis_kv` like the Gemini key; not in backups or on any screen. |
| Addresses | `https://` with a domain name only (no IP addresses, no localhost, no plain HTTP). |
| Commands (Dec 6) | Off by default; two levels the owner picks (questions; questions and control — asked once more). The same secret and signature as the reports, in the answer to a report or as an `aegis.cmd.` post in the clock channel; fresh within 5 minutes; each id once (the newest 2,000 kept). Control commands are the owner's own switches (shut down / activate, pause / resume timed work, suspend / resume a chat) — nothing that sends to members, deletes, bans or changes another chat's settings. Each is audited as Aegis (actor 0) and told to the owner; `notify_owner` text is escaped. Protocol: docs/MOTHER_BOT.md. |
| Polling | With commands on, a «poll» report at most once a minute when nothing else went out — so a mother bot that only answers still reaches Aegis within a minute while the outside clock ticks. |
| A secret made by Aegis | 40 letters and digits from `crypto.getRandomValues` (present on the platform — checked live), shown once in the owner's chat, hidden by the next button press. |


## After the release — Telegram Stars

| Topic | Assumption |
|---|---|
| Off by default | Nobody is asked for anything until the owner turns «⭐ Support Aegis» on in /staff → ⭐. |
| Amounts | Sets the owner cycles through: 10 / 50 / 100, 50 / 100 / 500 (default), 100 / 500 / 1000, 250 / 1000 / 2500. Monthly: none, 50, 100 (default), 250, 500, 1000 every 30 days (the only period Telegram allows). |
| The check before paying | The invoice payload says what was offered (`don:<n>` or `sub:<n>`); a payment is refused before any Stars move when support is off, Aegis is shut down, or that amount is no longer offered. |
| A payment Telegram reports | Kept even while Aegis is shut down (the Stars have moved already), once per `telegram_payment_charge_id`; the payer is thanked except on renewals; the owner is told with a button to the payment. |
| Refunds | Only the owner refunds; Telegram's own `refunded_payment` message marks it too; totals count unrefunded payments. |
| Paid channel links | ⭐ 10, 25, 50, 100, 250, 500, 1000 or 2500 every 30 days, named «Aegis ⭐ <price>»; the Settings level is needed, like other links. |
| Paid posts | ⭐ 5 to 2500, offered for a photo or a video; the caption stays visible above the blurred preview. |
| Suggested posts | The minimum (none, 10, 50, 100, 250, 500, 1000 Stars) applies to suggestions in the channel's direct messages; no price counts as below it; TON prices are not compared. |
| 💫 Supporter badge | Opt-in by the supporter (a payment is private); shown while a monthly support is paid and not refunded (a stopped renewal counts until its month ends); in /me as a badge and in /top after the name. |
| 🎁 Contest gifts | Off by default; only the bot's owner (`AEGIS_OWNER_ID`) can attach one, since it spends the bot's Stars; one gift for each winner, the same gift for all; choices are the 8 cheapest prices Telegram offers (premium-only and sold-out left out); publishing waits until the balance covers every winner; each winner at most once per contest. |
| Stars in the mother bot's reports | Sums and counts only (support on/off, 30-day Stars and payments, monthly supporters, all-time total). |

## After the release — 13 languages

| Topic | Assumption |
|---|---|
| Which variety | Arabic: Modern Standard Arabic. Uzbek: Latin script (ʻ and ʼ as in the official alphabet). Portuguese: Brazilian. Spanish: neutral, without regional words. |
| Tone | Like the first five languages: the familiar form where it is usual for apps (Spanish *tú*, German *du*), the polite one otherwise (Ukrainian *ви*, Indonesian *Anda*, Portuguese *você*); Turkish uses the familiar *sen*, like most Turkish chat apps. |
| Translations | Written by hand for this project (machine translation was tried and gave wrong sentences). The core screens first; the rest in batches, English until then. |
| Telegram language codes | A code Aegis has picks itself (`pt-br` → pt); `in`/`ms` → Indonesian, `az` → Turkish, `be`/`kk`/`ky`/`tg` → Russian (the language most of those users read), anything else → English. The member can change it at any time. |
| Default time zones | ar UTC+3, uz +5, es +1, uk +2, id +7, de +1, pt −3, tr +3 (used only until a chat sets its own). |
| The Quran in the added languages | Arabic shows the Arabic text only; Spanish Cortés, Indonesian (Kemenag), German Abu Rida, Portuguese El-Hayek, Turkish Diyanet, Uzbek Sodik Muhammad Yusuf (all from the free api.alquran.cloud); Ukrainian has no edition there, so English. |
| Content lists | Written in the first five languages first. In the added languages the fun lists (8-ball, truth or dare, trivia, fortunes of the universe/week/love/work, challenges, deep questions, date ideas) are their own; the word puzzles use 20 words of each language, chosen without accents so they can be typed on any keyboard, in that language's alphabet (Turkish answers accept «i» for «ı» and «İ»). The fortune texts are translated too (card names in each language's usual tarot and playing-card names, the I Ching under its usual titles — Wilhelm's in German — and prophets' names with the honorific usual in the language). The dream dictionary too: its keywords are matched in every language at once, so a short word that means something else in another language (Turkish «at» horse / English «at», Indonesian «ada» / Turkish «ada» island, Spanish «soy», German «See») is only the shown name (written «=word»), and the inflected forms people actually type are listed instead; Uzbek o‘ / g‘ match whatever apostrophe was typed. The personality tests are translated as well (the past-life story is built from parts written to fit each language's grammar), and so are the game lists (flags, riddles, escape rooms, 20 questions, parallel world, crime cases, travel places, «Who am I?»). In the riddle, flag and «Who am I?» games an answer in any of the 13 languages wins; a one-word answer that is also an everyday word in another language (Turkish «ad», Spanish «cerca»…) was left out so ordinary chat can't win by accident. Accents are ignored when the whole message is the answer («Colon» = «Colón»), not inside a sentence («the» must not match French «thé»); any apostrophe counts, and Uzbek o‘ / g‘ are read as letters («o‘sadi» does not contain «Sadi»). The culture lists (film lines, prose, verse) are translated too, using the line people know from the dubbed film or the published translation where one exists («Lieber ein Ende mit Schrecken…» in German); a line whose work was written in the reader's own language is shown only in the original. |
| Where their texts live | The platform refused a 1.35 MB module (limit 1 MiB) and the project is at its 95-module cap, so a ninth string module was not possible. Each added language is stored as raw-deflate + base64 of its texts and placed in the spare room of the six string modules (biggest first, into the one with the most room, each kept under 1,000,000 bytes); it is unpacked once per isolate, the first time one of its texts is needed. Keys read in all languages at once (command words, zodiac and month names, currency/genre/language names, dream symbols, game codes) stay plain in more.js, so parsing a message never unpacks a language. At full translation (Dec 7) the packs are 185–228 KB each (Ukrainian largest) and every string module stays under the limit (largest en.js, about 846 KB). |
| Decoding speed | Unpacking decodes UTF-8 in blocks of 8192 characters (core/util.js utf8Text), about 10 ms for the largest language instead of 35. |
| Who-game words | Arabic: «مين» (spoken) and «مَن» with its vowel; a bare «من» also means «from» (and Persian «I»), so it does not start the game — said in the help text. Spanish «¿Quién …?»: the «¿» is dropped from the answer. |
| Fun command words | At most four words (the parser reads only the first four), so long phrases were shortened in every language; a test now enforces it. |

## After the release — gifts to the creator (Dec 24)

| Topic | Assumption |
|---|---|
| What a gift is | The owner asked for gifts from users to the owner through the bot, «not material — symbolic». So the core is free symbolic gifts (an emoji with a meaning and an optional note), kept in Aegis; Telegram gifts in Stars and a group goal are an optional, paid extra, off until the owner opens them. |
| Defaults | Symbolic gifts open; 3 a day per person; notes on; the wall on; the owner told of every gift; Telegram gifts, the goal and «from my own Telegram» off. The name givers see: «the creator of Aegis» until the owner sets one (up to 32 characters, no links). |
| Which gifts | 20 everyday ones (flowers, tea, sweets, a heart, a hug, applause, thanks, a prayer, luck, a dove, a sapling, a letter, a trophy, a crown, a diamond, …) and season ones: Yalda (Dec 18–23), the new year (Dec 24 – Jan 2), Nowruz (Mar 17 – Apr 3) and the owner's birthday (a day either side). Seasons go by the giver's own calendar day (their language's default time zone). |
| Notes | Up to 300 characters; no links or @usernames (they could reach the wall); control and direction-override characters removed; a letter needs one. A Telegram gift's words: 90 characters, so the name fits in Telegram's 128. |
| Anonymous | The owner never sees an anonymous giver's name (card, inbox, blocked list); Aegis keeps the id so a giver can be blocked. A paid gift's payer is still in the bot's Stars records, and the screen says so before paying. |
| The wall and the badge | Opt-in: a giver is named on the wall, and gets the 💝 badge in groups' /me and /top for 30 days after a gift, only after pressing «👤 Show my name on the wall». Notes reach the wall only when the owner pins them. |
| The birthday | Typed as a full date (a year below 1700 is the Persian calendar: «۱۳۷۵/۰۶/۱۵»; else Gregorian: «1996-09-05») or as month/day in the owner's own calendar (Persian for fa). |
| Retries and refunds | A Telegram gift or a goal Telegram refuses is tried again after 5 min, 15 min, 1 h, 3 h, 6 h. Then a gift is refunded by itself; a goal waits for the owner (retry or cancel), since the Stars of many givers are in it. A canceled goal refunds 5 shares per minute's sweep. |
| A goal's gift | Up to ⭐ 10,000, so a goal can be reached. Premium at Telegram's fixed prices (3 / 6 / 12 months: ⭐ 1000 / 1500 / 2500). One goal at a time. |
| The mother bot | Counts only: symbolic gifts (30 days, ever), givers in 30 days, Telegram gifts in 30 days, the goal's status and sums; never who gave. |

### Gifts to the creator — second round (Dec 24)

| Topic | Assumption |
|---|---|
| «شب چله‌ی کوچک» | Taken as Sadeh (10 Bahman), where the great Chelleh ends and the little one begins; the gifts are open 9–11 Bahman. Mehregan 14–17 Mehr (16 Mehr), Sepandarmazgan 27–30 Bahman (29 Bahman), Teacher's Day 11–13 Ordibehesht (12 Ordibehesht). |
| The gift of the week | Weeks run Monday to Sunday by UTC (the same for everyone, so a «gift of the week» is one gift); 12 gifts in turn. |
| Levels | 1 / 5 / 15 / 40 / 100 symbolic gifts; counted from gifts given (not from Telegram gifts, which cost Stars, so paying can't buy a level). Days in a row by the giver's own calendar day (their language's time zone); a missed day starts again at 1. |
| The owner's own gifts | Up to 8 open at a time; a name up to 24 characters, a meaning up to 100; one emoji that isn't already an everyday gift; 24 kept in all, so removed ones keep their name in the inbox. |
| Kindness passed on | 5 links a day per person; a link opens once, within 30 days, and not by the one who made it; a link made within 7 days of opening one continues that chain (else it starts a new one). The codes are 10 random characters (about 2⁵⁸ choices), so guessing one is not practical. |
| Group cards | Only an admin opens one (so a group isn't flooded); whoever opened it or any admin sends or closes it; one open card per group, one sent per day; an unsent card lapses after 7 days; the owner can't sign his own card. |
| Admin thank-yous | On by default (a group setting, `agift_on`); 3 a day per member per group; only the member who asked can pick; gifts go only to admins on Aegis's admin list, never to a bot or oneself. |
| The jar | Months follow the owner's calendar (Persian for fa, else Gregorian) and clock; the first sweep only remembers the month, and so does a change of calendar (the owner's language), so a jar never comes twice. |
| The wall picture | 1080×1350 (a portrait that fits a story); JPEG at 0.88; 5 sent an hour per person, at most 3 MB; only the texts the wall already shows (no anonymous names). |

| Time capsules | Symbolic gifts only (a Telegram gift is delivered by Telegram at once). Opens at 00:00 of 1 Farvardin or of the owner's birthday, by the owner's clock (his language's time zone); the day is the next one after today (on Nowruz itself, a capsule is for the next Nowruz), and a day more than 400 days away isn't offered, so a birthday on 29 Feb or 30 Esfand can be a capsule only when that day comes within 400 days. The opening keeps the gift's own date, so it isn't «new» in the inbox: the owner's opening message stands for it. The owner is told once per opening (kv `gv_cap`); 20 gifts opened a minute. |
| The year with gifts | The Persian year in the owner's time zone, whatever his language (Nowruz is the year's turn in every language; the name is «Nowruz 2026 – Nowruz 2027» outside Persian). The recap at Nowruz goes to the owner only (kv `gv_year`, the first look only remembers the year). A giver's own year counts only their own gifts; their Telegram gifts and goal shares as paid. |
| Thanking every giver | A broadcast to the «givers» audience: in `aegis_givers` with gifts or Stars, started Aegis, not blocked either way and not the owner. The usual broadcast rules (copy or forward, preview, 429 pauses, 403 marks blocked). |

## After the release — tools (Dec 24, third round)

| Topic | Assumption |
|---|---|
| Where they live | Reminders, away and translation are fun features in a new «🧰 Tools» group (switch, who, cooldown, daily limit, like the rest), so when fun is off in a group they are off there too. Reminders and away are on by default; translation is off in groups (Gemini's free quota is shared by everyone) and always on in private. |
| Reminders | A minute to a year ahead; HH:MM in the chat's time zone (in private, the language's), the next one if it already passed today; durations add up («2h 30m»). 20 waiting per person (all chats together); a text up to 500 characters. In a group the list shows that group's only. Snooze 10 min / 1 h / 1 day; the buttons work for a day. |
| Reminders when the group changed | Delivered in the group only while it is active, set up, not suspended, with fun and reminders on; otherwise privately (if the person started Aegis), saying from which group. |
| Away (AFK) | Groups only; one notice per away member every 2 minutes, 3 per message; a member's own next message ends it (the /afk command itself doesn't). An @username counts only when it is someone away in that group. Kept 30 days. |
| Translation | The target: a code after /tr (en, fa, de, … 13 languages and a few more), else the member's own language in Aegis, else the group's. No web search; up to 3000 characters. |
| /purge | Who: the group's creator, or an admin with Telegram's «Delete messages» and at least View access in Aegis (Aegis's level alone isn't enough: Telegram's right is checked live). Up to 1000 ids; 3 calls of 100 now, the rest by the clock. Topics → a confirm button, 10 minutes. |
| Usage | Slash commands Aegis knows, moderation words and fun features (typed or by command); a key is `c.<command>` or `f.<feature>`. Buttons and panels aren't counted. 90 days kept; one upsert per counted message. |

## After the release — pictures on the device and the catalog (Dec 25)

| Topic | Assumption |
|---|---|
| Who draws | The person's own device, in a Mini App canvas; the server only checks and forwards the finished picture. Fonts are the device's, so a picture can look slightly different from phone to phone. |
| Where a picture goes | Only to the person's own private chat (never to a group or to someone else), so a picture can't be used to post in a group behind the admins' back. |
| How many | 10 an hour per person for memes, cards and statistics together (the gift wall and the year keep their own 5 an hour); JPEG or PNG, at most 3 MB. |
| The meme | Only from a photo the member sent Aegis in private (their own media job); up to 120 characters a line, 4 lines each; the photo at most 1280 px on its longer side. |
| The card | The caller's own card only, in a group that keeps statistics or points and where they have written; a group's /me rule for members («member commands») doesn't apply in private, since nothing is posted in the group. |
| The statistics picture | The same live admin check as the dashboard (View access at least); the last 30 days and the hours as the dashboard shows them. |
| The catalog | The fun features from the code's own list (so it never shows a feature that doesn't exist); in a group each can still be off. The groups-and-channels part is the landing page's summary, not every setting. |

## After the release — the cup, feeds and tips (Dec 25)

| Topic | Assumption |
|---|---|
| The cup's photo | The photo the reply points to (or the private photo's media job), its largest size up to 1280 px, sent once to Gemini without Google Search; only JPEG and PNG, at most 4 MB. Nothing is stored; the reading says the photo went to Google. |
| Not a cup | Gemini is asked to answer `NOCUP` when the photo isn't the inside of a coffee cup; Aegis then explains how to take one. |
| The cup's limits | The coffee feature's own cooldown and daily limit (60 s, 5 a day by default), in private too, plus the bot's Gemini cap (300 a day). |
| The cup's tone | Light and warm; no death, illness, money or other frightening predictions; in the member's language; ≈ 150 words. |
| Who adds feeds | Admins with Settings access in the channel's panel; View access only sees them. Every change is in the change log. |
| A feed's first check | Everything in the feed when it is added counts as already seen (so a channel isn't flooded with old items); «📤 Post the latest» posts the newest one to try it. |
| What a feed posts | Up to 3 new items per check, oldest first; text only: the title (bold, linked), up to 400 characters of the item's text without HTML, then the channel's footer and buttons. |
| Approval | With the channel's «Approval before publishing» on, or the feed's own «always ask», every item goes to the approvers as a pending post from the feed. |
| A failing feed | 6 failed checks in a row pause it and alert the owner; «▶️ Resume» clears the count. Each failed request is also in the failure log (source `feed`). |
| What is remembered | The ids of the last 80 items per feed (a hash of the guid or link), to post each item once. |
| Tips | 16 for groups, 8 for channels, chosen by the day and the admin's id; «Hide tips» is per person and for every chat; ❓ Help shows them again. |
