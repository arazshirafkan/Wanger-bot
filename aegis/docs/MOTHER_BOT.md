# Aegis ↔ the mother bot

The owner's **mother bot** is a separate program, run by the owner on a server of their own. It is not
in this repository and Aegis does not depend on it. This page is for whoever writes it. The link is
set up in Aegis under /staff → 🛰.

## What the owner enters in Aegis

| Field | Where it comes from |
|---|---|
| **Address** | The mother bot's own `https://` address that receives reports, for example `https://example.com/aegis/report`. The mother bot's program provides it, not Telegram. A domain name is required: an IP address, localhost or plain `http://` is refused. |
| **Secret** | A shared password of 16–256 printable ASCII characters with no spaces. The owner makes it, or presses «🎲 Make one for me» and Aegis makes 40 random letters and digits. It is shown once and must be copied into the mother bot's settings. Both sides sign and check every message with it. Aegis keeps it in its database and never shows it again. |

## Reports (Aegis → mother bot)

Each report is one `POST` to the address with a JSON body:

```json
{"bot": "aegis", "version": "1.0.0", "kind": "daily", "sent_at": "2026-12-06T10:00:00.000Z", "payload": {}}
```

It carries these headers. This is the wanger-news protocol (its ADR-058), so one receiver can serve both bots.

- `X-Wanger-Timestamp`: Unix seconds.
- `X-Wanger-Event`: the kind.
- `X-Wanger-Signature`: `sha256=` followed by the hex HMAC-SHA256 of `"<timestamp>.<body>"` under the secret.

A receiver must check the signature and refuse old timestamps.

| kind | payload |
|---|---|
| `ping` | `{hello, commands}`. Sent when the owner tests the link; `commands` is `off`, `read` or `all`. |
| `daily` | Counts: users, groups, channels, registered, shutdown, errors_24h, new_users_24h, active_users_24h, late_jobs; ⭐ Stars paid to Aegis: stars_support_on, stars_30d, stars_payments_30d, stars_monthly_supporters, stars_total (sums only, never who paid); 💝 gifts to the creator: gifts_30d and gifts_total (symbolic gifts), gift_givers_30d (people who gave in 30 days), tg_gifts_30d (Telegram gifts delivered), goal (`null`, or the group goal in play: `{"status": "open" \| "reached" \| "failed" \| "canceled", "raised": n, "target": n}`) — counts only, never who gave. |
| `chat` | `{event: added/removed/refused, chat_id, type}`. |
| `broadcast` | A finished broadcast's counts. |
| `error` | `{source, code, update_id}`. At most one every 5 minutes, and never the message text. |
| `result` | `{results: [{id, cmd, via, status, result, at}]}`: what commands did. |
| `poll` | `{commands}`. Sent when commands are on and nothing else went out, at most once a minute. It gives the mother bot a chance to answer with commands. |

Reports go out after Aegis has finished handling an update. A failure is only remembered and shown to
the owner. A host that fails or is slow is skipped for 5 minutes.

## Commands (mother bot → Aegis)

Commands only work when the owner switches them on in 🛰, at one of two levels:

- **👁 Questions**: `ping`, `status`, `errors`, `notify_owner`.
- **🎛 Control**: the questions, plus `shutdown`, `activate`, `pause_jobs`, `resume_jobs`, `suspend_chat`, `unsuspend_chat`.

The body of a command document is:

```json
{"to": "aegis", "commands": [{"id": "c-20261206-0001", "cmd": "status", "args": {}}]}
```

- **id**: 6–64 characters from `A–Z a–z 0–9 _ . : -`. Aegis runs each id **once**, so a copied or
  repeated document does nothing a second time.
- **commands**: at most 5 per document.
- **Freshness**: the document's timestamp must be within **300 seconds** of Aegis's clock.
- **Notices**: the owner is told about every control command (done or refused), and gets the text of
  `notify_owner`. A refused document, such as one with a wrong signature, is reported to the owner at
  most once an hour.

