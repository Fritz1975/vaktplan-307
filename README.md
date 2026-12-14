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

## To apper, én database

| App | Adresse | Innlogging |
|---|---|---|
| **Peppes 307** (ansatte) | `/` | Ansattnr + passord |
| **Peppes 307 Admin** | `/admin/` | Admin-ID (`ADM-307-001` …) + eget passord (minst 10 tegn) |

Begge bruker samme kode (`docs/app.js`, modus styres av `<html data-app="admin">`) og samme Supabase-database, med sanntidsoppdatering mellom dem. Øktene lagres separat, så samme person kan være innlogget i begge på samme telefon.

**Administratoridentiteter** (`admin_profiles`): egen innloggingskonto per administrator, koblet til personens ansattrad. `is_admin()` er sann bare for en aktiv administratorprofil – en ansattinnlogging gir aldri adminrettigheter, og ingen kan skrive til `admin_profiles` via API-et. Profiler opprettes/deaktiveres/får nytt passord kun via edge-funksjonen `admin-users` av en aktiv hovedadministrator; Admin-ID lages automatisk (`next_admin_nr()`). Deaktivering stenger admininnloggingen uten å røre ansattkontoen. Alle endringer loggføres i `audit_log` med utfører (Admin-ID vises i endringsloggen). Feltet `level` (hoved / vaktplan / lønn) er forberedt for flere administratornivåer; i dag har alle full tilgang, og bare hovedadministrator kan styre administratortilgang.

**Push-varsler** (`push_subscriptions`, `sw.js`, edge-funksjon `send-push`): hvert varsel i appen (vaktbytte, sykdom, ny vakt, tillegg …) sendes også som push til låst skjerm. Krever at appen er lagt på Hjem-skjermen (iOS 16.4+) og at varsler er slått på under Profil. Kl. 09 hver dag får alle som har vakt «Du har vakt i dag» (cron `vaktpaaminnelse`). VAPID-nøklene ligger i tabellen `app_secrets`, som bare service-nøkkelen kan lese.

**Passordbytte ved første innlogging** (`must_change_pw`): når administrator setter eller tilbakestiller et passord, må personen velge sitt eget før de får tilgang til data. Dette håndheves i databasen (`is_staff()` / `is_admin()`), ikke bare i appen.

**Ønsket fri** (`day_off_wishes`): ansatte krysser av dager under Vaktplan → Ønsket fri (bare fremtidige dager). Kun den ansatte og admin ser dem. I admin-vaktplanen står «✱ Ønsker fri: …» under hver dag, og i vaktskjemaet er de merket ✱ og sortert sist.

**Vaktkoder** (`shift_codes`): fast liste (22 koder fra papirlistene). Trykk på en kode i vaktskjemaet, så fylles tid og rolle inn. Listen kan ikke endres fra appen, og databasen avviser ukjente koder (`shift_code_guard`). Nye koder legges inn direkte i databasen.

**Fjern vakter** (`delete_shifts`): slett flere kommende vakter for én ansatt på én gang, med ett samlet varsel i stedet for ett per vakt.

**Tillegg per vakt** (`shift_addons`): det finnes ingen faste kvelds- eller helgetillegg. Administrator legger tillegg (kr per time, fast beløp eller % av timelønn) på enkeltvakter, f.eks. 1. januar og 17. mai – eventuelt på alle vakter samme dag. Kun den ansatte selv og admin ser dem, og de følger med hvis noen overtar vakten.

**Ekstravakter** (`availability`): ansatte melder seg tilgjengelige for dager eller ledige vakter; administrator får varsel og ser dem i Bemanning og når en erstatter velges.

## Ansatte og innlogging

Ansatte kan legges inn uten innlogging (bare navn og stilling), slik at de kan stå på vaktplanen. I Peppes 307 Admin → Ansatte → «Gi innlogging» settes ansattnr og startpassord; vakter og historikk følger med.

Selvregistrering bør slås av i Supabase: Authentication → Sign In / Providers → «Allow new users to sign up». Kontoer lages bare av admin, og selvregistrerte kontoer ser uansett ingen data.

`tests/flows.test.mjs` krever testbrukere (ansattnr 9001 og 1001–1008), som er slettet fra produksjonen. Kjør den bare mot et eget testprosjekt.

## Varsler

Varsler lagres i `notifications` og vises i appen i sanntid (og som systemvarsel når appen er åpen og tillatelse er gitt). Ekte push på låst iPhone krever i tillegg VAPID-nøkler, en service worker og en edge-funksjon som sender til lagrede abonnementer – tabellen er kilden, så dette kan kobles på uten endringer i resten.
