// Kjør: TZ=Europe/Oslo node tests/calc.test.mjs
import assert from 'node:assert/strict';
import { computePay, itemFromShift, itemFromEntry, workedMin, span } from '../docs/calc.js';

// Eksempelet fra kravene: 15:47–22:18 = 6 t 31 min
const e = { clock_in: new Date(2026, 11, 15, 15, 47).toISOString(), clock_out: new Date(2026, 11, 15, 22, 18).toISOString(), break_min: 0, date: '2026-12-15' };
assert.equal(workedMin(itemFromEntry(e)), 391);
assert.equal(itemFromEntry({ ...e, clock_out: null }), null);
// På planlagt vakt 16:00–22:00 lønnes bare planlagt tid, ikke 15:47 eller 22:18
const planned = { ...e, planned_start: '16:00:00', planned_end: '22:00:00' };
assert.equal(workedMin(itemFromEntry(planned)), 360);
// Kommer for sent / går tidlig: kortere lønnet tid
assert.equal(workedMin(itemFromEntry({ ...planned, clock_in: new Date(2026, 11, 15, 16, 20).toISOString(), clock_out: new Date(2026, 11, 15, 21, 30).toISOString() })), 310);
// Vakt over midnatt 18:00–01:00, ut 01:30 -> 7 t
assert.equal(workedMin(itemFromEntry({ date: '2026-12-15', clock_in: new Date(2026, 11, 15, 17, 50).toISOString(), clock_out: new Date(2026, 11, 16, 1, 30).toISOString(), break_min: 0, planned_start: '18:00:00', planned_end: '01:00:00' })), 420);
// Helt utenfor planen -> 0, aldri negativt
assert.equal(workedMin(itemFromEntry({ ...planned, clock_in: new Date(2026, 11, 15, 10).toISOString(), clock_out: new Date(2026, 11, 15, 12).toISOString() })), 0);

// 72,5 t à 170 kr = 12 325 kr uten tillegg
const items = Array.from({ length: 29 }, (_, i) => itemFromShift({ date: `2026-12-${String(i + 1).padStart(2, '0')}`, start_time: '10:00', end_time: '12:30', break_min: 0 }));
assert.equal(computePay(items, 170).total, 12325);

// Over midnatt
const [a, b] = span('2026-12-15', '18:00', '01:00');
assert.equal((b - a) / 3600000, 7);

const rules = [
  { name: 'Kveld', kind: 'tid', amount: 25, weekdays: [1, 2, 3, 4, 5, 6, 7], from_time: '21:00', to_time: '06:00' },
  { name: 'Helg', kind: 'tid', amount: 40, weekdays: [6, 7], from_time: '00:00', to_time: '00:00' },
  { name: 'Overtid', kind: 'overtid', amount: 40, threshold_hours: 9, period: 'dag' },
  { name: 'Personlig', kind: 'tid', amount: 10, weekdays: [1, 2, 3, 4, 5, 6, 7], from_time: '00:00', to_time: '00:00', employee_id: 'x' },
  { name: 'Av', kind: 'tid', amount: 99, weekdays: [1, 2, 3, 4, 5, 6, 7], from_time: '00:00', to_time: '00:00', active: false },
];
// Tirsdag 16–22 (6 t): 1 t kveld
let p = computePay([itemFromShift({ date: '2026-12-15', start_time: '16:00', end_time: '22:00', break_min: 0 })], 200, rules);
assert.deepEqual(p.addons, [{ name: 'Kveld', amount: 25 }]);
assert.equal(p.total, 1225);
// Lørdag 18–02 (8 t): 5 t kveld, 8 t helg (lør+søn), 8 t personlig for 'x'
p = computePay([itemFromShift({ date: '2026-12-19', start_time: '18:00', end_time: '02:00', break_min: 0 })], 100, rules, 'x');
assert.deepEqual(p.addons.map(a => [a.name, a.amount]), [['Kveld', 125], ['Helg', 320], ['Personlig', 80]]);
// 30 min pause: 10 t brutto -> 9,5 t, overtid 0,5 t à 40 % av 200
p = computePay([itemFromShift({ date: '2026-12-15', start_time: '08:00', end_time: '18:00', break_min: 30 })], 200, rules);
assert.equal(p.minutes, 570);
assert.equal(p.addons.find(a => a.name === 'Overtid').amount, 40);
// Uten timelønn
assert.equal(computePay(items, null).total, 0);
console.log('calc: alle tester bestått');
// Tillegg på enkeltvakter: 6 t à 200 kr; kr/t 50 → 300, fast 500, 100 % → 1200
{
  const it = { start: new Date(2027, 0, 1, 16), end: new Date(2027, 0, 1, 22), breakMin: 0, role: 'kokk', date: '2027-01-01' };
  const p = computePay([{ ...it, extras: [{ name: 'Helligdag', kind: 'kr_t', amount: 50 }, { name: 'Nyttår', kind: 'fast', amount: 500 }, { name: 'Dobbel lønn', kind: 'prosent', amount: 100 }] }], 200);
  assert.equal(p.base, 1200);
  assert.deepEqual(p.addons, [{ name: 'Helligdag', amount: 300 }, { name: 'Nyttår', amount: 500 }, { name: 'Dobbel lønn', amount: 1200 }]);
  assert.equal(p.total, 3200);
  // Samme navn på to vakter summeres; vakt uten tillegg gir ingenting ekstra
  const q = computePay([{ ...it, extras: [{ name: 'Helligdag', kind: 'fast', amount: 100 }] }, { ...it, extras: [{ name: 'Helligdag', kind: 'fast', amount: 100 }] }, it], 200);
  assert.deepEqual(q.addons, [{ name: 'Helligdag', amount: 200 }]);
  console.log('calc: tillegg per vakt OK');
}
