# Notifications Service

Persistent inbox, real-time delivery over SSE and the Engagement module (XP ledger, leaderboards, badges and statistics, package D) for SideQuest (see `docs/MANIFESTO.md` §2).

- **Errors:** RFC 9457 `application/problem+json`.
- **Identifiers & time:** UUIDv7 via `ID_GENERATOR` and UTC time via `CLOCK`.
- **Persistence:** PostgreSQL through Prisma 7. The client is generated in `src/generated/prisma` (on `pnpm install`).
  - `notifications`: the persistent inbox of each user. UUIDv7 ids sort by time, so the id is also the pagination cursor and the SSE `Last-Event-ID`.
  - `inbox`: ids of the events already handled. An event and its effects are saved in one transaction, so redeliveries are no-ops.

## Requirements

- Node.js 24 LTS (`>= 24.0.0`) and pnpm (enable via `corepack enable`)

## Local setup

```bash
# from the repository root: install workspace dependencies
pnpm install --frozen-lockfile

cd apps/services/notifications
cp .env.example .env
pnpm start:dev
```

The API listens on `http://localhost:3002/api/notifications`. In development, Swagger UI is at `http://localhost:3002/api/notifications/docs`.

## Endpoints (`/api/notifications`)

| Method & path | Access | Description |
| --- | --- | --- |
| `GET /health` | Public | Health check |

## Quality checks

```bash
pnpm typecheck                        # typecheck (tsc --noEmit)
pnpm lint                             # oxlint (type-aware)
pnpm test                             # unit tests, no database
pnpm test:integration                 # PostgreSQL via Testcontainers (Docker), or TEST_DATABASE_URL
pnpm openapi:generate                 # regenerate openapi.json (commit it with API changes)
```

Schema changes: edit `prisma/schema.prisma`, then `pnpm exec prisma migrate dev --name <change>` and commit the migration. CI fails if they drift apart.
