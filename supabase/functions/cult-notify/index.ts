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
//   job:'notes'     - from cult_notes_send() (the Notes page's Send to team; Gianni, 2026-12-02: "a Send to team button at the
//                     bottom that sends an Email alert to the growers letting them know new tasks have been added for the
//                     day"): each facility's list for the day to its growers (cult_notes_growers(): who checks off tasks there
//                     but doesn't set up rooms, never an admin), one email per facility, and one copy of everything to
//                     cult_invite_cc (Gianni). Once per press (cult_notes_sends.emailed_at); fills in who it went to, by name.
//                     dry: true with id, or with day and sites (and by), answers with the emails instead of sending.
//   job:'remind'    - from cult_ck_remind_check() (every 10 minutes; supabase/cult-reminders.sql): an hourly grower clocked in on
//                     Gusto and their facility's opening list isn't submitted 30 minutes on, or they're still clocked in at 4 PM
//                     and the closing list isn't (Gianni, 2026-12-03: "if they haven't completed (or haven't started) the opening
//                     checklist, they receive a reminder email"). Checks the list again first (submitted since: not sent), says
//                     whether it was started and how far it got, links to it, copies cult_ck_remind_cc (Raul). dry: true answers
//                     with the email instead of sending.
//   job:'runoff'    - from cult_runoff_flag_check() (every 5 minutes; supabase/cult-runoff-range.sql): a room's runoff readings of
//                     a day logged out of range (Raul, 2026-12-03: "your run off EC is too high needs flushing and when PH is
//                     low or high it says the same"; Gianni: "Should be both an email and an alert/task"). id: one of the flags;
//                     every flag of its room and day not emailed yet goes in one email: each zone and what is wrong, and a link to
//                     the room, where each is a task to mark complete. To the room's facility's growers (when to_growers) and
//                     cult_runoff_recipients, copying its rows marked cc. dry: true answers with the email; preview: true sends
//                     it as "Draft:" to cult_invite_cc (Gianni) and marks nothing.
//   job:'photos'    - from cult_photo_alert() (supabase/cult-photos.sql; Gianni, 2026-12-05: "tag the photo as urgent ... so when
//                     it's uploaded all admins get an email notification"): the photos someone marked urgent, with their tags,
//                     attached (at most 10 and 12 MB), to cult_photo_alert_to() (this app's admins, and the BA app's admins of every
//                     region who have opened it), with a link that opens the first in the app. Once an alert
//                     (cult_photo_alerts.emailed_at). It answers at once and sends in the background (the photos take longer
//                     than pg_net waits); a send that fails is tried again by cult_photo_alert_check() every 5 minutes, 4 tries
//                     in all. dry: true answers with the email; preview: true sends it as "Draft:" to cult_invite_cc (Gianni)
//                     and marks nothing.
//   job:'rollover'  - from cult_checklist_submit() on a closing checklist (supabase/cult-checklists.sql; Gianni, 2026-12-03: "if a
//                     room closeout checklist is submitted and there are still unfinished tasks, they should automatically roll
//                     over to the next day ... and me, raul, and the facilities growers should get an email notification of the
//                     list of incomplete tasks"): the tasks the facility's Notes list leaves undone that day, which roll over to
//                     the next day (the page's CM.noteShows; ROLL_FROM), and its every-day tasks not marked done. To the
//                     facility's growers (cult_notes_growers()), copying cult_checklist_recipients (Gianni, and Raul copied);
//                     no growers: to those. Once a submit (cult_rollover_mail_log); nothing undone, nothing sent. dry: true
//                     answers with the email; preview: true sends it as "Draft:" to cult_invite_cc (Gianni) and marks nothing.
//   job:'digest'    - from cult_alert_digest_check() (every 15 minutes, from 4:30 PM; supabase/cult-alert-digest.sql; Gianni,
//                     2026-12-09: "63 alerts is too many, we need to figure out a way to get employees to actually address these so
//                     they don't build up"): id: a cult_alert_digest_log row (a facility and day). The alerts still open in each of
//                     the facility's rooms, as the page last kept them (cult_alert_live: the alerts its growers see, the day each
//                     began, who has it in progress), oldest first, with a link to Alerts. To the facility's growers
//                     (cult_notes_growers), copying cult_alert_digest_recipients not marked late (Gianni), and those marked late
//                     too when one has been open more than late_days (Raul); no growers: to those copied. Nothing open: nothing
//                     sent (the row says so). dry: true answers with the email; preview: true sends it as "Draft:" to
//                     cult_invite_cc (Gianni) and marks nothing.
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
async function sendMail(to: string[], subject: string, html: string, text: string, cc: string[] = [], attachments: any[] = []) {
  if (!GMAIL_USER || !GMAIL_PASS) throw new Error("email_not_configured");
  _smtp ??= new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: GMAIL_USER, password: GMAIL_PASS } },
  });
  const flat = html.replace(/\n\s*/g, "");                       // see ba-notify: no '=20' lines
  const ascii = LEAF + subject.replace(/[–—]/g, "-").replace(/[^\x20-\x7E]/g, ""); // see ba-notify: ASCII subjects (the leaf is ASCII too)
  await _smtp.send({ from: `${FROM_NAME} <${GMAIL_USER}>`, to, ...(cc.length ? { cc } : {}), subject: ascii, content: text, html: flat, ...(attachments.length ? { attachments } : {}) } as never);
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

