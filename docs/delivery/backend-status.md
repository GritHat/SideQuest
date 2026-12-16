<!-- GENERATED FILE: do not edit by hand. Update docs/delivery/requirements-status.json and run `pnpm docs:status`. -->

# SideQuest · Stato del Backend

> Documento generato automaticamente da `scripts/generate-backend-status.mjs` a partire dai contratti `openapi.json`, dagli schemi `prisma/schema.prisma`, da `infra/compose.yaml` e da `docs/delivery/requirements-status.json`.
> Verificato in CI a ogni PR: se aggiungi endpoint, modelli Prisma o completi un requisito, aggiorna `docs/delivery/requirements-status.json` e lancia `pnpm docs:status`.

## 1. Avanzamento requisiti

- **Completati:** 4 · **In corso:** 4 · **Da iniziare:** 6 (totale: 14)

| ID | Area | Servizio | Requisito | Stato | Fatto su `development` | Cosa manca |
|---|---|---|---|---|---|---|
| **R01** | Nucleo comune | `identity` | Account, accesso, profilo e amministrazione | 🟢 Completo | Auth completa (Argon2id, refresh rotation, verifica email, password reset), ML-DSA-44 JWKS (ADR-20), profilo GET/PATCH/DELETE /me, gestione admin utenti (UC-01.7), outbox identity.user.* verso NATS, seed demo | — |
| **R02** | Nucleo comune | `quest` | Creazione, modifica, pubblicazione e ritiro missioni | 🟢 Completo | Dominio puro, validazione RD-01/A-01, zona approssimativa RD-16, schemi zod, MissionsService, persistenza Prisma/PostGIS, eventi outbox (published/withdrawn), MissionsController HTTP (bozze, manage, publish, withdraw, invalidate admin UC-01.8) e test integrazione API | — |
| **R03** | Nucleo comune | `quest` | Esplorazione, ricerca e anteprima missioni | 🟡 In corso | Viste pubbliche zod separate (MissionPublicView) senza segreti, anteprima pubblica GET /missions/:id (UC-03.4) | Endpoint GET /missions (catalogo paginato, filtri keyword/categoria/disponibilità e vista mappa con zona approssimativa) |
| **R04** | Nucleo comune | `quest` | Accettazione e missioni segrete a tempo (UC-04.1) | 🟢 Completo | Dominio puro, ciclo di vita e scadenza RD-06/A-03, AttemptsService, persistenza Prisma (attempts, attempt_objective_progress, accept_idempotency_keys), eventi outbox (accepted/finished), job periodico scadenze A-06 (AttemptExpirationScheduler), AttemptsController HTTP (accept con Idempotency-Key, GET /attempts/me, GET /attempts/:id, abandon) e test integrazione API | — |
| **R05** | Nucleo comune | `quest` | Progressi, prove fotografiche e verifica | 🟡 In corso | Stati progresso obiettivi nel modello Attempt; AttemptsService completa idempotentemente gli obiettivi SELF_REPORTED con controlli proprietario e scadenza; API autenticata per consultare i progressi e completare un obiettivo; test unit e OpenAPI aggiornato | Allegare prove testuali o fotografiche, validazione (≤ 5 MB + magic bytes), EvidenceStoragePort su bytea, verifica dell'autore con motivazione RD-07, determinazione dell'esito finale e assegnazione XP una sola volta, test HTTP e integrazione |
| **R06** | Nucleo comune | `notifications` | Area personale e notifiche in tempo reale | 🟢 Completo | Inbox persistente e idempotente, API elenco/lettura, SSE con Last-Event-ID, JWKS locale, consumer JetStream quest.*, proiezione user_profiles da identity.user.* | — |
| **R16** | Pacchetto D | `notifications` | Classifiche | 🟡 In corso | Proiezione user_profiles; tabella xp_ledger append-only con compensazione su invalidazione RD-09 (con retry su arrivo fuori ordine); finestre calendario Europe/Rome (week/month/all_time); query SQL a finestra RANK() (parità 1-2-2-4, esclusione account DISABLED RD-12); API pubblica GET /leaderboards (top 50, solo nickname A-07) + GET /leaderboards/me autenticata, OpenAPI e test unit/integrazione | Emissione in quest degli eventi quest.attempt.finished.v1 (esito SUCCEEDED, con R05) e quest.attempt.invalidated.v1 (RD-09) per popolare la classifica con dati reali |
| **R17** | Pacchetto D | `notifications` | Badge e traguardi | ⚪ Da iniziare | — | Tabella badge_awards, motore dichiarativo dei 6 badge RD-11, assegnazione idempotente + notifica, revoca su invalidazione A-17, API catalogo e progresso |
| **R18** | Pacchetto D | `notifications` | Statistiche personali | ⚪ Da iniziare | — | Proiezione user_stats (completate, fallite, tempo medio, top 3 categorie, ultime 12 settimane RD-13), endpoint privato solo proprietario A-18 |
| **R19** | Pacchetto E | `quest` | Percorsi di missioni | ⚪ Da iniziare | — | Tabelle trails/trail_steps/iscrizioni, dominio 2–10 tappe e sblocco sequenziale RD-14, gestione tappe fallite/ritirate A-19/A-20, API HTTP |
| **R20** | Pacchetto E | `quest` | Missioni vicine | ⚪ Da iniziare | Colonne PostGIS geography(Point, 4326) con indici GiST in missions | Query PostGIS ST_DWithin / ST_Distance (raggi 1/5/10/25 km, centro zona approssimativa per segrete RD-15), endpoint di ricerca per vicinanza |
| **R21** | Pacchetto E | `quest` | Arricchimento tramite API esterna (Wikipedia) | ⚪ Da iniziare | — | Tabella enrichments (cache 24 h), EnrichmentPort + client Wikipedia IT REST (timeout 1.500 ms, 1 retry, User-Agent, CC BY-SA, fallback unavailable RNF-12), API HTTP |
| **INFRA-EVENTS** | Infrastruttura | `quest` | Outbox relay e proiezione user_profiles in quest | ⚪ Da iniziare | Tabella outbox in quest, packages/messaging e catalogo eventi v1 in packages/contracts pronti | Scrittura transazionale in outbox + OutboxRelay verso NATS in quest; consumer identity.user.* + gestione eliminazione account RD-12 |
| **INFRA-GATEWAY** | Infrastruttura | `infra` | Gateway Caddy same-origin e Docker Compose completo | 🟡 In corso | infra/compose.yaml con PostgreSQL 17 + PostGIS 3.5, NATS JetStream e script init 3 DB | infra/caddy/Caddyfile (routing same-origin + flush_interval -1 per SSE), Dockerfile dei 3 servizi, seed di quest e avvio completo via docker compose up (RNF-14) |

