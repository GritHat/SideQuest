# Identity Service

Accounts, credentials, sessions and access tokens for SideQuest (see `docs/MANIFESTO.md` §5).

- **Access tokens:** post-quantum **ML-DSA-44** (FIPS 204) JWTs valid for 10 minutes, sent in the `sq_access` cookie (fits within the 4 KiB RFC 6265 cookie limit; see `docs/adr/ADR-20-crittografia-post-quantum-jwt-ml-dsa.md`).
- **Sessions:** rotating refresh tokens stored in PostgreSQL, sent in the `sq_refresh` cookie.
- **Errors:** RFC 9457 `application/problem+json`.

## Requirements

- Node.js 24 LTS (`>= 24.7.0`, OpenSSL `>= 3.5` for native `node:crypto` ML-DSA support) and pnpm (enable via `corepack enable`)
- Docker, for PostgreSQL in development and for Testcontainers in integration tests

## Local setup

```bash
# from the repository root: install workspace dependencies and start PostgreSQL (port 5433, see infra/README.md)
pnpm install --frozen-lockfile
docker compose -f infra/compose.yaml up -d postgres

cd apps/services/identity
cp .env.example .env
pnpm keys:generate                    # ML-DSA-44 keys/private.pem (0600) and keys/public.pem, git-ignored
pnpm exec prisma migrate deploy       # creates the schema
pnpm exec prisma db seed              # demo accounts, safe to run again
pnpm start:dev
```

The API listens on `http://localhost:3000/api/identity`. In development, Swagger UI is at `http://localhost:3000/api/identity/docs`.

## Endpoints (`/api/identity`)

| Method & path | Access | Description |
| --- | --- | --- |
| `POST /register` | Public · 10/min | Register a new user |
| `POST /login` | Public · 5/min | Sign in; sets `sq_access` (path `/api`) and `sq_refresh` (path `/api/identity`) |
| `POST /refresh` | Public · 10/min | Rotate the refresh token; reusing an old one revokes the whole session |
| `POST /logout` | Public | Revoke the session, if any, and clear both cookies |
| `GET /me` | Authenticated | Current user's profile |
| `PATCH /me` | Authenticated | Change your nickname (unique, 409 if taken) and your private first/last name; `null` clears a name |
| `DELETE /me` | Authenticated | Delete your own account and revoke all its sessions |
| `GET /admin/users` | Admin | Search users by part of nickname or email (`q`), `role` and `status`; `limit` (≤ 50) and `offset`; returns `{ items, total }` |
| `POST /admin/users/:id/role` | Admin | Set the role (`user`, `moderator`, `admin`); revokes the user's sessions so the new role applies at their next sign-in. 409 on yourself |
| `POST /admin/users/:id/suspend` | Admin | Suspend: revokes every session, sign-in and tokens refused. 409 on yourself |
| `POST /admin/users/:id/reactivate` | Admin | Make a suspended user active again |
| `DELETE /admin/users/:id` | Admin | Delete a user and revoke all their sessions |
| `POST /email/verify` | Public · 10/min | Verify the address with the token from the emailed link (single use) |
| `POST /email/verification` | Authenticated · 3/min | Send the verification link again (409 if already verified) |
| `POST /password/forgot` | Public · 3/min | Request a single-use password reset link by email (always 202) |
| `POST /password/reset` | Public · 10/min | Reset the password with the token from the emailed link (single use, revokes all sessions) |
| `GET /health` | Public | Health check |

Outside the prefix, `GET /.well-known/jwks.json` (public, cached 5 minutes) publishes the ML-DSA-44 public key (`kty: "AKP"`, `alg: "ML-DSA-44"`) with its `kid`, so the other services verify access tokens locally.

> **Note on `@nestjs/authentication`:** post-quantum `ML-DSA-44`/`65`/`87` support in `JwtSigner`, `JwtVerifier`, and `JwksClient` is enabled via the workspace pnpm patch at `patches/@nestjs__authentication@0.1.8.patch`. If you previously generated RSA keys in `keys/`, re-run `pnpm keys:generate` to replace them with ML-DSA-44 keys.

## Email verification

Registration sends a single-use verification link, valid for 24 hours, to
`EMAIL_VERIFICATION_URL?token=…`. That page (an SPA route; `public/verify-email.html`
is a standalone preview) POSTs the token to `/api/identity/email/verify`.
Without `SMTP_URL`, emails are written to the service log, so the demo needs no
mail server: copy the link from the log. Set `SMTP_URL` (for example
`smtp://user:pass@host:587`) to deliver real emails.

## Password reset

`POST /api/identity/password/forgot` always returns `202 Accepted` and, for `ACTIVE`
accounts, sends a single-use reset link valid for 1 hour to `PASSWORD_RESET_URL?token=…`.
That page POSTs `{ token, password }` to `/api/identity/password/reset`, which stores the
new password hashed with Argon2id, revokes all existing sessions, and marks the email
address verified.

## Events

Every public change to a user is written to the `outbox` table in the same transaction
as the change (manifesto §3), and the relay publishes it to the JetStream stream `IDENTITY`
(subjects `identity.>`). The payloads are the `@sidequest/contracts` schemas: only id,
nickname and status, never email, names or password hash.

| Event | When | `aggregateVersion` |
| --- | --- | --- |
| `identity.user.registered.v1` | Registration | `0` |
| `identity.user.profile-changed.v1` | The nickname changes (first and last name are private: no event) | `users.version` after the change |
| `identity.user.status-changed.v1` | Suspension, reactivation, and account deletion (`DISABLED`, RD-12) | `users.version` after the change |

`NATS_URL` turns the relay on (`OUTBOX_RELAY_INTERVAL_MS`, default 1000). Without it, the
events wait in the outbox and are published once a relay runs. The service starts even
when NATS is down: it keeps retrying in the background.

## Demo accounts

All seeded accounts use the password `Password123!`, for local demos only.

| Username | Email | Role |
| --- | --- | --- |
| `admin` | `admin@sidequest.local` | `ADMIN` |
| `moderator` | `moderator@sidequest.local` | `MODERATOR` |
| `author` | `author@sidequest.local` | `USER` |
| `explorer` | `explorer@sidequest.local` | `USER` |

## Quality checks

```bash
pnpm typecheck                        # typecheck (tsc --noEmit)
pnpm lint                             # oxlint (type-aware)
pnpm test                             # unit tests, no database
pnpm test:integration                 # API and store contract tests on a real PostgreSQL
pnpm openapi:generate                 # regenerate openapi.json (commit it with API changes)
```

`test:integration` starts a disposable PostgreSQL with Testcontainers. To use an existing empty database instead, set `TEST_DATABASE_URL`; migrations are applied with `migrate deploy`.
