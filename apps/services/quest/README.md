# Quest Service

Missions, objectives, attempts, evidence and discovery for SideQuest (see `docs/MANIFESTO.md` §2).

- **Errors:** RFC 9457 `application/problem+json`.
- **Identifiers & time:** UUIDv7 via `ID_GENERATOR` and UTC time via `CLOCK`.

## Requirements

- Node.js 24 LTS (`>= 24.0.0`) and pnpm (enable via `corepack enable`)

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

## Quality checks

```bash
pnpm typecheck                        # typecheck (tsc --noEmit)
pnpm lint                             # oxlint (type-aware)
pnpm test                             # unit tests, no database
pnpm test:integration                 # integration tests with PostgreSQL/PostGIS
pnpm openapi:generate                 # regenerate openapi.json (commit it with API changes)
```