// ---- checklist reminders from the clock ----
async function remindCc(to: string) {
  const { data, error } = await db.from("cult_ck_remind_cc").select("email");
  if (error) return [] as string[];
  return [...new Set((data || []).map((r: any) => String(r.email || "").toLowerCase()).filter((e: string) => e.includes("@") && e !== to.toLowerCase()))];
}
async function remind(id: number, dry: boolean) {
  if (!Number.isFinite(id)) return { sent: 0, why: "no reminder id" };
  const { data: r, error } = await db.from("cult_ck_reminders").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!r) return { sent: 0, why: "no such reminder" };
  if (r.sent_at && !dry) return { sent: 0, why: "already sent" };
  if (r.note && !dry) return { sent: 0, why: "not to be emailed" };
  const { data: l, error: lErr } = await db.from("cult_checklists").select("id,items,status").eq("site", r.site).eq("day", r.day).eq("kind", r.kind).maybeSingle();
  if (lErr) throw new Error(lErr.message);
  if (l && l.status === "submitted") {   // submitted since it was due
    if (!dry) await db.from("cult_ck_reminders").update({ note: "submitted before the reminder went" }).eq("id", id);
    return { sent: 0, why: "submitted" };
  }
  let n = 0, done = 0;
  if (l) {
    n = Array.isArray(l.items) ? l.items.length : 0;
    const { count } = await db.from("cult_checklist_ticks").select("item_key", { count: "exact", head: true }).eq("list_id", l.id).eq("done", true);
    done = count || 0;
  } else {
    const { data: t } = await db.from("cult_checklist_templates").select("items").eq("kind", r.kind).maybeSingle();
    n = t && Array.isArray(t.items) ? t.items.length : 0;
  }
  const { data: p } = await db.from("profiles").select("full_name").eq("email", r.email).maybeSingle();
  const first = String(p?.full_name || who(r.email)).trim().split(/\s+/)[0];
  const site = SITES[r.site] || r.site, word = r.kind === "open" ? "opening" : "closing", day = dayLabel(r.day);
  const state = !l ? "hasn't been started yet" : `has ${done} of ${n || "?"} items checked and isn't submitted yet`;
  const ask = r.kind === "open" ? "Please go through it and submit it." : "Please finish it and submit it before you clock out.";
  const when = r.kind === "open" && r.first_in ? `you clocked in at ${clock(r.first_in)} and ` : "";
  const link = `${PAGE_URL}#check&site=${r.site}&kind=${r.kind}&day=${r.day}`;
  const subject = `${site} ${word} checklist: ${!l ? "not started" : `${done} of ${n || "?"} checked, not submitted`}`;
  const html = shell(`${site} ${word} checklist`, `<p style="margin:0 0 12px">Hi ${esc(first)}, ${esc(when)}the <b>${esc(site)} ${word} checklist</b> for <b>${esc(day)}</b> ${esc(state)}.</p>`
    + `<p style="margin:0 0 4px">${esc(ask)}</p>${button(link, `Open the ${word} checklist`)}`
    + `<p style="margin:12px 0 0;font-size:13px;color:#777">Open it in Safari or Chrome, not the preview inside your email app.</p>`);
  const plain = `Hi ${first}, ${when}the ${site} ${word} checklist for ${day} ${state}.\n\n${ask}\n${link}\n`;
  const cc = await remindCc(r.email);
  if (dry) return { dry: true, to: 1, cc: cc.length, subject, html };
  await db.from("cult_ck_reminders").update({ tries: (r.tries || 0) + 1 }).eq("id", id);
  await sendMail([r.email], subject, html, plain, cc);
  const { error: uErr } = await db.from("cult_ck_reminders").update({ sent_at: new Date().toISOString() }).eq("id", id);
  return { sent: 1, cc: cc.length, ...(uErr ? { logged: false } : {}) };
}

