// Supabase Edge Function: roda a cada minuto (via pg_cron) e manda as notificações.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const TZ = "America/Sao_Paulo";
// Avisos: na hora, 10 min depois e 30 min depois (os dois últimos só se não marcou "Tomei")
const KINDS: { kind: string; after: number }[] = [
  { kind: "due", after: 0 },
  { kind: "r10", after: 10 },
  { kind: "r30", after: 30 },
];
const WINDOW = 3; // minutos de tolerância caso o agendador atrase

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

webpush.setVapidDetails(
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:exemplo@exemplo.com",
  Deno.env.get("VAPID_PUBLIC_KEY")!,
  Deno.env.get("VAPID_PRIVATE_KEY")!,
);

function agoraSP() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  const day = `${p.year}-${p.month}-${p.day}`;
  const wd = new Date(day + "T12:00:00Z").getUTCDay();
  return { day, wd, min: Number(p.hour) * 60 + Number(p.minute) };
}

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

Deno.serve(async (req) => {
  const secret = Deno.env.get("CRON_SECRET");
  if (!secret || req.headers.get("Authorization") !== `Bearer ${secret}`) {
    return new Response("não autorizado", { status: 401 });
  }

  const { day, wd, min } = agoraSP();

  const { data: meds, error } = await supabase
    .from("meds")
    .select("id,user_id,name,dose,times,days,start_date,end_date")
    .lte("start_date", day)
    .or(`end_date.is.null,end_date.gte.${day}`)
    .contains("days", [wd]);
  if (error) return new Response(error.message, { status: 500 });

  let enviados = 0;

  for (const med of meds ?? []) {
    for (const time of med.times as string[]) {
      const diff = min - toMin(time);
      const alvo = KINDS.find((k) => diff >= k.after && diff < k.after + WINDOW);
      if (!alvo) continue;

      if (alvo.kind !== "due") {
        const { data: tomada } = await supabase
          .from("doses").select("id")
          .eq("med_id", med.id).eq("day", day).eq("time", time).maybeSingle();
        if (tomada) continue;
      }

      // Registra antes de enviar; se já existe, alguém já mandou este aviso
      const { error: logErr } = await supabase
        .from("notification_log")
        .insert({ med_id: med.id, day, time, kind: alvo.kind });
      if (logErr) continue;

      const { data: subs } = await supabase
        .from("push_subscriptions").select("id,endpoint,p256dh,auth")
        .eq("user_id", med.user_id);

      const payload = JSON.stringify({
        title: alvo.kind === "due"
          ? `Hora do seu remédio · ${time}`
          : `Você já tomou? · ${time}`,
        body: alvo.kind === "due"
          ? `${med.name}${med.dose ? " — " + med.dose : ""}. Toque para marcar como tomado.`
          : `${med.name} ainda não foi marcado como tomado.`,
        tag: `${med.id}-${time}`,
        url: "./",
      });

      for (const s of subs ?? []) {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            payload,
            { TTL: 60 * 60, urgency: "high" },
          );
          enviados++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await supabase.from("push_subscriptions").delete().eq("id", s.id);
          } else {
            console.error("falha ao enviar", status, e);
          }
        }
      }
    }
  }

  return new Response(JSON.stringify({ ok: true, enviados }), {
    headers: { "Content-Type": "application/json" },
  });
});
