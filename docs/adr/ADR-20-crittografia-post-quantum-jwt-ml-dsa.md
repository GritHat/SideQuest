# ADR-20 · Firma post-quantum degli access token JWT con ML-DSA-44

> **Stato:** proposto · **Data:** 06/12/2026 · **Modifica:** ADR-10 (Sicurezza e identità) e manifesto §5

## Contesto

Il manifesto 1.0 (§5, ADR-10) prevedeva access token JWT firmati con **RS256** (RSA-2048) da `identity` e verifiCATi localmente dagli altri servizi tramite `/.well-known/jwks.json`.

A fronte delle raccomandazioni di sicurezza verso la transizione alla crittografia post-quantum (standard NIST FIPS 204), vogliamo sostituire la firma asimmetrica RSA con uno schema post-quantum mantenendo invariati:

- il modello asimmetrico (**chiave privata solo su `identity`**, verifica locale tramite chiave pubblica pubbliCATa su `/.well-known/jwks.json` con rotazione per `kid`);
- il trasporto dell'access token nel singolo cookie `HttpOnly`, `SameSite=Strict` (`sq_access`, limite RFC 6265 di **4.096 byte**);
- il supporto nativo del runtime senza dipendenze crittografiche esterne (Node.js 24 LTS con OpenSSL 3.5+ espone nativamente ML-DSA in `node:crypto`, inclusa l'esportazione JWK `kty: "AKP"`).

## Alternative

| Opzione | Esito |
|---|---|
| A. Mantenere `RS256` (RSA-2048) | Scartata: vulnerabile a futuri attaccanti quantistici (algoritmo di Shor) |
| B. `ML-DSA-65` (FIPS 204, NIST Level 3) | Scartata per ora: la firma è di 3.309 byte (4.412 caratteri base64url), quindi il JWT supera il limite di 4.096 byte del cookie `sq_access` e richiederebbe cookie chunking o spostamento del token in memoria (`Authorization: Bearer`) |
| C. **`ML-DSA-44` (FIPS 204, NIST Level 2)** con patch `pnpm` su `@nestjs/authentication` | **Scelta**: firma di 2.420 byte (3.227 caratteri base64url); l'intero cookie `sq_access` resta sotto i 4.096 byte, mantenendo intatto il modello cookie dell'ADR-10 |
| D. `ML-DSA-44` con signer/verifier custom al posto di `@nestjs/authentication` | Scartata per ora: obbligherebbe a duplicare o riscrivere il wiring con `TokenService` (rotazione delle famiglie di refresh token) e `JwtBearerProvider` |

## Decisione

1. **Algoritmo:** gli access token JWT sono firmati con **`ML-DSA-44`** (FIPS 204) tramite le API native `node:crypto` (Node.js `>= 24.7.0` / OpenSSL `>= 3.5`).
2. **Formato JWKS:** `GET /.well-known/jwks.json` pubblica la chiave pubblica in formato JWK **AKP** (*Algorithm Key Pair*, `kty: "AKP"`, `alg: "ML-DSA-44"`, `use: "sig"`, `kid`, `pub`), derivata a runtime dalla chiave privata PKCS#8 PEM senza esporre `priv`.
3. **Supporto in `@nestjs/authentication`:** poiché `@nestjs/authentication@0.1.8` non include ancora ML-DSA tra gli algoritmi consentiti in `jws.util.js` / `jwks.client.js`, il supporto a `ML-DSA-44`, `ML-DSA-65` e `ML-DSA-87` è introdotto tramite patch versionata nel repository (`patches/@nestjs__authentication@0.1.8.patch` via `pnpm patch`). La patch abilita sia la firma (`JwtSigner`) sia la verifica locale tramite JWKS (`JwksClient` + `JwtVerifier`) per tutti i servizi del monorepo.
4. **Elementi invariati:** password hashing (`Argon2id`) e refresh token opachi (random 256-bit + hash SHA-256 in Postgres) restano invariati perché già resistenti al quantum (sicurezza effettiva >= 128 bit).
5. **Trasporto TLS (*Harvest Now, Decrypt Later*):** la firma JWT con TTL di 10 minuti mitiga la falsificazione futura; la riservatezza in transito contro attacchi HNDL resta demandata al gateway/reverse proxy con TLS 1.3 e scambio chiavi ibrido **ML-KEM (`X25519MLKEM768`)**.

## Conseguenze

- **Dimensione del cookie `sq_access`:** passa da ~600 byte (RS256) a ~3.660 byte (ML-DSA-44, con `Secure` e ruoli estesi), lasciando un margine residuo di circa **430 byte** prima del limite di 4.096 byte di RFC 6265. I payload degli access token devono restare minimali (`sub`, `roles`, `amr`, `jti`, `iss`, `aud`, `iat`, `exp`, senza dati personali), come già previsto dall'ADR-10, e **ogni nuovo claim** introdotto nell'access token va verifiCATo rispetto a questo margine.
- **Requisito di runtime:** tutti gli ambienti (sviluppo, CI, container di produzione) devono usare Node.js `>= 24.7.0` con OpenSSL `>= 3.5` (supporto nativo ML-DSA in `node:crypto`).
- **Manutenzione della patch:** agli aggiornamenti di `@nestjs/authentication` va verifiCATo se upstream ha aggiunto ML-DSA; in caso contrario la patch in `patches/` va riallineata alla nuova versione.
- **Rigenerazione chiavi locali:** gli sviluppatori con chiavi RSA esistenti in `apps/services/identity/keys/` devono rigenerarle con `pnpm --filter @sidequest/identity keys:generate`.

## Prova verificabile

- Patch appliCATa e tracciata: `patches/@nestjs__authentication@0.1.8.patch` registrata in `pnpm-workspace.yaml` (`patchedDependencies`).
- Script chiavi: `apps/services/identity/scripts/generate-keys.mjs` genera una coppia `ml-dsa-44` (PKCS#8 / SPKI PEM).
- Test di integrazione in `apps/services/identity/test/auth.int-spec.ts`:
  - verifica header `{ alg: 'ML-DSA-44', kid: 'test-key' }` e dimensione del cookie `sq_access` `< 4096` byte anche nel caso peggiore (ruolo `moderator` e attributo `Secure`);
  - verifica `GET /.well-known/jwks.json` con `{ kty: 'AKP', alg: 'ML-DSA-44', use: 'sig', pub }` e assenza di `priv`;
  - verifica end-to-end del token tramite `JwksClient` + `JwtVerifier` di `@nestjs/authentication` e rifiuto di token manomessi.