// ---- runoff out of range ----
async function runoff(id: number, dry: boolean, preview = false) {
  if (!Number.isFinite(id)) return { sent: 0, why: "no flag id" };
  const { data: f0, error } = await db.from("cult_runoff_flags").select("room_id,day").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!f0) return { sent: 0, why: "no such flag" };
  let q = db.from("cult_runoff_flags").select("id,zone,what,words,by_email,made_at,tries,note").eq("room_id", f0.room_id).eq("day", f0.day).is("emailed_at", null).order("zone").order("id");
  if (!preview && !dry) q = q.is("note", null);
  const { data: flags, error: fErr } = await q;
  if (fErr) throw new Error(fErr.message);
  if (!flags || !flags.length) return { sent: 0, why: "nothing to send" };
  const { data: room, error: rErr } = await db.from("cult_rooms").select("id,name,site").eq("id", f0.room_id).maybeSingle();
  if (rErr) throw new Error(rErr.message);
  if (!room) return { sent: 0, why: "no such room" };
  const { data: st } = await db.from("cult_runoff_range").select("to_growers").maybeSingle();
  let to: string[] = [], cc: string[] = [];
  if (preview) {
    const { data: me } = await db.from("cult_invite_cc").select("email");
    to = (me || []).map((r: any) => String(r.email || "").toLowerCase()).filter((e: string) => e.includes("@"));
  } else {
    const { data: rs, error: pErr } = await db.from("cult_runoff_recipients").select("email,cc");
    if (pErr) throw new Error(pErr.message);
    const low = (r: any) => String(r.email || "").toLowerCase();
    if (!st || st.to_growers !== false) {
      const { data: gs } = await db.rpc("cult_notes_growers", { p_sites: [room.site] });
      to.push(...(gs || []).map(low));
    }
    to.push(...(rs || []).filter((r: any) => !r.cc).map(low));
    to = [...new Set(to)].filter((e) => e.includes("@"));
    cc = [...new Set((rs || []).filter((r: any) => r.cc).map(low))].filter((e) => e.includes("@") && !to.includes(e));
    if (!to.length) { to = cc; cc = []; }
  }
  if (!to.length) return { sent: 0, why: "no recipients" };
  const zoneOf = (z: any) => (z == null ? "The room" : `Zone ${z}`);
  const flush = flags.some((f: any) => f.what === "ec_over" || f.what === "ec_high");
  const zs = [...new Set(flags.map((f: any) => (f.zone == null ? 0 : +f.zone)))].sort((a, b) => a - b), zn = zs.filter((z) => z > 0);
  const zoneList = [zn.length ? `zone${zn.length === 1 ? "" : "s"} ${zn.join(", ")}` : "", zs.includes(0) ? "the room" : ""].filter(Boolean).join(" and ");
  const day = dayLabel(f0.day), by = flags.find((f: any) => f.by_email)?.by_email, at = flags[flags.length - 1].made_at;
  const one = flags.length === 1 ? flags[0] : null;
  const short: Record<string, string> = { ec_over: "runoff EC over range (OR)", ec_high: "runoff EC too high", ec_low: "runoff EC low", ph_high: "runoff pH high", ph_low: "runoff pH low" };
  const subject = `${preview ? "Draft: " : ""}${room.name}: ` + (one ? `${short[one.what]} in ${zoneOf(one.zone).toLowerCase()}` : `runoff out of range in ${zoneList}`)
    + (flush ? ", needs flushing" : "");
  let rows = "", text = "";
  for (const f of flags as any[]) {
    const fl = f.what === "ec_over" || f.what === "ec_high";
    const w = String(f.words || "").replace(/^runoff/, "Runoff");
    rows += `<tr><td style="padding:6px 10px 6px 0;vertical-align:top;font-weight:700;white-space:nowrap">${esc(zoneOf(f.zone))}</td>`
      + `<td style="padding:6px 0;border-bottom:1px solid #f0f0f0">${esc(w)}${fl ? ` <b style="color:#b54708">Needs flushing.</b>` : ""}</td></tr>`;
    text += `${zoneOf(f.zone)}: ${w}${fl ? ". Needs flushing." : ""}\n`;
  }
  const link = `${PAGE_URL}#room=${room.id}`;
  const lead = `The runoff logged in <b>${esc(room.name)}</b> for <b>${esc(day)}</b>${by ? ` by ${esc(who(by))}` : ""} at ${esc(clock(at))} is out of range:`;
  const html = shell(`${room.name}: runoff out of range`, `<p style="margin:0 0 10px">${lead}</p><table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>`
    + `<p style="margin:14px 0 4px">Each one is a task on the room's page. Mark it complete once it's handled.</p>${button(link, `Open ${room.name}`)}`
    + `<p style="margin:12px 0 0;font-size:13px;color:#777">Open it in Safari or Chrome, not the preview inside your email app.</p>`);
  const plain = `The runoff logged in ${room.name} for ${day}${by ? ` by ${who(by)}` : ""} at ${clock(at)} is out of range:\n\n${text}\nEach one is a task on the room's page. Mark it complete once it's handled:\n${link}\n`;
  if (dry) return { dry: true, to: to.length, cc: cc.length, subject, html };
  if (preview) { await sendMail(to, subject, html, plain); return { sent: to.length, preview: true }; }
  const ids = flags.map((f: any) => f.id);
  for (const f of flags as any[]) await db.from("cult_runoff_flags").update({ tries: (f.tries || 0) + 1 }).eq("id", f.id);
  await sendMail(to, subject, html, plain, cc);
  const { error: uErr } = await db.from("cult_runoff_flags").update({ emailed_at: new Date().toISOString() }).in("id", ids);
  return { sent: to.length, cc: cc.length, flags: ids.length, ...(uErr ? { logged: false } : {}) };
}

