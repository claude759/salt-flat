// cult-notify: the cultivation page's emails (supabase/cult-checklists.sql, cultivation.html).
//   job:'checklist' - from cult_checklist_submit(): a facility's opening or closing checklist was submitted (Gianni,
//                     2026-12-01: "it sends a little email Like the BA app mileage submissions"). Emails the people in
//                     cult_checklist_recipients (else ADMIN_EMAIL), copying the ones marked cc (Gianni, 2026-12-02: "raul should
//                     be cc'd on these"), every item, who checked it and when, and what wasn't checked. Once per submit (cult_checklist_mail_log; a reopen clears it). dry: true answers with the
//                     subject and page instead of sending.
//   job:'harvest'   - from cult_harvest_check() (hourly; supabase/cultivation.sql): Metrc shows a room harvested and its zones
//                     are empty for the next run (Gianni, 2026-12-02: "an email is sent to Raul with a link that takes him to
//                     that rooms strain section to set up a new room"). Emails cult_harvest_recipients a link to the room's
//                     next run's plan (#room=<id>&nextrun), copying cult_invite_cc (Gianni); marks the notice sent; counts each try. dry: true answers with the
//                     subject and page instead. preview: true sends it as "Draft:" to the people copied on invites
//                     (cult_invite_cc: Gianni, 2026-12-02: "Send me a draft first"), held notices too, and marks nothing.
// Sends via Gmail SMTP with the project's GMAIL_USER / GMAIL_APP_PASSWORD (the BA app's mail account). Every subject starts with
// a leaf (Gianni, 2026-12-02: "a little weedleaf symbol in the Subject line for alerts from this app"), written as an RFC 2047
// encoded word (LEAF) so the subject stays plain ASCII: denomailer's own encoding of a non-ASCII subject breaks long ones. Callers prove
// themselves with the cult_notify_secret held in Vault, checked by cult_notify_authorized(), so this function never holds
// the secret and nobody else can make it send. Self-contained (no _shared import), deployed from the repo root with
// --no-verify-jwt: supabase functions deploy cult-notify --project-ref dhiqhgtmelxwelyoowle --no-verify-jwt
import { createClient } from "jsr:@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const PAGE_URL = "https://claude759.github.io/salt-flat/cultivation.html";
const GMAIL_USER = Deno.env.get("GMAIL_USER") ?? "";
const GMAIL_PASS = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const FROM_NAME = Deno.env.get("GMAIL_FROM_NAME") ?? "Wizard Trees";
const ADMIN_EMAIL = Deno.env.get("ADMIN_EMAIL") ?? "";
const TZ = "America/Los_Angeles";
const SITES: Record<string, string> = { S: "23rd St", F: "25th St", I: "15th St", O: "Olympic" };
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
// a person as the page shows them: the part of their address before the @, words capitalised
const who = (e: unknown) => {
  const n = String(e ?? "").split("@")[0].replace(/[._-]+/g, " ").trim();
  return n ? n.replace(/\b\w/g, (c) => c.toUpperCase()) : "Someone";
};
const clock = (t: string) => new Date(t).toLocaleString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const dayLabel = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "numeric", day: "numeric" });

