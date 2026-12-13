// Integrasjonstest mot Supabase. Kjør: cd tests && ADMIN_PW=... TEST_PW=... TZ=Europe/Oslo node flows.test.mjs
// Bruker kun fiktive testansatte. Legger inn vaktplan for desember 2026 (blir liggende som demodata).
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { URL, KEY } from './env.mjs';
import { computePay, itemFromEntry, workedMin } from '../docs/calc.js';

const login = async (nr, pw) => {
  const c = createClient(URL, KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: `ansatt${nr}@peppes307.invalid`, password: pw });
  if (error) throw error; c.uid = data.user.id; return c;
};
const ok = async p => { const { data, error } = await p; if (error) throw error; return data; };
const step = m => console.log('✓', m);

const A = await login('9001', process.env.ADMIN_PW);
const [K, O, N] = await Promise.all(['1001', '1002', '1006'].map(n => login(n, process.env.TEST_PW)));
const emps = await ok(A.from('employees').select('*'));
const id = nr => emps.find(e => e.ansattnr === nr).id;

// ---- 1. Komplett månedlig vaktplan ----
await ok(A.from('shifts').delete().gte('date', '2026-12-01').lte('date', '2026-12-31'));
const rows = [];
for (let d = 1; d <= 31; d++) {
  const date = `2026-12-${String(d).padStart(2, '0')}`, wd = new Date(2026, 11, d).getDay(), weekend = wd === 0 || wd === 5 || wd === 6;
  const add = (nr, role, s, e, brk = 30) => rows.push({ employee_id: id(nr), date, role, start_time: s, end_time: e, break_min: brk });
  add('1001', 'sjafor', '16:00', '22:00'); add('1002', 'sjafor', '17:00', '23:00');
  if (weekend) { add('1003', 'sjafor', '12:00', '20:00'); add('1005', 'kokk', '14:00', '23:00'); add('1008', 'servitor', '12:00', '20:00'); }
  else add('1004', 'kokk', '15:00', '22:00');
  add('1006', 'servitor', '16:00', '22:00'); add('1007', 'servitor', '17:00', '23:00');
}
await ok(A.from('shifts').insert(rows));
assert.equal((await ok(K.from('shifts').select('id').gte('date', '2026-12-01').lte('date', '2026-12-31'))).length, 0, 'upublisert plan skal være skjult');
const published = await ok(A.rpc('publish_month', { p_year: 2026, p_month: 12 }));
assert.equal(published, rows.length);
const kShifts = await ok(K.from('shifts').select('*').gte('date', '2026-12-01').lte('date', '2026-12-31'));
assert.equal(kShifts.length, rows.length, 'ansatte ser hele publiserte planen');
assert.ok((await ok(K.from('notifications').select('*').eq('title', 'Ny vaktplan publisert'))).length >= 1);
step(`1. Admin la inn og publiserte ${rows.length} vakter for desember; ansatte fikk varsel`);

// ---- 2. Lønn er privat ----
assert.deepEqual((await ok(K.from('wages').select('*'))).map(w => w.employee_id), [K.uid]);
assert.equal((await ok(K.from('wages').select('*').eq('employee_id', O.uid))).length, 0);
const upd = await K.from('wages').update({ hourly_rate: 999 }).eq('employee_id', K.uid).select();
assert.equal(upd.data?.length ?? 0, 0, 'ansatt kan ikke endre egen lønn');
assert.equal((await ok(K.from('audit_log').select('*'))).length, 0, 'logg (med lønnshistorikk) er skjult');
assert.equal((await ok(K.from('time_entries').select('*').neq('employee_id', K.uid))).length, 0);
await ok(A.from('pay_rules').delete().eq('name', 'Test personlig tillegg'));
await ok(A.from('pay_rules').insert({ name: 'Test personlig tillegg', kind: 'tid', amount: 15, from_time: '00:00', to_time: '00:00', employee_id: O.uid }));
assert.equal((await ok(K.from('pay_rules').select('*').eq('name', 'Test personlig tillegg'))).length, 0, 'personlige tillegg er private');
assert.equal((await ok(O.from('pay_rules').select('*').eq('name', 'Test personlig tillegg'))).length, 1);
await ok(A.from('pay_rules').delete().eq('name', 'Test personlig tillegg'));
const promo = await K.from('employees').update({ is_admin: true }).eq('id', K.uid).select();
assert.equal(promo.data?.length ?? 0, 0, 'ansatt kan ikke gjøre seg selv til admin');
step('2. Ansatte ser bare egen lønn og egne tillegg – sjekket på databasenivå');

