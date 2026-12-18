# SideQuest

## 1. Intestazione identificativa
- **Nome del progetto:** `SideQuest`
- **Insegnamento / Sessione:** `Tecnologie Web — Consegna anticipata A.A. 2026/2027`
- **Identificativo del gruppo:** `2627_008` (ultima cifra 8 → 8 mod 5 = 3 → primo pacchetto assegnato D, secondo E, in ordine ciclico)

## 2. Componenti del gruppo
Per ciascun membro:
- **Ignazio Crocchiolo**  
  Matricola: `[matricola]`  
  Email istituzionale: `[matricola]@studenti.unina.it`

- **Danilo Amalfitano**  
  Matricola: `[matricola]`  
  Email istituzionale: `[matricola]@studenti.unina.it`

- **Federico Dellini**  
  Matricola: `[matricola]`  
  Email istituzionale: `[matricola]@studenti.unina.it`

> **Nota:** i dati di matricola ed email istituzionale sono inseriti come placeholder perché non sono dichiarati nei file di configurazione del repository (lo SRS usa `[matricola]` per tutti i membri); nessun dato è stato inventato.

## 3. Tipologia del progetto
**Progetto integrato** (TECWEB + INGSW), percorso anticipato. Conforme alla traccia ufficiale e al manifesto architetturale (`docs/MANIFESTO.md`, versione 1.2).

## 4. Pacchetti e requisiti assegnati
- **Nucleo comune obbligatorio:** R01–R06
- **Pacchetto D (codice 3):** R16–R18 — Classifiche, badge e traguardi, statistiche personali (implementato nel servizio `notifications` / Engagement module)
- **Pacchetto E (codice 4):** R19–R21 — Percorsi di missioni, missioni vicine, arricchimento tramite API esterna (implementato nel servizio `quest`)
- **Stato di avanzamento:** i requisiti del nucleo comune (R01–R06) sono implementati nel back-end preliminare; i pacchetti D ed E sono implementati nelle relative funzionalità del back-end.

## 5. Stack tecnologico e motivazione sintetica
Tutte le versioni sono tratte dai `package.json` del monorepo.

- **Linguaggio / framework back-end:** Node.js 24 LTS (`>= 24.7.0`, OpenSSL >= 3.5 per il supporto nativo ML-DSA-44), **NestJS 12** (ESM, adapter Express), TypeScript strict.
- **Database:** **PostgreSQL 17 + PostGIS 3.5** (immagine `postgis/postgis:17-3.5-alpine`), un database per servizio con utente e permessi isolati (`identity`, `quest`, `notifications`) — `infra/compose.yaml`.
- **ORM:** **Prisma 7.x** con adapter `pg`, migrazioni versionate per servizio, accesso ai dati solo tramite repository.
- **Validazione input:** **Zod 4.x** con `StandardSchemaValidationPipe` globale (nessun DTO scritto a mano).
- **Autenticazione:** JWT **ML-DSA-44** (FIPS 204, crittografia post-quantum), TTL 10 minuti, claim `sub/roles/amr/jti`, cookie `HttpOnly`/`SameSite=Strict`/`Secure` in produzione, chiave pubblica su `/.well-known/jwks.json` (JWK `AKP`).
- **Messaggistica tra servizi:** **NATS JetStream** (`nats:2.11-alpine`) con transactional outbox nel produttore e inbox idempotente nel consumer.
- **Documentazione API:** OpenAPI 3.1 generata con `@nestjs/swagger` dagli schemi Zod (`standardSchemaConverter`); spec salvata in `packages/contracts`.
- **Containerizzazione / orchestrazione:** **Docker Compose** (`infra/compose.yaml`) con healthcheck e seed per sviluppo locale.
- **Test:** Vitest + Supertest + Testcontainers (Postgres/PostGIS, NATS reali) per l'integrazione API; Playwright per l'E2E.
- **Motivazione:** tecnologie scelte per garantire sicurezza post-quantum (ML-DSA-44), tipizzazione rigorosa (TypeScript + Zod), isolamento tra servizi (DB e utenti distinti) e mantenibilità del monorepo (pnpm workspaces + Turborepo).