// a leaf (U+1F33F, base64 of its UTF-8 bytes) as an RFC 2047 word, after a space: denomailer re-encodes any subject that is
// non-ASCII or starts with "=?" (and breaks it), so the subject stays ASCII and never starts with "=?"
const LEAF = " =?UTF-8?B?8J+Mvw==?= ";
let _smtp: SMTPClient | null = null;
async function sendMail(to: string[], subject: string, html: string, text: string, cc: string[] = []) {
  if (!GMAIL_USER || !GMAIL_PASS) throw new Error("email_not_configured");
  _smtp ??= new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: GMAIL_USER, password: GMAIL_PASS } },
  });
  const flat = html.replace(/\n\s*/g, "");                       // see ba-notify: no '=20' lines
  const ascii = LEAF + subject.replace(/[–—]/g, "-").replace(/[^\x20-\x7E]/g, ""); // see ba-notify: ASCII subjects (the leaf is ASCII too)
  await _smtp.send({ from: `${FROM_NAME} <${GMAIL_USER}>`, to, ...(cc.length ? { cc } : {}), subject: ascii, content: text, html: flat } as never);
}
function dropMail() {
  const c = _smtp;
  _smtp = null;
  try { Promise.resolve(c?.close()).catch(() => {}); } catch { /* already gone */ }
}
function shell(title: string, body: string) {
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;color:#1a1a1a">
    <div style="background:#2f6b45;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-weight:700;font-size:17px">${esc(title)}</div>
    <div style="border:1px solid #e6e6e6;border-top:0;border-radius:0 0 12px 12px;padding:20px;font-size:15px;line-height:1.5">${body}</div>
  </div>`;
}
function button(href: string, label: string) {
  return `<p style="margin:18px 0 4px"><a href="${esc(href)}" style="background:#2f6b45;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">${esc(label)}</a></p>`;
}

// the active rows: sent to, or copied when marked cc (never someone already on To)
async function recipients(): Promise<{ to: string[]; cc: string[] }> {
  const { data, error } = await db.from("cult_checklist_recipients").select("email,active,cc");
  if (error) throw new Error(error.message);
  const on = (data || []).filter((r: any) => r.active), low = (r: any) => String(r.email || "").toLowerCase();
  const to = on.length && on.some((r: any) => !r.cc) ? on.filter((r: any) => !r.cc).map(low) : ADMIN_EMAIL ? [ADMIN_EMAIL.toLowerCase()] : [];
  const cc = [...new Set(on.filter((r: any) => r.cc).map(low))].filter((e) => e.includes("@") && !to.includes(e));
  return { to, cc };
}

async function checklist(id: number, dry: boolean) {
  if (!Number.isFinite(id)) return { sent: 0, why: "no checklist id" };
  const { data: l, error } = await db.from("cult_checklists").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!l || l.status !== "submitted") return { sent: 0, why: "not submitted" };
  if (!dry) {
    const { data: was, error: wErr } = await db.from("cult_checklist_mail_log").select("list_id").eq("list_id", id).maybeSingle();
    if (wErr) throw new Error(wErr.message);
    if (was) return { sent: 0, why: "already sent" };
  }
  const { data: ticks, error: tErr } = await db.from("cult_checklist_ticks").select("item_key,done,note,done_by,done_at").eq("list_id", id);
  if (tErr) throw new Error(tErr.message);
  const T = new Map((ticks || []).map((t: any) => [t.item_key, t]));
  const items: any[] = Array.isArray(l.items) ? l.items : [];
  const done = items.filter((i) => T.get(i.key)?.done).length, missed = items.length - done;
  const site = SITES[l.site] || l.site, kind = l.kind === "open" ? "opening" : "closing", day = dayLabel(l.day);
  const people = [...new Set(items.map((i) => T.get(i.key)).filter((t: any) => t?.done && t.done_by).map((t: any) => who(t.done_by)))];
  let rows = "", text = "", step: string | null = null;
  for (const i of items) {
    if ((i.step || "") !== step) {
      step = i.step || "";
      rows += `<tr><td colspan="2" style="padding:14px 0 4px;font-weight:700;color:#2f6b45">${esc(step)}</td></tr>`;
      text += `\n${step}\n`;
    }
    const t: any = T.get(i.key), ok = !!t?.done;
    rows += `<tr><td style="padding:6px 8px 6px 0;vertical-align:top;width:20px;font-weight:700;color:${ok ? "#2f6b45" : "#b54708"}">${ok ? "&#10003;" : "&#10007;"}</td>`
      + `<td style="padding:6px 0;border-bottom:1px solid #f0f0f0">${esc(i.text)}<div style="font-size:12px;color:${ok ? "#777" : "#b54708"}">`
      + `${ok ? `${esc(who(t.done_by))} &middot; ${esc(clock(t.done_at))}` : "Not checked"}${t?.note ? ` &middot; <i>${esc(t.note)}</i>` : ""}</div></td></tr>`;
    text += `${ok ? "[x]" : "[ ]"} ${i.text}${ok ? ` (${who(t.done_by)}, ${clock(t.done_at)})` : " (not checked)"}${t?.note ? `. Note: ${t.note}` : ""}\n`;
  }
  const lead = `${esc(who(l.submitted_by))} submitted the <b>${esc(site)} ${kind} checklist</b> for <b>${esc(day)}</b> at ${esc(clock(l.submitted_at))}: `
    + `<b>${done} of ${items.length}</b> checked${people.length ? ` by ${esc(people.join(", "))}` : ""}.`
    + (missed ? ` <span style="color:#b54708"><b>${missed} not checked.</b></span>` : "");
  const note = l.note ? `<p style="margin:12px 0;padding:10px 12px;background:#f4f6f4;border-radius:8px"><b>Note:</b> ${esc(l.note)}</p>` : "";
  const link = `${PAGE_URL}#check&site=${l.site}&kind=${l.kind}&day=${l.day}`;
  const html = shell(`${site} ${kind} checklist`, `<p style="margin:0 0 10px">${lead}</p>${note}<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>${button(link, "Open the checklist")}`);
  const subject = `${site} ${kind} checklist submitted (${day})${missed ? `, ${missed} not checked` : ""}`;
  const plain = `${who(l.submitted_by)} submitted the ${site} ${kind} checklist for ${day} at ${clock(l.submitted_at)}: ${done} of ${items.length} checked.\n${l.note ? `Note: ${l.note}\n` : ""}${text}\nOpen the checklist: ${link}\n`;
  const { to, cc } = await recipients();
  if (!to.length) return { sent: 0, why: "no recipients" };
  if (dry) return { dry: true, recipients: to.length, cc: cc.length, subject, html };
  await sendMail(to, subject, html, plain, cc);
  const { error: lErr } = await db.from("cult_checklist_mail_log").upsert({ list_id: id, sent_to: [...to, ...cc], sent_at: new Date().toISOString() });
  return { sent: to.length, cc: cc.length, ...(lErr ? { logged: false } : {}) };
}