// ---- the end-of-day digest of a facility's open alerts (supabase/cult-alert-digest.sql) ----
const ago = (d: string, today: string) => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${d}T12:00:00Z`)) / 864e5);
async function digest(id: number, dry: boolean, preview = false) {
  if (!Number.isFinite(id)) return { sent: 0, why: "no id" };
  const { data: L, error } = await db.from("cult_alert_digest_log").select("id,site,day,emailed_at").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!L) return { sent: 0, why: "no such digest" };
  if (L.emailed_at && !dry && !preview) return { sent: 0, why: "already sent" };
  const { data: g } = await db.from("cult_alert_digest_settings").select("late_days").maybeSingle();
  const lateDays = Number(g?.late_days ?? 2);
  const { data: rooms, error: rErr } = await db.from("cult_rooms").select("id,name").eq("site", L.site).eq("active", true).order("name");
  if (rErr) throw new Error(rErr.message);
  const ids = (rooms || []).map((r: any) => r.id);
  const { data: live, error: lErr } = ids.length ? await db.from("cult_alert_live").select("room_id,items,at").in("room_id", ids) : { data: [], error: null };
  if (lErr) throw new Error(lErr.message);
  const by = new Map((live || []).map((x: any) => [x.room_id, x]));
  const site = SITES[L.site] || L.site, day = L.day;
  const list: { room: string; id: string; t: string; s: string | null; p: string | null; n: number | null }[] = [];
  let kept = 0;
  for (const r of rooms || []) {
    const x: any = by.get(r.id);
    if (!x) continue;
    kept = Math.max(kept, Date.parse(x.at));
    for (const a of Array.isArray(x.items) ? x.items : []) {
      const s = typeof a.s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.s) ? a.s : null;
      list.push({ room: r.name, id: r.id, t: String(a.t || ""), s, p: a.p ? String(a.p) : null, n: s ? ago(s, day) : null });
    }
  }
  if (!list.length) {
    if (!dry && !preview) await db.from("cult_alert_digest_log").update({ alerts: 0, note: "nothing open" }).eq("id", id);
    return { sent: 0, why: "nothing open" };
  }
  list.sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || a.room.localeCompare(b.room));
  const late = list.filter((a) => a.n != null && a.n > lateDays && !a.p);
  let to: string[] = [], cc: string[] = [];
  const low = (e: unknown) => String(e || "").toLowerCase();
  if (preview) {
    const { data: me } = await db.from("cult_invite_cc").select("email");
    to = (me || []).map((r: any) => low(r.email)).filter((e: string) => e.includes("@"));
  } else {
    const { data: gs, error: gErr } = await db.rpc("cult_notes_growers", { p_sites: [L.site] });
    if (gErr) throw new Error(gErr.message);
    const { data: rs, error: pErr } = await db.from("cult_alert_digest_recipients").select("email,late");
    if (pErr) throw new Error(pErr.message);
    to = [...new Set((gs || []).map((x: any) => low(x.email)))].filter((e) => e.includes("@"));
    cc = [...new Set((rs || []).filter((r: any) => !r.late || late.length).map((r: any) => low(r.email)))].filter((e) => e.includes("@") && !to.includes(e));
    if (!to.length) { to = cc; cc = []; }
  }
  if (!to.length) return { sent: 0, why: "no recipients" };
  const dl = dayLabel(day), n = list.length;
  const subject = `${preview ? "Draft: " : ""}${site}: ${n} alert${n === 1 ? "" : "s"} still open${late.length ? `, ${late.length} for more than ${lateDays} days` : ""}`;
  const when = (a: any) => (a.s ? (a.n === 0 ? "today" : `since ${dayLabel(a.s)} (${a.n} day${a.n === 1 ? "" : "s"})`) : "");
  let rows = "", text = "";
  for (const a of list) {
    const old = a.n != null && a.n > lateDays && !a.p;
    rows += `<tr><td style="padding:6px 10px 6px 0;vertical-align:top;font-weight:700;white-space:nowrap">${esc(a.room.replace(/^\S+\s+(?=Room\b)/, ""))}</td>`
      + `<td style="padding:6px 0;border-bottom:1px solid #f0f0f0">${esc(a.t)}<br><span style="font-size:13px;color:${old ? "#b54708" : "#777"}">${esc(when(a))}${a.p ? ` · in progress, ${esc(a.p)}` : ""}</span></td></tr>`;
    text += `${a.room}: ${a.t}${a.s ? ` (${when(a)})` : ""}${a.p ? ` [in progress, ${a.p}]` : ""}\n`;
  }
  const link = `${PAGE_URL}#alerts`;
  const lead = `<b>${n} alert${n === 1 ? " is" : "s are"} still open</b> at ${esc(site)} at the end of ${esc(dl)}${late.length ? `, <b style="color:#b54708">${late.length} for more than ${lateDays} days</b>` : ""}. `
    + `Mark each one complete once it's handled, or In progress if someone is on it.`;
  const as = kept ? `<p style="margin:12px 0 0;font-size:13px;color:#777">As the app had them at ${esc(clock(new Date(kept).toISOString()))}${dayLabel(new Date(kept).toLocaleDateString("en-CA", { timeZone: TZ })) !== dl ? ` on ${esc(dayLabel(new Date(kept).toLocaleDateString("en-CA", { timeZone: TZ })))}` : ""}. Open it in Safari or Chrome, not the preview inside your email app.</p>` : "";
  const html = shell(`${site}: alerts still open`, `<p style="margin:0 0 10px">${lead}</p><table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>${button(link, "Open Alerts")}${as}`);
  const plain = `${n} alert${n === 1 ? " is" : "s are"} still open at ${site} at the end of ${dl}${late.length ? `, ${late.length} for more than ${lateDays} days` : ""}.\n\n${text}\nMark each one complete once it's handled, or In progress if someone is on it:\n${link}\n`;
  if (dry) return { dry: true, to: to.length, cc: cc.length, late: late.length, subject, html };
  if (preview) { await sendMail(to, subject, html, plain); return { sent: to.length, preview: true }; }
  await sendMail(to, subject, html, plain, cc);
  const { error: uErr } = await db.from("cult_alert_digest_log").update({ emailed_at: new Date().toISOString(), alerts: n, sent_to: [...to, ...cc] }).eq("id", id);
  return { sent: to.length, cc: cc.length, alerts: n, ...(uErr ? { logged: false } : {}) };
}

// ---- Notes: rollover at a closing checklist (the page's CM.noteRolled and CM.noteShows, the same rule) ----
// A task not done rolls into the next day when its facility's closing checklist for the day was submitted (closed: 'site|day'),
// and on while each day's closing is in; one in progress stays from the day it was started until it is done (never into a day
// still to come). Nothing from before ROLL_FROM rolls over.
const ROLL_FROM = "2026-12-03";
// the rollover emails start with the closings of 12/4 (Gianni, 2026-12-03, asked whether to send them for that day's closings,
// submitted before the email existed: "No, start tomorrow")
const ROLL_MAIL_FROM = "2026-12-04";
const laDay = (t: string | Date = new Date()) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ });
const addDay = (d: string, n = 1) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function rolled(t: any, day: string, closed: Set<string>) {
  if (t.daily || !t.day || t.day >= day || t.day < ROLL_FROM) return false;
  for (let d = t.day; d < day; d = addDay(d)) if (!closed.has(`${t.site}|${d}`)) return false;
  return true;
}
function shows(t: any, day: string, closed: Set<string>, today: string) {
  if (!t.day || t.day > day) return false;
  if (t.daily || t.day === day) return true;
  if ((t.status === "done" || t.status === "skipped") && t.done_day) { if (t.done_day < day) return false; if (t.done_day === day) return true; }
  if (t.day < ROLL_FROM) return false;
  if (rolled(t, day, closed)) return true;
  return day <= today && t.status === "progress" && !!t.status_at && laDay(t.status_at) <= day;
}
async function closedDays(sites: string[], from: string, to: string) {
  if (!(from < to)) return new Set<string>();
  const { data, error } = await db.from("cult_checklists").select("site,day").in("site", sites).eq("kind", "close").eq("status", "submitted")
    .gte("day", from).lt("day", to);
  if (error) throw new Error(error.message);
  return new Set((data || []).map((x: any) => `${x.site}|${x.day}`));
}

