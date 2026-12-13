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

## Før appen tas i bruk på ekte

1. Logg inn som testadmin (9001), opprett deg selv som administrator med ditt ansattnr under Admin → Ansatte, logg inn som deg selv.
2. Slett testdataene i Supabase SQL Editor:

```sql
delete from public.time_entries; delete from public.swap_requests; delete from public.absences;
delete from public.shifts; delete from public.notifications; delete from public.audit_log;
delete from auth.users where email in (select 'ansatt' || n || '@peppes307.invalid' from unnest(array['9001','1001','1002','1003','1004','1005','1006','1007','1008']) n);
```

3. I Supabase: Authentication → Sign In / Providers → slå av «Allow new users to sign up» (kontoer lages kun av admin; selvregistrerte kontoer ser uansett ingen data).

## Varsler

Varsler lagres i `notifications` og vises i appen i sanntid (og som systemvarsel når appen er åpen og tillatelse er gitt). Ekte push på låst iPhone krever i tillegg VAPID-nøkler, en service worker og en edge-funksjon som sender til lagrede abonnementer – tabellen er kilden, så dette kan kobles på uten endringer i resten.
