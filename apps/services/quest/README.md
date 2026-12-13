# Quest Service

Missions, objectives, attempts, evidence and discovery for SideQuest (see `docs/MANIFESTO.md` §2).

- **Errors:** RFC 9457 `application/problem+json`.
- **Identifiers & time:** UUIDv7 via `ID_GENERATOR` and UTC time via `CLOCK`.

## Requirements

- Node.js 24 LTS (`>= 24.7.0`, OpenSSL 3.5+ for ML-DSA-44) and pnpm (enable via `corepack enable`)

## Local setup

```bash
# from the repository root: install workspace dependencies and start PostgreSQL + PostGIS (see infra/README.md)
pnpm install --frozen-lockfile
docker compose -f infra/compose.yaml up -d postgres

# The shared postgres service initializes the quest database and PostGIS.

cd apps/services/quest
cp .env.example .env
pnpm exec prisma migrate deploy
pnpm start:dev
```

Integration tests start a disposable PostgreSQL/PostGIS container with Testcontainers:

```bash
pnpm test:integration
```

Docker must be available to run the integration tests. `TEST_POSTGRES_IMAGE` can override the default `postgis/postgis:17-3.5-alpine` image.

The API listens on `http://localhost:3001/api/quests`. In development, Swagger UI is at `http://localhost:3001/api/quests/docs`.

## Endpoints (`/api/quests`)

| Method & path | Access | Description |
| --- | --- | --- |
| `GET /health` | Public | Health check |

**Authentication.** The service only verifies tokens: it checks identity's ML-DSA-44 access tokens locally against `JWKS_URL` (JWK `AKP`), and requires the `iss`/`aud` values in `JWT_ISSUER`/`JWT_AUDIENCE`. The keys are cached and fetched again when a token has an unknown `kid`. The token comes from the `sq_access` cookie or from an `Authorization: Bearer` header. Every route requires authentication by default unless marked `@Public()`. Identity must be running (or reachable at `JWKS_URL`) for authenticated calls.

## Events

Every published change is written to the `outbox` table in the same transaction as the
change (manifesto §3), and the relay publishes it to the JetStream stream `QUEST`
(subjects `quest.>`). Payloads are parsed with the `@sidequest/contracts` schemas before the
row is written: secret objectives, the presentation and the exact location never leave the
service, and a payload that breaks its contract rolls the whole save back.

| Event | When | `aggregateVersion` |
| --- | --- | --- |
| `quest.mission.published.v1` | The author publishes a mission | `missions.version` after the save |
| `quest.mission.withdrawn.v1` | The author withdraws it (RD-08) | `missions.version` after the save |
| `quest.attempt.accepted.v1` | An explorer accepts a mission (UC-04.1) | `0` |
| `quest.attempt.finished.v1` | The attempt expires (UC-04.3, at the deadline) or is abandoned (A-05) | `attempts.version` after the save |

`missions.version` and `attempts.version` grow by one at every save. An acceptance writes
the attempt, its `Idempotency-Key` and the event in one transaction, so a concurrent retry
with the same key is answered as a replay (RNF-07). `SUCCEEDED` (R05) and
`quest.attempt.invalidated.v1` (RD-09) come with the features that produce them. `NATS_URL` turns the relay on (`OUTBOX_RELAY_INTERVAL_MS`, default
1000). Without it the events wait in the outbox, and the service starts even when NATS is
down: it keeps retrying in the background.

## Quality checks

```bash
pnpm typecheck                        # typecheck (tsc --noEmit)
pnpm lint                             # oxlint (type-aware)
pnpm test                             # unit tests, no database
pnpm test:integration                 # integration tests with PostgreSQL/PostGIS
pnpm openapi:generate                 # regenerate openapi.json (commit it with API changes)
```