// ---- Notes: Send to team ----
const SECT: [string, string][] = [["flower", "Flower"], ["veg", "Veg"], ["fix", "To fix / build"]];
const PLACE: Record<string, string> = { veg: "Veg", dry: "Dry room" };
// a task as the growers read it: its words with each @name that is a name on it taken out, then (who)
function taskWords(t: any) {
  const names: string[] = Array.isArray(t.who) ? t.who : [];
  const words = String(t.text || "").replace(/@([^\s@,;]+)/g, (_m: string, n: string) =>
    names.some((w) => w.toLowerCase().startsWith(n.toLowerCase())) ? "" : n).replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1").trim();
  return { words, names };
}
async function notesLists(day: string, sites: string[]) {
  const [tq, dq, rq] = await Promise.all([
    db.from("cult_notes_tasks").select("id,site,section,text,room_id,place,who,daily,day,status,status_at,done_day,sort").in("site", sites).is("deleted_at", null).lte("day", day)
      .or(`done_day.is.null,done_day.gte.${day}`),
    db.from("cult_notes_daily").select("task_id,status").eq("day", day),
    db.from("cult_rooms").select("id,name"),
  ]);
  for (const r of [tq, dq, rq]) if (r.error) throw new Error(r.error.message);
  const dailyDone = new Set((dq.data || []).filter((d: any) => d.status === "done" || d.status === "skipped").map((d: any) => d.task_id));   // skipped: not left undone
  const dailyProg = new Set((dq.data || []).filter((d: any) => d.status === "progress").map((d: any) => d.task_id));
  const room = new Map((rq.data || []).map((r: any) => [r.id, String(r.name || "").replace(/^\S+\s+(?=Room\b)/, "")]));
  const order = (t: any) => SECT.findIndex(([k]) => k === t.section);
  const lists: Record<string, any[]> = {}, tasks = (tq.data || []) as any[];
  const lo = tasks.reduce((a: string | null, t: any) => (!t.daily && t.day < day && t.day >= ROLL_FROM && t.status !== "done" && t.status !== "skipped" && (!a || t.day < a) ? t.day : a), null);
  const closed = lo ? await closedDays(sites, lo, day) : new Set<string>(), today = laDay();
  for (const t of tasks) {
    if (!shows(t, day, closed, today)) continue;
    const done = t.daily ? dailyDone.has(t.id) : t.status === "done" || t.status === "skipped";
    if (done) continue;
    const prog = t.daily ? dailyProg.has(t.id) : t.status === "progress";
    (lists[t.site] ||= []).push({ ...t, prog, from: !t.daily && t.day < day ? t.day : null, where: t.room_id ? room.get(t.room_id) || "" : t.place ? PLACE[t.place] || "" : "" });
  }
  for (const k of Object.keys(lists)) lists[k].sort((a, b) => order(a) - order(b) || a.sort - b.sort || a.id - b.id);
  return lists;
}
function listHTML(rows: any[], fresh: Set<number> | null) {
  let h = "", text = "";
  for (const [k, label] of SECT) {
    const part = rows.filter((t) => t.section === k);
    if (!part.length) continue;
    h += `<div style="margin:14px 0 4px;font-weight:700;color:#2f6b45">${esc(label)}</div><ol style="margin:0;padding-left:22px">`;
    text += `\n${label}\n`;
    part.forEach((t, i) => {
      const { words, names } = taskWords(t), isNew = fresh && fresh.has(t.id);
      h += `<li style="margin:4px 0">${t.where ? `<b>${esc(t.where)}</b> &middot; ` : ""}${esc(words)}`
        + `${names.length ? ` <span style="color:#555">(${esc(names.join(", "))})</span>` : ""}`
        + `${t.daily ? ` <span style="color:#777;font-size:12px">every day</span>` : ""}`
        + `${t.prog ? ` <span style="color:#1d5fa8;font-size:12px;font-weight:600">In progress</span>` : ""}`
        + `${t.from ? ` <span style="color:#9c5d09;font-size:12px;font-weight:600">rolled over from ${esc(dayLabel(t.from))}</span>` : ""}`
        + `${isNew ? ` <span style="background:#e6f1fb;color:#0c447c;font-size:11px;font-weight:700;padding:1px 6px;border-radius:6px">NEW</span>` : ""}</li>`;
      text += `${i + 1}. ${t.where ? `${t.where}: ` : ""}${words}${names.length ? ` (${names.join(", ")})` : ""}${t.daily ? " (every day)" : ""}${t.prog ? " (in progress)" : ""}${t.from ? ` (rolled over from ${dayLabel(t.from)})` : ""}${isNew ? " NEW" : ""}\n`;
    });
    h += "</ol>";
  }
  return { h, text };
}
async function notes(body: any) {
  const dry = body.dry === true;
  let send: any = null;
  if (Number.isFinite(Number(body.id)) && body.id != null) {
    const { data, error } = await db.from("cult_notes_sends").select("*").eq("id", Number(body.id)).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { sent: 0, why: "no such send" };
    if (data.emailed_at && !dry) return { sent: 0, why: "already sent" };
    send = data;
  } else if (dry && /^\d{4}-\d{2}-\d{2}$/.test(String(body.day)) && Array.isArray(body.sites)) {
    send = { id: null, day: body.day, sites: body.sites.filter((x: string) => SITES[x]), sent_by: body.by || "", task_ids: [] };
  } else return { sent: 0, why: "no send" };
  const day: string = send.day, sites: string[] = send.sites || [];
  const lists = await notesLists(day, sites);
  const { data: gs, error: gErr } = await db.rpc("cult_notes_growers", { p_sites: sites });
  if (gErr) throw new Error(gErr.message);
  // what each facility was sent before today's press: the tasks not on it are new
  const { data: prev, error: pErr } = await db.from("cult_notes_sends").select("id,sites,task_ids").eq("day", day).not("emailed_at", "is", null);
  if (pErr) throw new Error(pErr.message);
  const before = (site: string) => {
    const old = (prev || []).filter((p: any) => p.id !== send.id && (p.sites || []).includes(site));
    return old.length ? new Set<number>(old.flatMap((p: any) => p.task_ids || []).map(Number)) : null;
  };
  const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
  const dl = dayLabel(day).replace(",", ""), when = day === today ? "today" : dl, by = who(send.sent_by);
  const out: any[] = [], names: string[] = [];
  let copyH = "", copyT = "", errs: string[] = [];
  for (const site of sites) {
    const rows = lists[site] || [], name = SITES[site] || site;
    const to = (gs || []).filter((g: any) => g.site === site);
    if (!rows.length || !to.length) continue;
    const old = before(site), fresh = old ? new Set<number>(rows.map((t: any) => t.id).filter((id: number) => !old.has(id))) : null;
    const { h, text } = listHTML(rows, fresh);
    const link = `${PAGE_URL}#notes&site=${site}${day === today ? "" : `&day=${day}`}`;
    const lead = old
      ? `${esc(by)} updated the <b>${esc(name)}</b> tasks for <b>${esc(dl)}</b>${fresh && fresh.size ? `: <b>${fresh.size} new</b>` : ""}.`
      : `${esc(by)} posted the <b>${esc(name)}</b> tasks for <b>${esc(dl)}</b>.`;
    const html = shell(`${name} tasks, ${dl}`, `<p style="margin:0 0 4px">${lead}</p>${h}${button(link, when === "today" ? "Open today's tasks" : `Open the tasks for ${dl}`)}`
      + `<p style="margin:12px 0 0;font-size:13px;color:#777">Mark each one To do, In progress or Done there. Open it in Safari or Chrome, not the preview inside your email app.</p>`);
    const subject = old ? `Tasks updated: ${name}, ${dl}${fresh && fresh.size ? ` (${fresh.size} new)` : ""}` : `${when === "today" ? "Today's tasks" : `Tasks for ${dl}`}: ${name}`;
    const plain = `${old ? `${by} updated the ${name} tasks for ${dl}.` : `${by} posted the ${name} tasks for ${dl}.`}\n${text}\nOpen the tasks: ${link}\n`;
    const toNames = to.map((g: any) => g.name);
    out.push({ site, to: toNames, subject, html });
    copyH += `<div style="margin:16px 0 0;padding-top:10px;border-top:1px solid #eee"><b>${esc(name)}</b> <span style="color:#777">to ${esc(toNames.join(", "))}</span>${h}</div>`;
    copyT += `\n${name} (to ${toNames.join(", ")})${text}`;
    if (!dry) {
      try { await sendMail(to.map((g: any) => g.email), subject, html, plain); names.push(...toNames); }
      catch (e) { errs.push(`${name}: ${String((e as Error)?.message || e)}`); dropMail(); }
    }
  }
  const copyTo = await harvestCc([]);
  const copySubject = `Copy: tasks sent to the growers, ${dl}`;
  const copyHtml = shell(`Tasks sent, ${dl}`, `<p style="margin:0">${esc(by)} sent these from the Notes page.</p>${copyH || "<p>Nothing was sent: no tasks, or no growers.</p>"}`);
  if (dry) return { dry: true, emails: out, copy: { to: copyTo.length, subject: copySubject, html: copyHtml } };
  if (out.length && copyTo.length) {
    try { await sendMail(copyTo, copySubject, copyHtml, `${by} sent these from the Notes page.\n${copyT}`); }
    catch (e) { errs.push(`copy: ${String((e as Error)?.message || e)}`); dropMail(); }
  }
  const { error: uErr } = await db.from("cult_notes_sends").update({
    emailed_at: new Date().toISOString(), sent_names: [...new Set(names)], sent_count: new Set(names).size, error: errs.length ? errs.join("; ") : out.length ? null : "nothing to send",
  }).eq("id", send.id);
  return { sent: names.length, facilities: out.length, ...(errs.length ? { errors: errs } : {}), ...(uErr ? { logged: false } : {}) };
}

