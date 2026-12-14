// Sikkerhetstester for adminseparasjonen. Krever midlertidige testkontoer (ansatt 9998/9997, ADM-307-999) – kjør mot testdata og slett dem etterpå.
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js'; import { URL, KEY } from './env.mjs';
const login = async (email, pw) => { const c = createClient(URL, KEY, { auth: { persistSession: false } }); const r = await c.auth.signInWithPassword({ email, password: pw }); if (r.error) throw new Error(email + ': ' + r.error.message); c.uid = r.data.user.id; return c; };
const ok = async p => { const { data, error } = await p; if (error) throw error; return data; };
const inv = async (c, body) => { const r = await c.functions.invoke('admin-users', { body }); if (r.error) { const j = await r.error.context.json(); const e = new Error(j.error); e.status = r.error.context.status; throw e; } return r.data; };
const step = m => console.log('✓', m);

const U = await login('ansatt9998@peppes307.invalid', 'TmpUser-9Kp4');
const A = await login('adm-307-999@admin.peppes307.invalid', 'TmpAdmin-7Qx2-L');
const K = await login('ansatt9997@peppes307.invalid', 'TmpUser2-4Lm8');
assert.notEqual(U.uid, A.uid); step('Samme person har to separate identiteter: ansattkonto og administratorprofil');

// Admin-ID kan ikke brukes som ansattinnlogging, ansattnr gir ikke admininnlogging
await assert.rejects(login('ansattADM-307-999@peppes307.invalid', 'TmpAdmin-7Qx2-L'));
await assert.rejects(login('adm-307-999@admin.peppes307.invalid', 'TmpUser-9Kp4'));
step('Admin-ID virker ikke i ansattappen, og ansattpassordet virker ikke som administratorpassord');

// Ansattkontoen har ingen adminrettigheter, selv om personen også er administrator
const isA = async c => ok(c.rpc('is_admin'));
assert.equal(await isA(U), false); assert.equal(await isA(A), true);
assert.equal((await ok(U.from('wages').select('*'))).length, 0);
assert.equal((await ok(U.from('audit_log').select('id').limit(1))).length, 0);
await assert.rejects(ok(U.from('shifts').insert({ date: '2027-01-05', start_time: '10:00', end_time: '12:00', role: 'kokk' })));
await assert.rejects(inv(U, { action: 'create_admin', employee_id: U.uid, password: 'Hacker-123456' }), e => e.status === 403);
step('Ansattinnloggingen (samme person) får ikke admintilgang: ingen lønn, logg, vakter eller edge-funksjon');

// Ingen kan gi seg selv administratorrettigheter
await assert.rejects(ok(U.from('admin_profiles').insert({ id: U.uid, employee_id: U.uid, admin_nr: 'ADM-307-500' }).select()));
const upd = await U.from('admin_profiles').update({ active: true }).eq('employee_id', U.uid).select(); assert.equal((upd.data || []).length, 0);
assert.equal((await ok(U.from('admin_profiles').select('*'))).length, 0);
step('Ansatt kan ikke opprette, endre eller se administratorprofiler');

// Administratorsession ser alt og kan administrere
assert.ok((await ok(A.from('wages').select('*'))).length >= 1);
assert.ok((await ok(A.from('admin_profiles').select('*'))).length >= 2);
assert.equal((await ok(A.from('employees').select('id').eq('id', A.uid))).length, 0);
step('Administratorprofilen har full tilgang, men er ikke en ansattkonto');

// Ny administrator: automatisk Admin-ID, eget passordkrav, logging
await assert.rejects(inv(A, { action: 'create_admin', employee_id: K.uid, password: 'kort' }), /minst 10/);
const { admin_nr } = await inv(A, { action: 'create_admin', employee_id: K.uid, password: 'NyAdmin-55kk' });
assert.match(admin_nr, /^ADM-307-\d{3}$/);
await assert.rejects(inv(A, { action: 'create_admin', employee_id: K.uid, password: 'NyAdmin-55kk' }), /allerede/);
const A2 = await login(admin_nr.toLowerCase() + '@admin.peppes307.invalid', 'NyAdmin-55kk');
assert.equal(await isA(A2), true);
const lg = await ok(A.from('audit_log').select('*').eq('action', 'ADMIN_OPPRETTET').eq('actor', A.uid));
assert.ok(lg.length >= 1);
step(`Ny administrator fikk ${admin_nr} automatisk; duplikat og svakt passord avvist; handlingen er loggført med utfører`);

// Deaktivere admintilgang uten å røre ansattkontoen
await inv(A, { action: 'set_admin_active', admin_id: A2.uid, active: false });
assert.equal(await isA(A2), false);
await assert.rejects(login(admin_nr.toLowerCase() + '@admin.peppes307.invalid', 'NyAdmin-55kk'));
const K2 = await login('ansatt9997@peppes307.invalid', 'TmpUser2-4Lm8');
assert.ok((await ok(K2.from('employees').select('active').eq('id', K2.uid).single())).active);
await assert.rejects(inv(A, { action: 'set_admin_active', admin_id: A.uid, active: false }), /egen/);
step('Deaktivert admintilgang: kan ikke logge inn som admin, ansattkontoen virker fortsatt; kan ikke deaktivere seg selv');

// Ekstravakter + sanntidsvarsel til admin
const open = (await ok(U.from('shifts').select('*').eq('employee_id', K.uid).eq('status', 'fravaer')))[0];
await ok(U.from('availability').upsert({ employee_id: U.uid, date: open.date, shift_id: open.id }, { onConflict: 'employee_id,date' }));
await assert.rejects(ok(U.from('availability').insert({ employee_id: K.uid, date: open.date })));
assert.equal((await ok(K.from('availability').select('*').eq('employee_id', U.uid))).length, 0);
const n = await ok(A.from('notifications').select('*').eq('user_id', A.uid).eq('title', 'Kan ta ekstravakt'));
assert.ok(n.length >= 1);
const av = await ok(A.from('availability').select('*').eq('shift_id', open.id)); assert.equal(av.length, 1);
await ok(A.rpc('assign_cover', { p_shift: open.id, p_employee: U.uid }));
const mine = await ok(U.from('shifts').select('*').eq('employee_id', U.uid).eq('replaces_shift_id', open.id));
assert.equal(mine.length, 1);
step('Ansatt meldte seg på ledig vakt → admin fikk varsel → admin satte henne inn → vakten vises i ansattappen');
console.log('ADMIN-TESTER OK');
