# Not built / partly built

Every feature that was not built, or only partly built, with the reason and what it would need.
Updated at the end of each phase. Constraint for all entries: **free only** — no paid service, API
or tier; only what Telegram Serverless and the Bot API allow.

> **Note on the spec.** `aegis/docs/SPEC.md` (the Persian master spec) was never in the repository
> while Phases 1–10 were built (searched the working tree, all branches on GitHub, and the
> container). They were built from their descriptions in the build instructions (Phases 3–10 by the
> owner's decision to go ahead without it — the 42 locks, the security modules, the 26 advanced
> settings, the channel panel, the social features, the 30 fun features (100 with everything added after the release) and the Super Admin panel's
> sections and team levels are Aegis's own design); details the spec would normally settle are listed
> in [ASSUMPTIONS.md](ASSUMPTIONS.md). Everything here should be re-checked against the spec once it is
> added.

## Phase 1 — Core

| Feature | State | Why | What it would need |
|---|---|---|---|
| Broadcast that runs unattended in the background | **Built (after the release)** | Aegis wakes itself between batches: it sends a silent poll to the wake chat and stops it at once, and Telegram then sends Aegis a fresh update — a new run (`core/tg.js` wakeSoon, the way whisper_bot does it). A started broadcast finishes by itself, a full batch per run; at most 600 wakes an hour (then it goes on with other updates); a long `retry_after` from Telegram waits for the next update or tick. | — |
| Aegis-specific **cron job** names | **Not applicable** | The platform has no cron. Aegis's clock is its own self-wake plus an outside tick: a cron-job.org job the owner creates (named whatever they like) that posts in the wake channel. | — |
| Aegis-specific **webhook path** | **Not possible** | The platform owns the webhook: `https://cloud.telegram.org/app8940801714/webhook`, rebuilt from the deployed handlers on every push. It can't be renamed. | — (the per-app id already isolates it). |
| `AEGIS_OWNER_ID` as a runtime environment variable | **Partial** | Deployed modules get no environment variables. The value is read from `aegis/.env`/the environment at **deploy time** and written into `tgcloud/lib/env.js` (default `5557901897`). Changing it needs a redeploy. | Runtime env/secrets support on the platform. |
| Broadcasting an **album** (media group) as one message | **Built (after the release)** | Each part (one update each) joins one draft; the bot wakes itself until no part came for 2 s, then shows one preview, and the album goes as one group with `copyMessages` / `forwardMessages` (up to 10 parts). Telegram allows no buttons on albums: the confirm card says so and offers none. | — |
| Extra **buttons on forwarded** broadcasts | **Not possible** | `forwardMessage` has no `reply_markup` parameter. Copy mode supports link buttons; the forward option says so in the UI. | — (Bot API limitation). |
| Callback (non-link) buttons in broadcasts | **Not built** | Only URL buttons are offered: a callback button in a broadcast would need a feature behind it. | A concrete use from the spec. |
| Member counts across managed chats | **Partial** | `getChatMemberCount` is one call per chat. Counts are cached for 1 h and refreshed lazily (up to 15 per stats view, a few in housekeeping), so with many chats the total can include counts up to an hour old; the stats screen says how many are stale. | — (rate limits make live per-view totals impossible at scale). |
| Forced-join membership where Aegis is not an admin | **Partial (by design)** | Telegram only lets a bot read channel membership where it is an admin. Such channels are skipped (so nobody is locked out) and the owner is warned. Aegis is now an admin in all three default channels (@HIDE_i_SEEK, @Nepenthw_ir, @wangerBots — checked live by the cloud smoke test), so the check is on; a channel added later without Aegis as admin is skipped the same way. | Make Aegis an admin in each forced-join channel. |
| Private forced-join channel without an invite link | **Not built** | The bot needs a link to show; a private channel's link can only be created by an admin bot. Adding one is refused with an explanation. | Make Aegis an admin there (with "invite users"), then add it again. |
| Per-chat language **changer** | **Built in Phase 2** | (Was deferred in Phase 1.) Now in each chat's panel: 🌐 Chat language. | — |

## Phase 2 — Adding the bot, configuration & access control

| Feature | State | Why | What it would need |
|---|---|---|---|
| Editing or demoting admins **appointed outside Aegis** | **Not possible** | Telegram lets a bot edit or demote only admins it promoted itself (`can_be_edited`). Aegis shows them (⚠️), explains the fix, and reminds the group; anti-betrayal and admin restrictions in later phases can't act on them either. | The chat owner removes them as admins in Telegram and appoints them again through Aegis. |
| Appointing admins / restricting in a **basic group** | **Not possible** | `promoteChatMember` (and restricting) work only in supergroups and channels. Aegis says so in the warning and the panel and follows the group automatically when Telegram turns it into a supergroup. | Telegram converts the group (e.g. making it public or showing history to new members). |
| Aegis granting **itself** missing rights | **Not possible** | A bot can't change its own admin rights. Aegis lists what's missing and offers a link that opens Telegram's own "edit admin rights" screen with the needed rights pre-selected. | An admin of the chat taps the link / edits Aegis's rights. |
| Picking a member by **@username** | **Partial** | The Bot API can't look users up by username. Aegis resolves a @username only if it has met that user; otherwise it asks for Telegram's user picker («👤 Choose a user»), a forwarded message, or the numeric ID. A forward from someone who hides their account can't be used. | — (Bot API limitation). |
| «پیکربندی» from an **anonymous admin** in a group | **Partial** | An anonymous admin's messages come from the group itself, so Aegis can't tell who they are. It answers with how to proceed (turn anonymity off briefly, or use «پیکربندی» in the private chat, which lists all their chats). | — (Telegram design). |
| «پیکربندی» as a plain word where Aegis is **not an admin** | **Partial** | With privacy mode on, a non-admin bot receives only commands, so only `/config` works there; plain words work once Aegis is an admin (which it needs anyway). | Make Aegis an admin. |
| The "added" warning **in a channel** | **Partial (by design)** | Posting it in a channel would send it to every subscriber, so it goes only to the admin who added Aegis (in private). | — |
| **Persistent** reminder about outside admins | **Built (after the release)** | Right after such an admin appears, then once a day while any remain — with the group's activity, or from the clock's sweep in a quiet group (two chats a minute). Daily timing is on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. The panel always shows the list. | — |
| «My chats» for chats where the user became admin while Aegis **missed the update** | **Partial** | The list comes from Aegis's admin cache (filled from Telegram's admin list and chat_member updates). If an update was missed, the chat appears after the next refresh — sending «پیکربندی» in that group refreshes it at once. | — |
| Super Admin access to **any** chat's panel / global chat management | **Partial — Phase 10** | Phase 10 built global chat management (list, search, details, refresh, suspend, leave, backup file, message the chat). Editing a chat's own settings stays with that chat's admins — see Phase 10. | — |

