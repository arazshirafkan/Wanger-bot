# Standalone Game Platform Architecture

Status: proposed target architecture; migration is incremental and must not replace the live Telegram deployment until parity and migration gates pass.

## Product boundary

The game platform is the product. Telegram is an optional distribution and identity adapter, not the runtime, database, authentication authority, or required client.

The same account must be able to use the web application directly at its own HTTPS origin. A Telegram user may optionally link Telegram to an existing platform account. Losing Telegram access must not prevent sign-in, room recovery, profile access, or gameplay.

## Current constraints confirmed in the codebase

- The web client is Preact + TypeScript + Vite in `app/`.
- `app/tg.ts` combines Telegram WebApp UI features, Telegram Serverless RPC, telemetry, sharing, and platform lifecycle in one module.
- `app/App.tsx` rejects non-Telegram launches and obtains identity from the `boot` endpoint.
- `index.html` no longer loads `telegram-web-app.js` unconditionally. `app/main.tsx` now loads it only when Telegram launch parameters are present; the ordinary web shell does not download the Telegram SDK.
- Server endpoints, SQL persistence, webhook handlers, and deployment are coupled to `tgcloud/` and its `sdk` imports.
- Pure game rules in `tgcloud/lib/games/` are already a valuable reusable domain layer. Keep these rules platform-neutral and authoritative on the server.
- Room writes use optimistic version checks (`ver`) to prevent conflicting moves. Preserve this concurrency guarantee in the standalone backend.
- Telegram-only features include inline mode, Bot API invitations/messages, forced channel membership, broadcast delivery, chat-scoped leaderboards, and Telegram haptics/share/back-button behavior. These must become optional capabilities with explicit fallbacks, not hidden requirements.

## Target architecture

```text
                         WANGER GAME PLATFORM
                                  |
               +------------------+------------------+
               |                  |                  |
         Standalone Web       Optional Telegram    Future clients
         Preact / Vite         Bot / Mini App       Mobile / Desktop
               |                  |                  |
               +------------------+------------------+
                                  |
                         Platform-neutral API
                    HTTPS REST + WebSocket/SSE
                                  |
                    Application / use-case layer
             Auth | Users | Rooms | Moves | Stats | Invites
                                  |
                         Domain game engine
                 Pure rules, validation, bots, scoring
                                  |
                       Repository interfaces
                                  |
                         PostgreSQL database
                                  |
                 Optional Redis (presence / pub-sub /
                   rate limits / ephemeral coordination)
```

### 1. Web client

- Keep Preact + TypeScript + Vite initially; a framework rewrite is not justified by platform decoupling.
- Introduce a platform capability interface. UI screens must not import Telegram globals or call Telegram RPC directly.
- Provide `web` and `telegram` adapters for navigation/back, haptics, share, external links, launch context, and optional identity linking.
- Use the standalone HTTPS API by default. Telegram adapter is selected only when a valid Telegram launch context is present.
- The web app must render and navigate without `window.Telegram`, Telegram scripts, Telegram query parameters, or Telegram cookies.
- Persist only non-sensitive UI preferences locally. Authentication credentials must use a reviewed secure session strategy; never put bearer tokens in URLs.
- Make direct links canonical web URLs, e.g. `/room/<opaque-id>`. Telegram deep links may redirect into the same route.

### 2. Authentication and identity

- Introduce platform-owned immutable user IDs. Telegram numeric IDs become nullable linked identities, never primary user IDs.
- Standalone sign-in: email verification plus password or passkey; OAuth providers can be added behind the same identity interface.
- Store password hashes using a modern memory-hard algorithm; enforce verification, rate limits, session rotation, revocation, and recovery flows.
- Link/unlink Telegram only after re-authentication and proof from Telegram's signed init data. Never trust `initDataUnsafe` as authentication.
- Migrate existing Telegram users deterministically into platform users, retaining a mapping table and audit trail.
- Do not silently merge accounts based on display name, username, or unverified email.

### 3. Backend and API

- Build a separately hosted Node.js 22+ modular monolith with a documented, versioned HTTPS API.
- Keep game rules pure and importable by the backend. Move persistence and transport out of the rules modules.
- Recommended initial stack: Fastify, PostgreSQL, a typed validation layer, and explicit repository interfaces. Redis is optional until measured concurrency requires it.
- REST endpoints cover authentication, profile, preferences, room lifecycle, state snapshots, moves, rematches, leaderboards, and account linking.
- Use WebSocket for room events when available, with SSE or versioned polling as a fallback. Reconnects must recover from the authoritative room version.
- Every move is authenticated, authorized against the player's seat, validated by the domain module, and committed with compare-and-set on room version. Never accept client-computed outcomes or scores.
- Use idempotency keys for room creation, invites, and retryable writes. Add per-user and per-IP rate limits.
- Add health/readiness endpoints, structured logs, request IDs, metrics, and migration checks.

### 4. Data model migration

- Replace Telegram `user_id` as the user primary key with an internal UUID.
- Add `external_identities(provider, provider_subject, user_id, linked_at)` with a unique provider/subject constraint.
- Preserve game statistics and room history with an explicit old-user-ID to new-user-ID mapping.
- Replace `chat_stats` with scopes that are platform-neutral (global, private group/community if introduced); retain legacy Telegram chat rankings as an optional imported scope.
- Keep room state, version, seats, result, and timestamps. Add indexes based on measured query plans.
- Use additive migrations first. Never drop or rewrite live tables as part of the first cutover.

### 5. Optional Telegram adapter

