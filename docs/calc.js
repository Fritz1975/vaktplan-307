// Tid og lønn. Rene funksjoner, brukt av appen og testene (tests/calc.test.mjs).
const pad = n => String(n).padStart(2, '0');
export const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const hm = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const isoDow = d => ((d.getDay() + 6) % 7) + 1; // 1 = mandag
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const weekStart = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return addDays(x, 1 - isoDow(x)); };

export function at(dateStr, timeStr) {
  const d = parseYmd(dateStr); const [h, m] = timeStr.split(':').map(Number);
  d.setHours(h, m, 0, 0); return d;
}
// Slutt før start betyr at vakten går over midnatt
export function span(dateStr, startT, endT) {
  const a = at(dateStr, startT), b = at(dateStr, endT);
  if (b <= a) b.setDate(b.getDate() + 1);
  return [a, b];
}

export function itemFromShift(s) {
  const [start, end] = span(s.date, s.start_time, s.end_time);
  return { start, end, breakMin: s.break_min || 0, role: s.role, date: s.date };
}
// Lønnet tid: på en planlagt vakt teller bare tiden innenfor planen (møter man 15:45 til 16:00-vakt, lønnes fra 16:00).
// Uten planlagt vakt (ekstra arbeid) teller hele registrerte tiden.
export function itemFromEntry(e) {
  if (!e.clock_out) return null;
  let start = new Date(e.clock_in), end = new Date(e.clock_out);
  if (e.planned_start && e.planned_end) {
    const [ps, pe] = span(e.date, e.planned_start, e.planned_end);
    if (start < ps) start = ps;
    if (end > pe) end = pe;
    if (end < start) end = start;
  }
  return { start, end, breakMin: e.break_min || 0, role: e.role, date: e.date };
}
export const workedMin = it => Math.max(0, Math.round((it.end - it.start) / 60000) - it.breakMin);

function windowMin(it, r) {
  let total = 0;
  for (let d = addDays(new Date(it.start.getFullYear(), it.start.getMonth(), it.start.getDate()), -1); d < it.end; d = addDays(d, 1)) {
    if (!r.weekdays.includes(isoDow(d))) continue;
    const [ws, we] = span(ymd(d), r.from_time, r.to_time);
    total += Math.max(0, (Math.min(we, it.end) - Math.max(ws, it.start)) / 60000);
  }
  return total;
}
const weekKey = d => ymd(weekStart(d));
const r2 = n => Math.round(n * 100) / 100;

/** Brutto for et sett arbeidsperioder. rules = pay_rules-rader; empId filtrerer personlige tillegg. */
export function computePay(items, rate, rules = [], empId = null) {
  rate = Number(rate) || 0;
  const live = rules.filter(r => r.active !== false && (!r.employee_id || r.employee_id === empId));
  const add = new Map(); const bump = (k, v) => v > 0 && add.set(k, (add.get(k) || 0) + v);
  let minutes = 0;
  for (const it of items) {
    const w = workedMin(it), raw = (it.end - it.start) / 60000;
    minutes += w;
    // shortcut: pausen trekkes forholdsmessig fra tilleggsvinduene, siden vi ikke vet når pausen ble tatt
    const f = raw > 0 ? w / raw : 0;
    for (const r of live) if (r.kind === 'tid' && r.from_time && r.to_time && (!r.role || r.role === it.role))
      bump(r.name, windowMin(it, r) * f / 60 * Number(r.amount));    // Tillegg lagt på denne vakten av administrator: kr per time, fast beløp eller % av timelønn
    for (const x of it.extras || []) bump(x.name, x.kind === 'fast' ? Number(x.amount) : x.kind === 'prosent' ? w / 60 * rate * Number(x.amount) / 100 : w / 60 * Number(x.amount));
  }
  for (const r of live) if (r.kind === 'overtid' && r.threshold_hours != null) {
    // shortcut: overtid regnes innenfor perioden som beregnes (uke som deles av et månedsskifte telles per del)
    const g = new Map();
    for (const it of items) { const k = r.period === 'uke' ? weekKey(it.start) : it.date; g.set(k, (g.get(k) || 0) + workedMin(it)); }
    let over = 0; for (const v of g.values()) over += Math.max(0, v - Number(r.threshold_hours) * 60);
    bump(r.name, over / 60 * rate * Number(r.amount) / 100);
  }
  const addons = [...add].map(([name, amount]) => ({ name, amount: r2(amount) }));
  const base = r2(minutes / 60 * rate);
  return { minutes, base, addons, total: r2(base + addons.reduce((s, a) => s + a.amount, 0)) };
}
