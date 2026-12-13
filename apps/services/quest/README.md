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
| `POST /missions` | User | Create a draft; the caller is the author (UC-02.1) |
| `GET /missions/:id` | Public | Preview of a published mission; secret timed missions show only the approximate zone (UC-03.4) |
| `GET /missions/:id/manage` | Author, admin | Full mission with objectives and exact location |
| `PATCH /missions/:id` | Author | Edit while the mission is editable (UC-02.2) |
| `DELETE /missions/:id` | Author | Delete a draft; published missions are withdrawn instead (A-09) |
| `POST /missions/:id/publish` | Author | Publish a draft (UC-02.3) |
| `POST /missions/:id/withdraw` | Author | Withdraw: no new attempts, attempts in progress go on (UC-02.4, RD-08) |
| `POST /missions/:id/invalidate` | Admin | Invalidate with a reason (UC-01.8, RD-09) |
| `POST /missions/:id/accept` | User | Accept a published mission: reveals objectives and exact location, starts the timer; optional `Idempotency-Key` (UC-04.1, RNF-07) |
| `GET /attempts/:id` | Explorer | The attempt with the server-side countdown, `serverNow` and `remainingMs` (UC-04.2, RNF-06) |
| `POST /attempts/:id/abandon` | Explorer | Abandon for good, no XP (UC-05.4, A-05) |

Who may do what is decided by the mission domain, not by the controller. Errors are problem+json:
400 malformed id or body, 401 no valid token, 403 not allowed, 404 no such mission (also a
draft seen by the public), 409 the mission's state does not allow it, 422 a mission rule is
broken (for example publishing without objectives). For attempts: 409 also when the mission
cannot be accepted or the caller already has an attempt (the body's `attemptId` and
`acceptedAt` point to it, A-02), 410 when the deadline has passed (the attempt is now
`EXPIRED`).

**Authentication.** The service only verifies tokens: it checks identity's ML-DSA-44 access tokens locally against `JWKS_URL` (JWK `AKP`), and requires the `iss`/`aud` values in `JWT_ISSUER`/`JWT_AUDIENCE`. The keys are cached and fetched again when a token has an unknown `kid`. The token comes from the `sq_access` cookie or from an `Authorization: Bearer` header. Every route requires authentication by default unless marked `@Public()`. Identity must be running (or reachable at `JWKS_URL`) for authenticated calls.

## Quality checks

```bash
pnpm typecheck                        # typecheck (tsc --noEmit)
pnpm lint                             # oxlint (type-aware)
pnpm test                             # unit tests, no database
pnpm test:integration                 # integration tests with PostgreSQL/PostGIS
pnpm openapi:generate                 # regenerate openapi.json (commit it with API changes)
```