## Phase 3 — Lists, punishments, warnings, logs

| Feature | State | Why | What it would need |
|---|---|---|---|
| Word, link, sticker, name, bot and forward lists **taking effect** | **Partial** | Since Phases 4–5 the lists act through the locks and checks: banned / allowed words («Banned words» lock), blocked and allowed sites («Blocked sites», «Links», anti-link), allowed bots («Adding bots»), allowed forwards («Forwards»), name patterns (the risk check). The **sticker-pack list** is only a note for the admins: no lock deletes by pack (the «Stickers» lock removes all stickers); the panel says so. | A sticker-pack filter reading the list (free to build; not built). |
| VIP / Trusted / Suspicious lists | **Partial** | VIPs are never targets of moderation commands and are exempt from the locks and security checks; Trusted members are exempt from the security checks. **Suspicious** is only a note for the admins — the risk score doesn't use it (the panel says so). | A risk signal from the list (free to build; not built). |
| Quarantine of **new members** automatically | **Built in Phase 5** | The security module «Quarantine» restricts newcomers for a chosen time (Telegram's own `until_date`). | — |
| Anti-betrayal **demotion** of the owner or of admins appointed outside Aegis | **Not possible** | Telegram lets a bot demote only admins it promoted (`can_be_edited`); nobody can demote the owner. Aegis reports these instead, says why, and offers to unban the removed members. | Appoint admins through Aegis. |
| Anti-betrayal seeing every removal | **Partial** | Removals are counted from Telegram's `chat_member` updates, which a bot receives only where it is an admin. Bans through Aegis's own commands and panel are counted for the person who gave them. | Make Aegis an admin. |
| Restoring admins **demoted by** a betrayer | **Not built** | Their former rights are not known reliably once Telegram has removed them (an admin appointed outside Aegis couldn't be re-appointed by the bot anyway). The alert counts them; re-appoint them through the panel. | — |
| Undoing a **kick** | **Not possible** | A kick removes the member, who can rejoin by themselves; there is nothing to lift. The notice has no undo button for it. | — |
| Mute / restrict / quarantine in a **basic group** | **Not possible** | `restrictChatMember` works only in supergroups. Aegis says so; bans and kicks work in basic groups. | Telegram converts the group to a supergroup. |
| Timed punishments shown as "ended" exactly on time | **Built (after the release)** | Telegram lifts them itself (`until_date`). When the time is up the clock marks the punishment ended, logs it to the log channel and rewrites its notice («Over», without the undo and appeal buttons) — on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. Notices from before this change keep their text (where they were wasn't recorded). | — |
| Warning expiry | **Partial** | Expired warnings stop counting at once (checked at query time); they are not deleted, so they stay in the member's history. | — (by design). |
| Punishing a **channel** or the group itself (`banChatSenderChat`) | **Not built** | Only members are punished in this phase; Aegis says so when someone replies to a channel's message. | A spec decision (free to build; not built). |
| Punishing members by **@username** Aegis has never seen | **Partial** | The Bot API can't resolve usernames; Aegis knows a @username only after meeting that user. Replies, mentions and numeric ids always work. | — (Bot API limitation). |
| Group notices for **panel** actions | **Partial (by design)** | Adding many members to a punishing list at once would flood the group with notices, so panel actions go to the log channel (and the panel's history) only; commands and automatic actions post notices. | — |

## Phase 4 — Group locks

| Feature | State | Why | What it would need |
|---|---|---|---|
| Locks working where Aegis is **not an admin** | **Not possible** | A bot sees every message, and may delete them, only as an admin with «Delete messages» (and «Ban users» to punish). The panel warns when a right is missing. | Make Aegis an admin with those rights. |
| Punishing the person behind a message **sent as a channel** | **Not possible** | Telegram hides who posted as a channel; such messages can only be deleted. (Banning the channel itself, `banChatSenderChat`, is not in this phase.) | A spec decision (free to build; not built). |
| Telling **Persian from Arabic** (or English from French …) | **Partial** | Language locks work by script: Arabic script (Persian and Arabic together), Latin, Cyrillic, CJK. Telling languages that share a script apart needs language models/dictionaries. | A free language-identification library small enough for the isolate (none used). |
| Old messages / messages sent **while Aegis was not there** | **Not possible** | Bots can't read chat history; only new messages and edits are checked. | — (Bot API). |
| Deleting the bot's own lock notices **after a delay** | **Built** | Each new lock notice deletes the previous one, at most one every 5 s, and «Aegis notices vanish after» (1 min – 1 h) removes them on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. | — |
| «New members only» for people who joined **before** Aegis | **Partial (by design)** | Join times are known only from joins Telegram reported to Aegis; anyone else counts as an old member (never wrongly treated as new). | — |
| Locks on **channel posts** and the discussion group | **Built in Phase 7** | Channels and their discussion groups have their own protection in the channel panel (post approval, edits put back, discussion-group protection). | — |
| Native Telegram permissions (`setChatPermissions`) as locks | **Not used** | Locks are enforced by Aegis per message, so they can have exceptions, sensitivity, scope and punishments, which Telegram's chat-wide permissions can't. (Read-only mode, the emergency lock and the night lock use them.) | — |
| Lock catches kept **longer than 7 days** | **Partial** | Kept 7 days for the panel's «recent catches» (database size); punishments from locks are kept like any other. | — |

## Phase 5 — Group security

| Feature | State | Why | What it would need |
|---|---|---|---|
| Captcha / raid mode / read-only **ending exactly on time** | **Built (on the clock)** | An unsolved captcha is acted on, and a timed lock or raid mode ended (permissions restored), on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time (or that chat's next update). Quarantine uses Telegram's own `until_date`. | — |
| Captcha, quarantine, emergency lock, read-only in a **basic group** | **Not possible** | Restricting members and setting chat permissions work only in supergroups. The panel says so. | Telegram converts the group to a supergroup. |
| Join-request captcha **longer than 5 minutes** | **Not possible** | Telegram lets a bot write to someone who asked to join only for 5 minutes, so the captcha time is capped there. | — (Bot API). |
| Profile-photo or account-age signals for the risk score | **Not built** | Account age isn't available to bots; checking every newcomer's profile photos would be an extra API call per join. The score uses the name, username, the group's own data and behaviour. | Spec decision; possible later (getUserProfilePhotos). |
| Checking files' **contents** (viruses, archives with passwords) | **Partial** | Since Phase 9 PDFs are opened and checked (JavaScript, automatic actions, launching programs, embedded files…) and QR codes in photos are read; other files are judged by name, extension and type — no antivirus scanning or archive inspection runs in the isolate and no free scanning service is used. | A free antivirus engine or service (none). |
| Telling the same **ad reworded** in other groups | **Partial** | Cross-group detection matches the same visible text (fingerprint), not paraphrases. | A similarity model (not free in the isolate). |
| Language detection for Persian vs. Arabic in ads/scam phrases | **Partial** | Phrase lists cover five languages; other languages' ads are caught only by links, contacts and behaviour. | Larger phrase lists from the spec. |
| Federations **retroactively** banning everyone on the list when a group joins | **Partial (by design)** | A joining group's members are banned when they join, write or request to join, not all at once (a big list would hit Telegram's limits). | — |
| Federation **subscriptions** (one federation following another) and fed-ban **notifications to every group** | **Not built** | Not described in the build instructions; a fed ban is reported in the group where it was given and logged there. | Spec details. |
| Risk alerts in a **group** chat | **Not built (by design)** | Alerts name a member and their score, so they go to the log channel, or the creator's private chat when there is none. | — |

## Phase 6 — Advanced settings and topics

| Feature | State | Why | What it would need |
|---|---|---|---|
| **CAS** (Combot Anti-Spam) check of newcomers | **Not built** | It was planned as one of the 26 advanced settings, but the CAS API now answers every request with `401 API key required` (checked from this container and from the platform). A key is per account: someone signs in to combot.org with Telegram and generates it, and the API page doesn't say whether it's free. Aegis can't get a key by itself, and a key is a secret, which deployed code here has nowhere to keep (`env.js` is committed code). Removed together with its menu entry; the 26th advanced setting is «Remove members' bots» instead (see ASSUMPTIONS). | A key that is confirmed free, plus secret storage — e.g. the owner saving it into the database from the Super Admin panel (not built in Phase 10, since the key's price is still unknown). |
| Night lock, scheduled cleanup, self-destructing messages **exactly on time** | **Built (on the clock)** | Checked once a minute: on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. | — |
| Time zones with **daylight saving** | **Partial** | The isolate has no `Intl` and no time-zone database, so a chat's time zone is a fixed UTC offset (24 offered; the default follows the group's language: fa +03:30, ru +03:00, zh +08:00, fr +01:00, en UTC). Where clocks change, the admin moves the offset. | Time-zone data in the isolate. |
| Cleaning **everything** / old history | **Partial** | Bots can't read chat history and can delete messages only up to 48 hours old. Scheduled cleanup deletes the messages Aegis saw (and noted) since the last run, at most 48 h back; messages are noted only while cleanup or self-destructing media is on, and admins' messages are never noted. | — (Bot API). |
| **Telegram's own** slow mode | **Not possible** | The Bot API has no method to set a group's slow mode, so Aegis's slow mode deletes messages sent too early (with a notice) instead of preventing them. | A Bot API method (not offered). |
| Listing a forum's **topics** | **Partial** | The Bot API can't list topics. The 🗂 Topics screen shows those Aegis has seen (created, renamed, closed, written in) or created itself. | A Bot API method (not offered). |
| Topic **icons** | **Not built** | Choosing a topic's icon needs the list of allowed custom emoji (`getForumTopicIconStickers`) and a picker; topics are created with Telegram's default icon. | A spec decision (free to build; not built). |
| Forced join for members in channels where Aegis is **not an admin** | **Not possible** | Telegram reveals channel membership to a bot only where it is an admin, so such a channel can't be added; if Aegis later loses admin there, that channel is skipped (nobody is blocked by a check that can't be done). | Make Aegis an admin there. |
| Forced join / add **preventing** messages | **Partial (by design)** | A bot can't stop a member from sending; Aegis deletes their messages (with join buttons) until they join or add the people. Nobody is removed. | — |
| Reports and `@admin` calls to admins who **never started** Aegis | **Not possible** | A bot can't write first to a user. Only admins who started Aegis get them privately; choose «Reports go to: the log channel» to reach everyone there. | Admins start the bot. |
| Knowing **which** anonymous admin sent a command | **Not possible** | Telegram hides the anonymous admin, so their commands wait until a real admin confirms them and then run as that admin's (an hour at most). | — (Telegram design). |
| Name changes **as they happen** | **Partial** | Telegram sends no update for name changes; Aegis notices one when the member next writes in the group. | — (Bot API). |
| Keeping the title when Aegis **can't change info** | **Not possible** | Putting the title back needs Aegis's «Change group info» right; without it the admins are only told. | Give Aegis the right. |
| Unpinning / deleting linked-channel posts without the rights | **Not possible** | Needs «Pin messages» / «Delete messages». | Give Aegis the rights. |
| Night lock and the scheduled cleanup in a **basic group** | **Partial** | Chat permissions can be set only in supergroups, so the night lock works only there (the panel says so); cleanup works in both. | Telegram converts the group. |

## Phase 7 — Channel panel

| Feature | State | Why | What it would need |
|---|---|---|---|
| Listing a channel's **subscribers** | **Not possible** | The Bot API can't list a channel's members. Aegis counts the joins and leaves it is told about (chat_member), shows recent joins, and finds a person by account (shared user, forward, id, a @username it has met). | — (Bot API). |
| Listing **invite links made elsewhere** | **Not possible** | Bots can see only the links they created. Links made through Aegis are listed with their joins and requests; the primary link can be replaced. | — (Bot API). |
| **Approval before publishing** for posts made directly in the channel | **Partial** | Telegram publishes an admin's post at once (subscribers may already be notified); Aegis removes it within seconds and queues it for approval. Real pre-publish approval works for posts written through Aegis. Albums are held item by item (the grouping is lost); polls, locations and similar posts can't be re-published by a bot and stay. | A Telegram feature for post approval. |
| **Who** posted or edited a channel post | **Not possible** | Channel posts carry no author — only the signature when «Sign messages» is on. Edits are put back or reported without a name. | — (Bot API). |
| Noticing **deleted posts** | **Not possible** | Telegram sends bots no update when a message is deleted. | — (Bot API). |
| Versions of posts from **before Aegis** was added, and the content of old posts | **Partial** | A bot can't read history: versions start when Aegis first sees a post. Older posts can still be **copied** to the backup chat (copyMessages skips missing ids), but not read into the archive. | — (Bot API). |
| Copying older posts **unattended and fast** | **Partial** | Unattended now: after each batch the bot wakes itself for the next, so a copy job runs to the end by itself. Telegram's limit on how fast a bot posts still sets the pace (a 429 makes it wait), and service messages, paid media and similar posts can't be copied. | — (Telegram's limits). |
| **Searching Telegram** for fake copies of the channel | **Not possible** | The Bot API has no search. Aegis catches look-alikes who join, ask to join, comment or write directly, and the fakes the admins list. | — (Bot API). |
| **Reporting** fake channels to Telegram | **Not possible** | There is no Bot API method for reports. | — (users report in the app). |
| Making Aegis the channel's **guard bot** | **Not possible for the bot** | Only the owner can choose it in Telegram's channel settings; the panel explains how and shows whether it is set. Until then the captcha goes to the requester's private chat (5-minute window). | The owner sets it. |
| Restoring **revoked links** after a crisis | **Not possible** | A revoked invite link can't be revived; «End crisis» says so. Links made outside Aegis can't be revoked by it (a new primary link replaces the main one). Admins appointed outside Aegis can't be demoted. | — (Bot API). |
| Scheduled posts and self-destructing posts **exactly on time** | **Built (on the clock)** | Checked once a minute: on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. Self-destruct is at most 1 day (Telegram deletes only messages younger than 48 h). | — |
| Channel **direct messages** where Telegram doesn't deliver them | **Partial** | Aegis can only act on direct messages Telegram sends it (it needs «Manage direct messages»). It deletes or declines; it doesn't write back to the sender. | — |
| Backups of **punishments and history** | **Not built (by design)** | A backup holds configuration (settings, configuration lists, locks and security of groups). Punishments and logs are records of what happened, not settings to copy. Phase 10's global backup follows the same rule. | — |
| Channel **analytics and health score** | **Built in Phase 8** | Phase 7 counted joins, leaves and subscribers per day; Phase 8 adds the analytics and the health score (limits below). | — |

## Phase 8 — Reports, statistics and social features

| Feature | State | Why | What it would need |
|---|---|---|---|
| Statistics of **messages sent before Aegis** was added | **Not possible** | A bot can't read a chat's history; counting starts with the first message Aegis sees (and only while Telegram delivers it every message — it must be an admin in the group). | — (Bot API). |
| Post **views**, reach and subscriber demographics | **Not possible** | The Bot API gives bots no view counts or channel statistics. The health score uses what bots get: reactions, comments, posting days, joins and leaves, and Aegis's own checks. | — (Bot API). |
| **Reactions** in channels | **Partial** | Telegram sends bots anonymous reaction **counts** for channel posts (message_reaction_count, Aegis must be an admin), only for posts it knows and only after Aegis was added. Who reacted is not available in channels. | — (Bot API). |
| **Comments** on channel posts | **Partial** | Counted when Aegis is an admin in the linked discussion group (comments are replies there); comments deleted later are still counted (no deletion updates). | — (Bot API). |
| Contests and polls ending **exactly on time** | **Built (on the clock)** | A contest ends (winners drawn and announced) on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. Telegram closes a poll on time itself; Aegis marks it closed the same way. | — |
| A **verifiable** (provably fair) raffle draw | **Not built** | Winners are drawn with the isolate's random numbers; there is no free way to publish a commitment that members could check. | A public randomness source (none free and reliable on this platform). |
| Voters of **anonymous** polls | **Not possible** | Telegram doesn't tell bots who voted in an anonymous poll — only the counts. Non-anonymous polls in groups are tracked (and exported). | — (Bot API). |
| Anonymous questions that are anonymous **even to the bot** | **Partial** | Admins never see the sender. Aegis keeps the sender's id with the question so it can tell them the outcome and so «Block sender» works; it is not shown anywhere (not in the change log either). | — (needed for answers and blocking). |
| Review of decisions made **outside Aegis** | **Partial** | «Review all» covers punishments given with Aegis's commands. Bans and restrictions made in Telegram's own interface are recorded (Phase 3) and appear in the decisions list, but are not sent for review; undoing them works where Aegis can. | — |
| **Charts** (images) in statistics | **Not built** | Statistics are text with bars and CSV files. Phase 9 wrote image encoders (PNG/JPEG) that could draw charts, but text needs a font renderer (Persian shaping included), which isn't there. | A text renderer with fonts for all five languages. |

## Phase 9 — Fun features and media tools

| Feature | State | Why | What it would need |
|---|---|---|---|
| **OCR checks** in security (text inside images: ads, links, scams) | **Not built** | No free OCR runs inside the platform's isolate (no WebAssembly libraries can be installed there, and the CPU budget is about 3 s per update). OCR is built as a tool members start themselves, in the Mini App on their own device (Tesseract.js). | A free OCR service or an OCR engine small enough for the isolate. |
| OCR **inside the bot** (without the Mini App) | **Partial** | The text is read on the member's device in the Mini App, which works only in private chats; in groups /ocr gives a button to open it in private. The first use downloads the language data (a few MB) from jsDelivr. | — |
| QR codes **at any angle or in poor photos** | **Partial** | The decoder (written for this project) handles screenshots, rotation, perspective, blur and JPEG; strongly rotated dense codes (e.g. 45°) and very small modules can fail. The Mini App tries again with jsQR on the device. | — |
| **Animated (.tgs) and video (.webm) stickers → photo or GIF** | **Partial** | Rendering Lottie animations or decoding VP9 video isn't possible in the isolate; they are sent back as files. Static stickers become photos. | A renderer/decoder (not free to run here). |
| Sticker → photo **conversion** | **Partial** | The sticker's WEBP file is sent as a photo (Telegram converts it); a WEBP decoder isn't written, so where Telegram refuses, it's sent as a file. | A WEBP decoder. |
| **Video → GIF** conversion | **Partial** | A bot can't re-encode video here. The video (up to 20 MB, the Bot API download limit) is sent back as an animation, which Telegram shows as a GIF (Telegram's GIFs are MP4 files). Photos → GIF is real GIF encoding. | — |
| Stickers sent **directly** from a photo | **Partial** | sendSticker accepts uploads only as WEBP; Aegis has a PNG encoder, so a sticker is added to the member's own Aegis pack (PNG is allowed there) and that sticker is sent. The member must have started Aegis in private. | A WEBP encoder. |
| **Text on images** (memes, captions drawn on photos) | **Not built** | Drawing text needs fonts and, for Persian, letter shaping — not available in the isolate. | A font renderer with shaping. |
| Games and timed endings **exactly on time** | **Built (on the clock)** | A game whose time is up ends (and the answer is shown) on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. | — |
| A **verifiable** random choice (dice, raffles, picks) | **Not possible for the bot** | Telegram's own dice are random on Telegram's side; Aegis's coin, picks and games use the isolate's random numbers. | — |
| PDF check of **every** PDF technique | **Partial** | Known risky features are found in the raw file and in Flate-compressed streams; other compression methods (LZW, ASCII85…), encrypted PDFs and broken files can hide content — the report says when parts couldn't be read. | More decoders (free to add later). |

### After the release — fortune telling and fonts

| Feature | State | Why | What it would need |
|---|---|---|---|
| Coffee-cup reading **from a photo of the cup** | **Not built** | Reading shapes in a photo needs image recognition; no free vision model fits the isolate (CPU ≈ 3 s per update) and no free service is used. The reading is symbolic — three of 30 symbols drawn at random — and says so. | A free image-recognition model or service. |
| Unicode «fonts» for **Persian/Arabic, Cyrillic, CJK** | **Not possible** | Unicode has styled letter sets (bold, script, gothic, double-struck …) only for Latin letters, digits and Greek. Persian text gets Telegram's own styles, 16 Persian styles (kashida, harakat and other marks, letters apart), Persian combinations and frames instead; Cyrillic gets the marks, combinations and frames; the font message says why. Greek letters are left as they are (not built). | — (Unicode). |
| **Subscript** for every letter | **Partial** | Unicode has subscript forms only for a, e, h, i, j, k, l, m, n, o, p, r, s, t, u, v, x and the digits; other letters stay as they are in that style. | — (Unicode). |
| How marks and rare letters **look** | **Partial** | Combining marks (circles, boxes, glitch, wave …), flag letters and some look-alike letters are drawn by the reader's device; older phones or some fonts may show them a little differently or as empty boxes. | — (each device's fonts). |
| **Custom (premium) emoji** in the font styles | **Not possible (free only)** | A bot may send Telegram's custom emoji only when its username was bought on Fragment — a paid purchase. | A Fragment username for the bot (paid). |
| Changing the **typeface** of a message | **Not possible** | Telegram shows every message in the reader's own app font; a bot can only use Telegram's formatting and Unicode characters — which is what /font gives. | — (Telegram). |
| **Reversed** tarot pictures | **Partial** | Telegram can't turn a picture sent by URL, so a reversed card is labelled «reversed» with its reversed meaning while the picture stays upright. Turning it would mean downloading and re-encoding the JPEG in the isolate on every reading. | — (possible with the JPEG codec; not built for the CPU cost). |
| Tarot pictures when Wikimedia Commons can't be reached | **Partial** | Telegram fetches the pictures from Wikimedia Commons; if that fails, the same reading is sent as text. | — |
| Hafez interpretations **in other languages** | **Not built** | The 495 interpretations are in Persian; in other languages the poem and its interpretation are shown in Persian, with a label. | Translations of the 495 interpretations. |
| An **astronomical** horoscope (real planet positions) | **Not built** | The daily readings are general texts picked per sign and day; no ephemeris is computed. | An ephemeris (free to compute; not built) and texts for each aspect. |

### After the release — more readings, symbolic hours, number meanings

| Feature | State | Why | What it would need |
|---|---|---|---|
| A **verdict** for the istikhara («do it» / «don't») | **Not built (by design)** | Istikhara is a matter of faith; Aegis shows the verse, its translation, the traditional way of reading it and a link to Quran.com, and says to ask a scholar for a sure reading. It never invents an answer. | — |
| The istikhara **translation** | **Partial** | Fetched from the free api.alquran.cloud on each reading; when that service is down or slow the verse is shown alone, with a note. The Arabic text is in the bot, so the reading always works. | — (an outside free service). |
| Interpretations of **Khayyam and Baba Taher in other languages** | **Not built** | The 544 interpretations are in Persian, like Hafez's; in other languages the poem and its interpretation are shown in Persian, with a label. | Translations of the 544 interpretations. |
| The **Chinese zodiac by the lunar new year** | **Partial** | The year changes on 4 February (Lichun, the solar start of the year); the lunar new year falls between 21 January and 20 February, so someone born in that window may be given the year before or after the lunar count. | A table of lunar new-year dates. |
| Prayer beads and the prophets' fortune **as real practice** | **Partial** | Both are random: the number of beads and the prophet are drawn by the bot, not by the member's hand, and each reading says so. | — |
| Symbolic hours **sent when they come** (a 11:11 alert) | **Built (after the release)** | 🔔 «Symbolic-hour bell», a fun feature off by default: the meaning of 11:11 and 22:22 is posted at those times in the chat's time zone; /bell shows the next one. It rings on time only while the outside clock ticks: a bell that would be more than 3 minutes late is skipped, not posted late. | — |

### After the release — the owner's entertainment list

The owner's list (written for another bot's plan) was built into Aegis where it is free, possible with
the Bot API and not a repeat of something Aegis already has. What was **not** built, or was folded into
an existing feature:

| Idea from the list | State | Why | What it would need |
|---|---|---|---|
| Coffee reading **from a photo**; any **AI** feature (an AI advisor, AI dream or personality reading) | **Not built (free only)** | No free vision or language model runs in the isolate (≈ 3 s CPU per update), and no paid API is used. Readings, dream meanings and tests use texts written for this project. | A free model or service. |
| **Mafia**, **spy** | **Not built** | The clock now exists, so day/night phases could run on it, and players can be asked to start Aegis first for their secret roles; but it is a large game (roles, private night actions, votes, phases) and was not built in this round. | Work — free to build now. |
| **Guess the song** | **Not possible (copyright)** | It needs pieces of recordings or lyrics, which are copyrighted; /music recommends titles only. | Licensed audio. |
| **Optical illusions**, **spot the difference** | **Not built** | They need prepared pictures; Aegis can't draw them well in the isolate and copying existing ones would break their licences. | A set of free-licence pictures. |
| Crime cases, famous people, places | **Partial** | Built (/case, /whoami, /travel, plus /treasure and /codebreak), from fixed lists written for this project: 16 cases, 40 people, 40 places. They don't grow by themselves; a game can repeat. | More content — free to add. |
| **Decision journal**, **decision reminder** | **Built / partial (after the release)** | Under the /decide result: «🔔 Remind me in 7 / 30 days» — the clock writes privately on the day with the two options and where the questions leaned (the member must have started Aegis; 10 waiting per member). There is no list of past decisions (the journal). | A /decisions list — free to add. |
| A **verified** MBTI / Enneagram result | **Not possible** | The official tests are licensed (paid). /ptest has free MBTI-style and Enneagram-style self-tests, which say they are for fun. | — |
| Yes/no fortune, dice of fate, the fate answer, the wheel of fortune | **Not repeated** | Already there: /tarot with a question (yes, no, maybe), /ball, /rand, /dicefortune; «wheel» became a word for /choose. | — |
| Restaurant / destination / film pick | **Not repeated** | /choose picks from your own options; /movie recommends films. | — |
| Daily mission, decision challenge, funny votes | **Not repeated** | /challenge («مأموریت روزانه» is one of its words); /wyr, /vote and /likely. | — |
| Compare two choices, an advisor, regret prediction, the devil's advocate, breaking indecision, a friends' vote | **Folded into /decide and /vote** | /decide asks 8 questions about two choices and gives a suggestion with the case against it; /vote is a group poll. | — |
| Truth or dare **modes** (private, friendly, couple) | **Partial** | One set of harmless truths and dares (reply to give one to someone); couples have /deepq, /dateidea and /match. | More question sets. |
| Reaction speed, an IQ contest, knowing friends, guessing answers | **Not repeated** | /click, /trivia and /math, /knowme. | — |
| Anonymous confessions | **Partial (already there)** | Phase 8's anonymous questions (/anon): the admins see the message without the name and may publish it. Unmoderated anonymous posts are not built (abuse). | — |
| A predictions contest | **Not built** | It needs real results to score against, which Aegis can't know. | A source of results. |
| Akashic records, synchronicity | **Folded in** | Into /spirit (a past-life story), /universe, /number and /clock. | — |
| A lucid-dream **recognition** test | **Partial** | /lucid lists the signs and gives a daily exercise; /ptest has a dream-recall test; Aegis can't tell from a dream's text whether it was lucid. | — |
| Profile, points and level, ranking, sharing | **Already there** | Phase 8: /me, /top, points, levels and badges; Telegram's own forwarding. A history of past readings isn't stored (privacy and storage). | — |
| The chain story, hangman and the race games **exactly on time** | **Built (on the clock)** | A game whose time is up ends on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time (the chain story can also be ended with its button). | — |
| Riddle and film answers **in every form** | **Partial** | Answers are compared without case, spaces and punctuation, against the names Aegis knows in five languages; another spelling or a translated film title it doesn't know doesn't count. | More aliases. |
| The dream dictionary **for every symbol** | **Partial** | 92 symbols; for a dream with none of them Aegis says so and suggests main words. Meanings are symbolic, not predictions, and say so. | More symbols. |

### After the release — the admins' vote on direct messages

| Feature | State | Why | What it would need |
|---|---|---|---|
| Publishing **exactly** 24 hours after the message | **Built (on the clock)** | The vote is counted 24 hours after the message: on time (within a minute) once the outside clock ticks (⏱ in /staff — see «Punctual timing»); without it, on the bot's first update after the time. | — |
| A vote message for **every** admin | **Partial** | A bot can only write to people who started it, and at most 10 admins get a vote message (to keep one update within its limits). The panel shows how many admins can vote. | — (Telegram). |
| A forward that **always** shows the sender | **Partial** | Telegram shows the original sender of a forward only as their privacy settings allow; «copy» posts the message as the channel instead. | — (Telegram). |

### After the release — the round of ten improvements (notes, wizard, shared blacklist, …)

| Feature | State | Why | What it would need |
|---|---|---|---|
| «مسخره‌بازی» tagging **any** member | **Partial (Telegram)** | Bots can't list a group's members, so it tags only members Aegis has seen writing in the last 7 days (and not those who opted out); with fewer such members than the question needs, it stays quiet. | — (Bot API limit). |
| «از ربات بپرس» always right, always available | **Partial** | Gemini's answers can be wrong; the free tier limits questions per minute and per day (Aegis also caps the whole bot at 300 a day); it works only after the bot's owner connects a key, and only where the group's owner switched it on. | — (free tier). |
| **Punctual timing** (the clock) | **Built — needs the owner's one-time setup** | Aegis's clock, the whisper_bot way: (1) it wakes itself to finish work it started (broadcasts, copy jobs, albums, backups); (2) the **outside clock**: in /staff → ⏱ the owner picks a private channel where Aegis is admin; a free cron-job.org job then calls a helper bot's `sendMessage` every minute to post «tick» there, and each tick runs the due work (the same job can tick whisper_bot too); (3) or the GitHub heartbeat (`.github/workflows/aegis-heartbeat.yml`, every 10 minutes, once the repository secret `AEGIS_BOT_TOKEN` is added; GitHub may start it late). Until (2) or (3) is set up, timed work runs on the bot's next update. | The owner's setup (free). |
| **Inline mode** switched on | **Needs the owner** | Inline mode is a bot setting only @BotFather can change (`/setinline`); until then `@bot` shows nothing. The handler is deployed and the webhook already asks for `inline_query`. | One step in @BotFather. |
| **Tag every member** | **Partial (Telegram)** | Telegram has no «mention everyone» and bots can't list a group's members. `/tagall` mentions the members Aegis has seen writing in the last 7 days, at most 50, once every 30 minutes; a mention may not notify someone whose privacy settings hide them from bots. | — (Bot API limit). |
| Dashboard **for channels** | **Not built** | The 📈 dashboard covers groups (their activity counts); a channel already has 📊 Channel analytics in its panel. | Spec decision. |
| The shared blacklist checking the **CAS list** (cas.chat) | **Not built** | `api.cas.chat/check` now answers `401 {"description":"API key required"}` (checked from the platform and from outside, November 2026). Whether a key is free isn't stated, so under the free-only rule it isn't used: the check was removed, the panel has no CAS toggle and its description says the CAS list isn't checked, and the cache table `aegis_cas` was dropped (`.deprecated()`). The shared blacklist works on **Aegis's own records**: a newcomer banned or removed in 2 / 3 / 5 other groups that use Aegis in the last 90 days (undone punishments and this group's own don't count) is reported or punished as set. | A free, keyless CAS API (or a key that is documented as free). |

## Phase 10 — Super Admin panel, the bot's team, release

| Feature | State | Why | What it would need |
|---|---|---|---|
| The Super Admin panel **for bot admins** | **Partial (by rule)** | The build rules say only `AEGIS_OWNER_ID` may open the Super Admin panel and use /shutdown, /activate, /status — that stays so (owner panel, broadcasts, forced join, global switch, the team, system settings, global backup/restore). Bot admins get the management sections their level allows in a separate team panel (/staff): viewer, support, manager. | The owner's decision to open more of it to the team. |
| Opening or editing **any chat's own settings** from the Super Admin panel | **Not built (by design)** | Every chat's settings are independent and each change is checked live against the person's admin rights **in that chat** (Telegram enforces the same for anything Aegis does there). The Super Admin sees each chat's details, can re-check it, suspend or resume Aegis there, make Aegis leave, download its configuration backup and post a message; the chat's admins change its settings. | A spec decision that the owner may override a chat's admins. |
| **Non-deletable** logs | **Partial** | The audit log can't be edited or deleted by Aegis's code: database triggers refuse every UPDATE and DELETE (checked on the real platform), and every 15 minutes new entries are sealed in a SHA-256 hash chain that «🔍 Verify» re-checks; the seals' hashes can be copied to a channel outside the database. But whoever controls the bot's database directly (the platform account) could drop the triggers: a change to sealed entries is then **detected, not prevented**; entries written after the last seal (≤ 15 min) aren't covered yet; and if the seals table were rewritten too, only the copies in the log channel would show it (compared by hand). | Write-once (WORM) storage outside the bot's control — not offered by the platform, and no free service is used. |
| Webhook details (pending updates, delivery errors) in /status and Health | **Not possible** | On Telegram Serverless the bot may not call `getWebhookInfo` (403 «Method getWebhookInfo is restricted»): the platform manages the webhook. The screens say so; `npx tgcloud webhook` shows it and repairs drift. | — (platform rule). |
| **Response times, uptime history, «bot is down» alerts** | **Not possible** | `Date.now()` doesn't move during an update, so nothing can be timed inside the bot, and a bot that is down can't report itself. /staff → ⏱ shows when the last tick and wake were handled, which shows whether the clock reaches Aegis; cron-job.org can e-mail the owner when its own call fails (that is Telegram not answering, not Aegis). | An outside monitor. |
| Queue and **scheduler** control | **Built (after the release)** | /staff → ⏱: the wake channel (pick, clear, test), the last wake, tick and heartbeat, and this hour's wakes against the cap. «Timed work» (broadcast batches and the once-a-minute sweeps) can be paused and resumed, the sweeps run right away, and stuck batch locks released. Exact times come from the outside clock (once a minute). | — |
| **Automatic / off-site** backups | **Built (after the release)** | Every week the global file and every chat's configuration (25 chats a file) go to the owner's private chat, where Telegram keeps them (free, off the platform); one file per run, the bot waking itself in between. On/off in /staff → Backups (on by default; the first one a week after it starts). Restore takes these files like the manual ones. | — |
| **Full database** dump and restore (users, punishments, statistics, logs) | **Not built** | The platform gives the bot no dump/import tool; files are limited (20 MB downloads, CPU ≈ 3 s per update); and the audit log can't be restored by design (append-only). Configuration is what the backups cover; punishments, statistics and logs are records. | A platform backup feature. |
| Restoring a chat **Aegis has left** | **Not possible** | A chat's configuration is restored only where Aegis is now (it needs the chat to exist and Aegis in it); other chats in the file are skipped and counted. | Add Aegis to that chat again, then restore. |
| The deployed **revision number** in «Version» | **Not possible** | `tgcloud push` prints the revision, but the bot can't read it at runtime; «Version» shows the code's version (1.0.0), phase, data migrations, command-menu revision, tables and the Mini App address. | — (platform). |
| «Message the chat» with **media** | **Not built** | The team posts text only (it is shown under «Message from the Aegis team»); copying media would post a message without that header. | Spec decision. |
| Telling team members who **never opened** Aegis | **Not possible** | A bot can't write first to a user. They are added anyway (the owner is shown that they weren't told) and /staff works for them, typed, once they open Aegis. Only members who had already opened Aegis get /staff in their command menu (in their language at that moment — it doesn't follow a later language change). | The member opens the bot. |
| A suspended chat **fully frozen** | **Partial (by design)** | While suspended, Aegis ignores the chat's messages, commands, buttons, join requests and posts, and its panel is closed; timed items already due there (scheduled posts, ends of locks and raid mode) still run so nothing stays locked, and membership changes are still recorded. | — |
| Load tests **on the real platform** | **Partial** | The load, 429 and failure-injection tests run against the local emulation (the same handlers, a strict mock Bot API and SQLite): flooding the real Telegram with fake traffic would hit Telegram's limits and other users. The real platform is checked by the cloud smoke test (101 checks, CPU-heavy codecs and SHA-256 in the isolate). | A staging bot and Telegram's test environment (free, but not set up for this project). |