// ---- 3. Registrering av faktisk arbeidstid ----
await ok(A.from('time_entries').delete().gte('date', '2026-12-01'));
const s10 = kShifts.find(s => s.date === '2026-12-10' && s.employee_id === K.uid);
const [entry] = await ok(K.from('time_entries').insert({ shift_id: s10.id, date: s10.date, clock_in: new Date(2026, 11, 10, 15, 47).toISOString(), clock_out: new Date(2026, 11, 10, 22, 18).toISOString(), break_min: 0, status: 'godkjent' }).select());
assert.equal(entry.status, 'registrert', 'ansatt kan ikke godkjenne selv');
assert.equal(entry.planned_start, '16:00:00'); assert.equal(entry.role, 'sjafor');
const sO = kShifts.find(s => s.employee_id === O.uid && s.date === '2026-12-11');
await assert.rejects(ok(K.from('time_entries').insert({ shift_id: sO.id, date: sO.date, clock_in: new Date().toISOString() })), 'ikke på andres vakt');
const [forged] = await ok(K.from('time_entries').insert({ employee_id: O.uid, date: '2026-12-09', clock_in: new Date(2026, 11, 9, 16).toISOString(), clock_out: new Date(2026, 11, 9, 20).toISOString() }).select());
assert.equal(forged.employee_id, K.uid, 'kan ikke føre timer på andre');
await ok(K.from('time_entries').delete().eq('id', forged.id));
step('3. Ansatt registrerte 15:47–22:18 på vakt 16:00–22:00; selvgodkjenning og andres vakter blokkert');

// ---- 4. Timer og lønn ----
const rules = await ok(K.from('pay_rules').select('*'));
const rate = (await ok(K.from('wages').select('*').single())).hourly_rate;
// Bare planlagt tid 16:00–22:00 lønnes: 360 min à 170 = 1020; kveld 21:00–22:00 = 60 min à 25 = 25
assert.equal(workedMin(itemFromEntry(entry)), 360);
const p = computePay([itemFromEntry(entry)], rate, rules, K.uid);
assert.equal(p.base, 1020); assert.deepEqual(p.addons, [{ name: 'Kveldstillegg', amount: 25 }]); assert.equal(p.total, 1045);
await ok(A.from('time_entries').update({ status: 'godkjent' }).eq('id', entry.id));
const appr = await ok(A.from('time_entries').select('*').eq('id', entry.id).single());
assert.equal(appr.approved_by, A.uid);
await assert.rejects(ok(K.from('time_entries').update({ break_min: 0, clock_out: new Date(2026, 11, 10, 23).toISOString() }).eq('id', entry.id)), 'godkjent kan ikke endres av ansatt');
step(`4. 15:47–22:18 på vakt 16–22 lønnes som 6 t → ${p.total} kr (grunnlønn ${p.base} + kveldstillegg 25); godkjent og låst`);

