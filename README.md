# Vaktplan 307

Internapp for vaktplan, bemanning, timeliste og lønn – Peppes Pizza Lillestrøm, avdeling 307.

- `docs/` – appen (ren HTML/CSS/JS, ingen byggesteg). Publiseres med GitHub Pages fra `docs/`.
- `docs/calc.js` – beregning av arbeidstid og lønn (delt med testene).
- `supabase/functions/admin-users` – oppretting av ansatte, passord og deaktivering (kjører med servernøkkel).
- `tests/` – `calc.test.mjs` (lønnsberegning) og `flows.test.mjs` (alle sentrale flyter mot databasen).

## Backend (Supabase-prosjekt «Peppes 307 Vaktplan», eu-north-1)

| Tabell | Innhold | Hvem kan lese |
|---|---|---|
| employees | navn, ansattnr, stilling, admin, aktiv | alle aktive ansatte |
| wages | timelønn | kun personen selv + admin |
| pay_rules | tillegg (kveld, helg, overtid, personlige) | alle; personlige tillegg kun personen + admin |
| shifts | vaktplan (opprinnelige vakter beholdes ved fravær/bytte) | publiserte: alle; upubliserte: admin |
| absences | fraværstype og melding | kun personen selv + admin |
| swap_requests | vaktbytter | involverte + admin |
| time_entries | faktisk arbeidstid, med kopi av planlagt tid | kun personen selv + admin |
| notifications | varsler | kun mottaker |
| audit_log | historikk over alle endringer | kun admin |

Ansatte kan ikke godkjenne egne timer, endre godkjente timer, føre timer på andres vakter eller endre egen lønn/tilgang – håndhevet med RLS og triggere i databasen.

## Ansatte og innlogging

Ansatte kan legges inn uten innlogging (bare navn og stilling), slik at de kan stå på vaktplanen. Under Admin → Ansatte → «Gi innlogging» settes ansattnr og startpassord; vakter og historikk følger med.

Selvregistrering bør slås av i Supabase: Authentication → Sign In / Providers → «Allow new users to sign up». Kontoer lages bare av admin, og selvregistrerte kontoer ser uansett ingen data.

`tests/flows.test.mjs` krever testbrukere (ansattnr 9001 og 1001–1008), som er slettet fra produksjonen. Kjør den bare mot et eget testprosjekt.

## Varsler

Varsler lagres i `notifications` og vises i appen i sanntid (og som systemvarsel når appen er åpen og tillatelse er gitt). Ekte push på låst iPhone krever i tillegg VAPID-nøkler, en service worker og en edge-funksjon som sender til lagrede abonnementer – tabellen er kilden, så dette kan kobles på uten endringer i resten.
