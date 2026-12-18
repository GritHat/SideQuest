<!-- Titolo nel formato Conventional Commits, es. "feat(quest): add mission draft endpoint". Base: development. Si integra con merge commit (ADR-19): anche ogni commit del branch segue Conventional Commits, e il branch resta attivo dopo il merge. PR a catena: si può aprire con base un altro branch di lavoro per avere un diff piccolo, ma non si mergia lì (salterebbe review e CI, e il controllo "lands-only-in-development" resta rosso): dopo il merge della PR da cui dipende, si cambia la base in development e si mergia solo allora. -->

## Cosa e perché

<!-- Il problema risolto e la scelta fatta. Se hai scartato un'alternativa tecnica, dilla in una riga. -->

**Requisito:** R__ · **Issue:** Closes #__

## Come provarlo

<!-- Passi, richieste HTTP o schermate (UI: screenshot desktop e mobile). -->

## Checklist (Definition of Done)

- [ ] Rispetta `docs/MANIFESTO.md`; se lo cambia, c'è l'ADR e l'approvazione di tutti
- [ ] Test unit/integrazione/E2E pertinenti aggiunti e verdi (anche i casi 401/403/400)
- [ ] Nessun segreto, nessun obiettivo segreto o dato personale esposto in risposte, log o eventi
- [ ] Contratti aggiornati nella stessa PR: `openapi.json`, migrazioni Prisma, client generato
- [ ] README e documentazione (UML/SRS) aggiornati se cambia il comportamento
- [ ] PR piccola (≈ 400 righe escluse quelle generate) e un collega sa spiegare la modifica