| cmd | args | result |
|---|---|---|
| `ping` | — | `{pong, version}` |
| `status` | — | the daily counts and `version` |
| `errors` | — | `{errors_24h, failures_24h: {api, net, slow, webhook}, top_failures_24h}` (kinds and places, no text) |
| `notify_owner` | `{text}`, up to 1000 characters | `{delivered}`. The owner receives the text, escaped. |
| `shutdown` / `activate` | — | `{changed}`. `activate` works while Aegis is shut down. |
| `pause_jobs` / `resume_jobs` | — | `{changed}`: pauses or resumes Aegis's timed work |
| `suspend_chat` / `unsuspend_chat` | `{chat_id}`, a chat Aegis knows | `{changed}`, or `"unknown chat"` |

`status` is `done`, `refused` (an unknown command, or one the owner's level does not allow) or `failed`.
The results go back in the next `result` report, which is usually sent during the same update.

### Way 1: in the answer to a report

Answer any report with `200` and a command document as the body. Sign the answer the same way, in the
other direction: `X-Wanger-Timestamp` plus `X-Wanger-Signature: sha256=<HMAC of "<timestamp>.<body>">`.

An answer without `"commands"` in its body, such as `{"ok": true}`, carries nothing. With commands on,
Aegis polls at most once a minute when it has nothing else to say. That happens on time while the outside
clock (⏱) ticks; otherwise it happens with Aegis's next activity.

### Way 2: at once, as a post in the clock channel

Make the mother bot an admin of the channel chosen in /staff → ⏱ (the wake/clock channel), and post:

```
aegis.cmd.<timestamp>.<the body in base64url>.<the 64 hex digits of the HMAC of "<timestamp>.<body>">
```

Aegis receives the post as an update, deletes it, checks it and runs it. Telegram delivers a channel's
posts to every admin bot in that channel. The outside clock's ticks, posted by a helper bot, arrive the
same way. Any other post in that channel is still an ordinary tick.

## Example: the mother bot's side (Python, standard library only)

```python
import base64, hashlib, hmac, json, time

SECRET = b"the same secret as in Aegis"

def sign(ts: str, body: str) -> str:
    return "sha256=" + hmac.new(SECRET, f"{ts}.{body}".encode(), hashlib.sha256).hexdigest()

def check_report(headers: dict, body: str) -> dict | None:
    """A report from Aegis: its document, or None when the signature or the time is wrong."""
    ts = headers.get("X-Wanger-Timestamp", "")
    if not ts.isdigit() or abs(time.time() - int(ts)) > 300:
        return None
    if not hmac.compare_digest(headers.get("X-Wanger-Signature", ""), sign(ts, body)):
        return None
    return json.loads(body)

def answer_with(commands: list) -> tuple[dict, str]:
    """Headers and body for the HTTP answer to a report (way 1)."""
    body = json.dumps({"to": "aegis", "commands": commands})
    ts = str(int(time.time()))
    return {"Content-Type": "application/json", "X-Wanger-Timestamp": ts, "X-Wanger-Signature": sign(ts, body)}, body

def channel_post(commands: list) -> str:
    """The text to post in the clock channel (way 2)."""
    body = json.dumps({"to": "aegis", "commands": commands})
    ts = str(int(time.time()))
    b64 = base64.urlsafe_b64encode(body.encode()).decode().rstrip("=")
    return f"aegis.cmd.{ts}.{b64}.{sign(ts, body)[7:]}"

# e.g. channel_post([{"id": f"c-{int(time.time())}", "cmd": "status"}])
```

## Limits

- Aegis cannot be called directly over HTTP: its endpoints accept only Mini App calls signed by
  Telegram. Commands therefore travel in answers or in channel posts.
- The platform cannot cut a request short. A mother bot that hangs slows the update it rides on until
  Aegis skips it for 5 minutes.
- Without the outside clock and without channel posts, an answer-borne command waits for Aegis's next
  activity.