## 6. API principali
Ogni servizio espone un proprio prefisso; il gateway non è ancora presente, quindi in sviluppo i servizi sono raggiungibili sulle proprie porte:

| Servizio | Porta | Base URL | Prefisso |
|----------|-------|----------|----------|
| `identity` | 3000 | `http://localhost:3000/api/identity` | `api/identity` |
| `quest` | 3001 | `http://localhost:3001/api/quests` | `api/quests` |
| `notifications` | 3002 | `http://localhost:3002/api/notifications` | `api/notifications` |

**Endpoint principali** (elenco compatto):

| Metodo | Path | Scopo sintetico | Requisito | Autenticazione / ruolo |
|--------|------|-----------------|-----------|------------------------|
| `GET` | `/health` | Healthcheck del servizio | – | Nessuno (public) |
| `POST` | `/api/identity/register` | Registrazione nuovo utente | R01 | Nessuno (public) |
| `POST` | `/api/identity/login` | Login; emette access/refresh cookie | R01 | Nessuno (public) |
| `POST` | `/api/identity/logout` | Uscita e revoca sessione | R01 | Nessuno (public) |
| `GET` | `/api/identity/me` | Profilo dell'utente autenticato | R01 | JWT |
| `POST` | `/api/quests/missions` | Creazione bozza missione (autore) | R02 | JWT |
| `POST` | `/api/quests/missions/:id/publish` | Pubblicazione missione | R02 | JWT (autore) |
| `GET` | `/api/quests/missions/:id` | Anteprima missione pubblicata | R03 | Nessuno |
| `POST` | `/api/quests/missions/:missionId/accept` | Accettazione missione segreta a tempo | R04 | JWT |
| `POST` | `/api/quests/attempts/:attemptId/objectives/:objectiveId/complete` | Completamento obiettivo | R05 | JWT |
| `GET` | `/api/quests/attempts/me` | Tentativi dell'utente autenticato | R05 | JWT |
| `GET` | `/api/notifications/inbox` | Lista notifiche persistenti | R06 | JWT |
| `GET` | `/api/notifications/inbox/stream` | Notifiche in tempo reale (SSE) | R06 | JWT |
| `GET` | `/api/notifications/leaderboards` | Classifica punti / missioni | R16 | Nessuno |
| `GET` | `/api/notifications/leaderboards/me` | Propria posizione in classifica | R16 | JWT |

**Documentazione interattiva:** in sviluppo ogni servizio espone Swagger UI su `/docs` (es. `http://localhost:3000/api/identity/docs`, `http://localhost:3001/api/quests/docs`, `http://localhost:3002/api/notifications/docs`), prodotta da `@nestjs/swagger` e generabile con `pnpm openapi:generate`.

**Note di sicurezza (manifesto §0.4 / RNF-03):**
- Gli obiettivi di una missione segreta non lasciano mai il server prima dell'accettazione (né nelle risposte, né negli eventi, né nei log).
- La scadenza del timer delle missioni segrete è calcolata e gestita in modo autorevole lato server (ora del server, `T + durata`).
- Le notifiche arrivano senza refresh manuale tramite **SSE** (`GET /inbox/stream`) con inbox persistente e recupero del gap dopo riconnessione (`Last-Event-ID`).

## 7. Predisposizione per la consegna finale
**Modifiche rispetto alla consegna anticipata:**
- Dichiarazione esplicita della tipologia del progetto (integrato TECWEB + INGSW).
- Chiarimento dello stato di avanzamento per nucleo comune (R01–R06) e pacchetti assegnati (D: R16–R18; E: R19–R21).
- Base URL reali e tabella compatta degli endpoint principali con metodo, path, scopo, requisito coperto e autenticazione/ruolo.
- Percorso della documentazione interattiva (`/docs`) e endpoint di healthcheck (`/health`) indicati per ogni servizio.
- Motivazione tecnica per lo stack scelto (NestJS 12 + Prisma 7.x + ML-DSA-44 + PostGIS + NATS JetStream).
- Sezione dedicata all'installazione, configurazione e avvio per il docente (sezione 8).

