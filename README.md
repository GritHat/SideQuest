# SideQuest

Back-end del progetto SideQuest (consegna anticipata A.A. 2026/2027). Questo file è la guida completa per il docente: identificativo del gruppo, architettura, tecnologie, requisiti realizzati, installazione, configurazione, avvio, database, credenziali di test, documentazione API e test automatici. La scheda sintetica di 1 pagina è in `scheda_progetto.pdf` (sorgente modificabile in `scheda_progetto.md`).

## Identificativo del gruppo, composizione e tipologia

- **Identificativo del gruppo:** `2627_008` (ultima cifra 8 → 8 mod 5 = 3 → primo pacchetto assegnato D, secondo E, in ordine ciclico).
- **Composizione del team:**

| Membro | Matricola | Email istituzionale |
|--------|-----------|---------------------|
| Ignazio Crocchiolo | `[matricola]` | `[matricola]@studenti.unina.it` |
| Danilo Amalfitano | `[matricola]` | `[matricola]@studenti.unina.it` |
| Federico Dellini | `[matricola]` | `[matricola]@studenti.unina.it` |

- **Tipologia dichiarata:** **progetto integrato** (TECWEB + INGSW), percorso anticipato. Conforme alla traccia ufficiale e al manifesto architetturale (`docs/MANIFESTO.md`).

## Panoramica e architettura sintetica del back-end

Monorepo con tre servizi back-end NestJS, ognuno con il proprio database PostgreSQL isolato e messaggistica asincrona:

```
┌─────────────┐   ┌─────────────┐   ┌─────────────────┐
│  identity   │   │    quest    │   │  notifications  │
│  :3000      │   │  :3001      │   │  :3002          │
│ auth, utenti│   │ missioni,   │   │ inbox, SSE,     │
│ JWT ML-DSA  │   │ tentativi   │   │ classifiche     │
└─────┬───────┘   └─────┬───────┘   └────────┬────────┘
      │                 │                    │
      │  PostgreSQL 17 + PostGIS 3.5 (5433)  │
      │  un DB per servizio (identity/quest/notifications)
      │                 │                    │
      └──────── NATS JetStream (4222) ───────┘
                outbox + inbox idempotente
```

- **Servizi:** `identity` (account, credenziali, sessioni, token), `quest` (missioni, obiettivi, tentativi, prove, discovery), `notifications` (inbox persistente, SSE, modulo Engagement: XP, classifiche, badge, statistiche).
- **Infrastruttura via Docker Compose** (`infra/compose.yaml`): PostgreSQL + PostGIS su `localhost:5433`, NATS JetStream su `localhost:4222` (monitoraggio `localhost:8222`). In sviluppo i servizi girano fuori dai container, sulle proprie porte.
- **Messaggistica:** NATS JetStream con transactional outbox nel produttore e inbox idempotente nel consumer (redelivery = no-op).

## Tecnologie scelte (e motivazione)

- **Runtime / linguaggio:** Node.js 24 LTS (`>= 24.7.0`, OpenSSL `>= 3.5` per il supporto nativo ML-DSA-44), TypeScript strict, ESM.
- **Framework back-end:** NestJS 12 (adapter Express). Scelto per DI, moduli e decorator che tipizzano API e validazione.
- **ORM:** Prisma 7.x con adapter `pg`, migrazioni versionate per servizio, accesso ai dati solo tramite repository.
- **Database / estensioni:** PostgreSQL 17 + PostGIS 3.5 (immagine `postgis/postgis:17-3.5-alpine`), un database e un utente per servizio. PostGIS per la posizione e la zona approssimativa delle missioni (R02/R03).
- **Validazione:** Zod 4.x con `StandardSchemaValidationPipe` globale (nessun DTO scritto a mano).
- **Autenticazione:** JWT **ML-DSA-44** (FIPS 204, crittografia post-quantum), TTL 10 minuti, cookie `HttpOnly`/`SameSite=Strict`/`Secure` in produzione, chiave pubblica su `/.well-known/jwks.json`. Scelta non vista a lezione: motivata dalla traccia INGSW (sicurezza post-quantum).
- **Messaggistica:** NATS JetStream (`nats:2.11-alpine`) con outbox/inbox idempotente.
- **Documentazione API:** OpenAPI 3.1 generata con `@nestjs/swagger` dagli schemi Zod.
- **Container:** Docker Compose per PostgreSQL/PostGIS e NATS.
- **Test:** Vitest + Supertest + Testcontainers (Postgres/PostGIS e NATS reali) per l'integrazione.
- **Monorepo:** pnpm workspaces + Turborepo.