## 2. Fotografia tecnica del repository

| Microservizio | Porta | Prefisso | Endpoint OpenAPI | Modelli Prisma | Migrazioni |
|---|---:|---|---:|---:|---:|
| `identity` | 3000 | `/api/identity` | 18 | 5 | 4 |
| `quest` | 3001 | `/api/quests` | 14 | 6 | 5 |
| `notifications` | 3002 | `/api/notifications` | 8 | 4 | 3 |

- **Pacchetti workspace (`packages/`):** `@sidequest/contracts`, `@sidequest/messaging`, `@sidequest/tooling`
- **Servizi in `infra/compose.yaml`:** `postgres`, `nats`

## 3. Inventario automatico per microservizio

### `apps/services/identity`

**Modelli Prisma (5):** `User`, `Session`, `RefreshToken`, `EmailToken`, `OutboxEvent`

| Metodo | Path |
|---|---|
| `GET` | `/.well-known/jwks.json` |
| `GET` | `/api/identity/admin/users` |
| `DELETE` | `/api/identity/admin/users/{id}` |
| `POST` | `/api/identity/admin/users/{id}/reactivate` |
| `POST` | `/api/identity/admin/users/{id}/role` |
| `POST` | `/api/identity/admin/users/{id}/suspend` |
| `POST` | `/api/identity/email/verification` |
| `POST` | `/api/identity/email/verify` |
| `GET` | `/api/identity/health` |
| `POST` | `/api/identity/login` |
| `POST` | `/api/identity/logout` |
| `DELETE` | `/api/identity/me` |
| `GET` | `/api/identity/me` |
| `PATCH` | `/api/identity/me` |
| `POST` | `/api/identity/password/forgot` |
| `POST` | `/api/identity/password/reset` |
| `POST` | `/api/identity/refresh` |
| `POST` | `/api/identity/register` |

### `apps/services/quest`

**Modelli Prisma (6):** `OutboxEvent`, `Mission`, `MissionObjective`, `Attempt`, `AttemptObjectiveProgress`, `AcceptIdempotencyKey`

| Metodo | Path |
|---|---|
| `POST` | `/api/quests/attempts/{attemptId}/objectives/{objectiveId}/complete` |
| `GET` | `/api/quests/attempts/{id}` |
| `POST` | `/api/quests/attempts/{id}/abandon` |
| `GET` | `/api/quests/attempts/me` |
| `GET` | `/api/quests/health` |
| `POST` | `/api/quests/missions` |
| `DELETE` | `/api/quests/missions/{id}` |
| `GET` | `/api/quests/missions/{id}` |
| `PATCH` | `/api/quests/missions/{id}` |
| `POST` | `/api/quests/missions/{id}/invalidate` |
| `GET` | `/api/quests/missions/{id}/manage` |
| `POST` | `/api/quests/missions/{id}/publish` |
| `POST` | `/api/quests/missions/{id}/withdraw` |
| `POST` | `/api/quests/missions/{missionId}/accept` |

### `apps/services/notifications`

**Modelli Prisma (4):** `Notification`, `InboxEvent`, `UserProfile`, `XpLedgerEntry`

| Metodo | Path |
|---|---|
| `GET` | `/api/notifications/health` |
| `GET` | `/api/notifications/inbox` |
| `POST` | `/api/notifications/inbox/{id}/read` |
| `POST` | `/api/notifications/inbox/read-all` |
| `GET` | `/api/notifications/inbox/stream` |
| `GET` | `/api/notifications/inbox/unread-count` |
| `GET` | `/api/notifications/leaderboards` |
| `GET` | `/api/notifications/leaderboards/me` |
