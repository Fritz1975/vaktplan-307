import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.1/+esm';
import { ymd, parseYmd, hm, addDays, weekStart, isoDow, at, itemFromShift as _itemS, itemFromEntry as _itemE, workedMin, computePay } from './calc.js?v=21';

// Offentlig nøkkel: all tilgang styres av databasereglene (RLS), ikke av appen
// Samme kode og database, to apper: ansattappen (/) og administratorappen (/admin/, <html data-app="admin">)
const ADMIN = document.documentElement.dataset.app === 'admin';
// Egen lagringsnøkkel: admininnlogging og ansattinnlogging er separate økter, også på samme telefon
const sb = createClient('https://mvmoyjxjpuvureatjsrd.supabase.co', 'sb_publishable_Kw_i_51gQMALKVI_YU85gw_1hBEWu2j', ADMIN ? { auth: { storageKey: 'peppes307-admin' } } : {});
const authEmail = nr => `ansatt${nr}@peppes307.invalid`; // samme som i supabase/functions/admin-users
const adminEmail = id => `${id.trim().toLowerCase()}@admin.peppes307.invalid`;

// Vakter og timer bærer med seg tilleggene administrator har lagt på vakten, så all lønnsberegning tar dem med
const extras = sid => (S.addons || []).filter(a => a.shift_id === sid);
const itemFromShift = s => ({ ..._itemS(s), extras: extras(s.id) });
const itemFromEntry = e => { const i = _itemE(e); if (i) i.extras = extras(e.shift_id); return i; };
const ADDON = { kr_t: 'kr per time', fast: 'fast beløp', prosent: '% av timelønn' };
const addonTxt = a => a.kind === 'fast' ? kr(a.amount) : a.kind === 'prosent' ? `${nf1.format(a.amount)} % av timelønn` : `${kr(a.amount)}/t`;
const ROLES = ['sjafor', 'kokk', 'servitor'];
const ROLE = { sjafor: 'Sjåfør', kokk: 'Kokk', servitor: 'Servitør' };
const ROLE_PL = { sjafor: 'Sjåfører', kokk: 'Kokker', servitor: 'Servitører' };
const ABS = { syk: 'Syk', kan_ikke: 'Kan ikke møte', annet: 'Annet fravær' };
const TE = { registrert: ['Til godkjenning', 'amber'], godkjent: ['Godkjent', 'green'], korrigert: ['Korrigert', 'blue'] };
const WD = ['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'];
const TABLES = { shifts: 'Vakt', time_entries: 'Timer', absences: 'Fravær', swap_requests: 'Vaktbytte', employees: 'Ansatt', wages: 'Timelønn', pay_rules: 'Lønnsregel', shift_addons: 'Tillegg', admin_profiles: 'Administratorprofil', availability: 'Ekstravakt', day_off_wishes: 'Ønsket fri', tilgang: 'Tilgang' };
const LEVEL = { hoved: 'Hovedadministrator', vaktplan: 'Vaktplanansvarlig', lonn: 'Lønnsansvarlig' };

const S = {
  tab: ADMIN ? 'oversikt' : 'hjem', planSub: 'min', paySub: 'timer', moreSub: 'logg', timerSub: 'uke', adminSub: 'oversikt', dayMode: 'oppdatert', teFilter: 'venter', payView: 'idag',
  month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), pmonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  offMonth: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1), wishes: [], codes: null,
  day: ymd(new Date()), mc: {}, ec: {}, emps: [], entries: [], myShifts: [], rules: [], notifs: [], abs: [], swaps: [], upcoming: [], avail: [], admins: [],
};

