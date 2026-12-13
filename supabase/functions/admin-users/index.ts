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

  if (b.action === "create") {
    const nr = String(b.ansattnr ?? "").trim();
    const name = String(b.full_name ?? "").trim();
    const position = String(b.position ?? "");
    const rate = Number(b.hourly_rate ?? 0);
    if (!/^[0-9]{1,10}$/.test(nr)) return json({ error: "Ansattnr må være 1–10 siffer" }, 400);
    if (name.length < 2) return json({ error: "Skriv inn fullt navn" }, 400);
    if (!POSITIONS.includes(position)) return json({ error: "Ugyldig stilling" }, 400);
    if (pw.length < 8) return json({ error: "Passordet må ha minst 8 tegn" }, 400);
    if (!(rate >= 0)) return json({ error: "Ugyldig timelønn" }, 400);

    const { data: exists } = await sb.from("employees").select("id").eq("ansattnr", nr).maybeSingle();
    if (exists) return json({ error: "Ansattnr er allerede i bruk" }, 409);

    const { data: created, error } = await sb.auth.admin.createUser({ email: authEmail(nr), password: pw, email_confirm: true });
    if (error || !created.user) return json({ error: error?.message ?? "Kunne ikke opprette bruker" }, 400);
    const id = created.user.id;
    const { error: e2 } = await sb.from("employees").insert({ id, ansattnr: nr, full_name: name, position, is_admin: !!b.is_admin });
    if (e2) { await sb.auth.admin.deleteUser(id); return json({ error: e2.message }, 400); }
    await sb.from("wages").insert({ employee_id: id, hourly_rate: rate });
    return json({ id });
  }

  const id = String(b.id ?? "");
  const { data: target } = await sb.from("employees").select("id").eq("id", id).maybeSingle();
  if (!target) return json({ error: "Fant ikke ansatt" }, 404);

  if (b.action === "reset_password") {
    if (pw.length < 8) return json({ error: "Passordet må ha minst 8 tegn" }, 400);
    const { error } = await sb.auth.admin.updateUserById(id, { password: pw });
    return error ? json({ error: error.message }, 400) : json({ ok: true });
  }

  if (b.action === "set_active") {
    if (id === user.id) return json({ error: "Du kan ikke deaktivere deg selv" }, 400);
    const active = !!b.active;
    await sb.from("employees").update({ active }).eq("id", id);
    // Deaktiverte kontoer stenges også i innloggingen, ikke bare i databasen
    await sb.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
    return json({ ok: true });
  }

  return json({ error: "Ukjent handling" }, 400);
});