## Funzionalità / requisiti già realizzati in questa consegna

- **Nucleo comune obbligatorio:** R01 (registrazione/login/profilo), R02 (creazione/pubblicazione missioni), R03 (anteprima e catalogo), R04 (accettazione missione segreta), R06 (inbox notifiche + SSE) sono completi. R05 è **parziale**: ci sono il completamento degli obiettivi e la verifica delle prove, ma non il caricamento delle prove.
- **Pacchetto D:** R16 (classifiche) è completo; R17 (badge e traguardi) e R18 (statistiche personali) non sono ancora iniziati.
- **Pacchetto E:** R19 (percorsi), R20 (missioni vicine) e R21 (arricchimento API esterna) non sono ancora iniziati.
- **Stato:** back-end preliminare con nucleo comune e R16 funzionanti; i requisiti restanti sono pianificati per la consegna finale. I flussi sono dimostrabili in locale senza servizi esterni (RNF-13).

## Prerequisiti (software e versioni minime)

- **Node.js** `>= 24.7.0` (OpenSSL `>= 3.5` per ML-DSA-44)
- **pnpm** `>= 10.12.4` (abilitare con `corepack enable`)
- **Docker** e Docker Compose (PostgreSQL + PostGIS e NATS in sviluppo)

Versioni definitive in `package.json` (root: `pnpm@10.12.4`, `turbo@^2.5.4`, `node >= 24.7.0`).

## Installazione, configurazione e avvio manuale

Dalla radice del repository:

```bash
# 1. Dipendenze del monorepo (genera anche i client Prisma via postinstall)
pnpm install --frozen-lockfile

# 2. Infrastruttura (PostgreSQL+PostGIS su 5433, NATS su 4222)
docker compose -f infra/compose.yaml up -d
docker compose -f infra/compose.yaml ps   # entrambi i container devono essere healthy
```

Poi avviare ogni servizio (in ordine; `identity` per primo perché emette e verifica i token):

```bash
# 3a. identity
cd apps/services/identity
cp .env.example .env
pnpm keys:generate                    # coppia di chiavi ML-DSA-44 in keys/ (git-ignored)
pnpm exec prisma migrate deploy       # crea lo schema
pnpm exec prisma db seed              # account dimostrativi (safe to run again)
pnpm start:dev

# 3b. quest
cd ../quest
cp .env.example .env
pnpm exec prisma migrate deploy
pnpm start:dev

# 3c. notifications
cd ../notifications
cp .env.example .env
pnpm exec prisma migrate deploy
pnpm start:dev
```

**Porte e URL in sviluppo:**

| Servizio | Porta | API | Swagger |
|----------|-------|-----|---------|
| identity | 3000 | `http://localhost:3000/api/identity` | `http://localhost:3000/api/identity/docs` |
| quest | 3001 | `http://localhost:3001/api/quests` | `http://localhost:3001/api/quests/docs` |
| notifications | 3002 | `http://localhost:3002/api/notifications` | `http://localhost:3002/api/notifications/docs` |

> Non è presente un `installer.sh`: l'installazione è completamente manuale con i comandi sopra.

## Provider AI / API esterne

Nessun provider AI o API esterna è usato nel codice di questa consegna: non ci sono variabili d'ambiente per chiavi o modelli, né fallback o gestione di `429`/timeout. Tutti i flussi principali sono dimostrabili in locale senza servizi esterni (RNF-13): le email di verifica/reset sono scritte nel log (`SMTP_URL` vuoto) e la posizione è scelta su mappa.

## Configurazione database (schema, migrazioni, seed)

- **Schema e migrazioni:** ogni servizio ha le proprie migrazioni Prisma in `prisma/migrations`, applicate con `pnpm exec prisma migrate deploy` (vedi sopra).
- **Seed (dati dimostrativi):** `pnpm exec prisma db seed` nel servizio `identity` (configurato in `prisma.config.ts` come `tsx prisma/seed.ts`). Crea gli account demo; è idempotente (safe to run again).

## Credenziali di test (account dimostrativi fittizi)

Tutti gli account del seed usano la password `Password123!` (solo per demo locale):

| Username | Email | Ruolo |
|----------|-------|-------|
| `admin` | `admin@sidequest.local` | `ADMIN` |
| `moderator` | `moderator@sidequest.local` | `MODERATOR` |
| `author` | `author@sidequest.local` | `USER` |
| `explorer` | `explorer@sidequest.local` | `USER` |

