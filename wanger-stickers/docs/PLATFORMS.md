# Other platforms for Wanger stickers and GIFs (research, 2026-11-29)

Kimi asked which other platforms the bot could make stickers / GIFs for in later updates. Today the
bot serves **Telegram** (stickers, video stickers, custom emoji, GIF/MP4) and **WhatsApp** (static /
animated packs as a ZIP + the Android companion app). Everything below reuses the Studio engine
(frames → encoders) and adds an *export profile* (size, format, limits) — the same way WhatsApp was
added in Phase 3. Facts were checked on the dates shown; items marked **verify** rest on secondary
sources or SDKs and must be re-checked before building.

## Summary — recommended order

| # | Platform | Reach for Kimi's users | What we'd add | Effort | Needs from Kimi |
|---|---|---|---|---|---|
| 1 | **Bale (بله)** | very high in Iran | a second bot on Bale with the same packs | large (new host) | a Bale bot token; where to host it |
| 2 | **Signal** | medium (privacy-minded users) | "Signal pack" ZIP + steps | small | nothing |
| 3 | **Discord** | medium (gamers, communities) | server stickers + emoji ZIP | small–medium (APNG) | nothing |
| 4 | **GIPHY → Instagram Stories, TikTok, Snapchat** | very high (discovery) | transparent-GIF "GIPHY sticker" export; later direct upload | small / medium | a GIPHY artist or brand channel (+ API key for direct upload) |
| 5 | **LINE Creators Market** | low in Iran, but stickers can be **sold** | submission ZIP in LINE's sizes | medium | a LINE Creators account (free) |
| 6 | Slack / Teams custom emoji | small (workplaces) | 128×128 emoji ZIP | small | nothing |
| — | Rubika, Eitaa | high in Iran | — | — | blocked: no documented sticker-pack API found |
| — | iMessage | iPhone users | an iOS sticker app | large | Apple developer account ($99/yr) |
| — | Viber, Tenor | low / unclear | — | — | no import API found / **verify** |

## 1. Bale (بله)

- Bale's bot API mirrors Telegram's Bot API; community SDKs list `uploadStickerFile`,
  `createNewStickerSet`, `addStickerToSet` and `sendSticker` (packagist erfanvahabpour/bale-bot-sdk,
  PyPI baleRobot, Balethon). The official docs (docs.bale.ai) returned HTTP 503 when checked on
  2026-11-29 — **verify** method names, sizes, Mini App and inline support there first.
- tgcloud runs Telegram bots only, so a Bale bot needs its own small server (e.g. a Cloudflare
  Worker on the free plan) that reuses `tgcloud/lib/core/*` (pure modules) and talks to our packs
  through a shared store or the future Wanger hub.
- Biggest single opportunity: many Iranian users live on Bale, and "make a sticker pack in Bale" has
  little competition.

## 2. Signal

- Official: up to **200 stickers** per pack, cover 512×512 PNG/WebP, stickers as separate
  PNG/WebP files; a pack **can't be edited** after upload (support.signal.org "Stickers").
  Secondary sources: 512×512, ≤ **300 KB** per sticker, animated as APNG/WebP — **verify**.
- Packs are uploaded by the user in Signal Desktop's sticker creator; no bot API. So: a "Signal pack"
  ZIP (our WhatsApp WebP pipeline with Signal's limits) + a short guide.

## 3. Discord

- Server stickers: **320×320**, PNG (static) or APNG (animated), **≤ 512 KB**, plus a related emoji
  (support.discord.com 4402687377815; the blog also lists Lottie, which is for partners). The API
  defines PNG, APNG, LOTTIE and GIF formats (docs.discord.com, sticker resource).
- Custom emoji: 128×128, ≤ 256 KB (third-party guides — **verify**).
- Uploading needs a server with boosts (sticker slots) and "Manage Expressions". Our part: a ZIP of
  320×320 stickers + 128×128 emoji. Needs an **APNG writer** in the engine (PNG frames + acTL/fcTL/
  fdAT chunks; fflate is already in the Studio).

## 4. GIPHY (Instagram Stories, TikTok, Snapchat, GIF search everywhere)

- A GIPHY **sticker** is a transparent **GIF** (APNG not supported); at least **20 % of the first
  frame must be transparent**; squared/circled videos with transparency don't qualify
  (support.giphy.com "Sticker Best Practices"). ~500–600 px with even sides is advised (secondary).
- Stickers reach **Instagram Stories** search only when uploaded as stickers to a GIPHY channel and
  tagged; artist/brand channels need approval (hours to days) and search can lag ~a week.
- Our part, step 1: a "GIPHY sticker GIF" export (our GIF encoder with transparency, size rules
  checked). Step 2 (with Kimi's channel + API key): upload from the bot, tagged in Persian and
  English — Wanger stickers in every Instagram Story search, for free.

## 5. LINE Creators Market

- Static: max **370×320** PNG, sets of 8/16/24/32/40. Animated: APNG within **320×270**, **5–20
  frames**, **≤ 4 s** including loops, sets of 8/16/24 (guideline) or 8/16 (help center — **verify**).
  Main image 240×240, chat tab 96×74 (creator.line.me guidelines).
- Creators can **sell** sticker sets after review — a way for Wanger users (and Kimi) to earn. Our
  part: a submission ZIP in LINE's sizes and frame limits (needs the APNG writer too).

## 6. Slack / Microsoft Teams

- Custom emoji, typically 128×128 GIF/PNG, small files. A "workplace emoji" ZIP from any pack.
  Low effort, low priority.

## Not now

- **Rubika (روبیکا)**: a bot API exists (rubika.ir/botapi) and SDKs send stickers by id, but no
  documented way to create packs or upload sticker files was found — **verify** with the official
  docs.
- **Eitaa (ایتا)**: no public developer docs on stickers or bots found.
- **iMessage**: an iOS sticker-pack app needs an Apple developer account — same decision as the iOS
  companion app.
- **Viber**: users make packs inside the app (≤ 24 stickers per pack; a pack unused for six months
  may be removed); no import API found.
- **Tenor**: Google's GIF platform (Gboard, many GIF pickers); its upload / partner rules weren't
  checked here — **verify** before planning.

## Sources

- Bale SDKs: https://packagist.org/packages/erfanvahabpour/bale-bot-sdk ·
  https://pypi.org/project/baleRobot/ · https://balethon.ir/
- Rubika: https://github.com/rubika-bot-api/rubika_bot_api · https://pypi.org/project/Rubka/
- Signal: https://support.signal.org/hc/en-us/articles/360031836512-Stickers
- Discord: https://support.discord.com/hc/articles/4402687377815 ·
  https://docs.discord.com/developers/resources/sticker.md
- GIPHY: https://support.giphy.com/hc/en-us/articles/360019683472-Sticker-Best-Practices ·
  https://later.com/blog/create-instagram-stories-gifs/
- LINE: https://creator.line.me/en/guideline/animationsticker/ ·
  https://creator.line.me/en/guideline/sticker/
- Viber: https://help.viber.com/hc/en-us/articles/9204828903837
