// Sender et varsel (rad i notifications) som Web Push til mottakerens iPhone/enheter.
// Kalles fra databasen (trigger på notifications) med en delt hemmelighet – ikke fra appen.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.119.1";

const SITE = "https://fritz1975.github.io/vaktplan-307/";

Deno.serve(async (req) => {
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: rows } = await sb.from("app_secrets").select("key, value");
  const sec = Object.fromEntries((rows ?? []).map((r) => [r.key, r.value]));
  if (!sec.push_secret || req.headers.get("x-push-secret") !== sec.push_secret) return new Response("forbidden", { status: 403 });

  const { id } = await req.json().catch(() => ({}));
  const { data: n } = await sb.from("notifications").select("user_id, title, body").eq("id", id).maybeSingle();
  if (!n) return new Response("not found", { status: 404 });
  const { data: subs } = await sb.from("push_subscriptions").select("*").eq("user_id", n.user_id);

  webpush.setVapidDetails(SITE, sec.vapid_public, sec.vapid_private);
  let sent = 0;
  for (const s of subs ?? []) {
    const url = s.app === "admin" ? SITE + "admin/" : SITE;
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title: n.title, body: n.body, url }), { TTL: 60 * 60 * 12, urgency: "high" });
      sent++;
    } catch (e) {
      // Utløpt/avmeldt enhet: fjern abonnementet
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sb.from("push_subscriptions").delete().eq("id", s.id);
      else console.error("push feilet", code, (e as Error).message);
    }
  }
  return new Response(JSON.stringify({ sent }), { headers: { "Content-Type": "application/json" } });
});
