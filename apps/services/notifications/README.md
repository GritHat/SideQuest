# Notifications Service

Persistent inbox, real-time delivery over SSE and the Engagement module (XP ledger, leaderboards, badges and statistics, package D) for SideQuest (see `docs/MANIFESTO.md` §2).

- **Errors:** RFC 9457 `application/problem+json`.
- **Identifiers & time:** UUIDv7 via `ID_GENERATOR` and UTC time via `CLOCK`.
- **Persistence:** PostgreSQL through Prisma 7. The client is generated in `src/generated/prisma` (on `pnpm install`).
  - `notifications`: the persistent inbox of each user. UUIDv7 ids sort by time, so the id is also the pagination cursor and the SSE `Last-Event-ID`.
  - `inbox`: ids of the events already handled. An event and its effects are saved in one transaction, so redeliveries are no-ops.
  - `xp_ledger`: append-only ledger of XP and completed missions (`eventId` unique) for leaderboards (R16); invalidations append a negative compensation row aligned to the original credit's timestamp (RD-09).

## Requirements

- Node.js 24 LTS (`>= 24.7.0`, OpenSSL `>= 3.5` for native `node:crypto` ML-DSA support) and pnpm (enable via `corepack enable`)

## Local setup

```bash
# from the repository root: install workspace dependencies and start PostgreSQL (see infra/README.md)
pnpm install --frozen-lockfile
docker compose -f infra/compose.yaml up -d postgres

cd apps/services/notifications
cp .env.example .env
pnpm exec prisma migrate deploy       # creates the schema
pnpm start:dev
```

The API listens on `http://localhost:3002/api/notifications`. In development, Swagger UI is at `http://localhost:3002/api/notifications/docs`.

## Endpoints (`/api/notifications`)

| Method & path | Access | Description |
| --- | --- | --- |
| `GET /health` | Public | Health check |
| `GET /inbox?limit=&cursor=` | Authenticated | The caller's notifications, newest first. `limit` 1–50 (default 20); pass `nextCursor` as `cursor` for the next page |
| `GET /inbox/stream` | Authenticated | Real-time notifications as server-sent events (`EventSource`); replays the gap after `Last-Event-ID` |
| `GET /inbox/unread-count` | Authenticated | `{ count }` of unread notifications |
| `POST /inbox/:id/read` | Authenticated | Marks one as read (204, idempotent); 404 if it is not the caller's |
| `POST /inbox/read-all` | Authenticated | Marks all as read; returns `{ count }` |
| `GET /leaderboards?criterion=&period=` | Public | Top 50 explorers ranked by `xp` or `missions` for `week`, `month`, or `all_time` in `Europe/Rome` (ties `1, 2, 2, 4`; nickname only, A-07, UC-16.1) |
| `GET /leaderboards/me?criterion=&period=` | Authenticated | The caller's own position in the selected leaderboard, even outside the top 50, or `null` if unranked (UC-16.2) |

**Authentication.** The service only verifies tokens: it checks identity's post-quantum ML-DSA-44 access tokens locally against `JWKS_URL` (AKP JWKS), and requires the `iss`/`aud` values in `JWT_ISSUER`/`JWT_AUDIENCE`. The keys are cached and fetched again when a token has an unknown `kid`. The token comes from the `sq_access` cookie or from an `Authorization: Bearer` header. Identity must be running (or reachable at `JWKS_URL`) for authenticated calls.

**Real time.** `GET /inbox/stream` keeps a `text/event-stream` open. Each stored notification arrives as a `notification` event whose `id` is the notification id and whose `data` is the notification as in `GET /inbox`; a `ping` event every 25 seconds keeps proxies from closing it. When the browser reconnects it sends `Last-Event-ID`, and the notifications stored after it are sent first, so nothing is lost while the connection was down. A new `EventSource` sends no header, so when the SPA opens the stream again itself it passes the last id it saw as `?lastEventId=`. The stream ends when the access token expires (at most 10 minutes): the SPA refreshes the session and opens it again, so a suspended account stops receiving within the token lifetime.

## Events consumed

With `NATS_URL` set, the durable consumer `notifications` reads the JetStream stream `QUEST`
and turns events into notifications (UC-06.2). The inbox row and the notifications are written
in one transaction, so a redelivered event changes nothing. Open SSE streams receive the new
notifications after the commit.

| Event | Recipient | Notification `type` |
| --- | --- | --- |
| `quest.attempt.accepted.v1` | the mission's author | `attempt.accepted` |
| `quest.attempt.finished.v1` (`SUCCEEDED` / `EXPIRED`) | the explorer | `attempt.succeeded` / `attempt.expired` |
| `quest.attempt.finished.v1` (`ABANDONED`) | the mission's author (A-05) | `attempt.abandoned` |
| `quest.attempt.invalidated.v1` | the explorer | `attempt.invalidated` |
| `quest.evidence.reviewed.v1` | the explorer | `evidence.reviewed` |

An abandonment does not notify the explorer, who abandoned the attempt themselves. Payloads carry
the mission title from the event, so the SPA can render them without asking quest. A payload
that breaks its contract is logged and dropped: retrying it cannot fix it. Without `NATS_URL`
nothing is consumed, and the events wait in the stream.

### Nicknames (`user_profiles`)

A second durable consumer, `notifications-user-profiles`, reads `identity.user.*` from the
`IDENTITY` stream into the local `user_profiles` table (manifesto §3). Each notification view
has `users`: the nickname of every user id in its payload (`explorerId`, `authorId`). The value
is `null` for a deleted account (RD-12, shown as "utente eliminato") or for a user not known yet.
Nicknames are read when the notification is shown, so renames and deletions also apply to old
notifications. Every update is an upsert guarded by the event's `aggregateVersion`, with
separate versions for the nickname and the status: late or repeated events change nothing.

## Quality checks

```bash
pnpm typecheck                        # typecheck (tsc --noEmit)
pnpm lint                             # oxlint (type-aware)
pnpm test                             # unit tests, no database
pnpm test:integration                 # PostgreSQL via Testcontainers (Docker), or TEST_DATABASE_URL
pnpm openapi:generate                 # regenerate openapi.json (commit it with API changes)
```

Schema changes: edit `prisma/schema.prisma`, then `pnpm exec prisma migrate dev --name <change>` and commit the migration. CI fails if they drift apart.
