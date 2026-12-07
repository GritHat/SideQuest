# Notifications Service

Persistent inbox, real-time delivery over SSE and the Engagement module (XP ledger, leaderboards, badges and statistics, package D) for SideQuest (see `docs/MANIFESTO.md` §2).

- **Errors:** RFC 9457 `application/problem+json`.
- **Identifiers & time:** UUIDv7 via `ID_GENERATOR` and UTC time via `CLOCK`.
- **Persistence:** PostgreSQL through Prisma 7. The client is generated in `src/generated/prisma` (on `pnpm install`).
  - `notifications`: the persistent inbox of each user. UUIDv7 ids sort by time, so the id is also the pagination cursor and the SSE `Last-Event-ID`.
  - `inbox`: ids of the events already handled. An event and its effects are saved in one transaction, so redeliveries are no-ops.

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
| `GET /inbox/unread-count` | Authenticated | `{ count }` of unread notifications |
| `POST /inbox/:id/read` | Authenticated | Marks one as read (204, idempotent); 404 if it is not the caller's |
| `POST /inbox/read-all` | Authenticated | Marks all as read; returns `{ count }` |

**Authentication.** The service only verifies tokens: it checks identity's post-quantum ML-DSA-44 access tokens locally against `JWKS_URL` (AKP JWKS), and requires the `iss`/`aud` values in `JWT_ISSUER`/`JWT_AUDIENCE`. The keys are cached and fetched again when a token has an unknown `kid`. The token comes from the `sq_access` cookie or from an `Authorization: Bearer` header. Identity must be running (or reachable at `JWKS_URL`) for authenticated calls.

## Quality checks

```bash
pnpm typecheck                        # typecheck (tsc --noEmit)
pnpm lint                             # oxlint (type-aware)
pnpm test                             # unit tests, no database
pnpm test:integration                 # PostgreSQL via Testcontainers (Docker), or TEST_DATABASE_URL
pnpm openapi:generate                 # regenerate openapi.json (commit it with API changes)
```

Schema changes: edit `prisma/schema.prisma`, then `pnpm exec prisma migrate dev --name <change>` and commit the migration. CI fails if they drift apart.
