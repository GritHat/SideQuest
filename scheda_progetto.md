---
geometry: margin=1.4cm
fontsize: 9pt
---

# SideQuest — Scheda sintetica del progetto

**Versione iniziale — consegna anticipata** (A.A. 2026/2027). Predisposta alla futura sezione che motiverà eventuali modifiche al back-end nella consegna finale.

**Gruppo:** `2627_008` · **Tipologia:** progetto integrato (TECWEB + INGSW), percorso anticipato.

**Componenti:** Ignazio Crocchiolo, Danilo Amalfitano, Federico Dellini (matricole/email istituzionali facoltative, placeholder `[matricola]`).

**Pacchetti assegnati:** nucleo comune `R01–R06`; pacchetto **D** (R16–R18: classifiche, badge, statistiche); pacchetto **E** (R19–R21: percorsi, missioni vicine, arricchimento API esterna). **Stato:** R01–R04 e R06 completi, R05 parziale (obiettivi e verifica prove, manca il caricamento prove), R16 completo; R17–R21 non ancora iniziati. Flussi dimostrabili in locale senza servizi esterni.

**Tecnologie:** Node.js 24 LTS / TypeScript strict; NestJS 12 (ESM); ORM Prisma 7.x (adapter pg); PostgreSQL 17 + PostGIS 3.5 (un DB per servizio; PostGIS per posizione e zona approssimativa delle missioni, R02/R03); Docker Compose (infra); NATS JetStream (outbox/inbox); JWT post-quantum ML-DSA-44 (FIPS 204); validazione Zod 4; OpenAPI 3.1 da schemi Zod; test Vitest + Testcontainers.

**API principali** (prefisso per servizio; doc completa su Swagger `<prefisso>/docs`, attivo solo con `NODE_ENV=development`; spec `openapi.json` in ogni cartella di servizio):

| Metodo | Path | Scopo | Req | Auth |
|---|---|---|---|---|
| POST | /api/identity/register · /login · /logout | account e sessione | R01 | pubblico |
| GET | /api/identity/me | profilo | R01 | JWT |
| POST | /api/quests/missions · /:id/publish | crea / pubblica missione | R02 | JWT |
| GET | /api/quests/missions | catalogo con filtri | R03 | pubblico |
| GET | /api/quests/missions/:id | anteprima pubblicata | R03 | pubblico |
| POST | /api/quests/missions/:missionId/accept | accetta missione segreta | R04 | JWT |
| GET | /api/quests/attempts/me | tentativi utente | R04 | JWT |
| POST | /api/quests/attempts/:attemptId/objectives/:objectiveId/complete | completa obiettivo | R05 | JWT |
| POST | /api/quests/attempts/:attemptId/evidence/:evidenceId/review | verifica prova | R05 | JWT |
| GET | /api/notifications/inbox · /inbox/stream | inbox / SSE | R06 | JWT |
| GET | /api/notifications/leaderboards · /me | classifica | R16 | pubblico / JWT |

**Sicurezza e real-time:** gli obiettivi di una missione segreta non lasciano mai il server prima dell'accettazione (né risposte, né eventi, né log); il timer è calcolato lato server (ora del server, `T + durata`); le notifiche arrivano senza refresh manuale via SSE con inbox persistente e recupero del gap (`Last-Event-ID`).

**Zero segreti reali:** solo placeholder in esempi, comandi e `.env.example`; nessuna credenziale o API key effettiva.