// ---- Notes: what a closing checklist leaves undone ----
async function rollover(id: number, dry: boolean, preview = false) {
  if (!Number.isFinite(id)) return { sent: 0, why: "no checklist id" };
  const { data: l, error } = await db.from("cult_checklists").select("id,site,day,kind,status,submitted_by,submitted_at").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!l || l.kind !== "close" || l.status !== "submitted") return { sent: 0, why: "not a submitted closing checklist" };
  if (l.day < ROLL_FROM) return { sent: 0, why: "before rollovers began" };
  if (l.day < ROLL_MAIL_FROM && !dry && !preview) return { sent: 0, why: "the rollover emails start with the closings of 12/4" };
  const mark = !dry && !preview;
  if (mark) {
    const { data: was, error: wErr } = await db.from("cult_rollover_mail_log").select("list_id").eq("list_id", id).eq("submitted_at", l.submitted_at).maybeSingle();
    if (wErr) throw new Error(wErr.message);
    if (was) return { sent: 0, why: "already sent" };
  }
  const rows = (await notesLists(l.day, [l.site]))[l.site] || [];
  const rolls = rows.filter((t: any) => !t.daily), daily = rows.filter((t: any) => t.daily);
  const log = async (sentTo: string[], note: string | null) => {
    const { error: e } = await db.from("cult_rollover_mail_log").upsert({ list_id: id, submitted_at: l.submitted_at, sent_to: sentTo, tasks: rolls.length, note });
    return !e;
  };
  if (!rows.length) { if (mark) await log([], "nothing left undone"); return { sent: 0, why: "nothing left undone" }; }
  const site = SITES[l.site] || l.site, day = dayLabel(l.day), next = addDay(l.day), nextL = dayLabel(next), n = rolls.length;
  const R = listHTML(rolls, null), D = listHTML(daily, null);
  const lead = `${esc(who(l.submitted_by))} submitted the <b>${esc(site)} closing checklist</b> for <b>${esc(day)}</b> at ${esc(clock(l.submitted_at))}.`
    + (n ? ` ${n === 1 ? "This task wasn't" : `These ${n} tasks weren't`} marked done, so ${n === 1 ? "it rolls" : "they roll"} over to <b>${esc(nextL)}</b>:` : "");
  const link = `${PAGE_URL}#notes&site=${l.site}&day=${next}`;
  const html = shell(`${site}: ${n ? `${n} task${n === 1 ? "" : "s"} rolled over` : "every-day tasks not done"}`,
    `<p style="margin:0 0 4px">${lead}</p>${R.h}`
    + (daily.length ? `<p style="margin:16px 0 0">Every-day tasks not marked done ${esc(day)} (they're on every day's list):</p>${D.h}` : "")
    + button(link, `Open ${nextL}'s tasks`)
    + `<p style="margin:12px 0 0;font-size:13px;color:#777">Open it in Safari or Chrome, not the preview inside your email app.</p>`);
  const subject = `${preview ? "Draft: " : ""}${site}: ` + (n ? `${n} task${n === 1 ? "" : "s"} not done, rolled over to ${nextL}` : `every-day tasks not marked done (${day})`);
  const plain = `${who(l.submitted_by)} submitted the ${site} closing checklist for ${day} at ${clock(l.submitted_at)}.`
    + (n ? ` Not marked done, rolled over to ${nextL}:\n${R.text}` : "\n") + (daily.length ? `\nEvery-day tasks not marked done ${day}:\n${D.text}` : "") + `\nOpen ${nextL}'s tasks: ${link}\n`;
  // to the facility's growers, copying the checklists' people (Gianni, and Raul copied); no growers: to those
  const { data: gs, error: gErr } = await db.rpc("cult_notes_growers", { p_sites: [l.site] });
  if (gErr) throw new Error(gErr.message);
  const growers = [...new Set((gs || []).map((g: any) => String(g.email || "").toLowerCase()).filter((e: string) => e.includes("@")))];
  const r = await recipients();
  let to = growers, cc = [...new Set([...r.to, ...r.cc])].filter((e) => !to.includes(e));
  if (!to.length) { to = r.to; cc = r.cc.filter((e) => !to.includes(e)); }
  if (dry) return { dry: true, to: to.length, cc: cc.length, tasks: n, daily: daily.length, subject, html };
  if (preview) {
    const me = await harvestCc([]);
    if (!me.length) return { sent: 0, why: "no one to send a draft to" };
    await sendMail(me, subject, html, plain);
    return { sent: me.length, preview: true, tasks: n };
  }
  if (!to.length) { await log([], "no recipients"); return { sent: 0, why: "no recipients" }; }
  await sendMail(to, subject, html, plain, cc);
  const logged = await log([...to, ...cc], null);
  return { sent: to.length, cc: cc.length, tasks: n, ...(logged ? {} : { logged: false }) };
}