// ---- 5. Sykdom og vaktbytte oppdaterer bemanningen ----
const s20 = kShifts.find(s => s.date === '2026-12-20' && s.employee_id === K.uid);
await ok(K.from('absences').insert({ shift_id: s20.id, employee_id: K.uid, type: 'syk', note: 'testnotat' }));
assert.equal((await ok(N.from('shifts').select('status').eq('id', s20.id).single())).status, 'fravaer');
assert.equal((await ok(N.from('absences').select('*'))).length, 0, 'kollega ser ikke fraværsårsak');
assert.ok((await ok(A.from('notifications').select('*').eq('user_id', A.uid).eq('title', 'Fravær meldt'))).length >= 1, 'admin varslet');
await ok(A.rpc('assign_cover', { p_shift: s20.id, p_employee: id('1003') }));
const day20 = await ok(N.from('shifts').select('*').eq('date', '2026-12-20').eq('role', 'sjafor'));
assert.ok(day20.find(s => s.id === s20.id), 'opprinnelig vakt finnes fortsatt');
const active20 = day20.filter(s => s.status === 'aktiv').map(s => s.employee_id);
assert.ok(active20.includes(id('1003')) && !active20.includes(K.uid));
const s21 = kShifts.find(s => s.date === '2026-12-21' && s.employee_id === O.uid);
const [req] = await ok(O.from('swap_requests').insert({ shift_id: s21.id, from_employee: O.uid, message: 'Test' }).select());
await ok(A.rpc('decide_swap', { p_id: req.id, p_approve: true, p_to: id('1003') }));
assert.equal((await ok(O.from('shifts').select('status').eq('id', s21.id).single())).status, 'byttet');
assert.ok((await ok(O.from('notifications').select('*').eq('title', 'Vaktbytte godkjent'))).length >= 1);
step('5. Syk + vikar og godkjent vaktbytte vises i bemanningen; opprinnelige vakter beholdt; årsak skjult for kolleger');

// ---- 6. Alle får oppdaterte data i sanntid ----
const got = new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('ingen sanntidshendelse')), 15000);
  N.channel('t').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'shifts' }, x => { clearTimeout(t); res(x); })
    .on('system', {}, async m => { if (m.extension === 'postgres_changes' && m.status === 'ok') await ok(A.from('shifts').update({ notes: 'Husk nøkler' }).eq('id', s21.id)); })
    .subscribe();
});
const ev = await got; assert.equal(ev.new.notes, 'Husk nøkler'); await N.removeAllChannels();
step('6. Annen ansatt mottok endringen i sanntid');

// ---- 7. Endret/slettet vakt ødelegger ikke historikk ----
await ok(A.from('shifts').update({ start_time: '18:00', end_time: '23:00' }).eq('id', s10.id));
let h = await ok(K.from('time_entries').select('*').eq('id', entry.id).single());
assert.equal(h.planned_start, '16:00:00'); assert.equal(h.clock_in, entry.clock_in);
assert.ok((await ok(K.from('notifications').select('*').eq('title', 'Vakten din er endret'))).length >= 1);
await ok(A.from('shifts').delete().eq('id', s10.id));
h = await ok(K.from('time_entries').select('*').eq('id', entry.id).single());
assert.equal(h.shift_id, null); assert.equal(h.status, 'godkjent'); assert.equal(workedMin(itemFromEntry(h)), 360);
await ok(A.from('shifts').insert({ ...Object.fromEntries(Object.entries(s10).filter(([k]) => !['id', 'created_at', 'updated_at'].includes(k))) }));
const log = await ok(A.from('audit_log').select('*').eq('row_id', s10.id));
assert.ok(log.some(l => l.action === 'DELETE'), 'sletting er logget');
step('7. Vakt flyttet og slettet: timeregistreringen (16:00 plan, 6 t lønnet, godkjent) er urørt og endringene logget');

// ---- Ekstra: konto som ikke er ansatt får ingenting ----
const X = createClient(URL, KEY, { auth: { persistSession: false } });
const su = await X.auth.signUp({ email: `fremmed${Date.now()}@example.com`, password: 'x' + Math.random() });
if (su.data.session) {
  assert.equal((await ok(X.from('shifts').select('id'))).length, 0);
  assert.equal((await ok(X.from('employees').select('id'))).length, 0);
  console.log('✓ Ekstra: selvregistrert konto ser ingen data (', su.data.user.id, 'bør slettes )');
} else console.log('✓ Ekstra: selvregistrering ga ingen innlogget økt');
console.log('\nAlle flyt-tester bestått');
process.exit(0);