## 8. Installazione, configurazione e avvio (per il docente)

### Prerequisiti
- **Node.js** `>= 24.7.0` (OpenSSL `>= 3.5` per il supporto nativo ML-DSA-44)
- **pnpm** `>= 10.12.4` (abilitare con `corepack enable`)
- **Docker** e Docker Compose (PostgreSQL + PostGIS e NATS in sviluppo)

Tutte le versioni sono definitive in `package.json` (root: `pnpm@10.12.4`, `turbo@^2.5.4`, `node >= 24.7.0`).

### 1. Installare le dipendenze del monorepo
Dalla radice del repository:
```bash
pnpm install --frozen-lockfile
```
Questo genera anche i client Prisma (tramite `postinstall`).

### 2. Avviare le infrastrutture
Dalla radice del repository:
```bash
docker compose -f infra/compose.yaml up -d
```
Questo avvia:
- **PostgreSQL + PostGIS** su `localhost:5433` (utenti/database isolati per servizio)
- **NATS JetStream** su `localhost:4222` (monitoraggio su `localhost:8222`)

Verifica che entrambi i container siano `healthy`:
```bash
docker compose -f infra/compose.yaml ps
```

### 3. Configurare e avviare ogni servizio
Ogni servizio ha il proprio file `.env.example`. Copialo in `.env` e avvia i servizi in ordine:
```bash
# 3a. identity (deve essere avviato per primo: emette i token e li verifica localmente)
cd apps/services/identity
cp .env.example .env
pnpm keys:generate          # genera la coppia di chiavi ML-DSA-44 in keys/
pnpm exec prisma migrate deploy
pnpm exec prisma db seed    # account dimostrativi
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

### Porte e URL in sviluppo
| Servizio | Porta | API | Swagger |
|----------|-------|-----|---------|
| identity | 3000 | `http://localhost:3000/api/identity` | `http://localhost:3000/api/identity/docs` |
| quest | 3001 | `http://localhost:3001/api/quests` | `http://localhost:3001/api/quests/docs` |
| notifications | 3002 | `http://localhost:3002/api/notifications` | `http://localhost:3002/api/notifications/docs` |

### Qualità e test
Eseguibili da ciascuna cartella di servizio o dalla radice:
```bash
pnpm typecheck   # tsc --noEmit (tutti i servizi)
pnpm lint        # oxlint type-aware
pnpm test        # unit test (senza database)
pnpm test:integration  # API e store su PostgreSQL reale (Testcontainers, richiede Docker)
pnpm openapi:generate  # rigenera openapi.json
```
Dalla radice: `pnpm turbo run build`, `pnpm turbo run typecheck`, `pnpm turbo run lint`, `pnpm turbo run test`.

### Account dimostrativi (seed di `identity`)
Tutti i seguenti account usano la password `Password123!`, solo per demo locale:

| Username | Email | Ruolo |
|----------|-------|-------|
| `admin` | `admin@sidequest.local` | `ADMIN` |
| `moderator` | `moderator@sidequest.local` | `MODERATOR` |
| `author` | `author@sidequest.local` | `USER` |
| `explorer` | `explorer@sidequest.local` | `USER` |

### Comandi principali per il docente
```bash
# da radice
docker compose -f infra/compose.yaml up -d      # avvia DB e NATS
pnpm install --frozen-lockfile                  # installa dipendenze
# poi, per ogni servizio: cp .env.example .env e pnpm start:dev
```

---

*Nota: tutti i numeri e le versioni (Node.js, pnpm, NestJS, Prisma, PostgreSQL, PostGIS, NATS, porte di ascolto) sono stati ricavati dai file di configurazione del repository (`package.json`, `infra/compose.yaml`, `.env.example`, script di setup e README dei singoli servizi). I placeholder `[matricola]` sono marcati esplicitamente e non rappresentano dati inventati.*