// ---- Photos marked urgent ----
const PH_KIND: Record<string, string> = { room: "Whole room", zone: "Room zone", plant: "Plant", nugs: "Trimmed nugs", dry: "Drying", pest: "Pests or problem", other: "Other" };
async function photos(id: number, dry: boolean, preview = false) {
  if (!Number.isFinite(id)) return { sent: 0, why: "no alert id" };
  const { data: a, error } = await db.from("cult_photo_alerts").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!a) return { sent: 0, why: "no such alert" };
  const mark = !dry && !preview;
  if (mark && a.emailed_at) return { sent: 0, why: "already sent" };
  if (mark) await db.from("cult_photo_alerts").update({ tries: (a.tries || 0) + 1, tried_at: new Date().toISOString() }).eq("id", id);
  const fail = async (why: string) => { if (mark) await db.from("cult_photo_alerts").update({ error: why }).eq("id", id); return { sent: 0, why }; };
  const { data: ps, error: pErr } = await db.from("cult_photos").select("id,site,room_id,place,run_no,kind,zone,strain,note,taken_on,path,uploaded_by")
    .in("id", a.photo_ids || []).is("deleted_at", null).order("id");
  if (pErr) throw new Error(pErr.message);
  if (!ps || !ps.length) return await fail("no photos");
  const roomIds = [...new Set(ps.map((p: any) => p.room_id).filter(Boolean))];
  const { data: rooms } = roomIds.length ? await db.from("cult_rooms").select("id,name").in("id", roomIds) : { data: [] as any[] };
  const rn = new Map((rooms || []).map((r: any) => [r.id, r.name]));
  const where = (p: any) => (p.room_id ? rn.get(p.room_id) || p.room_id : `${SITES[p.site] || p.site} ${p.place === "veg" ? "Veg" : "Dry room"}`);
  const what = (p: any) => (p.kind === "zone" && p.zone ? `Zone ${p.zone}` : (PH_KIND[p.kind] || "Photo") + (p.zone ? `, zone ${p.zone}` : ""));
  const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  // the photos themselves, attached: at most 10 and 12 MB in all (the rest are in the app)
  const att: any[] = []; let size = 0, left = 0;
  for (const [i, p] of ps.entries()) {
    if (att.length >= 10) { left++; continue; }
    try {
      const { data: b, error: dErr } = await db.storage.from("cult-photos").download(p.path);
      if (dErr || !b) throw dErr || new Error("no file");
      const bytes = new Uint8Array(await b.arrayBuffer());
      if (size + bytes.length > 12e6) { left++; continue; }
      size += bytes.length;
      att.push({ filename: `${slug(where(p))}-${p.taken_on}-${i + 1}.jpg`, content: bytes, contentType: "image/jpeg", encoding: "binary" });
    } catch { left++; }
  }
  const n = ps.length, first = ps[0], same = ps.every((p: any) => where(p) === where(first));
  const subject = `${preview ? "Draft: " : ""}${n === 1 ? "Urgent photo" : `${n} urgent photos`}: ${where(first)}${same ? "" : " and more"} · ${what(first)}${first.strain ? ` · ${first.strain}` : ""}`;
  const rows = ps.map((p: any) => `<tr><td style="padding:6px 0;border-bottom:1px solid #f0f0f0"><b>${esc(where(p))}</b> &middot; ${esc(what(p))}`
    + `${p.strain ? ` &middot; ${esc(p.strain)}` : ""}${p.run_no ? ` &middot; Run ${p.run_no}` : ""} &middot; taken ${esc(dayLabel(p.taken_on))}`
    + `${p.note ? `<div style="font-style:italic;color:#444">${esc(p.note)}</div>` : ""}</td></tr>`).join("");
  const link = `${PAGE_URL}#photos&photo=${first.id}`;
  const html = shell(n === 1 ? "Urgent photo" : `${n} urgent photos`,
    `<p style="margin:0 0 8px"><b>${esc(who(a.sent_by))}</b> marked ${n === 1 ? "this photo" : `these ${n} photos`} urgent at ${esc(clock(a.created_at))}:</p>`
    + `<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>`
    + `<p style="margin:12px 0 0">${att.length ? `${att.length === 1 ? "The photo is" : `${att.length} photos are`} attached${left ? `; ${left} more ${left === 1 ? "is" : "are"} in the app` : ""}.` : `Open the app to see ${n === 1 ? "it" : "them"}.`}</p>`
    + button(link, n === 1 ? "Open it in the Cultivation app" : "Open them in the Cultivation app"));
  const plain = `${who(a.sent_by)} marked ${n === 1 ? "this photo" : `these ${n} photos`} urgent at ${clock(a.created_at)}:\n`
    + ps.map((p: any) => `- ${where(p)} · ${what(p)}${p.strain ? ` · ${p.strain}` : ""}${p.run_no ? ` · Run ${p.run_no}` : ""} · taken ${dayLabel(p.taken_on)}${p.note ? `. ${p.note}` : ""}`).join("\n")
    + `\nOpen in the app: ${link}\n`;
  let to: string[];
  if (preview) to = await harvestCc([]);
  else {
    const { data: rs, error: rErr } = await db.rpc("cult_photo_alert_to");
    if (rErr) throw new Error(rErr.message);
    to = [...new Set((rs || []).map((r: any) => String(r.email || "").toLowerCase()).filter((e: string) => e.includes("@")))];
  }
  if (dry) return { dry: true, to: to.length, attachments: att.length, bytes: size, subject, html };
  if (!to.length) return await fail("no admins to send to");
  try {
    try { await sendMail(to, subject, html, plain, [], att); }
    catch (e1) {
      dropMail();   // a connection gone stale: once more as it was
      try { await sendMail(to, subject, html, plain, [], att); }
      catch (e2) {  // the photos couldn't go as files: the email still goes, with the link
        if (!att.length) throw e2;
        dropMail();
        const note = `<p style="margin:12px 0 0;color:#b54708">The photos couldn't be attached; open them in the app.</p>`;
        await sendMail(to, subject, html.replace(/<p style="margin:12px 0 0">[^<]*<\/p>/, note), plain, []);
        att.length = 0;
      }
    }
  } catch (e) {
    if (mark) await db.from("cult_photo_alerts").update({ error: String((e as Error)?.message ?? e).slice(0, 300) }).eq("id", id);
    throw e;
  }
  if (mark) {
    const { error: uErr } = await db.from("cult_photo_alerts").update({ emailed_at: new Date().toISOString(), sent_to: to, error: null }).eq("id", id);
    return { sent: to.length, attachments: att.length, ...(uErr ? { logged: false } : {}) };
  }
  return { sent: to.length, preview: true, attachments: att.length };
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
    if (body.job === "notes") return json(await notes(body));
    if (body.job === "remind") return json(await remind(Number(body.id), body.dry === true));
    if (body.job === "runoff") return json(await runoff(Number(body.id), body.dry === true, body.preview === true));
    if (body.job === "digest") return json(await digest(Number(body.id), body.dry === true, body.preview === true));
    if (body.job === "rollover") return json(await rollover(Number(body.id), body.dry === true, body.preview === true));
    if (body.job === "photos") {
      const dry = body.dry === true, preview = body.preview === true, work = photos(Number(body.id), dry, preview);
      const rt = (globalThis as any).EdgeRuntime;   // answer pg_net at once (it waits 5 s) and send in the background
      if (!dry && !preview && rt?.waitUntil) {
        rt.waitUntil(work.catch((e: unknown) => { dropMail(); console.error("photos", String((e as Error)?.message ?? e)); }));
        return json({ started: true }, 202);
      }
      return json(await work);
    }
    return json({ error: "unknown job" }, 400);
  } catch (e) {
    dropMail();
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