## Documentazione delle API

- **Swagger UI (sviluppo):** per ogni servizio su `<prefisso>/docs` (vedi tabella porte/URL sopra). È attivo solo con `NODE_ENV=development` (il `.env.example` lo imposta già); con altri valori `/docs` risponde 404.
- **Spec OpenAPI:** ogni servizio genera il proprio `openapi.json` nella sua cartella con `pnpm openapi:generate` (es. `apps/services/identity/openapi.json`). In `packages/contracts` ci sono solo gli eventi di messaggistica.
- **Endpoint principali** (elenco sintetico; i path completi includono il prefisso del servizio):

| Metodo | Path | Scopo | Requisito | Auth / ruolo |
|--------|------|-------|-----------|--------------|
| `GET` | `/api/<servizio>/health` | Healthcheck | – | Nessuno |
| `POST` | `/api/identity/register` | Registrazione | R01 | Nessuno |
| `POST` | `/api/identity/login` | Login (cookie) | R01 | Nessuno |
| `POST` | `/api/identity/logout` | Logout | R01 | Nessuno |
| `GET` | `/api/identity/me` | Profilo autenticato | R01 | JWT |
| `POST` | `/api/quests/missions` | Creazione bozza missione | R02 | JWT |
| `POST` | `/api/quests/missions/:id/publish` | Pubblicazione | R02 | JWT (autore) |
| `GET` | `/api/quests/missions` | Catalogo con filtri | R03 | Nessuno |
| `GET` | `/api/quests/missions/:id` | Anteprima pubblicata | R03 | Nessuno |
| `POST` | `/api/quests/missions/:missionId/accept` | Accettazione missione segreta | R04 | JWT |
| `GET` | `/api/quests/attempts/me` | Tentativi utente | R04 | JWT |
| `POST` | `/api/quests/attempts/:attemptId/objectives/:objectiveId/complete` | Completamento obiettivo | R05 | JWT |
| `POST` | `/api/quests/attempts/:attemptId/evidence/:evidenceId/review` | Verifica prova | R05 | JWT |
| `GET` | `/api/notifications/inbox` | Inbox persistente | R06 | JWT |
| `GET` | `/api/notifications/inbox/stream` | Notifiche SSE | R06 | JWT |
| `GET` | `/api/notifications/leaderboards` | Classifica | R16 | Nessuno |
| `GET` | `/api/notifications/leaderboards/me` | Posizione propria | R16 | JWT |

## Test automatici

Dalla cartella di ogni servizio:

```bash
pnpm typecheck          # tsc --noEmit
pnpm lint               # oxlint type-aware
pnpm test               # unit test (senza database)
pnpm test:integration   # API e store su PostgreSQL reale (Testcontainers, richiede Docker) oppure TEST_DATABASE_URL
```

`pnpm test:integration` va lanciato dentro la cartella di ogni servizio (non esiste dalla radice) e richiede Docker (Testcontainers) oppure `TEST_DATABASE_URL`. Dalla radice: `pnpm turbo run build`, `pnpm turbo run typecheck`, `pnpm turbo run lint`, `pnpm turbo run test`.

### Analisi statica e quality gate (SonarQube)

Dalla radice, con Docker attivo: `scripts/sonar.sh`. Lo script avvia SonarQube Community in Docker (`infra/sonarqube/compose.yaml`, `http://localhost:9000`) e lancia test unitari e di integrazione con copertura. Poi analizza il codice con `sonar-scanner` (anch'esso in Docker) e termina con errore se il quality gate "SideQuest" fallisce. Il gate valuta tutto il codice, non solo quello nuovo:

| Condizione | Soglia |
|---|---|
| Rating sicurezza, affidabilità, manutenibilità | A |
| Copertura (unit + integrazione) | ≥ 60% |
| Righe duplicate | ≤ 3% |

La stessa analisi gira in CI (job `sonarqube`). Con `SONAR_INTEGRATION=0` lo script salta i test di integrazione: è più veloce, ma la copertura risulta più bassa. Per spegnere il server: `docker compose -f infra/sonarqube/compose.yaml down -v`.

## Zero segreti reali

Tutti gli esempi, i comandi e i `.env.example` contengono solo placeholder: nessuna credenziale o API key reale. La password dei seed (`Password123!`) è fittizia e dichiarata come tale; le chiavi ML-DSA-44 sono generate localmente da `pnpm keys:generate` e restano git-ignored.
