# Aegis — review of Dec 7, 2026

What a last pass over the whole bot found that nobody had reported, what is still only partly possible (and
why), and ideas for Telegram Stars. Every fix below is deployed, covered by a test, and passed the cloud smoke test.

## 1. Problems nobody had noticed (found and fixed)

| # | Problem | What it did to users | Fix |
|---|---|---|---|
| 1 | The channel's «scam bio» check on join requests and the «scam» filter for direct messages read `.length` of a number. | Neither ever fired: a join request from an account with a scam bio was never flagged, a scam DM to the channel was never caught. | Compare the count itself (`scamHits(…) > 0`); tests for both. |
| 2 | Official-sounding words weren't put through the look-alike mapping that names go through; 2-character names were skipped. | Impersonation in Cyrillic («Поддержка», «Администратор») and short Chinese names («客服», "customer service") were never detected. | The words are mapped like the names; CJK names of 2 characters count. |
| 3 | Duration units existed only in the first five languages. | `/mute @x 2 Stunden spam`, «1 gün», «٢ ساعة» … weren't read as a duration, so the mute or ban was **permanent**, with «2 Stunden spam» as its reason. | Units and «forever» words in all 13 languages; tests. |
| 4 | Thanks words, ad and scam phrases and official names also existed only in the first five languages. | In the 8 added languages thanks gave no points, and ads, scams and impersonation went through. | Lists in all 13 languages (words that are ordinary chat in another language left out). |
| 5 | About 130 Turkish screens still used the formal *siz*, the rest the familiar *sen*. | The bot switched tone from screen to screen. | All *sen*; texts addressed to two players keep the plural. |
| 6 | The docs still said «five languages» in several places. | Wrong information for the owner and admins. | Corrected (README, ASSUMPTIONS, NOT_BUILT). |
| 7 | The cloud smoke test (not the bot) left its test rows behind when a run was cut short, and failed on the platform's «Too many requests». | The next run failed for the wrong reason (a duplicate poll id, a used daily limit), which hides real failures. | It cleans first and waits out the rate limit (the last run waited 20 times). |

## 2. Still partial — and why

The full list, with every reason, is in [NOT_BUILT.md](NOT_BUILT.md). The ones a member is most likely to notice:

| Feature | What works | Why not more |
|---|---|---|
| Sticker → photo | Static stickers are sent as photos (Telegram converts the WEBP); photo → sticker is Aegis's own WEBP encoder since Dec 7. | Decoding lossy WEBP (VP8) is a large decoder; where Telegram refuses the WEBP as a photo it goes back as a file. |
| Animated / video stickers, video → GIF | Sent back as a file or as an animation (Telegram's GIFs are MP4). | Lottie rendering and video decoding don't fit the isolate (≈ 3 s of CPU per update). |
| OCR | In the Mini App, on the member's own device, in private chats. | No free OCR runs inside the platform; so images aren't checked for hidden ad text in groups. |
| PDF check | Every stream through its whole filter chain. | Encrypted PDFs need the document's key; the report says when parts couldn't be read. |
| Charts | Text bars and CSV files. | Drawing text in images needs a font renderer (Persian shaping included). |
| CAS anti-spam list | Aegis's own shared blacklist. | The CAS API now asks for a key and doesn't say it's free. |
| «Ask the bot» | Gemini's free tier, after the owner connects a key. | Free-tier limits; answers can be wrong. |
| Spy, Mafia | Full games. | Players must have pressed Start in private (a bot can't write first); a phase can end up to a minute late. |

## 3. Telegram Stars — suggestions

Already built: donations and monthly support, the owner's ⭐ screen (balance, refunds), paid channel links, paid
posts, the suggested-post minimum, the 💫 supporter badge, Telegram gifts as contest prizes, Stars totals in the mother
bot's reports. Each idea below uses only the Bot API — no outside service, no fee for Aegis.

| Idea | What it gives | Limits (Telegram) | Effort |
|---|---|---|---|
| ⭐ reactions in 📊 Channel analytics | The paid reaction's count per post next to the emoji counts — Aegis already receives `message_reaction_count`. | Counts only: who paid, and how much, isn't given to bots. | Small |
| The Stars ledger from Telegram | `getStarTransactions` in the owner's ⭐ screen: every incoming and outgoing transaction (payments, renewals, refunds, gifts sent), checked against Aegis's own records — catches a payment whose update was lost. | — | Small |
| A thank-you gift for supporters | The owner sends a Telegram gift (`sendGift`, already used for contests) to a monthly supporter from the bot's balance. Owner only, off by default. | Spends the bot's Stars; the receiver can't turn it into Stars. | Small |
| Supporter perks that don't touch safety | Monthly supporters get a higher daily limit for fun features, or a title in /me. | Must stay cosmetic: protection is never for sale. | Medium |
| Sales count for paid media | The `purchased_paid_media` update tells the admin each sale. | Only for paid media the bot sent **outside channels**; a new handler needs a free module slot (95 of 95 are used). | Medium |
| Telegram Premium as a contest prize | `giftPremiumSubscription`, owner only, off by default. | 1000–2500 Stars per winner. | Small |

Not recommended:

- **Paid broadcasts** (`allow_paid_broadcast`, Stars for every message above the free rate) — a paid tier, so it
  stays unused under the free-only rule.
- **Selling moderation** (a paid unban, a paid way past the captcha) — it would sell a way around the group's own
  protection.
- **Passing Stars to a group's owner** — the Bot API has no way to move Stars to another user (only gifts), so
  «tips for the admins» paid through Aegis would stay in Aegis's balance.

## 4. Platform notes

- Modules: 95 of 95 (the platform's limit) — a new handler (for example `purchased_paid_media`) first needs two modules
  merged.
- CPU ≈ 3 s per update: image work is capped by size, video isn't decoded.
- `tgcloud run` is rate-limited when called many times in a row; the smoke test waits instead of failing.

## 5. Dec 24 — gifts to the creator

Built: free symbolic gifts (20 everyday ones plus Yalda, new-year, Nowruz and birthday gifts, a note, named or anonymous,
a daily limit), the owner's inbox and cards (thank, answer, pin to the wall, block), the gift wall and the opt-in 💝
badge, Telegram gifts paid in Stars (wish list, words, the upgrade, retries, automatic refunds), a group goal (Premium
or a gift, paid in shares), «from my own Telegram», /paysupport and /terms. Details in the README; limits in NOT_BUILT.

Found and fixed on the way:

| # | Problem | What it did | Fix |
|---|---|---|---|
| 1 | After a deploy with new command menus, the first private message set all 16 of them in one update. | On the platform that ran past the ~3 s of wall time (the cloud smoke test's `/start` was cut off), before the new revision was saved — so it would have been tried again every hour, cutting one person's update short each time. The descriptions (28 calls) had the same shape. | Four calls per private message, menus first, the progress in kv; a refusal waits an hour and goes on from there. Tests in the emulation and on the platform. |
| 2 | Lines Aegis builds itself (a progress bar, gift counts, the blocked list) had no right-to-left mark. | In Persian they could start on the wrong side. | The mark added, and Persian's own percent sign (٪). |
| 3 | A giver's name with `<` or `>` lost those characters on a Telegram gift. | The gift's text (plain, not HTML) showed a different name. | The name goes as typed. |
| 4 | An empty answer from the owner was refused as «too long». | A confusing message. | «That's empty. Write a few words.» |

## 6. Dec 24 — gifts to the creator, second round

Built (all free): the gift of the week; Mehregan, Sadeh, Sepandarmazgan and Teacher's Day gifts by the Persian calendar;
giver levels and days in a row; the owner's own gifts; «🔗 pass kindness on» by a link that opens once; a group's 💌
thank-you card (signed with a button, the owner's thanks and answer posted back in the group); 💐 a thank-you for a
group's admin; the 🫙 monthly gratitude jar (in the owner's calendar); the gift wall as a picture, drawn on the person's
own device in a Mini App and sent to their own chat. Four tables, three columns, no new module (still 95/95). Details in
the README; limits (stories, writing first to someone) in NOT_BUILT.

Found and fixed on the way:

| # | Problem | What it did | Fix |
|---|---|---|---|
| 1 | The monthly jar read «the month it saw last» from the kv object that `kv.set` had just updated. | The first sweep after a deploy would have sent the owner last month's jar at once, instead of only remembering the month. | The old value is read before the set; a test for the first sweep and for a change of calendar. |
| 2 | The wall picture went through the `media` endpoint after the team's «media tools off» check. | Turning media tools off would also have broken the gift wall's picture. | The wall is handled before that check (a shutdown still stops it). |
| 3 | The jar's «from N people» counted everyone who paid for anything that month. | «3 symbolic gifts from 4 people» could appear (the card's sender or a Telegram gift's payer counted). | Counted from symbolic gifts only, like the number before it. |
| 4 | On the drawn picture, `@username` and Latin names in a Persian line were reordered by the right-to-left layout. | `aegis_bot@`, and a level emoji next to the wrong name. | The username drawn left to right; each name isolated. Checked in Chromium in Persian and English. |
| 5 | Two messages put an item name with its article after «your» («Your 🌹 a rose…») and said «reached 1 people». | Clumsy in English, French, Spanish, Portuguese, German, Russian, Ukrainian, Arabic. | Reworded in all 13 languages. |

## 7. Dec 24–25 — tools, more gifts, pictures, the cup, feeds and tips

Built (all free, no new module — still 95/95):

- **Tools**: /remind (in the group, snoozed, privately when the group can't have them), /purge in bulk by the clock, away
  (AFK) and welcome back, /tr through the owner's free Gemini key, and 📈 Usage in /staff (counts only, never who or where).
- **Gifts, third round**: time capsules sealed until Nowruz or the owner's birthday, 🎆 the year with gifts (as text and as
  a picture, by itself at Nowruz), 🙏 one thank-you to every giver as a broadcast.
- **Pictures drawn on the device**: a meme from a member's own photo, the /me card and a group's statistics, drawn in a
  Mini App and sent to the person's own chat; **📚 the feature catalog** Mini App.
- **☕ A coffee cup read from its photo** by Gemini (the owner's free key), **📰 RSS feeds for channels** (3 per channel,
  checked by the clock, with the channel's footer and approval), and **💡 tips** at the end of the admins' panels.

Details in the README; limits in NOT_BUILT; choices in ASSUMPTIONS.

Found and fixed on the way:

| # | Problem | What it did | Fix |
|---|---|---|---|
| 1 | A feed that kept failing was written to the failure log twice: once per failed request (by the shared outside-request code) and again when it was paused. | The failure log and its CSV would have counted each paused feed one time too many. | The pause only alerts the owner; the failed requests are already logged. |
| 2 | /coffee's note said Aegis can't look at a photo of the cup. | Wrong once the owner has connected Gemini. | The note now says the reading is symbolic, with a hint to reply to a photo once a key is set. |

## 8. What to try on a real device

The emulation and the cloud smoke test cover the server side; these need a person and a phone:

- **The Mini App pictures** (meme, /me card, statistics, gift wall, the year): open each on Android and iOS, in Persian and
  in English; check the letters join, the lines run right to left, and «📨 Send it to my chat» delivers the picture.
- **The cup**: with Gemini connected, send a photo of a real cup in private and press «☕ Read my coffee cup»; then reply
  /coffee to a photo of something else in a group (it should say it isn't a cup).
- **A feed**: in a test channel, 📝 Posts → 📰 RSS feeds → add a news site's address; «📤 Post the latest», then wait for
  the next check.
- **Stars at zero cost**: open a test group goal for a Telegram gift, pay a ⭐10 share from a second account, then cancel
  the goal: every share is refunded by Telegram (`refundStarPayment`), so the Stars come back and the whole payment path
  (Telegram's check before paying, the receipt, the refund message) has been seen once for real.
