// Telegram "DAILY SLOTS" order intake. Runs on Supabase Edge Functions.
// Secrets it needs (set in Supabase > Edge Functions > Secrets):
//   Doba_assistant_bot         the bot token
//   TELEGRAM_GROUP_CHAT_ID     the group the orders come from (a negative number)
//   TELEGRAM_WEBHOOK_SECRET    a random string, also given to Telegram's setWebhook
// SUPABASE_URL and SUPABASE_SECRET_KEY are provided automatically.

const BOT = Deno.env.get("Doba_assistant_bot") ?? "";
const GROUP = Deno.env.get("TELEGRAM_GROUP_CHAT_ID") ?? "";
const HOOK_SECRET = Deno.env.get("TELEGRAM_WEBHOOK_SECRET") ?? "";
const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_KEY = Deno.env.get("SUPABASE_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// Malaysia time
const myToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(2, "0");

// Calls the database through its REST API with the server-only key.
async function sb(method: string, route: string, body?: unknown, query?: Record<string, string>) {
  const url = new URL(`${SB_URL}/rest/v1/${route}`);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { apikey: SB_KEY, "content-type": "application/json" };
  if (!SB_KEY.startsWith("sb_")) headers.authorization = `Bearer ${SB_KEY}`;
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`database ${res.status}: ${data?.message ?? "error"}`);
  return data;
}

async function reply(text: string, replyTo: number) {
  const r = await fetch(`https://api.telegram.org/bot${BOT}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: GROUP, text, reply_to_message_id: replyTo, allow_sending_without_reply: true }),
  });
  if (!r.ok) console.log("telegram send failed", r.status, await r.text());
}

// "name: baihaqi" -> "baihaqi" (case-insensitive, first match)
function field(text: string, key: string): string | null {
  const m = text.match(new RegExp(`^\\s*${key}\\s*:\\s*(.+?)\\s*$`, "im"));
  return m ? m[1] : null;
}

// "9:30 pm", "10.00 pm", "8.30pm" -> "21:30". Only 8:00 am to 11:30 pm on the hour or half hour.
function parseTime(s: string): { time: string } | { error: string } {
  const m = s.trim().toLowerCase().match(/^(\d{1,2})[:.](\d{2})\s*([ap])\.?\s*m\.?$/);
  if (!m) return { error: "Time should look like 9:30 pm." };
  let h = Number(m[1]);
  const mi = Number(m[2]);
  if (h < 1 || h > 12) return { error: "Time should look like 9:30 pm." };
  if (mi !== 0 && mi !== 30) return { error: "Times are on the hour or half hour, e.g. 9:30 pm." };
  if (m[3] === "p" && h !== 12) h += 12;
  if (m[3] === "a" && h === 12) h = 0;
  if (h < 8 || h > 23) return { error: "We take bookings from 8:00 am to 11:30 pm." };
  return { time: `${pad(h)}:${pad(mi)}` };
}

// "3/12" -> "2026-12-03". No year means this year, or next year if the date has passed.
function parseDate(s: string, today: string): string | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (!m) return null;
  const day = Number(m[1]), month = Number(m[2]);
  let year = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
  if (year < 100) year += 2000;
  let iso = `${year}-${pad(month)}-${pad(day)}`;
  if (isNaN(Date.parse(iso))) return null;
  if (!m[3] && iso < today) iso = `${year + 1}-${pad(month)}-${pad(day)}`;
  return iso;
}

const slotEnd = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  const e = h * 60 + m + 30;
  return `${pad(Math.floor(e / 60))}:${pad(e % 60)}`;
};
const timeLabel = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "am" : "pm"}`;
};
const dateLabel = (iso: string) => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

async function handle(msg: any) {
  const text: string = msg.text ?? "";
  const name = field(text, "name");
  const location = field(text, "location");
  const timeText = field(text, "time");
  const dateText = field(text, "date");
  if (!name || !location || !timeText || !dateText) {
    return reply("Please send name, location, time and date, like the DAILY SLOTS form.", msg.message_id);
  }

  const t = parseTime(timeText);
  if ("error" in t) return reply(t.error, msg.message_id);
  const date = parseDate(dateText, myToday());
  if (!date) return reply("Date should look like 3/12.", msg.message_id);

  const spots: { id: number; name: string }[] = await sb("GET", "spots", undefined, { select: "id,name" });
  const spot = spots.find((s) => s.name.toLowerCase() === location.trim().toLowerCase());
  if (!spot) {
    return reply(`Unknown location "${location}". Use ${spots.map((s) => s.name).join(" or ")}.`, msg.message_id);
  }

  // One barber per spot per day: the barber who claimed this spot takes the booking.
  const claims: { barber_id: number; barbers: { name: string } }[] = await sb("GET", "spot_claims", undefined, {
    spot_id: `eq.${spot.id}`, date: `eq.${date}`, select: "barber_id,barbers(name)",
  });
  const when = `${timeLabel(t.time)} on ${dateLabel(date)}`;
  if (claims.length === 0) return reply(`No barber has claimed ${spot.name} on ${dateLabel(date)} yet.`, msg.message_id);

  const result = await sb("POST", "rpc/book_order", {
    p_barber: claims[0].barber_id,
    p_spot: spot.id,
    p_date: date,
    p_start: t.time,
    p_end: slotEnd(t.time),
    p_name: name,
    p_phone: null,
    p_msg_id: msg.message_id,
    p_tg_user: msg.from?.id ?? null,
    p_tg_name: msg.from?.username ?? msg.from?.first_name ?? null,
  });

  if (result === "confirmed") {
    return reply(`Confirmed: ${name}, ${spot.name}, ${when}. Barber: ${claims[0].barbers.name}.`, msg.message_id);
  }
  return reply(`Sorry, ${when} at ${spot.name} is not available. Please pick another time.`, msg.message_id);
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  if (!HOOK_SECRET || req.headers.get("x-telegram-bot-api-secret-token") !== HOOK_SECRET) {
    return new Response("forbidden", { status: 403 });
  }
  const update = await req.json().catch(() => ({}));
  const msg = update.message;
  console.log("update: chat", msg?.chat?.id, "expected group set:", GROUP.length > 0, "text starts:", String(msg?.text ?? "").slice(0, 20));
  // Only new DAILY SLOTS messages from the Doba group count. Everything else is ignored.
  if (!msg || String(msg.chat?.id) !== GROUP || !/DAILY SLOTS/i.test(msg.text ?? "")) {
    return new Response("ignored");
  }
  try {
    await handle(msg);
  } catch (e) {
    console.error(e);
    await reply("Something went wrong. Please send the order again.", msg.message_id);
  }
  return new Response("ok");
});