// ---------- små hjelpere ----------
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('nb-NO', { maximumFractionDigits: 1 });
const kr = n => nf0.format(Math.round(n || 0)) + ' kr';
const hrs = min => nf1.format((min || 0) / 60);
const hmin = min => `${Math.floor(min / 60)} t ${Math.round(min % 60)} min`;
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const fmtDay = (ds, o = { weekday: 'long', day: 'numeric', month: 'long' }) => cap(parseYmd(ds).toLocaleDateString('nb-NO', o));
const fmtMonth = d => cap(d.toLocaleDateString('nb-NO', { month: 'long', year: 'numeric' }));
const t5 = t => (t || '').slice(0, 5);
const today = () => ymd(new Date());
const mkey = d => ymd(d).slice(0, 7);
const mrange = d => [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0))];
const name = id => S.emps.find(e => e.id === id)?.full_name ?? 'Ubesatt';
const adminOf = id => S.admins.find(a => a.id === id);
const actorName = id => { const a = adminOf(id); return a ? `${name(a.employee_id)} (${a.admin_nr})` : name(id); };
// Ubesatte vakter: fravær uten noen som har tatt over
const openShifts = list => list.filter(s => s.status === 'fravaer' && s.date >= today() && !list.some(x => x.replaces_shift_id === s.id && live(x)));
const firstName = n => (n || '').split(' ')[0];
const plan = s => `${t5(s.start_time)}–${t5(s.end_time)}`;
const live = s => s.status === 'aktiv';
const byStart = (a, b) => (a.start_time > b.start_time ? 1 : -1);
const done = e => !!e.clock_out;
const sumMin = es => es.filter(done).reduce((m, e) => m + workedMin(itemFromEntry(e)), 0);
const pay = (es, empId = S.uid, rate = S.wage?.hourly_rate) => computePay(es.filter(done).map(itemFromEntry), rate, S.rules, empId);
const entriesIn = (a, b, es = S.entries) => es.filter(e => e.date >= a && e.date <= b);
const toIso = (date, time) => at(date, time).toISOString();
const ic = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const I = {
  home: ic('<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>'),
  cal: ic('<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/>'),
  clock: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  user: ic('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
  admin: ic('<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>'),
  grid: ic('<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>'),
  users: ic('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5 6.5-5s5.5 1.5 6.5 5"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.5c2.5 0 4.5 1.5 5.5 4.5"/>'),
  wallet: ic('<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18M16 15h2"/>'),
  more: ic('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'),
  bell: ic('<path d="M6 16v-5a6 6 0 1 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
};

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2600); }
async function q(p) { const { data, error } = await p; if (error) { toast(error.message); throw error; } return data; }
const chip = (txt, c) => `<span class="chip ${c}">${esc(txt)}</span>`;
const seg = (key, cur, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button data-act="seg" data-k="${key}" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`;
const mnav = (key, d) => `<div class="monthnav"><button class="iconbtn" data-act="mnav" data-k="${key}" data-v="-1" aria-label="Forrige måned">‹</button><h3>${fmtMonth(d)}</h3><button class="iconbtn" data-act="mnav" data-k="${key}" data-v="1" aria-label="Neste måned">›</button></div>`;
const wishersOn = d => new Set(S.wishes.filter(w => w.date === d).map(w => w.employee_id));
const empOpts = (sel, role, blank = '', avail = new Set(), off = new Set()) => (blank ? `<option value="">${blank}</option>` : '') +
  S.emps.filter(e => e.active || e.id === sel).sort((a, b) => avail.has(b.id) - avail.has(a.id) || off.has(a.id) - off.has(b.id) || (b.position === role) - (a.position === role) || a.full_name.localeCompare(b.full_name))
    .map(e => `<option value="${e.id}" ${e.id === sel ? 'selected' : ''}>${avail.has(e.id) ? '✓ ' : off.has(e.id) ? '✱ ' : ''}${esc(e.full_name)} · ${ROLE[e.position]}${avail.has(e.id) ? ' · tilgjengelig' : off.has(e.id) ? ' · ønsker fri' : ''}</option>`).join('');
// Vaktkoder: fast liste i databasen (shift_codes) – kan ikke endres eller utvides fra appen
async function shiftCodes() {
  if (!S.codes) S.codes = Object.fromEntries((await q(sb.from('shift_codes').select('*'))).map(c => [c.code, { role: c.role, start: t5(c.start_time), end: t5(c.end_time) }]));
  return S.codes;
}
const roleOpts = sel => ROLES.map(r => `<option value="${r}" ${r === sel ? 'selected' : ''}>${ROLE[r]}</option>`).join('');

// ---------- data ----------
async function monthShifts(d) {
  const k = mkey(d);
  if (!S.mc[k]) { const [a, b] = mrange(d); S.mc[k] = await q(sb.from('shifts').select('*').gte('date', a).lte('date', b).order('date').order('start_time')); }
  return S.mc[k];
}
async function adminEntries(d) {
  const k = mkey(d);
  if (!S.ec[k]) { const [a, b] = mrange(d); S.ec[k] = await q(sb.from('time_entries').select('*').gte('date', a).lte('date', b).order('clock_in')); }
  return S.ec[k];
}

const in31 = () => ymd(addDays(new Date(), 31));
// ---------- push-varsler (Web Push; på iPhone kun når appen er lagt på Hjem-skjermen) ----------
const VAPID = 'BIF_tpULXvODtn7EA4mBa3CeIUhS9t3TvCxmCBJSZgHOtPlLNvWDT8cKnnOnvHVkd8xdAqSCXqYjkBmjQ088Xf4';
const SW_URL = new URL(ADMIN ? '../sw.js' : './sw.js', location.href);
const pushOk = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function pushSub(ask, retry = true) {
  if (!pushOk() || !S.uid) return false;
  if (ask && Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.register(SW_URL, { scope: new URL('./', SW_URL).href }); await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(VAPID.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const j = sub.toJSON();
  // samme enhet kan ha vært brukt av en annen konto: fjern egen gammel rad og lagre på nytt
  await sb.from('push_subscriptions').delete().eq('endpoint', j.endpoint);
  const { error } = await sb.from('push_subscriptions').insert({ app: ADMIN ? 'admin' : 'ansatt', endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
  if (error) { await sub.unsubscribe(); return retry ? pushSub(false, false) : false; }
  return true;
}
async function pushOff() {
  try { const sub = await (await navigator.serviceWorker?.getRegistration(SW_URL))?.pushManager.getSubscription(); if (sub) { await sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); } } catch { }
}
async function loadAll() { return ADMIN ? loadAdmin() : loadEmployee(); }
async function loadEmployee() {
  const uid = S.uid, y = new Date().getFullYear();
  const [me, emps, wage, rules, notifs, abs, swaps, entries, mine, up, av, wi] = await Promise.all([
    sb.from('employees').select('*').eq('id', uid).maybeSingle(),
    sb.from('employees').select('*').order('full_name'),
    sb.from('wages').select('*').eq('employee_id', uid).maybeSingle(),
    sb.from('shift_addons').select('*'),
    sb.from('notifications').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(60),
    sb.from('absences').select('*, shift:shifts(*)').order('created_at', { ascending: false }).limit(300),
    sb.from('swap_requests').select('*, shift:shifts(*)').order('created_at', { ascending: false }).limit(200),
    sb.from('time_entries').select('*').eq('employee_id', uid).gte('date', `${y - 1}-01-01`).order('clock_in', { ascending: false }),
    sb.from('shifts').select('*').eq('employee_id', uid).eq('published', true).gte('date', `${y - 1}-01-01`).lte('date', ymd(addDays(new Date(), 120))).order('date').order('start_time'),
    sb.from('shifts').select('*').gte('date', today()).lte('date', in31()).order('date').order('start_time'),
    sb.from('availability').select('*').eq('employee_id', uid).gte('date', today()).order('date'),
    sb.from('day_off_wishes').select('*').eq('employee_id', uid).gte('date', today()),
  ]);
  if (me.data?.active && me.data.must_change_pw) { S.me = me.data; S.mustPw = true; return; }
  S.mustPw = false;
  if (!me.data || !me.data.active) {
    // En administratorinnlogging gir ikke tilgang til ansattappen
    const adm = !me.data && (await sb.from('admin_profiles').select('id').eq('id', uid).maybeSingle()).data;
    await sb.auth.signOut(); S.me = null;
    toast(adm ? 'Dette er en administratorkonto. Logg inn i Peppes 307 Admin.' : 'Kontoen er ikke aktiv. Kontakt administrator.'); return;
  }
  Object.assign(S, { me: { ...me.data, is_admin: false }, emps: emps.data || [], wage: wage.data, rules: [], addons: rules.data || [], notifs: notifs.data || [],
    abs: abs.data || [], swaps: swaps.data || [], entries: entries.data || [], myShifts: mine.data || [], upcoming: up.data || [], avail: av.data || [], wishes: wi.data || [], mc: {}, ec: {} });
}
async function loadAdmin() {
  const uid = S.uid;
  const prof = await sb.from('admin_profiles').select('*, employee:employees(*)').eq('id', uid).maybeSingle();
  if (prof.data?.active && prof.data.must_change_pw) { S.me = { ...prof.data, full_name: prof.data.admin_nr }; S.mustPw = true; return; }
  S.mustPw = false;
  if (!prof.data?.active || !prof.data.employee?.active) {
    await sb.auth.signOut(); S.me = null;
    toast(prof.data ? 'Administratortilgangen din er deaktivert.' : 'Dette er ikke en administratorkonto. Bruk ansattappen Peppes 307.'); return;
  }
  const [emps, w, rules, notifs, abs, swaps, up, pend, admins, av, wi] = await Promise.all([
    sb.from('employees').select('*').order('full_name'),
    sb.from('wages').select('*'),
    sb.from('shift_addons').select('*'),
    sb.from('notifications').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(60),
    sb.from('absences').select('*, shift:shifts(*)').order('created_at', { ascending: false }).limit(300),
    sb.from('swap_requests').select('*, shift:shifts(*)').order('created_at', { ascending: false }).limit(200),
    sb.from('shifts').select('*').gte('date', ymd(addDays(new Date(), -1))).lte('date', in31()).order('date').order('start_time'),
    sb.from('time_entries').select('id', { count: 'exact', head: true }).eq('status', 'registrert').not('clock_out', 'is', null),
    sb.from('admin_profiles').select('*').order('admin_nr'),
    sb.from('availability').select('*').gte('date', today()).order('date'),
    sb.from('day_off_wishes').select('*').gte('date', today().slice(0, 8) + '01'),
  ]);
  Object.assign(S, { wishes: wi.data || [], me: { ...prof.data, full_name: prof.data.employee.full_name, is_admin: true }, emps: emps.data || [], rules: [], addons: rules.data || [], notifs: notifs.data || [],
    abs: abs.data || [], swaps: swaps.data || [], upcoming: up.data || [], pending: pend.count || 0, admins: admins.data || [], avail: av.data || [],
    wages: Object.fromEntries((w.data || []).map(x => [x.employee_id, x.hourly_rate])), entries: [], myShifts: [], mc: {}, ec: {} });
}
async function refresh() { await loadAll(); await render(); if (S.sheetFn && S.sheetLive) await renderSheet(); }

// ---------- staffing ----------
function absFor(shiftId) { return S.abs.find(a => a.shift_id === shiftId); }
function status(s, day) {
  if (s.status === 'avlyst') return ['Avlyst', 'grey'];
  if (s.status === 'byttet') return ['Byttet bort', 'grey'];
  if (s.status === 'fravaer') {
    const cover = day.some(x => x.replaces_shift_id === s.id && live(x));
    const a = absFor(s.id); // RLS: kun egen eller alle for administrator
    return [(a ? ABS[a.type] : 'Fravær') + (cover ? '' : ' · ubesatt'), cover ? 'amber' : 'red'];
  }
  if (s.kind === 'overtar') return ['Tar over vakten', 'blue'];
  if (s.kind === 'ekstra') return ['Ekstra', 'blue'];
  return ['Møter', 'green'];
}
async function staffing(ds) {
  const all = (await monthShifts(parseYmd(ds))).filter(s => s.date === ds);
  const admin = S.me.is_admin, mode = S.dayMode;
  const modes = [['oppdatert', 'Oppdatert'], ['opprinnelig', 'Opprinnelig plan']];
  if (admin) modes.push(['faktisk', 'Faktisk']);
  let html = seg('dayMode', mode, modes);
  if (mode === 'faktisk' && admin) {
    const es = (await adminEntries(parseYmd(ds))).filter(e => e.date === ds);
    const missing = all.filter(s => live(s) && s.employee_id && !es.some(e => e.shift_id === s.id));
    return html + ROLES.map(r => {
      const xs = es.filter(e => e.role === r);
      const miss = missing.filter(s => s.role === r);
      return `<div class="role-h"><span class="dot ${r}"></span>${ROLE_PL[r]} · ${xs.length}</div><div class="list">${
        xs.map(e => `<button class="row" data-act="entryAdmin" data-id="${e.id}"><div class="grow"><b>${esc(name(e.employee_id))}</b><div class="small muted">Plan ${e.planned_start ? t5(e.planned_start) + '–' + t5(e.planned_end) : '–'} · Faktisk ${hm(new Date(e.clock_in))}–${e.clock_out ? hm(new Date(e.clock_out)) : 'pågår'}</div></div>${chip(...TE[e.status])}</button>`).join('') +
        miss.map(s => `<div class="row"><div class="grow"><b>${esc(name(s.employee_id))}</b><div class="small muted">Plan ${plan(s)}</div></div>${chip('Ikke registrert', 'grey')}</div>`).join('') ||
        '<div class="empty small">Ingen registreringer</div>'}</div>`;
    }).join('');
  }
  const list = mode === 'opprinnelig' ? all.filter(s => s.kind === 'ordinar') : all;
  return html + ROLES.map(r => {
    const xs = list.filter(s => s.role === r).sort(byStart);
    const n = mode === 'opprinnelig' ? xs.length : xs.filter(live).length;
    return `<div class="role-h"><span class="dot ${r}"></span>${ROLE_PL[r]} · ${n}</div><div class="list">${xs.map(s => {
      const [lbl, c] = status(s, all), off = mode !== 'opprinnelig' && !live(s);
      const repl = s.replaces_shift_id && all.find(x => x.id === s.replaces_shift_id);
      const inner = `<div class="grow"><b class="${off ? 'strike' : ''}">${esc(name(s.employee_id))}</b><div class="small muted num">${plan(s)}${repl ? ' · for ' + esc(firstName(name(repl.employee_id))) : ''}${s.notes ? ' · ' + esc(s.notes) : ''}</div></div>${mode === 'opprinnelig' ? '' : chip(lbl, c)}`;
      return admin ? `<button class="row ${s.published ? '' : 'unpub'}" data-act="editShift" data-id="${s.id}">${inner}</button>` : `<div class="row">${inner}</div>`;
    }).join('') || '<div class="empty small">Ingen</div>'}</div>`;
  }).join('');
}

// ---------- visninger ----------
function nextShift() {
  const now = new Date();
  return S.myShifts.find(s => live(s) && itemFromShift(s).end > now && !S.entries.some(e => e.shift_id === s.id && done(e)));
}
const openEntry = () => S.entries.find(e => !e.clock_out);

function vHome() {
  const t = today(), n = nextShift(), oe = openEntry();
  const ws = ymd(weekStart(new Date())), we = ymd(addDays(weekStart(new Date()), 6));
  const [ma, mb] = mrange(new Date());
  const mEntries = entriesIn(ma, mb), earned = pay(mEntries);
  const left = S.myShifts.filter(s => live(s) && s.date >= t && s.date <= mb && !S.entries.some(e => e.shift_id === s.id && done(e)));
  const leftPay = computePay(left.filter(s => s.date > t || !S.entries.some(e => e.shift_id === s.id)).map(itemFromShift), S.wage?.hourly_rate, S.rules, S.uid).total;
  const unread = S.notifs.filter(x => !x.read);
  const up = S.myShifts.filter(s => s.date >= t && s !== n && live(s)).slice(0, 5);
  const hero = oe
    ? `<div class="hero"><div class="k">Du er på jobb</div><div class="big">Stemplet inn ${hm(new Date(oe.clock_in))}</div><div class="time" id="elapsed">${hmin(Math.round((Date.now() - new Date(oe.clock_in)) / 60000))}</div><button class="btn wide" data-act="clockOut">Stemple ut</button></div>`
    : n ? `<div class="hero"><div class="k">Neste vakt</div><div class="big">${n.date === t ? 'I dag' : fmtDay(n.date)}</div><div class="time">${plan(n)} · ${ROLE[n.role]}</div>${n.notes ? `<div class="small" style="opacity:.85;margin-top:4px">${esc(n.notes)}</div>` : ''}${n.date === t ? '<button class="btn wide" data-act="clockIn">Stemple inn</button>' : ''}</div>`
    : `<div class="hero"><div class="k">Neste vakt</div><div class="big">Ingen planlagte vakter</div><div class="small" style="opacity:.85">Nye vakter dukker opp her når vaktplanen publiseres.</div></div>`;
  return `<header class="top"><div><div class="eyebrow">${fmtDay(t)}</div><h1>Hei, ${esc(firstName(S.me.full_name))}</h1></div>${bell()}</header>
  ${hero}
  <div class="grid2" style="margin-top:12px">
    <div class="card stat"><div class="k">Denne uken</div><div class="v">${hrs(sumMin(entriesIn(ws, we)))} t</div><div class="s">arbeidstimer</div></div>
    <div class="card stat"><div class="k">Denne måneden</div><div class="v">${hrs(sumMin(mEntries))} t</div><div class="s">arbeidstimer</div></div>
    <div class="card stat"><div class="k">Estimert lønn</div><div class="v">${kr(earned.total)}</div><div class="s">brutto hittil${leftPay ? ` · +${kr(leftPay)} planlagt` : ''}</div></div>
    <div class="card stat"><div class="k">Vakter igjen</div><div class="v">${left.length}</div><div class="s">i ${new Date().toLocaleDateString('nb-NO', { month: 'long' })}</div></div>
  </div>
  <div class="btns" style="margin-top:12px"><button class="btn sec" style="flex:1" data-act="absence">Meld fravær</button><button class="btn sec" style="flex:1" data-act="tab" data-v="plan" data-sub="bemanning">Hvem jobber i dag?</button></div>
  <h2>Endringer</h2>
  <div class="list">${unread.slice(0, 4).map(x => `<button class="row" data-act="notifs"><span class="dot" style="background:var(--acc)"></span><div class="grow"><b>${esc(x.title)}</b><div class="small muted">${esc(x.body)}</div></div></button>`).join('') || '<div class="empty small">Ingen nye endringer</div>'}</div>
  <h2>Kommende arbeidsdager</h2>
  <div class="list">${up.map(s => dayRow(s.date, s)).join('') || '<div class="empty small">Ingen flere vakter er publisert ennå</div>'}</div>`;
}

function bell() {
  const n = S.notifs.filter(x => !x.read).length;
  return `<button class="iconbtn" data-act="notifs" aria-label="Varsler${n ? ', ' + n + ' uleste' : ''}">${I.bell}${n ? `<span class="badge">${n}</span>` : ''}</button>`;
}
function dayRow(ds, s, extra = '') {
  const d = parseYmd(ds);
  return `<button class="row day ${s ? '' : 'free'} ${ds === today() ? 'today' : ''}" data-act="day" data-d="${ds}"><div class="d"><b>${d.getDate()}</b><span>${d.toLocaleDateString('nb-NO', { weekday: 'short' }).replace('.', '')}</span></div><div class="grow">${
    s ? `<b class="num ${live(s) ? '' : 'strike'}">${plan(s)}</b><div class="small muted">${ROLE[s.role]}${s.kind === 'overtar' ? ' · overtatt vakt' : s.kind === 'ekstra' ? ' · ekstravakt' : ''}</div>` : '<b>FRI</b>'}</div>${s ? (live(s) ? `<span class="dot ${s.role}"></span>` : chip(status(s, [])[0], status(s, [])[1])) : ''}${extra}</button>`;
}

async function vPlan() {
  const head = `<header class="top"><div><div class="eyebrow">Avdeling 307</div><h1>Vaktplan</h1></div>${bell()}</header>` + seg('planSub', S.planSub, [['min', 'Min plan'], ['bemanning', 'Bemanning'], ['ekstra', 'Ekstra'], ['fri', 'Ønsket fri']]);
  if (S.planSub === 'ekstra') return head + vExtra();
  if (S.planSub === 'fri') return head + await vWish();
  if (S.planSub === 'bemanning') {
    return head + `<div class="monthnav"><button class="iconbtn" data-act="dnav" data-v="-1" aria-label="Forrige dag">‹</button><div style="text-align:center"><h3>${fmtDay(S.day)}</h3>${S.day !== today() ? '<button class="btn ghost sm" data-act="dnav" data-v="0">Til i dag</button>' : '<div class="small muted">I dag</div>'}</div><button class="iconbtn" data-act="dnav" data-v="1" aria-label="Neste dag">›</button></div>` + await staffing(S.day);
  }
  const all = await monthShifts(S.month);
  const mine = all.filter(s => s.employee_id === S.uid && s.published);
  const d0 = S.month, days = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate(), lead = isoDow(d0) - 1, t = today();
  const pick = ds => mine.filter(s => s.date === ds).sort((a, b) => live(b) - live(a))[0];
  let cells = WD.map(w => `<div class="wd">${w}</div>`).join('') + '<span></span>'.repeat(lead);
  for (let i = 1; i <= days; i++) {
    const ds = ymd(new Date(d0.getFullYear(), d0.getMonth(), i)), s = pick(ds);
    cells += `<button class="${s ? 'work' : ''} ${ds === t ? 'today' : ''} ${s && !live(s) ? 'abs' : ''}" data-act="day" data-d="${ds}" aria-label="${fmtDay(ds)}${s ? ', ' + plan(s) : ', fri'}"><span class="n">${i}</span>${s ? `<span class="dot ${s.role}"></span><span class="t">${t5(s.start_time)}</span>` : ''}</button>`;
  }
  let rows = '';
  for (let i = 1; i <= days; i++) { const ds = ymd(new Date(d0.getFullYear(), d0.getMonth(), i)); rows += dayRow(ds, pick(ds)); }
  const mins = mine.filter(live).reduce((m, s) => m + workedMin(itemFromShift(s)), 0);
  return head + mnav('month', S.month) + `<div class="cal">${cells}</div>
    <div class="grid3" style="margin-top:10px"><div class="card stat"><div class="k">Vakter</div><div class="v">${mine.filter(live).length}</div></div><div class="card stat"><div class="k">Planlagt</div><div class="v">${hrs(mins)} t</div></div><div class="card stat"><div class="k">Fri</div><div class="v">${days - new Set(mine.filter(live).map(s => s.date)).size}</div></div></div>
    <h2>Dag for dag</h2><div class="list">${rows}</div>`;
}

async function vWish() {
  const d0 = S.offMonth, days = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate(), lead = isoDow(d0) - 1, t = today();
  const mine = new Set((await monthShifts(d0)).filter(s => s.employee_id === S.uid && s.published && live(s)).map(s => s.date));
  const wished = new Set(S.wishes.map(w => w.date));
  let cells = WD.map(w => `<div class="wd">${w}</div>`).join('') + '<span></span>'.repeat(lead);
  for (let i = 1; i <= days; i++) {
    const ds = ymd(new Date(d0.getFullYear(), d0.getMonth(), i)), on = wished.has(ds);
    cells += `<button class="${on ? 'wish' : ''} ${mine.has(ds) ? 'work' : ''} ${ds < t ? 'out' : ''}" ${ds < t ? 'disabled' : ''} data-act="wish" data-d="${ds}" aria-pressed="${on}" aria-label="${fmtDay(ds)}${on ? ', ønsker fri' : ''}"><span class="n">${i}</span>${on ? '<span class="t">fri ✱</span>' : mine.has(ds) ? '<span class="t">vakt</span>' : ''}</button>`;
  }
  const n = [...wished].filter(x => x.startsWith(ymd(d0).slice(0, 7))).length;
  return mnav('offMonth', S.offMonth) + `<div class="cal">${cells}</div>
  <p class="note">Trykk på dagene du ønsker fri (${n} valgt i ${fmtMonth(d0).toLowerCase()}). Leder ser ønskene når vaktplanen lages, men det er ingen garanti for fri. Bare du og administrator ser dette.</p>`;
}
function vExtra() {
  const t = today(), mineDates = new Set(S.myShifts.filter(live).map(s => s.date));
  const open = openShifts(S.upcoming).filter(s => s.employee_id !== S.uid && !mineDates.has(s.date));
  const offered = id => S.avail.find(a => a.shift_id === id);
  const days = Array.from({ length: 21 }, (_, i) => ymd(addDays(new Date(), i))).filter(d => !mineDates.has(d));
  return `<h2 style="margin-top:0">Ledige vakter</h2><div class="list">${open.map(s => `<div class="row wrap"><span class="dot ${s.role}"></span><div class="grow"><b>${fmtDay(s.date, { weekday: 'short', day: 'numeric', month: 'short' })} · <span class="num">${plan(s)}</span></b><div class="small muted">${ROLE[s.role]}</div></div>${offered(s.id) ? `<button class="btn sm sec" data-act="offerUndo" data-id="${offered(s.id).id}">✓ Meldt – angre</button>` : `<button class="btn sm" data-act="offer" data-id="${s.id}">Jeg kan ta den</button>`}</div>`).join('') || '<div class="empty small">Ingen ledige vakter akkurat nå</div>'}</div>
  <p class="note">Leder får beskjed og bestemmer hvem som får vakten.</p>
  <h2>Når kan du jobbe ekstra?</h2><div class="list">${days.map(d => { const a = S.avail.find(x => x.date === d); return `<button class="row" data-act="avail" data-d="${d}" aria-pressed="${!!a}"><div class="grow"><b>${fmtDay(d, { weekday: 'long', day: 'numeric', month: 'short' })}</b>${a?.shift_id ? '<div class="small muted">Meldt på ledig vakt</div>' : ''}</div>${a ? chip('Tilgjengelig', 'green') : '<span class="muted small">Trykk for å melde</span>'}</button>`; }).join('')}</div>
  <p class="note">Dagene du har vakt vises ikke. Leder ser hvem som er tilgjengelig når noen må erstattes.</p>`;
}
function statBlock(label, es, shiftsCount, extra = '') {
  const p = pay(es);
  return `<div class="grid3"><div class="card stat"><div class="k">Vakter</div><div class="v">${shiftsCount}</div></div><div class="card stat"><div class="k">Timer</div><div class="v">${hrs(p.minutes)}</div></div><div class="card stat"><div class="k">Brutto</div><div class="v" style="font-size:20px">${kr(p.total)}</div></div></div>${extra}<p class="note">${label} · estimert brutto. På planlagte vakter lønnes bare planlagt tid, selv om du stempler inn tidligere eller ut senere.</p>`;
}
function vTimer() {
  const oe = openEntry(), t = today(), now = new Date();
  const todays = S.myShifts.find(s => s.date === t && live(s) && !S.entries.some(e => e.shift_id === s.id));
  const clock = oe
    ? `<div class="card" style="text-align:center"><div class="muted small">Stemplet inn ${hm(new Date(oe.clock_in))}${oe.planned_start ? ` · plan ${t5(oe.planned_start)}–${t5(oe.planned_end)}` : ''}</div><div class="clock" id="elapsed">${hmin(Math.round((now - new Date(oe.clock_in)) / 60000))}</div><button class="btn wide" data-act="clockOut">Stemple ut</button></div>`
    : `<div class="card" style="text-align:center"><div class="muted small">${todays ? `Dagens vakt ${plan(todays)} · ${ROLE[todays.role]}` : 'Ingen vakt i dag'}</div><div class="clock">${hm(now)}</div>${todays ? '<button class="btn wide" data-act="clockIn">Stemple inn</button>' : ''}</div>`;
  const ws = weekStart(now), y = now.getFullYear(), [ma, mb] = mrange(now);
  let block;
  if (S.timerSub === 'uke') {
    const es = entriesIn(ymd(ws), ymd(addDays(ws, 6)));
    const bars = WD.map((w, i) => { const ds = ymd(addDays(ws, i)); return [w, sumMin(es.filter(e => e.date === ds))]; });
    block = statBlock('Uke ' + weekNo(now), es, es.filter(done).length, chart(bars, v => hrs(v)));
  } else if (S.timerSub === 'maned') {
    const es = entriesIn(ma, mb), weeks = Math.max(1, (Math.min(now, parseYmd(mb)) - parseYmd(ma)) / 6048e5);
    block = statBlock(fmtMonth(now), es, es.filter(done).length, `<div class="card stat" style="margin-top:8px"><div class="k">Snitt per uke</div><div class="v">${hrs(sumMin(es) / weeks)} t</div></div>`);
  } else {
    const es = entriesIn(`${y}-01-01`, `${y}-12-31`);
    const bars = Array.from({ length: 12 }, (_, m) => { const [a, b] = mrange(new Date(y, m, 1)); return [cap(new Date(y, m, 1).toLocaleDateString('nb-NO', { month: 'short' })).replace('.', ''), pay(entriesIn(a, b, es)).total]; });
    block = statBlock(`Hittil i ${y}`, es, es.filter(done).length, chart(bars, v => nf0.format(v / 1000) + 'k'));
  }
  const hist = S.entries.slice(0, 60).map(e => {
    const w = done(e) ? workedMin(itemFromEntry(e)) : null;
    return `<button class="row" data-act="entry" data-id="${e.id}"><div class="grow"><b>${fmtDay(e.date, { weekday: 'short', day: 'numeric', month: 'short' })}</b><div class="small muted num">${e.auto ? 'Fra vaktplan ' : (e.planned_start ? `Plan ${t5(e.planned_start)}–${t5(e.planned_end)} · ` : '') + 'Faktisk '}${hm(new Date(e.clock_in))}–${e.clock_out ? hm(new Date(e.clock_out)) : 'pågår'}${e.break_min ? ` · pause ${e.break_min} min` : ''}</div>${e.admin_note ? `<div class="small muted">Merknad: ${esc(e.admin_note)}</div>` : ''}</div><div style="text-align:right"><b class="num">${w == null ? '–' : hmin(w)}</b><div>${chip(...TE[e.status])}</div></div></button>`;
  }).join('');
  return `<header class="top"><div><div class="eyebrow">Timeliste</div><h1>Timer</h1></div>${bell()}</header>${clock}
    <p class="note">Fullførte vakter føres automatisk med planlagt tid. Møtte du senere eller gikk tidligere, trykk på vakten i historikken og rett tidene – leder godkjenner.</p>
    <h2>Statistikk</h2>${seg('timerSub', S.timerSub, [['uke', 'Denne uken'], ['maned', 'Denne måneden'], ['ar', 'Hittil i år']])}${block}
    <h2>Historikk</h2><div class="list">${hist || '<div class="empty small">Ingen registreringer ennå</div>'}</div>`;
}
function weekNo(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + 4 - isoDow(x)); return Math.ceil(((x - new Date(x.getFullYear(), 0, 1)) / 864e5 + 1) / 7); }
function chart(bars, fmt) {
  const max = Math.max(1, ...bars.map(b => b[1]));
  return `<div class="card" style="margin-top:8px"><div class="bars">${bars.map(([l, v]) => `<div class="b ${v ? '' : 'dim'}" title="${esc(fmt(v))}"><span>${v ? esc(fmt(v)) : ''}</span><i style="height:${Math.max(2, v / max * 100)}%"></i><span>${esc(l)}</span></div>`).join('')}</div></div>`;
}

function payslip(d, es, shifts, rate, empId) {
  const [a, b] = mrange(d), me = entriesIn(a, b, es);
  const earned = computePay(me.filter(done).map(itemFromEntry), rate, S.rules, empId);
  const approved = computePay(me.filter(e => done(e) && e.status !== 'registrert').map(itemFromEntry), rate, S.rules, empId);
  const planned = computePay(shifts.filter(s => live(s) && s.date >= a && s.date <= b).map(itemFromShift), rate, S.rules, empId);
  return { earned, approved, planned, count: me.filter(done).length };
}
function vProfil() {
  const rate = S.wage?.hourly_rate, ps = payslip(S.pmonth, S.entries, S.myShifts, rate, S.uid), y = new Date().getFullYear();
  const months = Array.from({ length: new Date().getMonth() + 1 }, (_, m) => {
    const p = payslip(new Date(y, m, 1), S.entries, S.myShifts, rate, S.uid);
    return [new Date(y, m, 1), p.earned];
  }).reverse();
  return `<header class="top"><div><div class="eyebrow">Ansattnr ${esc(S.me.ansattnr)} · ${ROLE[S.me.position]}</div><h1>${esc(S.me.full_name)}</h1></div>${bell()}</header>
  <h2 style="margin-top:6px">Min lønn</h2>${mnav('pmonth', S.pmonth)}
  <div class="card">
    <div class="kv"><span>Timelønn</span><b>${rate != null ? kr(rate) : 'Ikke satt'}</b></div>
    <div class="kv"><span>Arbeidstimer</span><b>${hrs(ps.earned.minutes)} t</b></div>
    <div class="kv"><span>Vakter</span><b>${ps.count}</b></div>
    <div class="kv"><span>Grunnlønn</span><b>${kr(ps.earned.base)}</b></div>
    ${ps.earned.addons.map(x => `<div class="kv"><span>${esc(x.name)}</span><b>${kr(x.amount)}</b></div>`).join('') || '<div class="kv"><span class="muted">Tillegg</span><span class="muted">Ingen denne måneden</span></div>'}
    <div class="kv" style="align-items:baseline"><span>Estimert brutto</span><span class="total num">${kr(ps.earned.total)}</span></div>
  </div>
  <div class="grid3" style="margin-top:10px">
    <div class="card stat"><div class="k">Planlagt</div><div class="v" style="font-size:18px">${kr(ps.planned.total)}</div><div class="s">${hrs(ps.planned.minutes)} t etter vaktplan</div></div>
    <div class="card stat"><div class="k">Opptjent</div><div class="v" style="font-size:18px">${kr(ps.earned.total)}</div><div class="s">registrerte timer</div></div>
    <div class="card stat"><div class="k">Godkjent</div><div class="v" style="font-size:18px">${kr(ps.approved.total)}</div><div class="s">godkjent av leder</div></div>
  </div>
  <p class="note">Alle beløp er estimert brutto før skatt og kan avvike fra faktisk utbetalt lønn. Lønnen din er bare synlig for deg og administrator.</p>
  <h2>Historikk ${y}</h2><div class="list">${months.map(([d, p]) => `<div class="row"><div class="grow"><b>${fmtMonth(d)}</b><div class="small muted">${hrs(p.minutes)} timer</div></div><b class="num">${kr(p.total)}</b></div>`).join('')}</div>
  <h2>Konto</h2><div class="list">
    <button class="row" data-act="notifs"><div class="grow">Varsler</div><span class="muted">›</span></button>
    <button class="row" data-act="enableNotif"><div class="grow">Varsler på denne enheten</div><span class="muted small">${pushOk() ? ({ granted: 'På', denied: 'Blokkert' }[Notification.permission] || 'Slå på') : 'Legg på Hjem-skjermen'}</span></button>
    <button class="row" data-act="password"><div class="grow">Bytt passord</div><span class="muted">›</span></button>
    <button class="row" data-act="logout"><div class="grow" style="color:var(--red)">Logg ut</div></button>
  </div>`;
}

// ---------- administratorappen ----------
const ahead = (title, extra = '') => `<header class="top"><div><div class="eyebrow"><span class="admtag">ADMIN</span> ${esc(S.me.admin_nr)} · ${esc(S.me.full_name)}</div><h1>${title}</h1></div><div class="btns" style="flex:none">${extra}${bell()}</div></header>`;
const shLabel = s => s ? `${fmtDay(s.date, { weekday: 'short', day: 'numeric', month: 'short' })} · ${plan(s)} · ${ROLE[s.role]}` : 'Slettet vakt';
const openList = () => { const open = openShifts(S.upcoming); return `<div class="list">${open.map(s => { const n = S.avail.filter(a => a.date === s.date).length; return `<div class="row wrap"><div class="grow"><b>${shLabel(s)}</b><div class="small muted">Opprinnelig: ${esc(name(s.employee_id))}${n ? ` · ${n} tilgjengelig` : ''}</div></div><button class="btn sm" data-act="cover" data-id="${s.id}">Sett inn</button></div>`; }).join('') || '<div class="empty small">Alle vakter er bemannet</div>'}</div>`; };
const absList = () => { const xs = S.abs.filter(a => a.status === 'ny'); return `<div class="list">${xs.map(a => `<div class="row wrap"><div class="grow"><b>${esc(name(a.employee_id))}</b> ${chip(ABS[a.type], 'amber')}<div class="small muted">${shLabel(a.shift)}</div>${a.note ? `<div class="small muted">«${esc(a.note)}»</div>` : ''}</div><div class="btns" style="justify-content:flex-end"><button class="btn sm sec" data-act="absOk" data-id="${a.id}">Bekreft</button><button class="btn sm" data-act="cover" data-id="${a.shift_id}">Sett inn vikar</button></div></div>`).join('') || '<div class="empty small">Ingen nye fraværsmeldinger</div>'}</div>`; };
const swapList = () => { const xs = S.swaps.filter(s => s.status === 'venter'); return `<div class="list">${xs.map(r => `<div class="row wrap"><div class="grow"><b>${esc(name(r.from_employee))}</b>${r.to_employee ? ' → ' + esc(name(r.to_employee)) : ''}<div class="small muted">${shLabel(r.shift)}</div>${r.message ? `<div class="small muted">«${esc(r.message)}»</div>` : ''}</div><button class="btn sm" data-act="swapDecide" data-id="${r.id}">Behandle</button></div>`).join('') || '<div class="empty small">Ingen ventende forespørsler</div>'}</div>`; };
const offerList = () => { const xs = S.avail.filter(a => a.shift_id); return xs.length ? `<div class="list">${xs.map(a => { const s = S.upcoming.find(x => x.id === a.shift_id); return `<div class="row wrap"><div class="grow"><b>${esc(name(a.employee_id))}</b> kan ta<div class="small muted">${shLabel(s)}</div></div>${s && openShifts(S.upcoming).includes(s) ? `<button class="btn sm" data-act="coverWith" data-id="${s.id}" data-emp="${a.employee_id}">Gi vakten</button>` : chip('Allerede bemannet', 'grey')}</div>`; }).join('')}</div>` : '<div class="list"><div class="empty small">Ingen har meldt seg på ledige vakter</div></div>'; };
const tile = (k, v, s = '', go = '') => `<${go ? `button data-act="tab" data-v="${go}"` : 'div'} class="card stat tile"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</${go ? 'button' : 'div'}>`;

async function aDash() {
  const t = today(), now = new Date(), up = S.upcoming, todays = up.filter(s => s.date === t);
  const onNow = todays.filter(s => live(s) && s.employee_id && (i => i.start <= now && i.end > now)(itemFromShift(s))).sort(byStart);
  const es = (await adminEntries(now)).filter(e => e.date === t);
  const away = todays.filter(s => s.status === 'fravaer');
  const open = openShifts(up), newAbs = S.abs.filter(a => a.status === 'ny').length, sw = S.swaps.filter(s => s.status === 'venter').length;
  const count = (ds, r) => up.filter(s => s.date === ds && s.role === r && live(s)).length;
  const week = Array.from({ length: 7 }, (_, i) => ymd(addDays(now, i)));
  return ahead('Oversikt') + `<div class="tiles">
    ${tile('Aktive ansatte', S.emps.filter(e => e.active).length, '', 'ansatte')}
    ${tile('På jobb nå', onNow.length, `${todays.filter(live).length} vakter i dag`, 'bemanning')}
    ${tile('Fravær i dag', away.length, '', 'bemanning')}
    ${tile('Ubesatte vakter', open.length, 'neste 31 dager', 'bemanning')}
    ${tile('Timer til godkjenning', S.pending, '', 'lonn')}
    ${tile('Nye fravær / bytter', `${newAbs} / ${sw}`, '', 'bemanning')}
  </div>
  <h2>På jobb nå</h2><div class="list">${onNow.map(s => { const e = es.find(x => x.shift_id === s.id); return `<div class="row"><span class="dot ${s.role}"></span><div class="grow"><b>${esc(name(s.employee_id))}</b><div class="small muted num">${plan(s)} · ${ROLE[s.role]}</div></div>${e && !e.clock_out ? chip('Stemplet inn ' + hm(new Date(e.clock_in)), 'green') : chip('Etter plan', 'grey')}</div>`; }).join('') || '<div class="empty small">Ingen på jobb akkurat nå</div>'}</div>
  <h2>Dagens bemanning</h2><div class="grid3">${ROLES.map(r => `<div class="card stat"><div class="k">${ROLE_PL[r]}</div><div class="v">${count(t, r)}</div></div>`).join('')}</div>
  <h2>Syke og fravær i dag</h2><div class="list">${away.map(s => { const a = absFor(s.id), cov = up.find(x => x.replaces_shift_id === s.id && live(x)); return `<div class="row"><div class="grow"><b>${esc(name(s.employee_id))}</b> ${chip(a ? ABS[a.type] : 'Fravær', 'amber')}<div class="small muted">${plan(s)} · ${ROLE[s.role]} · ${cov ? 'erstattet av ' + esc(name(cov.employee_id)) : 'ikke erstattet'}</div></div>${cov ? '' : `<button class="btn sm" data-act="cover" data-id="${s.id}">Sett inn</button>`}</div>`; }).join('') || '<div class="empty small">Ingen fravær i dag</div>'}</div>
  <h2>Ubesatte vakter ${open.length ? chip(open.length, 'red') : ''}</h2>${openList()}
  <h2>Nye fraværsmeldinger</h2>${absList()}
  <h2>Vaktbytter</h2>${swapList()}
  <h2>Meldt seg på ledige vakter</h2>${offerList()}
  <h2>Kommende 7 dager</h2><div class="card scroll"><table><thead><tr><th>Dag</th>${ROLES.map(r => `<th class="c"><span class="dot ${r}"></span> ${ROLE_PL[r]}</th>`).join('')}</tr></thead><tbody>${week.map(d => `<tr data-act="goDay" data-d="${d}" style="cursor:pointer"><td>${fmtDay(d, { weekday: 'short', day: 'numeric', month: 'short' })}</td>${ROLES.map(r => `<td class="c num">${count(d, r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
  ${S.pending ? `<button class="alert" style="margin-top:14px" data-act="tab" data-v="lonn">${I.clock}<span>${S.pending} registreringer venter på godkjenning</span></button>` : ''}`;
}
async function aStaff() {
  const av = S.avail.filter(a => a.date === S.day);
  return ahead('Bemanning', `<button class="btn sm sec" data-act="editShift" data-date="${S.day}">+ Vakt</button>`) + `<div class="monthnav"><button class="iconbtn" data-act="dnav" data-v="-1" aria-label="Forrige dag">‹</button><div style="text-align:center"><h3>${fmtDay(S.day)}</h3>${S.day !== today() ? '<button class="btn ghost sm" data-act="dnav" data-v="0">Til i dag</button>' : '<div class="small muted">I dag</div>'}</div><button class="iconbtn" data-act="dnav" data-v="1" aria-label="Neste dag">›</button></div>`
    + await staffing(S.day)
    + `<div class="btns" style="margin-top:12px"><button class="btn sec" data-act="editShift" data-date="${S.day}" data-kind="ekstra">+ Ekstra person</button></div>
    <h2>Tilgjengelig for ekstravakt denne dagen</h2><div class="list">${av.map(a => `<div class="row"><span class="dot ${S.emps.find(e => e.id === a.employee_id)?.position}"></span><div class="grow"><b>${esc(name(a.employee_id))}</b><div class="small muted">${ROLE[S.emps.find(e => e.id === a.employee_id)?.position] || ''}${a.shift_id ? ' · meldt på en ledig vakt' : ''}</div></div></div>`).join('') || '<div class="empty small">Ingen har meldt seg tilgjengelige</div>'}</div>
    <h2>Ubesatte vakter</h2>${openList()}
    <h2>Fraværsmeldinger</h2>${absList()}
    <h2>Vaktbytter</h2>${swapList()}
    <h2>Meldt seg på ledige vakter</h2>${offerList()}`;
}
const aPlanV = async () => ahead('Vaktplan') + await aPlan();
const aEmpsV = async () => ahead('Ansatte') + await aEmps();
async function aPay() {
  return ahead('Timer og lønn') + await aTimer() + `<p class="note">Tillegg for spesielle dager (f.eks. 1. januar og 17. mai) legges på den enkelte vakten: Vaktplan → trykk på vakten → Tillegg.</p>`;
}
async function aMore() {
  const body = S.moreSub === 'admins' ? aAdmins() : S.moreSub === 'konto' ? aAccount() : await aLog();
  return ahead('Mer') + seg('moreSub', S.moreSub, [['logg', 'Endringslogg'], ['admins', 'Administratorer'], ['konto', 'Min konto']]) + body;
}
function aAdmins() {
  return `${S.me.level === 'hoved' ? '<div class="btns" style="margin-bottom:12px"><button class="btn" data-act="newAdmin">+ Ny administrator</button></div>' : ''}
  <div class="list">${S.admins.map(a => `<button class="row" data-act="adminProfile" data-id="${a.id}"><span class="admtag">${esc(a.admin_nr)}</span><div class="grow"><b class="${a.active ? '' : 'strike'}">${esc(name(a.employee_id))}</b><div class="small muted">${LEVEL[a.level]}${a.id === S.uid ? ' · deg' : ''}</div></div>${a.active ? chip('Aktiv', 'green') : chip('Deaktivert', 'grey')}</button>`).join('')}</div>
  <p class="note">Hver administrator har sin egen Admin-ID og eget passord (minst 10 tegn), helt adskilt fra ansattnummeret. Admin-ID-en kan ikke brukes i ansattappen. Deaktivering stenger bare administratortilgangen – ansattkontoen beholdes.</p>`;
}
function aAccount() {
  const emp = S.emps.find(e => e.id === S.me.employee_id);
  return `<div class="card"><div class="kv"><span>Admin-ID</span><b>${esc(S.me.admin_nr)}</b></div><div class="kv"><span>Navn</span><b>${esc(S.me.full_name)}</b></div><div class="kv"><span>Nivå</span><b>${LEVEL[S.me.level]}</b></div><div class="kv"><span>Avdeling</span><b>${S.me.department}</b></div><div class="kv"><span>Koblet til ansatt</span><b>${emp?.ansattnr ? 'Nr ' + esc(emp.ansattnr) : '–'} · ${ROLE[emp?.position] || ''}</b></div></div>
  <p class="note">Vaktene og lønnen din som ansatt ser du i ansattappen Peppes 307, med ansattnummeret ditt.</p>
  <h2>Konto</h2><div class="list">
    <button class="row" data-act="notifs"><div class="grow">Varsler</div><span class="muted">›</span></button>
    <button class="row" data-act="enableNotif"><div class="grow">Varsler på denne enheten</div><span class="muted small">${pushOk() ? ({ granted: 'På', denied: 'Blokkert' }[Notification.permission] || 'Slå på') : 'Legg på Hjem-skjermen'}</span></button>
    <button class="row" data-act="password"><div class="grow">Bytt administratorpassord</div><span class="muted">›</span></button>
    <button class="row" data-act="logout"><div class="grow" style="color:var(--red)">Logg ut av admin</div></button></div>`;
}
async function aPlan() {
  const all = await monthShifts(S.month), unpub = all.filter(s => !s.published).length;
  const d0 = S.month, days = new Date(d0.getFullYear(), d0.getMonth() + 1, 0).getDate();
  let html = mnav('month', S.month) + `<div class="btns" style="margin-bottom:6px"><button class="btn" data-act="publish" ${unpub ? '' : 'disabled'}>${unpub ? `Publiser utkast (${unpub})` : 'Alt er publisert'}</button><button class="btn sec" data-act="editShift">+ Ny vakt</button><button class="btn sec" data-act="copy">Kopier uke/måned</button><button class="btn sec" data-act="bulkDel">Fjern vakter</button>${all.some(s => s.published && s.date > today() && live(s)) ? '<button class="btn sec" data-act="unpublish">Gjør til utkast</button>' : ''}</div>
    <p class="note" style="margin-bottom:8px">${all.length} vakter · ${unpub ? `${unpub} upubliserte (stiplet) er bare synlige for administrator` : 'alt er publisert'}</p>`;
  // Inneværende måned: start på i dag, tidligere dager bak en knapp
  const t = today(), cur = t.slice(0, 7) === ymd(d0).slice(0, 7), from = cur && !S.showPast ? +t.slice(8) : 1;
  if (cur && +t.slice(8) > 1) html += `<button class="btn ghost wide" style="margin:2px 0 8px" data-act="togglePast">${S.showPast ? 'Skjul tidligere vakter' : `Vis tidligere vakter (1.–${+t.slice(8) - 1}. ${fmtMonth(d0).split(' ')[0].toLowerCase()})`}</button>`;
  for (let i = from; i <= days; i++) {
    const ds = ymd(new Date(d0.getFullYear(), d0.getMonth(), i)), xs = all.filter(s => s.date === ds).sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || byStart(a, b));
    html += `<div class="role-h" style="justify-content:space-between;text-transform:none;letter-spacing:0;font-size:14px;color:var(--ink)"><button class="btn ghost sm" style="padding:0" data-act="day" data-d="${ds}">${fmtDay(ds, { weekday: 'long', day: 'numeric', month: 'short' })}</button><button class="btn ghost sm" data-act="editShift" data-date="${ds}" aria-label="Ny vakt ${fmtDay(ds)}">+ Vakt</button></div>${(w => w.length ? `<p class="small" style="margin:-2px 0 6px 4px;color:var(--amber)">✱ Ønsker fri: ${w.map(id => esc(firstName(name(id)))).join(', ')}</p>` : '')([...wishersOn(ds)])}
      <div class="list">${xs.map(s => { const [l, c] = status(s, xs); return `<button class="row ${s.published ? '' : 'unpub'}" data-act="editShift" data-id="${s.id}"><span class="dot ${s.role}"></span><div class="grow"><b class="${live(s) ? '' : 'strike'}">${esc(name(s.employee_id))}</b><div class="small muted num">${plan(s)} · ${ROLE[s.role]}${s.break_min ? ` · pause ${s.break_min} min` : ''}</div></div>${chip(l, c)}</button>`; }).join('') || '<div class="empty small">Ingen vakter</div>'}</div>`;
  }
  return html;
}
async function aEmps() {
  return `<div class="btns" style="margin-bottom:12px"><button class="btn" data-act="emp">+ Ny ansatt</button></div><div class="list">${S.emps.map(e => `<button class="row" data-act="emp" data-id="${e.id}"><span class="dot ${e.position}"></span><div class="grow"><b class="${e.active ? '' : 'strike'}">${esc(e.full_name)}</b><div class="small muted">${e.ansattnr ? 'Nr ' + esc(e.ansattnr) : 'Uten ansattnr'} · ${ROLE[e.position]}${e.has_login ? '' : ' · ingen innlogging'}${S.admins.some(a => a.employee_id === e.id && a.active) ? ' · ' + esc(S.admins.find(a => a.employee_id === e.id).admin_nr) : ''}${e.active ? '' : ' · Deaktivert'}</div></div><b class="num">${S.wages[e.id] != null ? kr(S.wages[e.id]) + '/t' : '–'}</b></button>`).join('')}</div>`;
}
async function aTimer() {
  const es = await adminEntries(S.month), sh = (await monthShifts(S.month)).filter(s => s.published && live(s));
  const stat = e => {
    const mine = es.filter(x => x.employee_id === e.id && done(x)), r = S.wages[e.id], pay = xs => computePay(xs, r, S.rules, e.id);
    // Hele måneden = det som er ført + resten av de planlagte vaktene
    const rest = S.payView === 'mnd' ? sh.filter(s => s.employee_id === e.id && !es.some(x => x.shift_id === s.id)).map(itemFromShift) : [];
    return { e, all: pay([...mine.map(itemFromEntry), ...rest]), ok: pay(mine.filter(x => x.status !== 'registrert').map(itemFromEntry)) };
  };
  const line = (n, x, cls = '') => `<tr class="${cls}"><td>${n}</td><td class="c num">${hrs(x.all.minutes)}</td><td class="c num">${kr(x.all.total)}</td><td class="c num">${hrs(x.ok.minutes)}<div class="small muted">${kr(x.ok.total)}</div></td></tr>`;
  const grand = { all: { minutes: 0, total: 0 }, ok: { minutes: 0, total: 0 } };
  const groups = ['kokk', 'servitor', 'sjafor'].map(role => {
    const xs = S.emps.filter(e => e.position === role && (e.active || es.some(x => x.employee_id === e.id)))
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'nb')).map(stat).filter(x => x.all.minutes || sh.some(s => s.employee_id === x.e.id));
    if (!xs.length) return '';
    const tot = { all: { minutes: xs.reduce((m, x) => m + x.all.minutes, 0), total: xs.reduce((m, x) => m + x.all.total, 0) }, ok: { minutes: xs.reduce((m, x) => m + x.ok.minutes, 0), total: xs.reduce((m, x) => m + x.ok.total, 0) } };
    for (const k of ['all', 'ok']) for (const f of ['minutes', 'total']) grand[k][f] += tot[k][f];
    return `<h3 class="role-h"><span class="dot ${role}"></span>${ROLE_PL[role]}</h3><div class="card scroll pay"><table><thead><tr><th>Ansatt</th><th class="c">Timer</th><th class="c">Lønn</th><th class="c">Godkjent</th></tr></thead><tbody>${xs.map(x => line(esc(x.e.full_name), x)).join('')}${line('<b>Sum</b>', tot, 'sum')}</tbody></table></div>`;
  }).join('');
  const list = es.filter(e => S.teFilter === 'alle' || e.status === 'registrert').sort((a, b) => b.clock_in.localeCompare(a.clock_in));
  const ready = list.filter(e => e.status === 'registrert' && done(e));
  return mnav('month', S.month) + `<div class="payhead"><h2>Lønnsgrunnlag</h2>${seg('payView', S.payView, [['idag', 'Per i dag'], ['mnd', 'Hele mnd']])}</div><div class="tiles" style="margin-bottom:6px">${tile('Avdelingen – timer', hrs(grand.all.minutes))}${tile('Avdelingen – lønn', kr(grand.all.total))}${tile('Godkjent', hrs(grand.ok.minutes) + ' t', kr(grand.ok.total))}</div>${groups || '<div class="empty small">Ingen ansatte</div>'}
  <p class="note">${S.payView === 'mnd' ? 'Hele mnd: jobbede timer pluss resten av de planlagte vaktene i måneden.' : 'Per i dag: timer jobbet hittil i måneden.'} Lønn er estimert brutto etter timelønn og tillegg. Godkjent viser timer og lønn du har godkjent.</p>
  <h2>Registreringer</h2>${seg('teFilter', S.teFilter, [['venter', 'Til godkjenning'], ['alle', 'Alle']])}
  ${ready.length ? `<button class="btn wide" style="margin-bottom:10px" data-act="approveAll">Godkjenn alle ${ready.length} fullførte</button>` : ''}
  <div class="list">${list.map(e => `<button class="row" data-act="entryAdmin" data-id="${e.id}"><div class="grow"><b>${esc(name(e.employee_id))}</b><div class="small muted num">${fmtDay(e.date, { weekday: 'short', day: 'numeric', month: 'short' })} · ${e.planned_start ? `plan ${t5(e.planned_start)}–${t5(e.planned_end)} · ` : ''}${e.auto ? 'fra vaktplan' : 'faktisk'} ${hm(new Date(e.clock_in))}–${e.clock_out ? hm(new Date(e.clock_out)) : 'pågår'}</div></div><div style="text-align:right"><b class="num">${done(e) ? hmin(workedMin(itemFromEntry(e))) : '–'}</b><div>${chip(...TE[e.status])}</div></div></button>`).join('') || '<div class="empty small">Ingen registreringer</div>'}</div>`;
}
async function aLog() {
  const rows = await q(sb.from('audit_log').select('*').order('at', { ascending: false }).limit(150));
  return `<div class="list">${rows.map(r => {
    const changed = r.old_data && r.new_data ? Object.keys(r.new_data).filter(k => !['updated_at', 'approved_at'].includes(k) && JSON.stringify(r.new_data[k]) !== JSON.stringify(r.old_data[k])) : [];
    const d = r.new_data || r.old_data || {};
    const who = d.employee_id || d.from_employee || d.id;
    const act = ({ INSERT: 'opprettet', UPDATE: 'endret', DELETE: 'slettet' })[r.action] || r.action.toLowerCase().replaceAll('_', ' ');
    return `<div class="row"><div class="grow"><b>${TABLES[r.table_name] || r.table_name} ${esc(act)}</b><div class="small muted">${esc(r.actor ? actorName(r.actor) : 'System')} · ${new Date(r.at).toLocaleString('nb-NO', { dateStyle: 'short', timeStyle: 'short' })}${who && S.emps.some(e => e.id === who) ? ' · gjelder ' + esc(name(who)) : ''}${d.date ? ' · ' + esc(d.date) : ''}${changed.length ? ' · ' + esc(changed.join(', ')) : ''}</div></div></div>`;
  }).join('') || '<div class="empty small">Tom logg</div>'}</div>`;
}

// ---------- rendering ----------
async function render() {
  if (S.me && S.mustPw) return renderMustPw();
  const app = $('#app');
  if (!S.me) return renderLogin();
  const tabs = ADMIN
    ? [['oversikt', 'Oversikt', I.grid], ['plan', 'Vaktplan', I.cal], ['bemanning', 'Bemanning', I.users], ['ansatte', 'Ansatte', I.user], ['lonn', 'Lønn', I.wallet], ['mer', 'Mer', I.more]]
    : [['hjem', 'Hjem', I.home], ['plan', 'Vaktplan', I.cal], ['timer', 'Timer', I.clock], ['profil', 'Profil', I.user]];
  const views = ADMIN ? { oversikt: aDash, plan: aPlanV, bemanning: aStaff, ansatte: aEmpsV, lonn: aPay, mer: aMore } : { hjem: vHome, plan: vPlan, timer: vTimer, profil: vProfil };
  let body;
  try { body = await (views[S.tab] || Object.values(views)[0])(); }
  catch (e) { console.error(e); body = `<div class="empty">Noe gikk galt: ${esc(e.message)}</div>`; }
  app.innerHTML = `<main>${body}</main><nav class="tabs" aria-label="Hovedmeny"><div>${tabs.map(([k, l, i]) => `<button data-act="tab" data-v="${k}" ${S.tab === k ? 'aria-current="page"' : ''}>${i}${l}</button>`).join('')}</div></nav>`;
}
function renderMustPw() {
  const min = ADMIN ? 10 : 8;
  $('#app').innerHTML = `<div class="login"><div class="box"><div class="logo${ADMIN ? ' adm' : ''}">${ADMIN ? 'ADM' : '307'}</div><h1>Velg nytt passord</h1>
  <p class="muted" style="margin:6px 0 24px">Passordet du logget inn med ble satt av administrator. Velg et eget passord som bare du kjenner før du fortsetter.</p>
  <form data-form="password">${field(`Nytt passord (minst ${min} tegn)`, `<input type="password" name="pw" minlength="${min}" required autocomplete="new-password">`)}${field('Gjenta', `<input type="password" name="pw2" minlength="${min}" required autocomplete="new-password">`)}
  <div class="err" id="perr"></div><button class="btn wide">Lagre og fortsett</button></form>
  <button class="btn ghost wide" style="margin-top:8px" data-act="logout">Logg ut</button></div></div>`;
}
function renderLogin() {
  $('#app').innerHTML = ADMIN
    ? `<div class="login"><div class="box"><div class="logo adm">ADM</div><h1>Peppes 307 Admin</h1><p class="muted" style="margin:6px 0 24px">Administrasjon · Peppes Pizza Lillestrøm, avdeling 307</p>
  <form data-form="login"><label class="f"><span>Admin-ID</span><input name="nr" autocomplete="username" autocapitalize="characters" spellcheck="false" placeholder="ADM-307-001" required pattern="[Aa][Dd][Mm]-307-[0-9]{3,}"></label>
  <label class="f"><span>Administratorpassord</span><input name="pw" type="password" autocomplete="current-password" required></label><div class="err" id="lerr"></div>
  <button class="btn wide">Logg inn som administrator</button></form><p class="note" style="text-align:center;margin-top:16px">Kun for autoriserte administratorer. Ansatte logger inn i Peppes 307.</p></div></div>`
    : `<div class="login"><div class="box"><div class="logo">307</div><h1>Vaktplan</h1><p class="muted" style="margin:6px 0 24px">Peppes Pizza Lillestrøm · avdeling 307</p>
  <form data-form="login"><label class="f"><span>Ansattnr</span><input name="nr" inputmode="numeric" autocomplete="username" required pattern="[0-9]{1,10}"></label>
  <label class="f"><span>Passord</span><input name="pw" type="password" autocomplete="current-password" required></label><div class="err" id="lerr"></div>
  <button class="btn wide">Logg inn</button></form><p class="note" style="text-align:center;margin-top:16px">Glemt passord? Kontakt administrator.</p></div></div>`;
}

// ---------- ark (bottom sheets) ----------
async function openSheet(fn, liveSheet = false) { S.sheetFn = fn; S.sheetLive = liveSheet; await renderSheet(); }
async function renderSheet() {
  const el = $('#sheet'), y = el.querySelector('.panel')?.scrollTop;
  el.innerHTML = `<div class="panel" role="dialog" aria-modal="true"><div class="grab"></div>${await S.sheetFn()}</div>`;
  el.hidden = false; if (y) el.querySelector('.panel').scrollTop = y;
  if (!S.sheetLive) el.querySelector('input:not([type=hidden]),select,textarea')?.focus({ preventScroll: true });
}
function closeSheet() { $('#sheet').hidden = true; $('#sheet').innerHTML = ''; S.sheetFn = null; }
const sheetHead = t => `<div class="head"><h3 style="font-size:20px">${t}</h3><button class="btn ghost" data-act="close">Lukk</button></div>`;
const field = (label, input) => `<label class="f"><span>${label}</span>${input}</label>`;

async function sheetDay(ds) {
  const all = (await monthShifts(parseYmd(ds))).filter(s => s.date === ds);
  const mine = all.filter(s => s.employee_id === S.uid && s.published);
  const ent = S.entries.filter(e => e.date === ds);
  let html = sheetHead(fmtDay(ds));
  if (!ADMIN) html += mine.length ? mine.map(s => {
    const [l, c] = status(s, all), a = absFor(s.id);
    return `<div class="card" style="margin-bottom:10px"><div style="display:flex;justify-content:space-between;align-items:center"><div><div class="muted small">Din vakt</div><div style="font-size:24px;font-weight:700" class="num">${plan(s)}</div><div>${ROLE[s.role]}${s.break_min ? ` · pause ${s.break_min} min` : ''}</div></div>${chip(l, c)}</div>${s.notes ? `<p class="small muted" style="margin-top:6px">${esc(s.notes)}</p>` : ''}${extras(s.id).map(x => `<p style="margin-top:6px">${chip('+ ' + x.name + ': ' + addonTxt(x), 'green')}</p>`).join('')}${a ? `<p class="small muted" style="margin-top:6px">Fravær meldt (${ABS[a.type]}) · ${a.status === 'mottatt' ? 'mottatt av leder' : 'venter på leder'}</p>` : ''}
    ${live(s) && ds >= today() ? `<div class="btns" style="margin-top:12px"><button class="btn sm sec" data-act="absence" data-id="${s.id}">Meld fravær</button><button class="btn sm sec" data-act="swap" data-id="${s.id}">Be om vaktbytte</button></div>` : ''}
    ${live(s) && ds <= today() && !ent.some(e => e.shift_id === s.id) ? `<button class="btn sm" style="margin-top:10px" data-act="entry" data-shift="${s.id}">Registrer timer</button>` : ''}</div>`;
  }).join('') : `<div class="card" style="margin-bottom:10px"><b>Du har fri</b></div>`;
  if (!ADMIN) html += ent.map(e => `<div class="card" style="margin-bottom:10px"><div class="muted small">Registrert arbeidstid</div><b class="num">${hm(new Date(e.clock_in))}–${e.clock_out ? hm(new Date(e.clock_out)) : 'pågår'}</b> ${chip(...TE[e.status])}</div>`).join('');
  html += `<h2 style="margin-top:18px">Bemanning</h2>` + await staffing(ds);
  if (S.me.is_admin) html += `<div class="btns" style="margin-top:16px"><button class="btn" data-act="editShift" data-date="${ds}">+ Legg til vakt</button><button class="btn sec" data-act="editShift" data-date="${ds}" data-kind="ekstra">+ Ekstra person</button></div>`;
  return html;
}

function sheetAbsence(preId) {
  const t = today(), list = S.myShifts.filter(s => live(s) && s.date >= t).slice(0, 20);
  return sheetHead('Meld fravær') + `<form data-form="absence">
  <h3 style="margin-bottom:6px">Hvilke vakter gjelder det?</h3><div class="list" style="margin-bottom:14px">${list.map(s => `<label class="check"><input type="checkbox" name="shift" value="${s.id}" ${s.id === preId || (!preId && s === list[0]) ? 'checked' : ''}><div class="grow"><b>${fmtDay(s.date)}</b><div class="small muted">${plan(s)} · ${ROLE[s.role]}</div></div></label>`).join('') || '<div class="empty small">Du har ingen kommende vakter</div>'}</div>
  <h3 style="margin-bottom:6px">Type fravær</h3><div class="list" style="margin-bottom:14px">${Object.entries(ABS).map(([k, l], i) => `<label class="check"><input type="radio" name="type" value="${k}" ${i ? '' : 'checked'}>${l}</label>`).join('')}</div>
  ${field('Melding til leder (valgfritt)', '<textarea name="note" maxlength="500" placeholder="Kun synlig for administrator"></textarea>')}
  <p class="note" style="margin:-4px 0 14px">Kollegaer ser bare at du har fravær – aldri årsak eller melding.</p>
  <button class="btn wide" ${list.length ? '' : 'disabled'}>Send fraværsmelding</button></form>`;
}
function sheetSwap(id) {
  const s = S.myShifts.find(x => x.id === id);
  return sheetHead('Be om vaktbytte') + `<form data-form="swap"><input type="hidden" name="shift" value="${id}"><div class="card" style="margin-bottom:14px"><b>${fmtDay(s.date)}</b><div class="muted">${plan(s)} · ${ROLE[s.role]}</div></div>
  ${field('Hvem kan ta vakten? (valgfritt)', `<select name="to">${empOpts(null, s.role, 'Vet ikke – leder finner noen')}</select>`)}
  ${field('Melding (valgfritt)', '<textarea name="msg" maxlength="500"></textarea>')}<button class="btn wide">Send forespørsel</button></form>`;
}
function sheetEntry(id, shiftId) {
  const e = id && S.entries.find(x => x.id === id), s = S.myShifts.find(x => x.id === (e?.shift_id || shiftId));
  const lock = e && e.status !== 'registrert';
  const date = e?.date || s?.date || today();
  const start = e ? hm(new Date(e.clock_in)) : t5(s?.start_time) || '', end = e?.clock_out ? hm(new Date(e.clock_out)) : (e ? '' : t5(s?.end_time) || '');
  const opts = S.myShifts.filter(x => x.date >= ymd(addDays(new Date(), -45)) && x.date <= today() && live(x) && !S.entries.some(y => y.shift_id === x.id));
  return sheetHead(e ? 'Registrering' : 'Registrer arbeidstid') + `<form data-form="entry"><input type="hidden" name="id" value="${e?.id || ''}">
  ${lock ? `<p class="card small" style="margin-bottom:14px">Denne registreringen er ${TE[e.status][0].toLowerCase()} og kan bare endres av administrator.${e.admin_note ? '<br>Merknad: ' + esc(e.admin_note) : ''}</p>` : ''}
  <fieldset ${lock ? 'disabled' : ''} style="border:0;padding:0;margin:0">
  ${e ? '' : field('Vakt', `<select name="shift" required><option value="">Velg vakt</option>${opts.map(x => `<option value="${x.id}" ${x.id === s?.id ? 'selected' : ''}>${fmtDay(x.date, { weekday: 'short', day: 'numeric', month: 'short' })} · ${plan(x)}</option>`).join('')}</select>`)}
  ${field('Dato', `<input type="date" name="date" value="${date}" required>`)}
  <div class="grid2">${field('Startet', `<input type="time" name="start" value="${start}" required>`)}${field('Sluttet', `<input type="time" name="end" value="${end}" ${e && !e.clock_out ? '' : 'required'}>`)}</div>
  ${field('Pause (minutter)', `<input type="number" name="break" min="0" max="240" value="${e?.break_min ?? s?.break_min ?? 0}" inputmode="numeric">`)}
  ${e?.planned_start ? `<p class="note" style="margin:-4px 0 12px">Planlagt ${t5(e.planned_start)}–${t5(e.planned_end)}</p>` : ''}
  <div class="err" id="eerr"></div><button class="btn wide">Lagre</button></fieldset>
  ${e && !lock ? '<button type="button" class="btn danger wide" style="margin-top:8px" data-act="delEntry" data-id="' + e.id + '">Slett registrering</button>' : ''}</form>`;
}
function sheetNotifs() {
  return sheetHead('Varsler') + `<div class="list">${S.notifs.map(n => `<div class="row"><span class="dot" style="background:${n.read ? 'var(--line)' : 'var(--acc)'}"></span><div class="grow"><b>${esc(n.title)}</b><div class="small muted">${esc(n.body)}</div><div class="small muted">${new Date(n.created_at).toLocaleString('nb-NO', { dateStyle: 'medium', timeStyle: 'short' })}</div></div></div>`).join('') || '<div class="empty small">Ingen varsler</div>'}</div>`;
}
async function sheetShift(id, date, kind = 'ordinar') {
  const s = id ? (await monthShifts(S.month)).concat(S.upcoming).find(x => x.id === id) || (await q(sb.from('shifts').select('*').eq('id', id).single())) : null;
  const d = s?.date || date || ymd(S.month);
  const monthPublished = (await monthShifts(parseYmd(d))).some(x => x.published);
  const a = s && absFor(s.id);
  return sheetHead(s ? 'Rediger vakt' : kind === 'ekstra' ? 'Ekstra person' : 'Ny vakt') + `<form data-form="shift"><input type="hidden" name="id" value="${s?.id || ''}"><input type="hidden" name="kind" value="${s?.kind || kind}">
  ${s && !s.published ? '<p class="chip amber" style="margin-bottom:12px">Ikke publisert</p>' : ''}
  ${s && s.status !== 'aktiv' ? `<p class="card small" style="margin-bottom:12px">${status(s, S.upcoming.concat(S.mc[mkey(parseYmd(s.date))] || []))[0]}${a ? ' · meldt ' + new Date(a.created_at).toLocaleString('nb-NO', { dateStyle: 'short', timeStyle: 'short' }) + (a.note ? ' · «' + esc(a.note) + '»' : '') : ''}</p>` : ''}
  ${await (async () => { const codes = await shiftCodes(), cur = s?.notes?.match(/^Kode (\S+)/)?.[1] || ''; const byRole = ROLES.map(r => [r, Object.entries(codes).filter(([, x]) => x.role === r).sort((a, b) => a[1].start.localeCompare(b[1].start) || a[0].localeCompare(b[0], 'nb', { numeric: true }))]).filter(([, xs]) => xs.length);
    return `<div class="f"><span class="small muted" style="display:block;margin:0 0 6px 4px">Vaktkode – trykk for å fylle inn tid og rolle</span>
    <div class="codes">${byRole.map(([r, xs]) => `<div class="codes-h"><span class="dot ${r}"></span>${ROLE[r]}</div><div class="codes-g">${xs.map(([c, x]) => `<button type="button" class="code" data-act="pickCode" data-c="${esc(c)}" aria-pressed="${c === cur.toUpperCase()}"><b>${esc(c)}</b><span>${x.start}–${x.end}</span></button>`).join('')}</div>`).join('')}</div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin:2px 2px 0"><span class="small muted">${cur && !codes[cur.toUpperCase()] ? `Ukjent kode «${esc(cur)}» – velg en kode over` : ''}</span><button type="button" class="btn ghost sm" data-act="pickCode" data-c="">Ingen kode</button></div>
    <input type="hidden" name="code" value="${esc(codes[cur.toUpperCase()] ? cur.toUpperCase() : '')}" data-act-input="code"></div>`; })()}
  ${field('Ansatt', `<select name="emp" data-act-change="empRole">${empOpts(s?.employee_id, s?.role, 'Ubesatt', new Set(), wishersOn(d))}</select>`)}
  ${s?.employee_id && wishersOn(d).has(s.employee_id) ? `<p class="chip amber" style="margin:-4px 0 12px">✱ ${esc(firstName(name(s.employee_id)))} har ønsket fri denne dagen</p>` : ''}
  <div class="grid2">${field('Dato', `<input type="date" name="date" value="${d}" required>`)}${field('Rolle', `<select name="role">${roleOpts(s?.role || 'servitor')}</select>`)}</div>
  <div class="grid2">${field('Start', `<input type="time" name="start" value="${t5(s?.start_time) || '16:00'}" required>`)}${field('Slutt', `<input type="time" name="end" value="${t5(s?.end_time) || '22:00'}" required>`)}</div>
  ${field('Pause (minutter)', `<input type="number" name="break" min="0" max="240" value="${s?.break_min ?? 0}" inputmode="numeric">`)}
  ${field('Notat', `<input name="notes" maxlength="500" value="${esc((s?.notes || '').replace(/^Kode \S+\s*·?\s*/, ''))}">`)}
  ${s ? '' : `<div class="f"><span class="small muted" style="display:block;margin:0 0 6px 4px">Gjenta på disse ukedagene ut måneden</span><div class="days7">${WD.map((w, i) => `<label>${w}<input type="checkbox" name="repeat" value="${i + 1}"></label>`).join('')}</div></div>
  <label class="check" style="border:0"><input type="checkbox" name="publish" ${kind === 'ekstra' ? 'checked' : ''}>Publiser med en gang<span class="small muted" style="display:block">Ellers lagres vakten som utkast – ansatte ser den ikke før du publiserer</span></label>`}
  <button class="btn wide" style="margin-top:6px">${s ? 'Lagre endringer' : 'Legg til'}</button></form>
  ${s ? `<h3 style="margin:20px 0 8px">Bemanning</h3><div class="btns">
    ${live(s) && s.employee_id ? `<button class="btn sm sec" data-act="adminAbs" data-id="${s.id}" data-t="syk">Syk</button><button class="btn sm sec" data-act="adminAbs" data-id="${s.id}" data-t="kan_ikke">Kan ikke møte</button>` : ''}
    ${s.status !== 'avlyst' ? `<button class="btn sm sec" data-act="cover" data-id="${s.id}">Ny person overtar</button>` : ''}
    ${a ? `<button class="btn sm sec" data-act="delAbs" data-id="${a.id}">Angre fravær</button>` : ''}
    ${s.status !== 'avlyst' ? `<button class="btn sm sec" data-act="cancelShift" data-id="${s.id}">Avlys</button>` : `<button class="btn sm sec" data-act="reactivate" data-id="${s.id}">Gjenopprett</button>`}
    <button class="btn sm danger" data-act="delShift" data-id="${s.id}">Slett</button></div>
    <p class="note">Ved fravær og bytter beholdes den opprinnelige vakten i historikken. Registrerte timer påvirkes ikke av endringer i vaktplanen.</p>
    <h3 style="margin:20px 0 8px">Tillegg på denne vakten</h3>
    <div class="list" style="margin-bottom:10px">${extras(s.id).map(a => `<div class="row"><div class="grow"><b>${esc(a.name)}</b><div class="small muted">${addonTxt(a)}</div></div><button class="btn sm sec" data-act="delAddon" data-id="${a.id}">Fjern</button></div>`).join('') || '<div class="empty small">Ingen tillegg</div>'}</div>
    <form data-form="addon"><input type="hidden" name="shift" value="${s.id}">
    ${field('Navn på tillegget', `<input name="name" required maxlength="60" value="${/-01-01$|-05-17$|-12-2[456]$|-12-31$/.test(s.date) ? 'Helligdagstillegg' : ''}" placeholder="F.eks. Helligdagstillegg">`)}
    <div class="grid2">${field('Type', `<select name="kind">${Object.entries(ADDON).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>`)}${field('Beløp / prosent', '<input type="number" name="amount" min="0" step="0.01" inputmode="decimal" required>')}</div>
    <label class="check" style="border:0"><input type="checkbox" name="allday">Legg på alle vakter ${esc(fmtDay(s.date, { day: 'numeric', month: 'long' }))}</label>
    <button class="btn sec wide">Legg til tillegg</button></form>
    <p class="note">Tillegget er bare synlig for den ansatte og administrator, og følger med hvis noen andre overtar vakten.</p>` : ''}`;
}
function sheetCover(id) {
  const s = S.upcoming.find(x => x.id === id) || Object.values(S.mc).flat().find(x => x.id === id);
  return sheetHead('Hvem overtar?') + `<form data-form="cover"><input type="hidden" name="id" value="${id}">${s ? `<div class="card" style="margin-bottom:14px"><b>${fmtDay(s.date)}</b><div class="muted">${plan(s)} · ${ROLE[s.role]} · opprinnelig ${esc(name(s.employee_id))}</div></div>` : ''}
  ${field('Ansatt', `<select name="emp" required>${empOpts(S.coverEmp || null, s?.role, 'Velg ansatt', new Set(S.avail.filter(a => a.date === s?.date).map(a => a.employee_id)), wishersOn(s?.date))}</select>`)}<p class="note" style="margin:-4px 0 12px">✓ = har meldt seg tilgjengelig denne dagen.</p><button class="btn wide">Registrer</button></form>`;
}
function sheetSwapDecide(id) {
  const r = S.swaps.find(x => x.id === id);
  return sheetHead('Vaktbytte') + `<form data-form="swapDecide"><input type="hidden" name="id" value="${id}"><div class="card" style="margin-bottom:14px"><b>${esc(name(r.from_employee))}</b><div class="muted">${r.shift ? `${fmtDay(r.shift.date)} · ${plan(r.shift)} · ${ROLE[r.shift.role]}` : ''}</div>${r.message ? `<p class="small" style="margin-top:6px">«${esc(r.message)}»</p>` : ''}</div>
  ${field('Hvem tar over?', `<select name="emp">${empOpts(r.to_employee, r.shift?.role, 'Velg ansatt')}</select>`)}
  <div class="btns"><button class="btn" style="flex:1" name="ok" value="1">Godkjenn</button><button class="btn danger" style="flex:1" name="ok" value="0">Avslå</button></div></form>`;
}
function sheetEmp(id) {
  const e = id && S.emps.find(x => x.id === id);
  return sheetHead(e ? esc(e.full_name) : 'Ny ansatt') + `<form data-form="emp"><input type="hidden" name="id" value="${e?.id || ''}">
  ${field('Fullt navn', `<input name="name" required minlength="2" maxlength="100" value="${esc(e?.full_name)}">`)}
  <div class="grid2">${field('Ansattnr', `<input name="nr" inputmode="numeric" pattern="[0-9]{1,10}" value="${esc(e?.ansattnr)}" ${e ? 'disabled' : ''} placeholder="Valgfritt">`)}${field('Stilling', `<select name="pos">${roleOpts(e?.position || 'servitor')}</select>`)}</div>
  ${field('Timelønn (kr)', `<input type="number" name="rate" min="0" step="0.01" inputmode="decimal" value="${e ? S.wages[e.id] ?? '' : ''}" placeholder="Ikke satt">`)}
  ${e ? '' : field('Startpassord (tomt = ingen innlogging ennå)', '<input name="pw" type="text" minlength="8" autocomplete="off">')}
  <div class="err" id="emperr"></div><button class="btn wide">${e ? 'Lagre' : 'Opprett ansatt'}</button></form>
  ${e && !e.has_login ? `<h3 style="margin:20px 0 8px">Gi innlogging</h3><form data-form="grant"><input type="hidden" name="id" value="${e.id}"><div class="grid2">${field('Ansattnr', `<input name="nr" inputmode="numeric" pattern="[0-9]{1,10}" required value="${esc(e.ansattnr)}">`)}${field('Startpassord', '<input name="pw" type="text" minlength="8" required autocomplete="off">')}</div><div class="err" id="granterr"></div><button class="btn sec wide">Gi innlogging</button></form>
  ${e.id !== S.me.employee_id ? `<button class="btn ${e.active ? 'danger' : 'sec'} wide" style="margin-top:10px" data-act="setActive" data-id="${e.id}" data-v="${e.active ? 0 : 1}">${e.active ? 'Deaktiver ansatt' : 'Aktiver ansatt'}</button>${e.active ? '' : `<button class="btn danger wide" style="margin-top:8px" data-act="delEmp" data-id="${e.id}">Slett ansatt permanent</button>`}` : ''}` : ''}
  ${e ? adminSection(e) : ''}
  ${e?.has_login ? `<h3 style="margin:20px 0 8px">Tilgang til ansattappen</h3><form data-form="resetpw" class="btns"><input type="hidden" name="id" value="${e.id}"><input name="pw" type="text" minlength="8" required placeholder="Nytt passord" autocomplete="off" style="flex:1"><button class="btn sec">Sett passord</button></form>
  ${e.id !== S.me.employee_id ? `<button class="btn ${e.active ? 'danger' : 'sec'} wide" style="margin-top:10px" data-act="setActive" data-id="${e.id}" data-v="${e.active ? 0 : 1}">${e.active ? 'Deaktiver ansatt' : 'Aktiver ansatt'}</button>${e.active ? '' : `<button class="btn danger wide" style="margin-top:8px" data-act="delEmp" data-id="${e.id}">Slett ansatt permanent</button>`}` : ''}` : ''}`;
}
function adminSection(e) {
  const a = S.admins.find(x => x.employee_id === e.id);
  if (a) return `<h3 style="margin:20px 0 8px">Administratortilgang</h3><button class="row card" style="width:100%;border:0;text-align:left;cursor:pointer" data-act="adminProfile" data-id="${a.id}"><span class="admtag">${esc(a.admin_nr)}</span><div class="grow"><b>${LEVEL[a.level]}</b><div class="small muted">Egen administratorinnlogging</div></div>${a.active ? chip('Aktiv', 'green') : chip('Deaktivert', 'grey')}</button>`;
  return S.me.level === 'hoved' && e.active ? `<h3 style="margin:20px 0 8px">Administratortilgang</h3><button class="btn sec wide" data-act="newAdmin" data-emp="${e.id}">Gi administratortilgang (ny Admin-ID)</button>` : '';
}
function sheetNewAdmin(empId) {
  const cand = S.emps.filter(e => e.active && !S.admins.some(a => a.employee_id === e.id));
  return sheetHead('Ny administrator') + `<form data-form="newAdmin">
  ${field('Person (ansatt i avdeling 307)', `<select name="emp" required><option value="">Velg ansatt</option>${cand.map(e => `<option value="${e.id}" ${e.id === empId ? 'selected' : ''}>${esc(e.full_name)} · ${ROLE[e.position]}</option>`).join('')}</select>`)}
  ${field('Administratorpassord (minst 10 tegn)', '<input name="pw" type="text" minlength="10" required autocomplete="off">')}
  <p class="note" style="margin:-4px 0 12px">Admin-ID lages automatisk (ADM-307-…). Den er ny og separat fra ansattnummeret, og gir bare tilgang til Peppes 307 Admin.</p>
  <div class="err" id="naerr"></div><button class="btn wide">Opprett administrator</button></form>`;
}
function sheetAdminProfile(id) {
  const a = S.admins.find(x => x.id === id), self = id === S.uid, boss = S.me.level === 'hoved';
  return sheetHead(esc(a.admin_nr)) + `<div class="card" style="margin-bottom:14px"><div class="kv"><span>Person</span><b>${esc(name(a.employee_id))}</b></div><div class="kv"><span>Nivå</span><b>${LEVEL[a.level]}</b></div><div class="kv"><span>Status</span><b>${a.active ? 'Aktiv' : 'Deaktivert'}</b></div><div class="kv"><span>Opprettet</span><b>${new Date(a.created_at).toLocaleDateString('nb-NO')}${a.created_by ? ' av ' + esc(actorName(a.created_by)) : ''}</b></div></div>
  ${boss ? `<h3 style="margin-bottom:8px">Nytt administratorpassord</h3><form data-form="adminPw" class="btns"><input type="hidden" name="id" value="${id}"><input name="pw" type="text" minlength="10" required placeholder="Minst 10 tegn" autocomplete="off" style="flex:1"><button class="btn sec">Sett</button></form>
  ${self ? '' : `<button class="btn ${a.active ? 'danger' : 'sec'} wide" style="margin-top:14px" data-act="adminActive" data-id="${id}" data-v="${a.active ? 0 : 1}">${a.active ? 'Deaktiver administratortilgang' : 'Aktiver administratortilgang'}</button><p class="note">Ansattkontoen til personen påvirkes ikke.</p>`}` : '<p class="note">Kun hovedadministrator kan endre administratortilgang.</p>'}`;
}
async function sheetEntryAdmin(id) {
  const e = Object.values(S.ec).flat().find(x => x.id === id) || await q(sb.from('time_entries').select('*').eq('id', id).single());
  return sheetHead(esc(name(e.employee_id))) + `<form data-form="entryAdmin"><input type="hidden" name="id" value="${id}">
  <p class="muted" style="margin-bottom:12px">${fmtDay(e.date)} · ${e.planned_start ? `planlagt ${t5(e.planned_start)}–${t5(e.planned_end)}` : 'uten planlagt vakt'} · ${chip(...TE[e.status])}</p>
  ${field('Dato', `<input type="date" name="date" value="${e.date}" required>`)}
  <div class="grid2">${field('Startet', `<input type="time" name="start" value="${hm(new Date(e.clock_in))}" required>`)}${field('Sluttet', `<input type="time" name="end" value="${e.clock_out ? hm(new Date(e.clock_out)) : ''}" required>`)}</div>
  ${field('Pause (minutter)', `<input type="number" name="break" min="0" max="240" value="${e.break_min}">`)}
  ${field('Merknad til ansatt', `<input name="note" maxlength="500" value="${esc(e.admin_note)}">`)}
  <div class="err" id="aerr"></div>
  <div class="btns"><button class="btn" style="flex:1" name="st" value="godkjent">Godkjenn</button><button class="btn sec" style="flex:1" name="st" value="korrigert">Lagre korrigering</button></div></form>
  <button class="btn danger wide" style="margin-top:8px" data-act="delEntry" data-id="${id}">Slett registrering</button>`;
}
function sheetCopy() {
  const ws = ymd(weekStart(S.month)), prev = new Date(S.month.getFullYear(), S.month.getMonth() - 1, 1);
  return sheetHead('Kopier vaktplan') + `<form data-form="copyWeek"><h3 style="margin-bottom:8px">Kopier en uke</h3>
  <div class="grid2">${field('Fra uken med dato', `<input type="date" name="from" value="${ymd(addDays(parseYmd(ws), -7))}" required>`)}${field('Til uken med dato', `<input type="date" name="to" value="${ws}" required>`)}</div><button class="btn wide sec">Kopier uke</button></form>
  <form data-form="copyMonth" style="margin-top:22px"><h3 style="margin-bottom:8px">Kopier en hel måned</h3>
  ${field('Fra måned', `<input type="month" name="from" value="${mkey(prev)}" required>`)}${field(`Til måned`, `<input type="month" name="to" value="${mkey(S.month)}" required>`)}
  <p class="note" style="margin:-4px 0 12px">Vaktene legges på samme ukedag. Kopien blir upublisert, så du kan justere før du publiserer.</p><button class="btn wide sec">Kopier måned</button></form>`;
}
async function sheetBulkDel() {
  const t = today(), xs = (await monthShifts(S.month)).filter(s => s.date >= t && s.employee_id);
  const people = [...new Set(xs.map(s => s.employee_id))].sort((a, b) => name(a).localeCompare(name(b), 'nb'));
  const mine = xs.filter(s => s.employee_id === S.bulkEmp).sort((a, b) => a.date.localeCompare(b.date) || byStart(a, b));
  return sheetHead(`Fjern vakter i ${fmtMonth(S.month).toLowerCase()}`) + `
  ${field('Ansatt', `<select data-act-change="bulkEmp"><option value="">Velg ansatt</option>${people.map(id => `<option value="${id}" ${id === S.bulkEmp ? 'selected' : ''}>${esc(name(id))} (${xs.filter(s => s.employee_id === id).length})</option>`).join('')}</select>`)}
  ${S.bulkEmp ? `<form data-form="bulkDel">
    <div style="display:flex;justify-content:space-between;align-items:center;margin:4px 4px 6px"><b>${mine.length} vakter fra i dag</b><button type="button" class="btn ghost sm" data-act="bulkAll">Velg alle / ingen</button></div>
    <div class="list">${mine.map(s => `<label class="row check"><input type="checkbox" name="id" value="${s.id}" checked><div class="grow"><b>${fmtDay(s.date, { weekday: 'short', day: 'numeric', month: 'short' })}</b><div class="small muted num">${plan(s)} · ${ROLE[s.role]}${s.published ? '' : ' · utkast'}${live(s) ? '' : ' · ' + s.status}</div></div></label>`).join('')}</div>
    <label class="check" style="border:0"><input type="checkbox" name="notify" checked>Send ett samlet varsel til ${esc(firstName(name(S.bulkEmp)))}</label><p class="note" style="margin-top:0">Gjelder bare publiserte vakter. Utkast varsles aldri.</p>
    <button class="btn danger wide" style="margin-top:8px">Slett valgte vakter</button></form>` : '<p class="note">Velg hvem du vil fjerne vakter for. Vakter som har vært, kan ikke slettes her.</p>'}`;
}
async function sheetPublish() {
  const xs = (await monthShifts(S.month)).filter(s => !s.published), people = new Set(xs.map(s => s.employee_id).filter(Boolean));
  return sheetHead(`Publiser ${fmtMonth(S.month).toLowerCase()}`) + `<form data-form="publish">
  <div class="card" style="margin-bottom:12px"><div class="kv"><span>Utkast som publiseres</span><b>${xs.length} vakter</b></div><div class="kv"><span>Ansatte som får nye vakter</span><b>${people.size}</b></div></div>
  <label class="check"><input type="checkbox" name="notify" checked>Send varsel<span class="small muted" style="display:block">Hver person får ett samlet varsel, f.eks. «Ny vaktplan for januar – 12 nye vakter». Ingen varsel per vakt.</span></label>
  <button class="btn wide" style="margin-top:12px" ${xs.length ? '' : 'disabled'}>Publiser ${xs.length} vakter</button></form>
  <p class="note">Senere endringer i publiserte vakter (bytte, avlysning, ny tid) varsler bare den som berøres.</p>`;
}
function sheetPassword() {
  const min = ADMIN ? 10 : 8;
  return sheetHead(ADMIN ? 'Bytt administratorpassord' : 'Bytt passord') + `<form data-form="password">${field(`Nytt passord (minst ${min} tegn)`, `<input type="password" name="pw" minlength="${min}" required autocomplete="new-password">`)}${field('Gjenta', `<input type="password" name="pw2" minlength="${min}" required autocomplete="new-password">`)}<div class="err" id="perr"></div><button class="btn wide">Lagre</button></form>`;
}

// ---------- handlinger ----------
async function copyRange(pairs) {
  // pairs: [[kildedato, måldato], ...]
  const src = pairs.map(p => p[0]).sort(), dst = pairs.map(p => p[1]).sort();
  const [from, existing] = await Promise.all([
    q(sb.from('shifts').select('*').gte('date', src[0]).lte('date', src.at(-1)).eq('kind', 'ordinar').neq('status', 'avlyst')),
    q(sb.from('shifts').select('id', { count: 'exact' }).gte('date', dst[0]).lte('date', dst.at(-1))),
  ]);
  const active = new Set(S.emps.filter(e => e.active).map(e => e.id));
  const rows = pairs.flatMap(([a, b]) => from.filter(s => s.date === a && (!s.employee_id || active.has(s.employee_id))).map(s => ({
    employee_id: s.employee_id, date: b, start_time: s.start_time, end_time: s.end_time, role: s.role, break_min: s.break_min, notes: s.notes, published: false })));
  if (!rows.length) return toast('Fant ingen vakter å kopiere');
  if (existing.length && !confirm(`Det finnes allerede ${existing.length} vakter i målperioden. Kopiere ${rows.length} vakter i tillegg?`)) return;
  await q(sb.from('shifts').insert(rows));
  closeSheet(); toast(`${rows.length} vakter kopiert (upublisert)`); S.mc = {}; await render();
}

const A = {
  goDay: async d => { S.tab = 'bemanning'; S.day = d.d; scrollTo(0, 0); await render(); },
  cover: d => { S.coverEmp = null; return openSheet(() => sheetCover(d.id)); },
  coverWith: d => { S.coverEmp = d.emp; return openSheet(() => sheetCover(d.id)); },
  newAdmin: d => openSheet(() => sheetNewAdmin(d.emp)),
  adminProfile: d => openSheet(() => sheetAdminProfile(d.id)),
  adminActive: async d => {
    if (d.v === '0' && !confirm('Deaktivere administratortilgangen? Personens ansattkonto beholdes.')) return;
    await fn({ action: 'set_admin_active', admin_id: d.id, active: d.v === '1' }); closeSheet(); toast(d.v === '1' ? 'Administratortilgang aktivert' : 'Administratortilgang deaktivert'); await refresh();
  },
  pickCode: (d, btn) => {
    const f = btn.closest('form'); f.code.value = d.c; f.code.dispatchEvent(new Event('input', { bubbles: true }));
  },
  wish: async d => {
    const w = S.wishes.find(x => x.date === d.d);
    await q(w ? sb.from('day_off_wishes').delete().eq('id', w.id) : sb.from('day_off_wishes').insert({ date: d.d }));
    await refresh();
  },
  avail: async d => {
    const a = S.avail.find(x => x.date === d.d);
    await q(a ? sb.from('availability').delete().eq('id', a.id) : sb.from('availability').insert({ employee_id: S.uid, date: d.d }));
    toast(a ? 'Fjernet' : 'Du er meldt tilgjengelig'); await refresh();
  },
  offer: async d => {
    const s = S.upcoming.find(x => x.id === d.id);
    await q(sb.from('availability').upsert({ employee_id: S.uid, date: s.date, shift_id: s.id }, { onConflict: 'employee_id,date' }));
    toast('Leder har fått beskjed'); await refresh();
  },
  offerUndo: async d => { await q(sb.from('availability').delete().eq('id', d.id)); toast('Fjernet'); await refresh(); },
  tab: async d => { S.tab = d.v; if (d.sub) S.planSub = d.sub; if (d.sub === 'bemanning') S.day = today(); scrollTo(0, 0); await render(); },
  seg: async d => { S[d.k] = d.v; if (S.sheetFn && d.k === 'dayMode' && !$('#sheet').hidden) return renderSheet(); await render(); },
  mnav: async d => { const m = S[d.k]; S[d.k] = new Date(m.getFullYear(), m.getMonth() + +d.v, 1); await render(); },
  dnav: async d => { S.day = +d.v ? ymd(addDays(parseYmd(S.day), +d.v)) : today(); await render(); },
  day: d => openSheet(() => sheetDay(d.d), true),
  close: closeSheet,
  notifs: async () => {
    await openSheet(sheetNotifs, true);
    if (S.notifs.some(n => !n.read)) { await q(sb.from('notifications').update({ read: true }).eq('user_id', S.uid).eq('read', false)); S.notifs.forEach(n => (n.read = true)); await render(); }
  },
  absence: d => openSheet(() => sheetAbsence(d.id)),
  swap: d => openSheet(() => sheetSwap(d.id)),
  entry: d => openSheet(() => sheetEntry(d.id, d.shift)),
  entryAdmin: d => openSheet(() => sheetEntryAdmin(d.id)),
  editShift: d => openSheet(() => sheetShift(d.id, d.date, d.kind)),
  swapDecide: d => openSheet(() => sheetSwapDecide(d.id)),
  emp: d => openSheet(() => sheetEmp(d.id)),
  copy: () => openSheet(sheetCopy),
  password: () => openSheet(sheetPassword),
  logout: async () => { await pushOff(); await sb.auth.signOut(); },
  enableNotif: async () => {
    if (!pushOk()) return toast('På iPhone: Del → Legg til på Hjem-skjerm, og åpne appen derfra');
    if (Notification.permission === 'denied') return toast('Varsler er blokkert. Slå dem på i Innstillinger → Varslinger');
    try { toast(await pushSub(true) ? 'Varsler er slått på' : 'Varsler er ikke tillatt'); } catch (e) { console.error(e); toast('Kunne ikke slå på varsler'); }
    await render();
  },
  clockIn: async () => {
    if (openEntry()) return toast('Du er allerede stemplet inn');
    const t = today(), s = S.myShifts.find(x => x.date === t && live(x) && !S.entries.some(e => e.shift_id === x.id));
    if (!s) return toast('Du har ingen vakt å stemple inn på i dag');
    await q(sb.from('time_entries').insert({ shift_id: s.id, date: t, clock_in: new Date().toISOString(), role: s.role, break_min: 0 }));
    toast(`Stemplet inn ${hm(new Date())}`); await refresh();
  },
  clockOut: async () => {
    const e = openEntry(), s = S.myShifts.find(x => x.id === e.shift_id);
    openSheet(() => sheetHead('Stemple ut') + `<form data-form="clockOut"><input type="hidden" name="id" value="${e.id}"><p class="muted" style="margin-bottom:14px">Inn ${hm(new Date(e.clock_in))} · ut ${hm(new Date())}</p>${field('Pause (minutter)', `<input type="number" name="break" min="0" max="240" value="${s?.break_min ?? 0}" inputmode="numeric">`)}<button class="btn wide">Stemple ut</button></form>`);
  },
  delEntry: async d => { if (!confirm('Slette registreringen?')) return; await q(sb.from('time_entries').delete().eq('id', d.id)); closeSheet(); toast('Slettet'); await refresh(); },
  absOk: async d => { await q(sb.from('absences').update({ status: 'mottatt' }).eq('id', d.id)); toast('Fraværet er bekreftet'); await refresh(); },
  adminAbs: async d => {
    const s = await q(sb.from('shifts').select('*').eq('id', d.id).single());
    await q(sb.from('absences').insert({ shift_id: s.id, employee_id: s.employee_id, type: d.t, status: 'mottatt' }));
    toast('Fravær registrert'); closeSheet(); await refresh();
  },
  delAbs: async d => { await q(sb.from('absences').delete().eq('id', d.id)); toast('Fraværet er fjernet'); closeSheet(); await refresh(); },
  cancelShift: async d => { if (!confirm('Avlyse vakten? Den ansatte får beskjed.')) return; await q(sb.from('shifts').update({ status: 'avlyst' }).eq('id', d.id)); closeSheet(); toast('Vakten er avlyst'); await refresh(); },
  reactivate: async d => { await q(sb.from('shifts').update({ status: 'aktiv' }).eq('id', d.id)); closeSheet(); await refresh(); },
  delShift: async d => { if (!confirm('Slette vakten permanent? Registrerte timer beholdes. Bruk «Avlys» hvis den skal synes i historikken.')) return; await q(sb.from('shifts').delete().eq('id', d.id)); closeSheet(); toast('Vakten er slettet'); await refresh(); },
  publish: () => openSheet(sheetPublish),
  bulkDel: () => { S.bulkEmp = null; return openSheet(sheetBulkDel); },
  bulkEmp: async (d, el) => { S.bulkEmp = el.value || null; await renderSheet(); },
  bulkAll: (d, el) => { const cs = [...el.closest('form').querySelectorAll('[name=id]')], on = !cs.every(c => c.checked); cs.forEach(c => (c.checked = on)); },
  togglePast: async () => { S.showPast = !S.showPast; await render(); },
  unpublish: async () => {
    if (!confirm(`Gjøre kommende vakter i ${fmtMonth(S.month).toLowerCase()} om til utkast? De forsvinner fra de ansattes plan til du publiserer igjen. Ingen får varsel.`)) return;
    const n = await q(sb.rpc('unpublish_month', { p_year: S.month.getFullYear(), p_month: S.month.getMonth() + 1 }));
    toast(`${n} vakter er nå utkast`); await refresh();
  },
  approveAll: async () => {
    const ids = (await adminEntries(S.month)).filter(e => e.status === 'registrert' && done(e)).map(e => e.id);
    await q(sb.from('time_entries').update({ status: 'godkjent' }).in('id', ids)); toast(`${ids.length} registreringer godkjent`); await refresh();
  },
  setActive: async d => {
    if (d.v === '0' && !confirm('Deaktivere den ansatte? Personen kan ikke lenger logge inn. Historikken beholdes.')) return;
    await fn({ action: 'set_active', id: d.id, active: d.v === '1' }); closeSheet(); toast(d.v === '1' ? 'Aktivert' : 'Deaktivert'); await refresh();
  },
  delEmp: async d => {
    const e = S.emps.find(x => x.id === d.id);
    const [sh, te] = await Promise.all([
      sb.from('shifts').select('id', { count: 'exact', head: true }).eq('employee_id', d.id),
      sb.from('time_entries').select('id', { count: 'exact', head: true }).eq('employee_id', d.id)]);
    if (!confirm(`Slette ${e.full_name} permanent?\n\n• ${sh.count} vakter fjernes fra vaktlistene\n• ${te.count} timeføringer (lønnsgrunnlag) slettes\n• Fravær, ønsker og timelønn slettes\n\nDette kan ikke angres. Sørg for at lønnen er utbetalt først.`)) return;
    if (prompt(`Skriv navnet «${e.full_name}» for å bekrefte`)?.trim() !== e.full_name) return toast('Ikke slettet – navnet stemte ikke');
    const r = await fn({ action: 'delete_employee', id: d.id }); if (!r) return;
    closeSheet(); toast(`${e.full_name} er slettet`); await refresh();
  },
  delAddon: async d => { await q(sb.from('shift_addons').delete().eq('id', d.id)); toast('Tillegget er fjernet'); await refresh(); if (S.sheetFn) await renderSheet(); },
};
async function fn(body) {
  const { data, error } = await sb.functions.invoke('admin-users', { body });
  if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} toast(m); throw new Error(m); }
  return data;
}
const err = (id, m) => { const el = $('#' + id); if (el) el.textContent = m; else toast(m); };
function interval(date, start, end) { const a = at(date, start); const b = at(date, end); if (b <= a) b.setDate(b.getDate() + 1); return [a.toISOString(), b.toISOString()]; }

const F = {
  login: async f => {
    const id = f.get('nr').trim();
    if (ADMIN && !/^ADM-307-\d{3,}$/i.test(id)) return err('lerr', 'Admin-ID har formen ADM-307-001');
    const { error } = await sb.auth.signInWithPassword({ email: ADMIN ? adminEmail(id) : authEmail(id), password: f.get('pw') });
    if (error) err('lerr', ADMIN ? 'Feil Admin-ID eller passord' : 'Feil ansattnr eller passord');
  },
  newAdmin: async f => {
    let r; try { r = await fn({ action: 'create_admin', employee_id: f.get('emp'), password: f.get('pw') }); } catch (e) { return err('naerr', e.message); }
    await refresh();
    await openSheet(() => sheetHead('Administrator opprettet') + `<div class="card" style="text-align:center"><div class="muted small">Ny Admin-ID</div><div style="font-size:30px;font-weight:700;letter-spacing:.02em;margin:6px 0">${esc(r.admin_nr)}</div><div class="small muted">for ${esc(name(f.get('emp')))}</div></div><p class="note">Gi personen Admin-ID og passord. Innlogging skjer i Peppes 307 Admin (/admin/), ikke i ansattappen.</p><button class="btn wide" data-act="close">Ferdig</button>`);
  },
  adminPw: async f => { await fn({ action: 'reset_admin_password', admin_id: f.get('id'), password: f.get('pw') }); toast('Administratorpassordet er satt'); closeSheet(); },
  absence: async f => {
    const ids = f.getAll('shift'); if (!ids.length) return toast('Velg minst én vakt');
    await q(sb.from('absences').insert(ids.map(id => ({ shift_id: id, employee_id: S.uid, type: f.get('type'), note: f.get('note') || null }))));
    closeSheet(); toast('Fraværet er meldt. Leder har fått beskjed.'); await refresh();
  },
  swap: async f => {
    await q(sb.from('swap_requests').insert({ shift_id: f.get('shift'), from_employee: S.uid, to_employee: f.get('to') || null, message: f.get('msg') || null }));
    closeSheet(); toast('Forespørselen er sendt til leder'); await refresh();
  },
  entry: async f => {
    const id = f.get('id'), date = f.get('date'), end = f.get('end');
    const [ci, co] = end ? interval(date, f.get('start'), end) : [toIso(date, f.get('start')), null];
    if (co && new Date(co) - new Date(ci) > 16 * 36e5) return err('eerr', 'Vakten kan ikke være lengre enn 16 timer');
    if (new Date(ci) > new Date(Date.now() + 5 * 6e4)) return err('eerr', 'Starttiden kan ikke være i fremtiden');
    const row = { date, clock_in: ci, clock_out: co, break_min: +f.get('break') || 0 };
    if (id) await q(sb.from('time_entries').update(row).eq('id', id));
    else { const s = S.myShifts.find(x => x.id === f.get('shift')); if (!s) return err('eerr', 'Velg vakten timene gjelder'); await q(sb.from('time_entries').insert({ ...row, shift_id: s.id, role: s.role })); }
    closeSheet(); toast('Arbeidstiden er lagret'); await refresh();
  },
  clockOut: async f => {
    await q(sb.from('time_entries').update({ clock_out: new Date().toISOString(), break_min: +f.get('break') || 0 }).eq('id', f.get('id')));
    closeSheet(); toast(`Stemplet ut ${hm(new Date())}`); await refresh();
  },
  shift: async f => {
    const id = f.get('id');
    const code = (f.get('code') || '').trim().toUpperCase(), rest = (f.get('notes') || '').replace(/^Kode \S+\s*·?\s*/, '').trim();
    const row = { employee_id: f.get('emp') || null, date: f.get('date'), start_time: f.get('start'), end_time: f.get('end'), role: f.get('role'), break_min: +f.get('break') || 0, notes: [code && 'Kode ' + code, rest].filter(Boolean).join(' · ') || null };
    if (id) { await q(sb.from('shifts').update(row).eq('id', id)); toast('Vakten er lagret'); }
    else {
      const days = f.getAll('repeat').map(Number); let dates = [row.date];
      if (days.length) {
        const d = parseYmd(row.date), end = mrange(d)[1]; dates = [];
        for (let x = d; ymd(x) <= end; x = addDays(x, 1)) if (days.includes(isoDow(x))) dates.push(ymd(x));
      }
      await q(sb.from('shifts').insert(dates.map(date => ({ ...row, date, kind: f.get('kind') || 'ordinar', published: !!f.get('publish') }))));
      toast(dates.length > 1 ? `${dates.length} vakter lagt til` : 'Vakten er lagt til');
    }
    closeSheet(); await refresh();
  },
  cover: async f => {
    if (!f.get('emp')) return toast('Velg en ansatt');
    await q(sb.rpc('assign_cover', { p_shift: f.get('id'), p_employee: f.get('emp') })); closeSheet(); toast('Registrert. Begge får varsel.'); await refresh();
  },
  swapDecide: async (f, sub) => {
    const ok = sub?.value === '1';
    if (ok && !f.get('emp')) return toast('Velg hvem som tar over');
    await q(sb.rpc('decide_swap', { p_id: f.get('id'), p_approve: ok, p_to: f.get('emp') || null })); closeSheet(); toast(ok ? 'Vaktbyttet er godkjent' : 'Forespørselen er avslått'); await refresh();
  },
  emp: async f => {
    const id = f.get('id'), rate = f.get('rate') === '' ? null : +f.get('rate');
    if (!id) {
      if (f.get('pw') && !f.get('nr').trim()) return err('emperr', 'Ansattnr trengs for å gi innlogging');
      try { await fn({ action: 'create', ansattnr: f.get('nr').trim(), full_name: f.get('name').trim(), position: f.get('pos'), hourly_rate: rate, password: f.get('pw') }); }
      catch (e) { return err('emperr', e.message); }
      toast('Ansatt opprettet');
    } else {
      const upd = { full_name: f.get('name').trim(), position: f.get('pos') };
      await q(sb.from('employees').update(upd).eq('id', id));
      if (rate != null) await q(sb.from('wages').upsert({ employee_id: id, hourly_rate: rate, updated_at: new Date().toISOString() }));
      toast('Lagret');
    }
    closeSheet(); await refresh();
  },
  grant: async f => {
    try { await fn({ action: 'grant_login', id: f.get('id'), ansattnr: f.get('nr').trim(), password: f.get('pw') }); }
    catch (e) { return err('granterr', e.message); }
    closeSheet(); toast('Innlogging opprettet'); await refresh();
  },
  resetpw: async f => { await fn({ action: 'reset_password', id: f.get('id'), password: f.get('pw') }); toast('Nytt passord er satt'); closeSheet(); },
  addon: async f => {
    const sid = f.get('shift'), row = { name: f.get('name').trim(), kind: f.get('kind'), amount: +f.get('amount') };
    if (!row.name || !(row.amount > 0)) return toast('Fyll inn navn og beløp');
    let ids = [sid];
    if (f.get('allday')) { const s = Object.values(S.mc).flat().concat(S.upcoming).find(x => x.id === sid) || await q(sb.from('shifts').select('*').eq('id', sid).single()); ids = [...new Set((await monthShifts(parseYmd(s.date))).filter(x => x.date === s.date && live(x) && x.employee_id).map(x => x.id))]; }
    await q(sb.from('shift_addons').insert(ids.map(shift_id => ({ shift_id, ...row }))));
    toast(ids.length > 1 ? `Tillegg lagt på ${ids.length} vakter` : 'Tillegget er lagt til'); await refresh(); if (S.sheetFn) await renderSheet();
  },
  entryAdmin: async (f, sub) => {
    const [ci, co] = interval(f.get('date'), f.get('start'), f.get('end'));
    await q(sb.from('time_entries').update({ date: f.get('date'), clock_in: ci, clock_out: co, break_min: +f.get('break') || 0, admin_note: f.get('note') || null, status: sub?.value || 'korrigert' }).eq('id', f.get('id')));
    closeSheet(); toast(sub?.value === 'godkjent' ? 'Godkjent' : 'Korrigert'); await refresh();
  },
  copyWeek: async f => {
    const a = weekStart(parseYmd(f.get('from'))), b = weekStart(parseYmd(f.get('to')));
    if (ymd(a) === ymd(b)) return toast('Velg to forskjellige uker');
    await copyRange(Array.from({ length: 7 }, (_, i) => [ymd(addDays(a, i)), ymd(addDays(b, i))]));
  },
  copyMonth: async f => {
    const [sy, sm] = f.get('from').split('-').map(Number), [ty, tm] = f.get('to').split('-').map(Number);
    const s0 = new Date(sy, sm - 1, 1), t0 = new Date(ty, tm - 1, 1), [sa, sb_] = mrange(s0);
    if (+s0 === +t0) return toast('Velg to forskjellige måneder');
    const off = Math.round((t0 - s0) / 6048e5) * 7, pairs = [];
    for (let x = t0; x.getMonth() === t0.getMonth(); x = addDays(x, 1)) {
      let src = addDays(x, -off);
      while (ymd(src) > sb_) src = addDays(src, -7);
      while (ymd(src) < sa) src = addDays(src, 7);
      pairs.push([ymd(src), ymd(x)]);
    }
    await copyRange(pairs);
  },
  bulkDel: async f => {
    const ids = f.getAll('id');
    if (!ids.length) return toast('Ingen vakter er valgt');
    if (!confirm(`Slette ${ids.length} vakter for ${name(S.bulkEmp)}? Dette kan ikke angres.`)) return;
    const n = await q(sb.rpc('delete_shifts', { p_ids: ids, p_notify: !!f.get('notify') }));
    closeSheet(); toast(`${n} vakter slettet`); await refresh();
  },
  publish: async f => {
    const n = await q(sb.rpc('publish_month', { p_year: S.month.getFullYear(), p_month: S.month.getMonth() + 1, p_notify: !!f.get('notify') }));
    closeSheet(); toast(`${n} vakter publisert${f.get('notify') ? ' – varsel sendt' : ' uten varsel'}`); await refresh();
  },
  password: async f => {
    if (f.get('pw') !== f.get('pw2')) return err('perr', 'Passordene er ikke like');
    const { error } = await sb.auth.updateUser({ password: f.get('pw') });
    if (error) return err('perr', error.message);
    closeSheet(); toast('Passordet er endret');
    if (S.mustPw) { await loadAll(); if (S.me) { subscribe(); pushSub(false).catch(() => { }); } await render(); }
  },
};

// ---------- hendelser ----------
let busy = false;
document.addEventListener('click', async ev => {
  if (ev.target.id === 'sheet') return closeSheet();
  const el = ev.target.closest('[data-act]'); if (!el || !A[el.dataset.act]) return;
  ev.preventDefault();
  try { await A[el.dataset.act](el.dataset, el); } catch (e) { console.error(e); }
});
document.addEventListener('submit', async ev => {
  const form = ev.target.closest('[data-form]'); if (!form) return;
  ev.preventDefault(); if (busy) return; busy = true;
  const btns = form.querySelectorAll('button'); btns.forEach(b => (b.disabled = true));
  try { await F[form.dataset.form](new FormData(form), ev.submitter); } catch (e) { console.error(e); }
  finally { busy = false; btns.forEach(b => (b.disabled = false)); }
});
document.addEventListener('change', ev => {
  if (ev.target.dataset.actChange === 'bulkEmp') return A.bulkEmp(ev.target.dataset, ev.target);
  if (ev.target.dataset.actChange !== 'empRole') return;
  const e = S.emps.find(x => x.id === ev.target.value), role = ev.target.form.role;
  if (e && role) role.value = e.position;
});
document.addEventListener('input', ev => {
  if (ev.target.dataset.actInput !== 'code' || !S.codes) return;
  const x = S.codes[ev.target.value.trim().toUpperCase()], f = ev.target.form;
  if (x) { f.start.value = x.start; f.end.value = x.end; f.role.value = x.role; }
  f.querySelectorAll('.code').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === ev.target.value.trim().toUpperCase()));
});
document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });
setInterval(() => { const el = $('#elapsed'), e = S.me && openEntry(); if (el && e) el.textContent = hmin(Math.round((Date.now() - new Date(e.clock_in)) / 60000)); }, 30000);

// Sanntid: alle endringer i databasen (som brukeren har lov å se) laster data på nytt
let rt, channel;
function subscribe() {
  channel?.unsubscribe();
  channel = sb.channel('db').on('postgres_changes', { event: '*', schema: 'public' }, p => {
    if (p.table === 'notifications' && p.eventType === 'INSERT' && p.new.user_id === S.uid) {
      toast(p.new.title);
    }
    clearTimeout(rt); rt = setTimeout(refresh, 400);
  }).subscribe();
}
// Ny versjon publisert? Last inn på nytt (unngår at iPhone viser en gammel lagret kopi)
const APP_V = new URL(import.meta.url).searchParams.get('v');
async function checkUpdate() {
  try {
    const v = (await (await fetch('./index.html?nc=' + Date.now(), { cache: 'no-store' })).text()).match(/app\.js\?v=(\d+)/)?.[1];
    if (v && APP_V && v !== APP_V) location.replace(location.pathname + '?v=' + v);
  } catch { }
}
checkUpdate();
document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkUpdate(); if (S.me) refresh(); } });

sb.auth.onAuthStateChange((event, session) => {
  setTimeout(async () => { // utenfor auth-låsen
    if (!session) { S.me = null; S.uid = null; channel?.unsubscribe(); closeSheet(); return render(); }
    if (S.uid === session.user.id && event !== 'SIGNED_IN') return;
    if (S.uid === session.user.id && S.me) return;
    S.uid = session.user.id; await loadAll(); if (S.me && !S.mustPw) { subscribe(); pushSub(false).catch(() => { }); } await render();
  });
});