Telegram remains useful for discovery and notifications, but it is not required for the core product:
- Bot commands can create/share canonical web room links.
- Telegram Mini App becomes another client of the same API.
- Inline mode, Telegram broadcast, forced channel join, and Telegram chat ranking are Telegram-only extensions.
- If Telegram is unavailable, the standalone site still supports sign-up, login, solo games, room creation, joining, gameplay, profile, and global rankings.
- Telegram notifications are best-effort; in-app notifications and copyable/shareable links are the baseline.

## Implemented foundation (this branch)

The following is now present in code, rather than only a proposal:

- The browser shell does not unconditionally load Telegram's SDK. The Telegram bridge is loaded only for a Telegram launch.
- The client API wrapper supports same-origin standalone HTTP requests while retaining the Telegram Serverless transport for the existing Mini App.
- A localized standalone account screen supports registration, sign-in, email verification, password reset and sign-out.
- The standalone Node.js 22.13+ service uses built-in HTTP, scrypt password hashes, SHA-256 token hashes, HttpOnly/SameSite cookies, session revocation, rate limits and security headers.
- A SQLite adapter provides persistent users, sessions, verification/reset tokens, rooms, Codeword/Fusion runs, statistics and rate-limit storage.
- The existing server-authoritative room engine is ported to the standalone repository adapter. All eight room games reuse their existing rule modules and room version compare-and-set behavior.
- Codeword and Fusion services are ported; Codeword answers remain server-side and Fusion scores are verified by deterministic replay.
- Standalone profile, global leaderboard, room creation/join/move/actions, versioned state polling and canonical web invite URLs are exposed.
- A container build and local development instructions are included. A persistent volume is required.

### Deliberate implementation limits

This first backend adapter is SQLite and single-instance. It is not the final horizontally scalable PostgreSQL deployment. Do not run multiple API instances against separate SQLite files and assume they share rooms. A PostgreSQL repository adapter and shared rate-limit/session strategy are required before horizontal scaling.

The current implementation does not yet include a verified Telegram account-linking handshake, automated import of existing Telegram users/statistics, WebSocket/SSE, production hosting credentials, a persistent staging deployment, automated backup jobs or a completed backup/restore drill. Existing Telegram identities must not be silently mapped to web accounts. These remain release blockers and must be completed before the independence acceptance checklist can be marked green.

## Incremental migration plan and gates

### Phase A — Platform boundary (safe first step)
Status: in progress. The HTML shell no longer includes Telegram's script. The entry point loads the bridge only for Telegram launch data, and the standalone fallback is localized in all four supported languages. A static contract test protects this boundary.

1. Add a complete platform capability interface and web/Telegram adapters.
2. Move app navigation, haptics, share, links, and telemetry behind the platform boundary.
3. Add a standalone launch mode backed by the independent API (not yet implemented).
4. Add browser-only tests proving the app shell and navigation work with no Telegram global.

Gate: no screen imports Telegram globals; all existing Telegram UI tests and game-rule tests remain green; the web client can complete authenticated navigation with Telegram scripts blocked.

### Phase B — Standalone backend foundation
1. Add backend workspace, configuration validation, typed API contracts, health endpoints, and local development setup.
2. Add PostgreSQL schema/migrations and repository interfaces.
3. Port the endpoint use cases without changing game rules or scoring semantics.
4. Add API integration tests and concurrency tests for room mutations.

Gate: standalone API tests prove auth, room creation/join, move validation, version conflicts, rematch, and score recording.

### Phase C — Identity and account migration
1. Implement registration, verification, login, session refresh/revocation, recovery, and account linking.
2. Add Telegram identity linking as optional proof-based flow.
3. Build a dry-run migration report and reversible user mapping.
4. Migrate users and stats only after backup, reconciliation, and explicit cutover approval.

Gate: two independent web accounts can play together; migrated users retain correct stats; no account collisions.

### Phase D — Web-first product
1. Add standalone sign-in/onboarding, profile, settings, and account recovery.
2. Add web-native room creation, invite links, join flow, and live room updates.
3. Replace Telegram-only empty states and controls with web equivalents.
4. Validate desktop, mobile Safari, mobile Chrome, keyboard accessibility, RTL, and all four locales.

Gate: full gameplay and account lifecycle work with Telegram scripts blocked and Telegram unavailable.

### Phase E — Production readiness
1. Threat model, dependency audit, rate-limit and abuse tests, privacy review, backup/restore drill.
2. Load tests for room polling/realtime and concurrent moves.
3. Observability, incident runbooks, migration rollback, and deployment previews.
4. Production cutover only after staging parity and explicit owner approval.

Gate: operational checklist signed off; Telegram deployment remains available as rollback until the standalone service is proven stable.

## Non-negotiable invariants

- Server-authoritative game state and outcomes.
- No client-trusted score, turn, seat, or identity.
- No dependency on Telegram for standalone sign-in or play.
- No destructive schema migration without verified backup and rollback.
- No production deploy, live database migration, secret change, or merge without explicit approval.
- Keep the Telegram experience working during the migration; do not break the existing bot to make the new web client possible.
- Accessibility, localization, RTL, mobile and desktop behavior are release requirements, not post-release polish.

## Acceptance checklist for independence

- [ ] App loads with Telegram JavaScript blocked and no Telegram globals.
- [ ] New user can register and sign in directly on the website.
- [ ] Two browser accounts can create, join, and finish a multiplayer game.
- [ ] Refresh/reconnect restores the correct room and authoritative version.
- [ ] Profile, settings, stats, and global leaderboard work on web.
- [ ] Invite links open the website directly.
- [ ] Account recovery and session revocation work.
- [ ] Telegram linking is optional and can be removed without losing the platform account.
- [ ] All ten games retain their current rules and server-side validation.
- [ ] Existing Telegram Mini App remains functional as an optional client.
