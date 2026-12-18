# Local infrastructure

`compose.yaml` starts what the services need in development (manifesto §2, §3):

| Service | Image | Address | What it is for |
|---|---|---|---|
| `postgres` | `postgis/postgis:17-3.5-alpine` | `localhost:5433` | One server, one database and one user per service |
| `nats` | `nats:2.11-alpine` | `localhost:4222` (monitoring `localhost:8222`) | JetStream, for the events between services |

```bash
docker compose -f infra/compose.yaml up -d      # from the repository root
docker compose -f infra/compose.yaml ps         # both should be "healthy"
```

## Databases

`postgres/init/01-service-databases.sql` runs once, when the data volume is created:

| Database | User / password | Used by |
|---|---|---|
| `identity` | `identity` / `identity` | `apps/services/identity` |
| `quest` | `quest` / `quest` (PostGIS in the `extensions` schema, on the `search_path`) | `apps/services/quest` |
| `notifications` | `notifications` / `notifications` | `apps/services/notifications` |

Each user owns its own database and cannot connect to the others (nor to the default `postgres` database), so a query across services fails here too, not only in review.

PostGIS is installed in a separate `extensions` schema, which is on quest's `search_path`: `geography(Point, 4326)`, `ST_Distance` and `ST_DWithin` work without a prefix. It is kept out of `public` because Prisma resets the shadow database with `DROP SCHEMA public CASCADE`, which would drop the extension too. The `.env.example` of each service already points to its database.

**`prisma migrate dev`:** `identity` and `notifications` can create Prisma's temporary shadow database (`CREATEDB`). Only the superuser can install PostGIS, so `quest` gets a ready-made `quest_shadow` database with PostGIS instead. Set it as `shadowDatabaseUrl` (`postgresql://quest:quest@localhost:5433/quest_shadow`) in quest's `prisma.config.ts`.

## Moving from the old identity-only setup

The previous file started `sidequest-identity-postgres` (PostgreSQL 16, user `sidequest`) on the same port. Its data cannot be opened by PostgreSQL 17, and it only held development data, so:

```bash
docker rm -f sidequest-identity-postgres        # frees port 5433
docker volume ls | grep identity_postgres_data  # optional: docker volume rm <name>
docker compose -f infra/compose.yaml up -d
cp apps/services/identity/.env.example apps/services/identity/.env   # or change DATABASE_URL by hand
```

Then run `pnpm exec prisma migrate deploy` and `pnpm exec prisma db seed` again in `apps/services/identity`.

To start from scratch (this deletes all local data): `docker compose -f infra/compose.yaml down -v`.