// the people copied on every harvest email (Gianni, 2026-12-02: "yes" to "Copy you on every harvest email from now on, the way
// invites are?"): cult_invite_cc, never someone already on To. A failed read sends uncopied (the answer says cc: 0)
async function harvestCc(to: string[]) {
  const { data, error } = await db.from("cult_invite_cc").select("email");
  if (error) return [] as string[];
  const on = new Set(to.map((e) => String(e).toLowerCase()));
  return [...new Set((data || []).map((r: any) => String(r.email || "").toLowerCase()).filter((e: string) => e.includes("@") && !on.has(e)))];
}
async function harvest(id: number, dry: boolean, preview = false) {
  if (!Number.isFinite(id)) return { sent: 0, why: "no notice id" };
  const { data: n, error } = await db.from("cult_harvest_notices").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!n) return { sent: 0, why: "no such notice" };
  if (n.sent_at && !dry && !preview) return { sent: 0, why: "already sent" };
  if (n.note && !dry && !preview) return { sent: 0, why: "not to be emailed" };
  const { data: room, error: rErr } = await db.from("cult_rooms").select("id,name,site").eq("id", n.room_id).maybeSingle();
  if (rErr) throw new Error(rErr.message);
  if (!room) return { sent: 0, why: "no such room" };
  const { data: rs, error: pErr } = preview ? await db.from("cult_invite_cc").select("email") : await db.from("cult_harvest_recipients").select("email,active");
  if (pErr) throw new Error(pErr.message);
  const to = (rs || []).filter((r: any) => preview || r.active).map((r: any) => r.email);
  if (!to.length) return { sent: 0, why: "no recipients" };
  const day = dayLabel(n.harvest_day), link = `${PAGE_URL}#room=${room.id}&nextrun`, plants = n.plants ? ` (${n.plants} plants)` : "";
  const subject = `${preview ? "Draft: " : ""}${room.name} was harvested: set up the next run`;
  const html = shell(`${room.name} was harvested`, `<p style="margin:0 0 12px">Metrc shows <b>${esc(room.name)}</b> harvested on <b>${esc(day)}</b>${esc(plants)}. Its zones are empty for the next run.</p>`
    + `<p style="margin:0 0 4px">Enter the next run's strains and plants on its plan, then use <b>Copy for text</b> to send them to Art for Metrc.</p>${button(link, `Plan ${room.name}'s next run`)}`
    + `<p style="margin:12px 0 0;font-size:13px;color:#777">Open it in Safari or Chrome, not the preview inside your email app.</p>`);
  const plain = `Metrc shows ${room.name} harvested on ${day}${plants}. Its zones are empty for the next run.\n\nEnter the next run's strains and plants on its plan, then use Copy for text to send them to Art for Metrc:\n${link}`;
  const cc = preview ? [] : await harvestCc(to);
  if (dry) return { dry: true, recipients: to.length, cc: cc.length, subject, html };
  if (preview) { await sendMail(to, subject, html, plain); return { sent: to.length, preview: true }; }
  await db.from("cult_harvest_notices").update({ tries: (n.tries || 0) + 1 }).eq("id", id);
  await sendMail(to, subject, html, plain, cc);
  const { error: uErr } = await db.from("cult_harvest_notices").update({ sent_at: new Date().toISOString(), sent_to: to }).eq("id", id);
  return { sent: to.length, cc: cc.length, ...(uErr ? { logged: false } : {}) };
}

Deno.serve(async (req) => {
  try {
    if (req.method !== "POST") return json({ error: "POST only" }, 405);
    const secret = req.headers.get("x-notify-secret") ?? "";
    const { data: ok, error } = await db.rpc("cult_notify_authorized", { candidate: secret });
    if (error || ok !== true) return json({ error: "unauthorized" }, 401);
    const body = await req.json().catch(() => ({}));
    if (body.job === "checklist") return json(await checklist(Number(body.id), body.dry === true));
    if (body.job === "harvest") return json(await harvest(Number(body.id), body.dry === true, body.preview === true));
    return json({ error: "unknown job" }, 400);
  } catch (e) {
    dropMail();
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
