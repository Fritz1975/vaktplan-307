// Brukeradministrasjon for avdeling 307. Kjører med service-nøkkel på serveren; kun aktive administratorer slipper til.
import { createClient } from "npm:@supabase/supabase-js@2.119.1";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Innlogging skjer med ansattnr; dette er den interne e-posten kontoen får (må være lik i app.js)
const authEmail = (nr: string) => `ansatt${nr}@peppes307.invalid`;
const POSITIONS = ["sjafor", "kokk", "servitor"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return json({ error: "Ikke innlogget" }, 401);
  const { data: me } = await sb.from("employees").select("is_admin, active").eq("id", user.id).single();
  if (!me?.is_admin || !me.active) return json({ error: "Kun administrator" }, 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Ugyldig forespørsel" }, 400); }
  const pw = String(b.password ?? "");

  // Lager innloggingskonto med samme id som ansattraden, så vakter og historikk følger med
  const createLogin = async (id: string, nr: string) => {
    if (!/^[0-9]{1,10}$/.test(nr)) return "Ansattnr må være 1–10 siffer";
    if (pw.length < 8) return "Passordet må ha minst 8 tegn";
    const { data: taken } = await sb.from("employees").select("id").eq("ansattnr", nr).neq("id", id).maybeSingle();
    if (taken) return "Ansattnr er allerede i bruk";
    const { error } = await sb.auth.admin.createUser({ id, email: authEmail(nr), password: pw, email_confirm: true });
    if (error) return error.message;
    await sb.from("employees").update({ ansattnr: nr, has_login: true }).eq("id", id);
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

    const { data: emp, error: e1 } = await sb.from("employees").insert({ full_name: name, position, is_admin: !!b.is_admin }).select("id").single();
    if (e1) return json({ error: e1.message }, 400);
    if (rate != null) await sb.from("wages").insert({ employee_id: emp.id, hourly_rate: rate });
    if (pw) {
      const err = await createLogin(emp.id, nr);
      if (err) { await sb.from("employees").delete().eq("id", emp.id); return json({ error: err }, 400); }
    } else if (nr) {
      const { error } = await sb.from("employees").update({ ansattnr: nr }).eq("id", emp.id);
      if (error) { await sb.from("employees").delete().eq("id", emp.id); return json({ error: "Ansattnr er allerede i bruk" }, 409); }
    }
    return json({ id: emp.id });
  }

  const id = String(b.id ?? "");
  const { data: target } = await sb.from("employees").select("id, has_login").eq("id", id).maybeSingle();
  if (!target) return json({ error: "Fant ikke ansatt" }, 404);

  if (b.action === "grant_login") {
    if (target.has_login) return json({ error: "Den ansatte har allerede innlogging" }, 400);
    const err = await createLogin(id, String(b.ansattnr ?? "").trim());
    return err ? json({ error: err }, 400) : json({ ok: true });
  }

  if (b.action === "reset_password") {
    if (pw.length < 8) return json({ error: "Passordet må ha minst 8 tegn" }, 400);
    if (!target.has_login) return json({ error: "Den ansatte har ikke innlogging ennå" }, 400);
    const { error } = await sb.auth.admin.updateUserById(id, { password: pw });
    return error ? json({ error: error.message }, 400) : json({ ok: true });
  }

  if (b.action === "set_active") {
    if (id === user.id) return json({ error: "Du kan ikke deaktivere deg selv" }, 400);
    const active = !!b.active;
    await sb.from("employees").update({ active }).eq("id", id);
    // Deaktiverte kontoer stenges også i innloggingen, ikke bare i databasen
    if (target.has_login) await sb.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
    return json({ ok: true });
  }

  return json({ error: "Ukjent handling" }, 400);
});
