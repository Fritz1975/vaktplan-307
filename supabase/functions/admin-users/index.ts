// Bruker- og administratoradministrasjon for avdeling 307. Kjører med service-nøkkel på serveren;
// kun en aktiv administratorprofil (egen Admin-ID-innlogging) slipper til.
import { createClient } from "npm:@supabase/supabase-js@2.119.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Interne e-poster bak innloggingene (må være lik i app.js). Ansatt og administrator er separate kontoer.
const authEmail = (nr: string) => `ansatt${nr}@peppes307.invalid`;
const adminEmail = (adminNr: string) => `${adminNr.toLowerCase()}@admin.peppes307.invalid`;
const POSITIONS = ["sjafor", "kokk", "servitor"];
const ADMIN_PW_MIN = 10;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return json({ error: "Ikke innlogget" }, 401);
  const { data: me } = await sb.from("admin_profiles").select("id, employee_id, level, active, must_change_pw, employee:employees(active)").eq("id", user.id).maybeSingle();
  // deno-lint-ignore no-explicit-any
  if (!me?.active || me.must_change_pw || !(me.employee as any)?.active) return json({ error: "Kun administrator" }, 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Ugyldig forespørsel" }, 400); }
  const pw = String(b.password ?? "");
  // Handlinger med service-nøkkel får ingen auth.uid() i databasen, så de loggføres her med riktig utfører
  const log = (action: string, rowId: string, data: Record<string, unknown> = {}) =>
    sb.from("audit_log").insert({ table_name: "tilgang", row_id: rowId, action, actor: user.id, new_data: data });

  // ---------- administratorprofiler ----------
  if (["create_admin", "set_admin_active", "reset_admin_password"].includes(String(b.action))) {
    if (me.level !== "hoved") return json({ error: "Kun hovedadministrator kan endre administratortilgang" }, 403);

    if (b.action === "create_admin") {
      const empId = String(b.employee_id ?? "");
      if (pw.length < ADMIN_PW_MIN) return json({ error: `Administratorpassord må ha minst ${ADMIN_PW_MIN} tegn` }, 400);
      const { data: emp } = await sb.from("employees").select("id, active, full_name").eq("id", empId).maybeSingle();
      if (!emp?.active) return json({ error: "Fant ingen aktiv ansatt" }, 404);
      const { data: has } = await sb.from("admin_profiles").select("admin_nr").eq("employee_id", empId).maybeSingle();
      if (has) return json({ error: `Personen har allerede Admin-ID ${has.admin_nr}` }, 409);
      const { data: nr, error: e0 } = await sb.rpc("next_admin_nr");
      if (e0 || !nr) return json({ error: "Kunne ikke lage Admin-ID" }, 500);
      const { data: au, error: e1 } = await sb.auth.admin.createUser({ email: adminEmail(nr), password: pw, email_confirm: true });
      if (e1 || !au.user) return json({ error: e1?.message ?? "Kunne ikke opprette innlogging" }, 400);
      const { error: e2 } = await sb.from("admin_profiles").insert({ id: au.user.id, employee_id: empId, admin_nr: nr, created_by: user.id, must_change_pw: true });
      if (e2) { await sb.auth.admin.deleteUser(au.user.id); return json({ error: e2.message }, 400); }
      await log("ADMIN_OPPRETTET", au.user.id, { admin_nr: nr, employee_id: empId });
      return json({ admin_nr: nr });
    }

    const aid = String(b.admin_id ?? "");
    const { data: adm } = await sb.from("admin_profiles").select("id, admin_nr").eq("id", aid).maybeSingle();
    if (!adm) return json({ error: "Fant ikke administratorprofilen" }, 404);

    if (b.action === "set_admin_active") {
      if (aid === user.id) return json({ error: "Du kan ikke deaktivere din egen administratortilgang" }, 400);
      const active = !!b.active;
      await sb.from("admin_profiles").update({ active, updated_at: new Date().toISOString() }).eq("id", aid);
      // Stenger også selve innloggingen; ansattkontoen til personen påvirkes ikke
      await sb.auth.admin.updateUserById(aid, { ban_duration: active ? "none" : "876000h" });
      await log(active ? "ADMIN_AKTIVERT" : "ADMIN_DEAKTIVERT", aid, { admin_nr: adm.admin_nr });
      return json({ ok: true });
    }
    if (b.action === "reset_admin_password") {
      if (pw.length < ADMIN_PW_MIN) return json({ error: `Administratorpassord må ha minst ${ADMIN_PW_MIN} tegn` }, 400);
      const { error } = await sb.auth.admin.updateUserById(aid, { password: pw });
      if (error) return json({ error: error.message }, 400);
      if (aid !== user.id) await sb.from("admin_profiles").update({ must_change_pw: true }).eq("id", aid);
      await log("ADMIN_PASSORD_SATT", aid, { admin_nr: adm.admin_nr });
      return json({ ok: true });
    }
  }

  // ---------- ansattkontoer ----------
  const createLogin = async (id: string, nr: string) => {
    if (!/^[0-9]{1,10}$/.test(nr)) return "Ansattnr må være 1–10 siffer";
    if (pw.length < 8) return "Passordet må ha minst 8 tegn";
    const { data: taken } = await sb.from("employees").select("id").eq("ansattnr", nr).neq("id", id).maybeSingle();
    if (taken) return "Ansattnr er allerede i bruk";
    const { error } = await sb.auth.admin.createUser({ id, email: authEmail(nr), password: pw, email_confirm: true });
    if (error) return error.message;
    await sb.from("employees").update({ ansattnr: nr, has_login: true, must_change_pw: true }).eq("id", id);
    return null;
  };

  if (b.action === "create") {
    const nr = String(b.ansattnr ?? "").trim();
    const name = String(b.full_name ?? "").trim();
    const position = String(b.position ?? "");
    const rate = b.hourly_rate === "" || b.hourly_rate == null ? null : Number(b.hourly_rate);
    if (name.length < 2) return json({ error: "Skriv inn fullt navn" }, 400);
    if (!POSITIONS.includes(position)) return json({ error: "Ugyldig stilling" }, 400);
    if (rate != null && !(rate >= 0)) return json({ error: "Ugyldig timelønn" }, 400);
    if (pw && !nr) return json({ error: "Ansattnr trengs for innlogging" }, 400);

    const { data: emp, error: e1 } = await sb.from("employees").insert({ full_name: name, position }).select("id").single();
    if (e1) return json({ error: e1.message }, 400);
    if (rate != null) await sb.from("wages").insert({ employee_id: emp.id, hourly_rate: rate });
    if (pw) {
      const err = await createLogin(emp.id, nr);
      if (err) { await sb.from("employees").delete().eq("id", emp.id); return json({ error: err }, 400); }
    } else if (nr) {
      const { error } = await sb.from("employees").update({ ansattnr: nr }).eq("id", emp.id);
      if (error) { await sb.from("employees").delete().eq("id", emp.id); return json({ error: "Ansattnr er allerede i bruk" }, 409); }
    }
    await log("ANSATT_OPPRETTET", emp.id, { full_name: name, ansattnr: nr || null, login: !!pw });
    return json({ id: emp.id });
  }

  const id = String(b.id ?? "");
  const { data: target } = await sb.from("employees").select("id, has_login").eq("id", id).maybeSingle();
  if (!target) return json({ error: "Fant ikke ansatt" }, 404);

  if (b.action === "grant_login") {
    if (target.has_login) return json({ error: "Den ansatte har allerede innlogging" }, 400);
    const err = await createLogin(id, String(b.ansattnr ?? "").trim());
    if (err) return json({ error: err }, 400);
    await log("ANSATT_INNLOGGING_GITT", id);
    return json({ ok: true });
  }

  if (b.action === "reset_password") {
    if (pw.length < 8) return json({ error: "Passordet må ha minst 8 tegn" }, 400);
    if (!target.has_login) return json({ error: "Den ansatte har ikke innlogging ennå" }, 400);
    const { error } = await sb.auth.admin.updateUserById(id, { password: pw });
    if (error) return json({ error: error.message }, 400);
    await sb.from("employees").update({ must_change_pw: true }).eq("id", id);
    await log("ANSATT_PASSORD_SATT", id);
    return json({ ok: true });
  }

  if (b.action === "delete_employee") {
    // Bare deaktiverte ansatte, og aldri noen som har en administratorprofil
    const { data: emp } = await sb.from("employees").select("id, active, full_name, ansattnr").eq("id", id).single();
    if (emp!.active) return json({ error: "Deaktiver den ansatte først" }, 400);
    const { data: adm } = await sb.from("admin_profiles").select("admin_nr").eq("employee_id", id).maybeSingle();
    if (adm) return json({ error: `Personen har Admin-ID ${adm.admin_nr}. Fjern administratortilgangen først.` }, 400);
    // Vaktene fjernes fra vaktlistene (ellers blir de stående som «Ubesatt»); timer, fravær osv. slettes via cascade
    const { count: shifts } = await sb.from("shifts").delete({ count: "exact" }).eq("employee_id", id);
    const { count: entries } = await sb.from("time_entries").select("id", { count: "exact", head: true }).eq("employee_id", id);
    const { error } = await sb.from("employees").delete().eq("id", id);
    if (error) return json({ error: error.message }, 400);
    if (target.has_login) await sb.auth.admin.deleteUser(id);
    await sb.from("notifications").delete().eq("user_id", id);
    await log("ANSATT_SLETTET", id, { full_name: emp!.full_name, ansattnr: emp!.ansattnr, vakter: shifts, timeforinger: entries });
    return json({ ok: true, shifts });
  }

  if (b.action === "set_active") {
    if (id === me.employee_id) return json({ error: "Du kan ikke deaktivere din egen ansattkonto herfra" }, 400);
    const active = !!b.active;
    await sb.from("employees").update({ active }).eq("id", id);
    // Deaktiverte kontoer stenges også i innloggingen, ikke bare i databasen
    if (target.has_login) await sb.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
    await log(active ? "ANSATT_AKTIVERT" : "ANSATT_DEAKTIVERT", id);
    return json({ ok: true });
  }

  return json({ error: "Ukjent handling" }, 400);
});
