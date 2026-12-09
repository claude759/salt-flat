// ba-notify: outbound email for the BA app. Its server-triggered jobs include:
//   job:'reminder'  — cron-driven, 9am America/Los_Angeles EVERY day. Emails every field
//                     worker who has an ended, not-closed pay period they haven't submitted,
//                     and keeps doing so each morning until they submit (see CHASE_FROM).
//   job:'tasks'     - cron-driven (ba-task-digest), 9am America/Los_Angeles every day. One
//                     "Your tasks" email per person with something on the Schedule: today's
//                     tasks, ones assigned to them since their last email, and trainings and
//                     follow-ups past their day (schedule_task_digest, ba-store-planning.sql).
//   job:'task-notices' - cron-driven (ba-task-notices), every 5 minutes while someone has a new task: one
//                     "New task" email per person a few minutes after a task is given to them
//                     (schedule_task_notices, ba-task-notices.sql; Amanda 2026-11-23).
//   job:'submitted' — DB-trigger-driven. The moment a BA's period flips to
//                     'submitted', email the admin (gianni@wizardtrees.com).
// Sends via Gmail SMTP (app password). Callers prove themselves with a shared
// secret held in Vault — verified by the ba_notify_authorized() RPC, so this
// function never holds the raw secret and randoms can't trigger email blasts.
import { admin, json, preflight } from "../_shared/util.ts";
import { adminCcList, regionCcList, inviteEmail, mailShell, credBox, btn } from "../_shared/mail.ts";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const APP_URL = "https://claude759.github.io/salt-flat/ba/";
const TZ = "America/Los_Angeles";
const GMAIL_USER = Deno.env.get("GMAIL_USER") ?? "";
const GMAIL_PASS = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const FROM_NAME = Deno.env.get("GMAIL_FROM_NAME") ?? "Wizard Trees";
const ADMIN_EMAIL = Deno.env.get("ADMIN_EMAIL") ?? "";
// Periods ending on/after this date are chased EVERY morning until each person submits
// (Gianni 2026-09-26: "keep going out until the BAs submit"). Older periods had the one-time
// reminder only; starting here means turning this on did not resurrect July. The app mirrors
// this date (LATE_SUBMIT_FROM) to keep such a period open to anyone who still owes it.
const CHASE_FROM = "2026-09-25";

const money = (n: unknown) =>
  "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

// current wall-clock date + hour in a time zone (DST-correct); laParts is Los Angeles
function zoneParts(tz: string, d = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false,
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
function laParts(d = new Date()) { return zoneParts(TZ, d); }
// The Schedule's boards for the 9 AM email: each goes at 9 AM on its own clock. A person belongs to the board of
// their tasks (schedule_task_digest's state); New York and Florida keep New York time, every other board Los Angeles.
const EAST_BOARDS = new Set(["NY", "FL"]);
const TASK_BOARDS = [
  { key: "CA", tz: TZ, has: (st: unknown) => !EAST_BOARDS.has(String(st ?? "")) },
  { key: "NY", tz: "America/New_York", has: (st: unknown) => EAST_BOARDS.has(String(st ?? "")) },
];
// PostgREST caps every read at max_rows (1000 on this project): page until a short page,
// and fail loudly rather than decide who to email from a truncated list
async function readAll(build: () => any): Promise<any[]> {
  const out: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}
// shift a YYYY-MM-DD by n days (noon-anchored so DST can't roll the date)
function addDaysISO(iso: string, n: number) {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function periodLabel(p: { label?: string; start_date: string; end_date: string }) {
  return p.label || `${p.start_date} – ${p.end_date}`;
}

let _smtp: SMTPClient | null = null;
async function sendMail(to: string, subject: string, html: string, text: string, cc?: string[]) {
  if (!GMAIL_USER || !GMAIL_PASS) throw new Error("email_not_configured");
  _smtp ??= new SMTPClient({
    connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: GMAIL_USER, password: GMAIL_PASS } },
  });
  // collapse template indentation: whitespace-only lines were quoted-printable-encoded
  // and rendered as a literal '=20' in some clients (seen in Gmail)
  const flat = html.replace(/\n\s*/g, "");
  // subjects must stay PURE ASCII: any non-ASCII char (the en dash in period labels)
  // makes denomailer RFC-2047-encode the subject, and on subjects long enough to wrap
  // (~78 encoded chars — Makenna's name got there) it splits the encoded word so badly
  // the header block breaks and the rest of the headers render as the message body.
  const asciiSubject = subject.replace(/[–—]/g, "-").replace(/[^\x20-\x7E]/g, "");
  const msg: Record<string, unknown> = { from: `${FROM_NAME} <${GMAIL_USER}>`, to, subject: asciiSubject, content: text, html: flat };
  if (cc && cc.length) msg.cc = cc;
  await _smtp.send(msg as never);
}
// after a failed send the shared connection can be left mid-conversation: drop it so the next
// send opens a fresh one (closed in the background, so a dead connection can't hold up the rest)
function dropMail() {
  const c = _smtp;
  _smtp = null;
  try { Promise.resolve(c?.close()).catch(() => {}); } catch { /* already gone */ }
}

function shell(title: string, body: string) {
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:520px;margin:0 auto;color:#1a1a1a">
    <div style="background:#6c5ce7;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-weight:700;font-size:17px">🌲 ${esc(title)}</div>
    <div style="border:1px solid #e6e6e6;border-top:0;border-radius:0 0 12px 12px;padding:20px">${body}</div>
  </div>`;
}
// One email per person per morning, covering every period they still owe (normally one).
// `prior` = how many earlier mornings they were already reminded about any of them.
function reminderEmail(name: string, owed: any[], prior: number) {
  const one = owed.length === 1, p = owed[0];
  const items = owed.map((x) => `<li style="margin:0 0 4px"><b>${esc(periodLabel(x))}</b> (ended ${esc(x.end_date)})</li>`).join("");
  const what = one
    ? `the pay period <b>${esc(periodLabel(p))}</b>, which ended on <b>${esc(p.end_date)}</b>`
    : `these pay periods:</p><ul style="margin:0 0 12px;padding-left:20px">${items}</ul><p style="margin:0 0 12px">`;
  const n = prior + 1;
  const lead = prior === 0
    ? `<p style="margin:0 0 12px">We don't have your mileage &amp; expenses yet for ${what}</p>`
    : `<p style="margin:0 0 12px"><b>Reminder ${n}.</b> We're still waiting on your mileage &amp; expenses for ${what}</p>
       <p style="margin:0 0 12px">It stays open for you until you submit, so you can still add anything missing.</p>`;
  const html = shell(prior === 0 ? "Time to submit your mileage & expenses" : "Still waiting on your mileage & expenses", `
    <p style="margin:0 0 12px">Hi ${esc(name || "there")},</p>
    ${lead}
    <p style="margin:0 0 12px">Please open the app and submit so you can be reimbursed on time.</p>
    <p style="margin:0 0 18px"><b>No mileage or expenses this time?</b> Open the period and tap <b>Nothing to claim</b> so we know it's complete.</p>
    <p style="margin:0 0 8px"><a href="${APP_URL}" style="background:#6c5ce7;color:#fff;text-decoration:none;padding:11px 20px;border-radius:999px;font-weight:700;display:inline-block">Open the app &amp; submit →</a></p>
    <p style="margin:16px 0 0;color:#888;font-size:12px">This reminder comes each morning until it's submitted. If you just submitted, thank you, you can ignore this.</p>`);
  const plain = owed.map((x) => `${periodLabel(x)} (ended ${x.end_date})`).join("; ");
  const text = `Hi ${name || "there"},\n\n${prior === 0 ? "We don't have" : `Reminder ${n}. We're still waiting on`} your mileage & expenses for ${plain}. Please submit them: ${APP_URL}\n\nNo mileage or expenses this time? Open the period and tap "Nothing to claim" so we know it's complete.\n\nThis reminder comes each morning until it's submitted.`;
  const tail = one ? `period ending ${p.end_date}` : `${owed.length} pay periods`;
  // numbered from the 2nd on: identical subjects every morning get grouped by Gmail, which
  // then folds the repeated body (and its button) out of sight
  return { subject: `${prior === 0 ? "Reminder" : `Reminder ${n}, still needed`}: submit your mileage & expenses (${tail})`, html, text };
}
function reopenedEmail(name: string, p: any, closes: string) {
  const lbl = esc(periodLabel(p));
  const html = shell("Your pay period is open again", `
    <p style="margin:0 0 12px">Hi ${esc(name || "there")},</p>
    <p style="margin:0 0 12px">Good news — the pay period <b>${lbl}</b> has been <b>reopened</b> so you can add your mileage &amp; expenses.</p>
    <p style="margin:0 0 18px">Please add them and tap <b>Submit period</b> before <b>${esc(closes)}</b>, when it closes again.</p>
    <p style="margin:0 0 8px"><a href="${APP_URL}" style="background:#6c5ce7;color:#fff;text-decoration:none;padding:11px 20px;border-radius:999px;font-weight:700;display:inline-block">Open the app &amp; add yours →</a></p>
    <p style="margin:16px 0 0;color:#888;font-size:12px">If you don't have anything to add, no action needed.</p>`);
  const text = `Hi ${name || "there"},\n\nThe pay period ${periodLabel(p)} has been reopened so you can add your mileage & expenses. Please add them and tap Submit period before ${closes}, when it closes again: ${APP_URL}`;
  return { subject: `Reopened: add your mileage & expenses for ${periodLabel(p)}`, html, text };
}
function submittedForEmail(name: string, p: any, by: string, sub: any) {
  const t = sub?.totals || {};
  const lbl = esc(periodLabel(p));
  const html = shell("Your pay period was submitted for you", `
    <p style="margin:0 0 12px">Hi ${esc(name || "there")},</p>
    <p style="margin:0 0 12px"><b>${esc(by || "A manager")}</b> submitted your pay period <b>${lbl}</b> for you, so it's now with us for approval.</p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 16px;font-size:14px">
      <tr><td style="padding:4px 0;color:#555">Mileage</td><td style="padding:4px 0;text-align:right;font-weight:600">${money(t.mileage)}</td></tr>
      <tr><td style="padding:4px 0;color:#555">Expenses</td><td style="padding:4px 0;text-align:right;font-weight:600">${money(t.expenses)}</td></tr>
      <tr><td style="padding:8px 0 0;border-top:1px solid #eee;font-weight:700">Reimburse total</td><td style="padding:8px 0 0;border-top:1px solid #eee;text-align:right;font-weight:700">${money(t.total ?? (Number(t.mileage||0)+Number(t.expenses||0)))}</td></tr>
    </table>
    <p style="margin:0 0 14px;padding:9px 12px;background:#fff6e5;border-left:3px solid #e8a33d;border-radius:6px;font-size:13px"><b>This means the period is now read-only for you.</b> If you still have mileage or expenses to add for it, reply to ${esc(by || "your manager")} or Gianni and ask them to reopen it.</p>
    <p style="margin:0"><a href="${APP_URL}" style="background:#6c5ce7;color:#fff;text-decoration:none;padding:11px 20px;border-radius:999px;font-weight:700;display:inline-block">Open the app →</a></p>`);
  const text = `Hi ${name || "there"},\n\n${by || "A manager"} submitted your pay period ${periodLabel(p)} for you. Reimburse total ${money(t.total ?? (Number(t.mileage||0)+Number(t.expenses||0)))}.\n\nThis means the period is now READ-ONLY for you. If you still have mileage or expenses to add, ask ${by || "your manager"} or Gianni to reopen it.\n\n${APP_URL}`;
  return { subject: `${by || "A manager"} submitted your ${periodLabel(p)} period for you`, html, text };
}
function submittedEmail(ba: any, p: any, sub: any) {
  const t = sub?.totals || {};
  const lbl = esc(periodLabel(p));
  const row = (k: string, v: string) => `<tr><td style="padding:4px 0;color:#555">${k}</td><td style="padding:4px 0;text-align:right;font-weight:600">${v}</td></tr>`;
  const html = shell("A BA submitted mileage & expenses", `
    <p style="margin:0 0 12px"><b>${esc(ba?.full_name || "A brand ambassador")}</b> just submitted for the period <b>${lbl}</b>.</p>
    <table style="width:100%;border-collapse:collapse;margin:0 0 16px;font-size:14px">
      ${row("Mileage", money(t.mileage))}
      ${row("Expenses (reimburse)", money(t.expenses))}
      ${t.company_card ? row("Company-paid (not reimbursed)", money(t.company_card)) : ""}
      ${t.labor ? row("Labor (recorded)", money(t.labor)) : ""}
      <tr><td style="padding:8px 0 0;border-top:1px solid #eee;font-weight:700">Reimburse total</td><td style="padding:8px 0 0;border-top:1px solid #eee;text-align:right;font-weight:700">${money(t.total ?? (Number(t.mileage||0)+Number(t.expenses||0)))}</td></tr>
    </table>
    <p style="margin:0"><a href="${APP_URL}" style="background:#6c5ce7;color:#fff;text-decoration:none;padding:11px 20px;border-radius:999px;font-weight:700;display:inline-block">Review in the app →</a></p>`);
  const text = `${ba?.full_name || "A BA"} submitted for ${periodLabel(p)}. Mileage ${money(t.mileage)}, Expenses ${money(t.expenses)}, Reimburse total ${money(t.total ?? (Number(t.mileage||0)+Number(t.expenses||0)))}. Review: ${APP_URL}`;
  return { subject: `${ba?.full_name || "A BA"} submitted mileage & expenses (${periodLabel(p)})`, html, text };
}

function approvedEmail(ba: any, p: any, sub: any, approver: any, wasSubmitted: boolean) {
  const t = sub?.totals || {};
  const lbl = esc(periodLabel(p));
  const who = esc(approver?.full_name || "An admin");
  const row = (k: string, v: string) => `<tr><td style="padding:4px 0;color:#555">${k}</td><td style="padding:4px 0;text-align:right;font-weight:600">${v}</td></tr>`;
  // The pointed case: an admin approved rows the BA never submitted. That is allowed
  // (a BA who forgets shouldn't block payroll) but it should never happen quietly.
  const flag = wasSubmitted ? "" :
    `<p style="margin:0 0 12px;padding:9px 12px;background:#fff6e5;border-left:3px solid #e8a33d;font-size:13px">
       <b>Approved without a submission.</b> ${who} approved these rows directly &mdash;
       ${esc(ba?.full_name || "the BA")} never pressed Submit, so nobody attested to them.</p>`;
  const html = shell("A pay period was approved", `
    <p style="margin:0 0 12px"><b>${who}</b> approved <b>${esc(ba?.full_name || "a brand ambassador")}</b>'s period <b>${lbl}</b>.</p>
    ${flag}
    <table style="width:100%;border-collapse:collapse;margin:0 0 16px;font-size:14px">
      ${row("Mileage", money(t.mileage))}
      ${row("Expenses (reimburse)", money(t.expenses))}
      ${t.company_card ? row("Company-paid (not reimbursed)", money(t.company_card)) : ""}
      ${t.labor ? row("Labor (recorded)", money(t.labor)) : ""}
      <tr><td style="padding:8px 0 0;border-top:1px solid #eee;font-weight:700">Reimburse total</td><td style="padding:8px 0 0;border-top:1px solid #eee;text-align:right;font-weight:700">${money(t.total ?? (Number(t.mileage||0)+Number(t.expenses||0)))}</td></tr>
    </table>
    <p style="margin:0"><a href="${APP_URL}" style="background:#6c5ce7;color:#fff;text-decoration:none;padding:11px 20px;border-radius:999px;font-weight:700;display:inline-block">Open the app &rarr;</a></p>`);
  const text = `${approver?.full_name || "An admin"} approved ${ba?.full_name || "a BA"}'s period ${periodLabel(p)}`
    + (wasSubmitted ? "" : " (approved WITHOUT a submission - the BA never pressed Submit)")
    + `. Reimburse total ${money(t.total ?? (Number(t.mileage||0)+Number(t.expenses||0)))}. ${APP_URL}`;
  return { subject: `${ba?.full_name || "A BA"} period APPROVED by ${approver?.full_name || "an admin"} (${periodLabel(p)})`, html, text };
}

// ── "Your tasks" email (job 'tasks'): pure, so tests/ba-notify-tasks.test.mjs can run it ──
// Each task arrives as schedule_task_digest builds it: {id, date, time, kind, title, account, notes, booking}.
const TASK_KINDS: Record<string, string> = {
  visit: "Visit", pad: "Demo / PAD", edu: "Education talk", training: "Training", followup: "Follow-up", delivery: "Delivery",
};
const TASKS_FOOTER = "Visits mark themselves done when you log a trip or hours at that store that day, or file the post-visit report. Tap Done in the app for trainings and follow-ups.";
const firstName = (n: unknown) => String(n ?? "").trim().split(/\s+/)[0];
// 'HH:MM' (24-hour, as the Schedule stores it) the way the app shows a time: 9 AM, 10:30 AM, 1:05 PM
function taskTime(v: unknown) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(v ?? "").trim());
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 || 12}${m[2] === "00" ? "" : ":" + m[2]} ${h < 12 ? "AM" : "PM"}`;
}
// a YYYY-MM-DD as the app's My tasks writes it, "Tue Nov 24", or long, "Saturday, Nov 21"
function taskDay(iso: unknown, long = false) {
  const d = new Date(String(iso ?? "").slice(0, 10) + "T12:00:00Z");
  if (isNaN(d.getTime())) return "";
  const o = { timeZone: "UTC", month: "short", day: "numeric" } as const;
  return long ? d.toLocaleDateString("en-US", { ...o, weekday: "long" })
    : d.toLocaleDateString("en-US", { ...o, weekday: "short" }).replace(",", "");
}
// the notes on one line, cut at a word near 120 characters
function taskNote(v: unknown, max = 120) {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1), sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : s.slice(0, max)).replace(/[\s,;:.-]+$/, "") + "…";
}
// one task, one line: its day (outside Today), time, type, title, store and notes, plus "Needs
// scheduling" for a visit still to be booked with the store
function taskLine(t: any, withDay: boolean, was = "") {
  const kind = TASK_KINDS[t?.kind] || "Task";
  const one = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
  const title = one(t?.title), store = one(t?.account);
  const head = [withDay ? taskDay(t?.date) : "", taskTime(t?.time), kind].filter(Boolean).join(" · ");
  const rest = [title.toLowerCase() === kind.toLowerCase() ? "" : title, store].filter(Boolean);
  const note = taskNote(t?.notes), needs = t?.booking === "needs";
  const html = `<li style="margin:0 0 8px"><b>${esc(head)}</b>`
    + (was ? ` <span style="color:#8a5300">(was ${esc(was)})</span>` : "")
    + rest.map((x) => ` · ${esc(x)}`).join("")
    + (note ? ` <span style="color:#666">· ${esc(note)}</span>` : "")
    + (needs ? ` <span style="background:#fff6e5;color:#8a5300;border-radius:6px;padding:1px 6px;font-size:12px;font-weight:700;white-space:nowrap">Needs scheduling</span>` : "")
    + `</li>`;
  const text = "- " + [head + (was ? ` (was ${was})` : ""), ...rest, note].filter(Boolean).join(" · ")
    + (needs ? " (Needs scheduling)" : "");
  return { html, text };
}
// The morning email: Today, New for you (assigned since their last one) and Past due (trainings and
// follow-ups past their day), each only when it has something. Every line goes through taskLine.
function tasksEmail(name: string, dateISO: string, lists: { today: any[]; added: any[]; overdue: any[] }) {
  const day = taskDay(dateISO, true);
  const parts: [string, any[], boolean][] = [
    ["Today", lists.today, false], ["New for you", lists.added, true], ["Past due", lists.overdue, true]];
  const shown = parts.filter(([, l]) => l.length).map(([h, l, withDay]) => ({ h, lines: l.map((t) => taskLine(t, withDay)) }));
  const html = mailShell(`Your tasks for ${day}`, `
    <p style="margin:0 0 14px">Hi ${esc(name || "there")}, here are your tasks.</p>
    ${shown.map((s) => `<p style="margin:0 0 6px;font-weight:700">${esc(s.h)}</p>
      <ul style="margin:0 0 14px;padding-left:18px">${s.lines.map((x) => x.html).join("")}</ul>`).join("")}
    <p style="margin:0 0 8px">${btn(APP_URL, "Open the app →")}</p>
    <p style="margin:16px 0 0;color:#888;font-size:12px">${esc(TASKS_FOOTER)}</p>`);
  const text = `Hi ${name || "there"}, here are your tasks for ${day}.\n\n`
    + shown.map((s) => `${s.h}\n${s.lines.map((x) => x.text).join("\n")}`).join("\n\n")
    + `\n\nOpen the app: ${APP_URL}\n\n${TASKS_FOOTER}`;
  return { subject: `Your tasks for ${day}`, html, text };
}
// A few minutes after a task is given to someone (job 'task-notices'): one email with the new tasks, each line
// as in the morning email, with its day. One task: the subject says what, where and which day; several: how many.
function noticeEmail(name: string, tasks: any[]) {
  const list = Array.isArray(tasks) ? tasks : [];
  const n = list.length, t = list[0] || {};
  const one = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
  const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, "") + "...");
  const kind = TASK_KINDS[t?.kind] || "Task", title = one(t?.title), store = one(t?.account);
  const what = title && title.toLowerCase() !== kind.toLowerCase() ? title : kind;
  const subject = n === 1
    ? `New task for ${taskDay(t?.date)}: ${cut(what, 50)}${store ? ` at ${cut(store, 50)}` : ""}`
    : `${n} new tasks on your schedule`;
  const lead = n === 1 ? "this was just added to your schedule" : "these were just added to your schedule";
  const lines = list.map((x) => taskLine(x, true));
  const html = mailShell(n === 1 ? "A new task for you" : `${n} new tasks for you`, `
    <p style="margin:0 0 14px">Hi ${esc(name || "there")}, ${lead}.</p>
    <ul style="margin:0 0 14px;padding-left:18px">${lines.map((x) => x.html).join("")}</ul>
    <p style="margin:0 0 8px">${btn(APP_URL, "Open the app →")}</p>
    <p style="margin:16px 0 0;color:#888;font-size:12px">${esc(TASKS_FOOTER)}</p>`);
  const text = `Hi ${name || "there"}, ${lead}.\n\n${lines.map((x) => x.text).join("\n")}\n\nOpen the app: ${APP_URL}\n\n${TASKS_FOOTER}`;
  return { subject, html, text };
}
// A few minutes after someone else moves a task to another day (job 'task-notices', ba-task-moves.sql): one email
// with the moved tasks, each line as in the morning email with its new day, then the day it was on. One task: the
// subject says the new day, what and where; several: how many. Each task carries the first name of who moved it.
function moveEmail(name: string, tasks: any[]) {
  const list = Array.isArray(tasks) ? tasks : [];
  const n = list.length, t = list[0] || {};
  const one = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
  const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, "") + "...");
  const kind = TASK_KINDS[t?.kind] || "Task", title = one(t?.title), store = one(t?.account);
  const what = title && title.toLowerCase() !== kind.toLowerCase() ? title : kind;
  const subject = n === 1
    ? `Task moved to ${taskDay(t?.date)}: ${cut(what, 50)}${store ? ` at ${cut(store, 50)}` : ""}`
    : `${n} of your tasks moved to new days`;
  const movers = [...new Set(list.map((x) => firstName(x?.by)).filter(Boolean))];
  const who = movers.length === 1 ? `${movers[0]} moved` : "";
  const lead = n === 1 ? (who ? `${who} this task to a new day` : "this task moved to a new day")
    : (who ? `${who} these tasks to new days` : "these tasks moved to new days");
  const lines = list.map((x) => taskLine(x, true, taskDay(x?.from)));
  const html = mailShell(n === 1 ? "Your task moved" : `${n} of your tasks moved`, `
    <p style="margin:0 0 14px">Hi ${esc(name || "there")}, ${esc(lead)}.</p>
    <ul style="margin:0 0 14px;padding-left:18px">${lines.map((x) => x.html).join("")}</ul>
    <p style="margin:0 0 8px">${btn(APP_URL, "Open the app →")}</p>
    <p style="margin:16px 0 0;color:#888;font-size:12px">${esc(TASKS_FOOTER)}</p>`);
  const text = `Hi ${name || "there"}, ${lead}.\n\n${lines.map((x) => x.text).join("\n")}\n\nOpen the app: ${APP_URL}\n\n${TASKS_FOOTER}`;
  return { subject, html, text };
}
// ── end "Your tasks" email ──

Deno.serve(async (req) => {
  const pf = preflight(req); if (pf) return pf;
  try {
    const body = await req.json().catch(() => ({}));
    const job = body.job;
    const db = admin();

    // authorize: the shared secret lives in Vault; the RPC returns true/false so
    // we never pull the raw value into this function.
    const secret = req.headers.get("x-notify-secret") ?? "";
    const { data: ok } = await db.rpc("ba_notify_authorized", { candidate: secret });
    if (ok !== true) return json({ ok: false, error: "forbidden" }, 403);

    const dry = body.dry_run === true;      // compute recipients, don't send
    const testTo = body.test_to as string | undefined; // divert real sends to one address

    if (job === "reminder") {
      const force = body.force === true;    // bypass the 9am/once-a-day guards for testing
      const { date, hour } = laParts();
      // 9am LA (moved from 11am, 2026-09-12). The cron fires at 16:00 and 17:00 UTC so one of
      // the two lands on 9am local whichever side of DST we're on; this guard picks it.
      if (!force && hour !== 9) return json({ ok: true, skipped: `not 9am LA (hour ${hour})` });
      // Which periods: every one that has ENDED, isn't closed, and ended on/after CHASE_FROM.
      // force + ended_on pins a single period (manual sends, tests, older periods).
      const pinned = (force && typeof body.ended_on === "string") ? body.ended_on : null;
      const { data: pRows } = pinned
        ? await db.from("pay_periods").select("*").eq("end_date", pinned).limit(1)
        : await db.from("pay_periods").select("*").lt("end_date", date).gte("end_date", CHASE_FROM).order("end_date");
      const periods = (pRows || []).filter((p) => pinned || p.status !== "closed");
      if (!periods.length) return json({ ok: true, skipped: pinned ? `no pay period ended ${pinned}` : "no ended pay period is still open" });
      const pids = periods.map((p) => p.id);

      // Remind FIELD WORKERS: anyone who files their own mileage/hours — BAs, REGIONAL
      // admins (Maddy/NY, Keelin & Drew/FL), and universal admins who still work a region
      // themselves (home_region set, e.g. Amanda/CA). Pure oversight admins (no region and
      // no home_region — Gianni, Victoria) are never reminded; they're the CC instead.
      const { data: people } = await db.from("profiles").select("id,full_name,email,role,region,home_region,non_ba,reminder_cc,created_at").eq("active", true);
      // A work region is required for BAs too: handle_new_user makes every new login an active,
      // region-less role 'ba' profile (SSO sign-ins to the other apps on this project), and
      // those must never be chased daily.
      const fieldWorkers = (people || []).filter((b) =>
        !b.non_ba && (b.region || b.home_region) && (b.role === "ba" || b.role === "admin"));
      const key = (ba: string, pid: string) => `${ba}|${pid}`;
      // done = submitted or approved (an admin approving for them counts)
      const subs = await readAll(() => db.from("submissions").select("id,ba_id,period_id")
        .in("period_id", pids).in("status", ["submitted", "approved"]).order("id"));
      const done = new Set(subs.map((s) => key(s.ba_id, s.period_id)));
      // earlier reminders: numbers the follow-ups, and stops a second send on the same LA day
      const logs = await readAll(() => db.from("reminder_log").select("id,ba_id,period_id,sent_on")
        .in("period_id", pids).order("id"));
      const prior = new Map<string, number>(), today = new Set<string>(), logged = new Set<string>();
      for (const l of logs) {
        const k = key(l.ba_id, l.period_id);
        logged.add(k);
        if (l.sent_on === date) today.add(k); else prior.set(k, (prior.get(k) || 0) + 1);
      }
      // [3] Only chase a period someone was a field worker for when it ended: its first morning
      // (the newest ended period) or one they've already been reminded about. Without this, a
      // reactivated person (or one newly given a region) would owe every period since CHASE_FROM.
      const newest = pinned ? null : periods[periods.length - 1]?.id;
      const targets = fieldWorkers.filter((b) => b.email).map((b) => ({
        b,
        owed: periods.filter((p) => !done.has(key(b.id, p.id))
          // someone who joined after a period ended never owed it (compared as LA dates)
          && (!b.created_at || laParts(new Date(b.created_at)).date <= p.end_date)
          && (pinned || p.id === newest || logged.has(key(b.id, p.id)))
          && (force || !today.has(key(b.id, p.id)))),
      })).filter((t) => t.owed.length);
      const priorFor = (t: { b: any; owed: any[] }) => Math.max(0, ...t.owed.map((p) => prior.get(key(t.b.id, p.id)) || 0));

      // Admin address, plus anyone named on that person's profile (a lead who chases
      // their submissions). Never the recipient themselves, never a duplicate.
      const ccFor = (b: { email?: string; reminder_cc?: string[] }, to: string) => {
        if (testTo) return undefined;                    // diverted test sends stay private
        const list = [...(ADMIN_EMAIL ? [ADMIN_EMAIL] : []), ...(b.reminder_cc ?? [])]
          .map((e) => String(e || "").trim()).filter(Boolean)
          .filter((e) => e.toLowerCase() !== String(to).toLowerCase());
        const seen = new Set<string>();
        const out = list.filter((e) => { const k = e.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
        return out.length ? out : undefined;
      };
      if (dry) return json({ ok: true, date, periods: periods.map((p) => p.end_date),
        would_remind: targets.map((t) => ({ name: t.b.full_name, email: testTo || t.b.email,
          periods: t.owed.map((p) => p.end_date), reminder_no: priorFor(t) + 1,
          cc: ccFor(t.b, testTo || t.b.email) ?? [] })) });

      const sent: any[] = [];
      for (const t of targets) {
        const { subject, html, text } = reminderEmail(t.b.full_name, t.owed, priorFor(t));
        const to = testTo || t.b.email;
        // CC the admin on every reminder (per Gianni 2026-07-18) — skipped on diverted test sends
        const cc = ccFor(t.b, to);
        try {
          await sendMail(to, subject, html, text, cc);
          sent.push({ to, periods: t.owed.map((p) => p.end_date), reminder_no: priorFor(t) + 1, ok: true });
          // log it (not for diverted test sends) so the same morning never sends twice
          if (!testTo) await db.from("reminder_log").upsert(
            t.owed.map((p) => ({ ba_id: t.b.id, period_id: p.id, sent_on: date })),
            { onConflict: "ba_id,period_id,sent_on", ignoreDuplicates: true });
        } catch (e) { sent.push({ to, ok: false, error: String((e as Error)?.message || e) }); }
      }
      // first-reminder stamp on the period (the admin page shows it); later mornings keep it
      if (!testTo && sent.some((s) => s.ok)) {
        const first = periods.filter((p) => !p.reminder_sent_at).map((p) => p.id);
        if (first.length) await db.from("pay_periods").update({ reminder_sent_at: new Date().toISOString() }).in("id", first);
      }
      return json({ ok: true, date, periods: periods.map((p) => p.end_date), reminded: sent });
    }

    if (job === "tasks") {
      // The 9 AM "Your tasks" email (cron 'ba-task-digest', ba-task-moves.sql): each board's people at 9 AM on that
      // board's clock, California on Los Angeles time, New York and Florida on New York time. One email per person,
      // never CC'd. dry (or dry_run) builds every email and sends and logs nothing; test_to diverts the sends and
      // logs nothing, so the real ones still go. force sends whatever the hour; with it, board ('CA' or 'NY') picks one.
      const force = body.force === true;    // bypass the 9am guard for testing
      const preview = dry || body.dry === true;
      // the timer runs at 13:04, 14:04, 16:04 and 17:04 UTC: each board goes at the run that is 9 AM on its clock
      const due = TASK_BOARDS.map((b) => ({ ...b, ...zoneParts(b.tz) }))
        .filter((b) => (force ? !body.board || body.board === b.key : b.hour === 9));
      if (!due.length) return json({ ok: true, skipped: `not 9am on a board's clock (LA hour ${laParts().hour})` });
      const arr = (v: unknown) => (Array.isArray(v) ? v : []);
      // one person's failure never stops the rest; a server's refusal can quote the address, so it's masked
      const why = (e: unknown) => String((e as Error)?.message || e).replace(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g, "(address)");
      const boards: any[] = [];
      for (const b of due) {
        const date = b.date;
        // who hears today and what about; anyone already emailed today isn't returned; only this board's people
        const { data: rows, error } = await db.rpc("schedule_task_digest", { p_today: date });
        if (error) throw new Error(error.message);
        const people = (rows || []).filter((r: any) => b.has(r.state)).map((r: any) => ({ r, name: firstName(r.full_name),
          lists: { today: arr(r.today_tasks), added: arr(r.new_tasks), overdue: arr(r.overdue_tasks) } }))
          .sort((x: any, y: any) => String(x.r.full_name ?? "").localeCompare(String(y.r.full_name ?? "")));
        const count = (p: any) => p.lists.today.length + p.lists.added.length + p.lists.overdue.length;
        const mails = people.filter((p: any) => count(p) > 0).map((p: any) => ({ ...p, mail: tasksEmail(p.name, date, p.lists) }));
        const skipped = people.length - mails.length;
        // first names and counts only: no addresses in the response
        if (preview) {
          boards.push({ board: b.key, date, subject: mails[0]?.mail.subject ?? null, skipped_empty: skipped,
            would_email: mails.map((p: any) => ({ name: p.name, today: p.lists.today.length, new: p.lists.added.length,
              past_due: p.lists.overdue.length })) });
          continue;
        }
        const problems: { name: string; error: string }[] = [];
        let sent = 0, failed = 0, notLogged = 0;
        for (const p of mails) {
          try {
            await sendMail(testTo || p.r.email, p.mail.subject, p.mail.html, p.mail.text);
          } catch (e) {
            failed++;
            problems.push({ name: p.name, error: why(e) });
            dropMail();
            continue;
          }
          sent++;
          if (testTo) continue;
          // logged so the same morning never sends twice, and so tomorrow's "New for you" starts from here
          const ids = [...new Set([...p.lists.today, ...p.lists.added, ...p.lists.overdue].map((t: any) => t?.id).filter(Boolean))];
          try {
            const { error: lErr } = await db.from("schedule_task_digest_log").upsert(
              { person_id: p.r.person_id, sent_on: date, task_ids: ids },
              { onConflict: "person_id,sent_on", ignoreDuplicates: true });
            if (lErr) throw new Error(lErr.message);
          } catch (e) {
            notLogged++;
            problems.push({ name: p.name, error: `sent, but not logged: ${why(e)}` });
          }
        }
        boards.push({ board: b.key, date, sent, failed, not_logged: notLogged, skipped_empty: skipped,
          ...(problems.length ? { problems } : {}) });
      }
      return json({ ok: true, ...(preview ? { dry: true } : {}), ...(testTo ? { diverted: true } : {}), boards });
    }

    if (job === "task-notices") {
      // A few minutes after a task is given to someone (cron 'ba-task-notices', every 5 minutes while there is
      // something to send; ba-task-notices.sql). One email per person, never CC'd. Each task is claimed BEFORE its
      // email goes out (told = false) and only the tasks this run claimed are sent, so two runs never both send
      // one and a claim that fails sends nothing. One try: an email that fails is never sent again by this job
      // (no email every 5 minutes on a lasting error); its claim stays told = false, so the next 9 AM email lists
      // the tasks under New for you. A good send marks them told. The same run then sends the moved-day emails
      // (ba-task-moves.sql). dry (or dry_run) builds the emails and sends and records nothing; test_to diverts and
      // records nothing.
      const preview = dry || body.dry === true;
      const why = (e: unknown) => String((e as Error)?.message || e).replace(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g, "(address)");
      const { data: rows, error } = await db.rpc("schedule_task_notices");
      if (error) throw new Error(error.message);
      const arr = (v: unknown) => (Array.isArray(v) ? v : []);
      const byName = (a: any, b: any) => String(a.r.full_name ?? "").localeCompare(String(b.r.full_name ?? ""));
      const people = (rows || []).map((r: any) => ({ r, name: firstName(r.full_name), tasks: arr(r.tasks) }))
        .filter((p: any) => p.tasks.length).sort(byName);
      // the moved days; a failure there never stops the new-task emails
      const { data: mRows, error: mErr } = await db.rpc("schedule_task_move_notices");
      const movers = (mRows || []).map((r: any) => ({ r, name: firstName(r.full_name), tasks: arr(r.tasks) }))
        .filter((p: any) => p.tasks.length).sort(byName);
      // first names and counts only: no addresses in the response
      if (preview) return json({ ok: true, dry: true, would_email: people.map((p: any) =>
        ({ name: p.name, tasks: p.tasks.length, subject: noticeEmail(p.name, p.tasks).subject })),
        would_email_moves: movers.map((p: any) =>
          ({ name: p.name, tasks: p.tasks.length, subject: moveEmail(p.name, p.tasks).subject })),
        ...(mErr ? { moves_error: why(mErr.message) } : {}) });

      const problems: { name: string; error: string }[] = [];
      let sent = 0, failed = 0;
      for (const p of people) {
        let tasks = p.tasks;
        if (!testTo) {
          const ids = [...new Set(tasks.map((t: any) => t?.id).filter(Boolean))] as string[];
          const { data: got, error: cErr } = await db.from("schedule_task_notice_log")
            .upsert(ids.map((id) => ({ task_id: id, person_id: p.r.person_id, sent_at: null, told: false })),
              { onConflict: "task_id,person_id", ignoreDuplicates: true })
            .select("task_id");
          if (cErr) { failed++; problems.push({ name: p.name, error: `not recorded, so not sent: ${why(cErr.message)}` }); continue; }
          const mine = new Set((got || []).map((x: any) => x.task_id));
          tasks = tasks.filter((t: any) => mine.has(t?.id));
          if (!tasks.length) continue;       // another run has already taken these
        }
        const mail = noticeEmail(p.name, tasks);
        try {
          await sendMail(testTo || p.r.email, mail.subject, mail.html, mail.text);
        } catch (e) {
          failed++;
          problems.push({ name: p.name, error: `${why(e)} (left for the 9 AM email)` });
          dropMail();
          continue;
        }
        sent++;
        if (!testTo) {
          const { error: uErr } = await db.from("schedule_task_notice_log")
            .update({ told: true, sent_at: new Date().toISOString() })
            .eq("person_id", p.r.person_id).in("task_id", tasks.map((t: any) => t.id));
          if (uErr) problems.push({ name: p.name, error: `sent, but not marked sent, so the 9 AM email lists it again: ${why(uErr.message)}` });
        }
      }

      // Moved days: each move is claimed BEFORE its email goes out (pending to sending), and only while it still
      // names the day this email says, so two runs never both send one and a move made meanwhile waits for the
      // next run. One try: a failed email marks its moves failed (never sent again); a good send marks them sent.
      let movesSent = 0, movesFailed = 0;
      if (mErr) problems.push({ name: "moved tasks", error: `not read: ${why(mErr.message)}` });
      for (const p of movers) {
        let tasks = p.tasks;
        if (!testTo) {
          const mine: any[] = [];
          for (const t of tasks) {
            if (!t?.move_id || !t?.date) continue;
            const { data: got, error: cErr } = await db.from("schedule_task_moves").update({ status: "sending" })
              .eq("id", t.move_id).eq("status", "pending").eq("to_date", t.date).select("id");
            if (cErr) { problems.push({ name: p.name, error: `a moved task not recorded, so not sent: ${why(cErr.message)}` }); continue; }
            if ((got || []).length) mine.push(t);
          }
          tasks = mine;
          if (!tasks.length) continue;       // another run has already taken these, or they moved again
        }
        const mail = moveEmail(p.name, tasks);
        const ids = tasks.map((t: any) => t.move_id);
        try {
          await sendMail(testTo || p.r.email, mail.subject, mail.html, mail.text);
        } catch (e) {
          movesFailed++;
          problems.push({ name: p.name, error: `moved tasks: ${why(e)} (not sent again)` });
          dropMail();
          if (!testTo) await db.from("schedule_task_moves").update({ status: "failed" }).in("id", ids);
          continue;
        }
        movesSent++;
        if (!testTo) {
          const { error: uErr } = await db.from("schedule_task_moves")
            .update({ status: "sent", sent_at: new Date().toISOString() }).in("id", ids);
          if (uErr) problems.push({ name: p.name, error: `moved tasks sent, but not marked sent: ${why(uErr.message)}` });
        }
      }
      return json({ ok: true, sent, failed, moves_sent: movesSent, moves_failed: movesFailed,
        ...(testTo ? { diverted: true } : {}), ...(problems.length ? { problems } : {}) });
    }

    if (job === "submitted_for") {
      const { ba_id, period_id, submitted_by } = body;
      if (!ba_id || !period_id) return json({ ok: false, error: "ba_id and period_id required" }, 400);
      const [{ data: ba }, { data: period }, { data: sub }, { data: mgr }] = await Promise.all([
        db.from("profiles").select("full_name,email,region,home_region").eq("id", ba_id).single(),
        db.from("pay_periods").select("*").eq("id", period_id).single(),
        db.from("submissions").select("*").eq("ba_id", ba_id).eq("period_id", period_id).maybeSingle(),
        submitted_by ? db.from("profiles").select("full_name,email").eq("id", submitted_by).single()
                     : Promise.resolve({ data: null }),
      ]);
      const to = testTo || ba?.email;
      if (!to) return json({ ok: true, skipped: "the BA has no email on file" });
      // the manager who did it, plus the usual admin — so the whole chain sees it
      const cc = testTo ? undefined
        : [...new Set([ADMIN_EMAIL, mgr?.email].filter((e) => e && e !== to))] as string[];
      const { subject, html, text } = submittedForEmail(ba?.full_name, period, mgr?.full_name, sub);
      if (dry) return json({ ok: true, would_notify: to, cc, subject });
      await sendMail(to, subject, html, text, cc && cc.length ? cc : undefined);
      return json({ ok: true, notified: to, cc });
    }

    if (job === "submitted") {
      const { ba_id, period_id } = body;
      if (!ba_id || !period_id) return json({ ok: false, error: "ba_id and period_id required" }, 400);
      const [{ data: ba }, { data: period }, { data: sub }] = await Promise.all([
        db.from("profiles").select("full_name,email,region,home_region").eq("id", ba_id).single(),
        db.from("pay_periods").select("*").eq("id", period_id).single(),
        db.from("submissions").select("*").eq("ba_id", ba_id).eq("period_id", period_id).maybeSingle(),
      ]);
      const to = testTo || ADMIN_EMAIL;
      if (!to) return json({ ok: false, error: "ADMIN_EMAIL not set" }, 200);
      // CC the admins whose notification scope covers this person's own region:
      // Maddy for an NY BA, Amanda for a CA BA. Never the automation login, the
      // To recipient, or the submitter themselves.
      const cc = await regionCcList(db, ba, [to, ba?.email]);
      const { subject, html, text } = submittedEmail(ba, period, sub);
      if (dry) return json({ ok: true, would_notify: to, cc, subject });
      await sendMail(to, subject, html, text, cc);
      return json({ ok: true, notified: to, cc });
    }

    if (job === "approved") {
      const { ba_id, period_id, approved_by, was_submitted } = body;
      if (!ba_id || !period_id) return json({ ok: false, error: "ba_id and period_id required" }, 400);
      const [{ data: ba }, { data: period }, { data: sub }, { data: approver }] = await Promise.all([
        db.from("profiles").select("full_name,email,region,home_region").eq("id", ba_id).single(),
        db.from("pay_periods").select("*").eq("id", period_id).single(),
        db.from("submissions").select("*").eq("ba_id", ba_id).eq("period_id", period_id).maybeSingle(),
        approved_by ? db.from("profiles").select("full_name,email").eq("id", approved_by).single()
                    : Promise.resolve({ data: null }),
      ]);
      const to = testTo || ADMIN_EMAIL;
      if (!to) return json({ ok: false, error: "ADMIN_EMAIL not set" }, 200);
      // Same scope rule as 'submitted', minus the approver (they already know)
      const cc = await regionCcList(db, ba, [to, ba?.email, approver?.email]);
      const { subject, html, text } = approvedEmail(ba, period, sub, approver, was_submitted !== false);
      if (dry) return json({ ok: true, would_notify: to, cc, subject });
      await sendMail(to, subject, html, text, cc);
      return json({ ok: true, notified: to, cc });
    }

    if (job === "invite") {
      // (re)send a new hire's welcome email — same as the admin "Resend invite" button, but
      // triggerable server-side (secret-auth) rather than needing an admin session. Issues a
      // FRESH temp password (old one stops working), flags must_change_password, CCs admins.
      const { ba_id } = body;
      if (!ba_id) return json({ ok: false, error: "ba_id required" }, 400);
      const { data: t } = await db.from("profiles").select("id,email,full_name,region").eq("id", ba_id).maybeSingle();
      if (!t?.email) return json({ ok: false, error: "that person has no email" }, 400);
      if (dry) return json({ ok: true, would_notify: testTo || t.email, subject: "Welcome to the Wizard Trees field app", note: "a real send issues a fresh temp password" });
      const password = "wt-" + crypto.randomUUID().replace(/-/g, "").slice(0, 6);
      const { error: uErr } = await db.auth.admin.updateUserById(ba_id, { password });
      if (uErr) return json({ ok: false, error: uErr.message }, 500);
      await db.from("profiles").update({ must_change_password: true }).eq("id", ba_id);
      const cc = await adminCcList(db, t.email, t.region);
      const { subject, html, text } = inviteEmail(t.full_name, t.email, password);
      const to = testTo || t.email;
      await sendMail(to, subject, html, text, cc);
      return json({ ok: true, notified: to, cc });
    }

    if (job === "create_user") {
      // Same as the admin "Add a brand ambassador" button (admin-create-ba), triggerable
      // server-side (secret-auth) when Gianni asks Claude to give someone access. Creates the
      // login with a temp password (must_change_password), sets the profile, emails the invite.
      // non_ba=true for staff who only need the schedule / an occasional expense (Carlos, the
      // delivery driver, 2026-10-14): no submit reminders, expenses filed as Non-BA activity.
      const email = String(body.email ?? "").trim().toLowerCase();
      const full_name = String(body.full_name ?? "").trim();
      const role = body.role === "admin" ? "admin" : "ba";
      const region = ["CA", "FL", "NY"].includes(body.region) ? body.region : null;
      const non_ba = body.non_ba === true;
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email) || !full_name) return json({ ok: false, error: "email and full_name required" }, 400);
      const { data: existing } = await db.from("profiles").select("id,active").ilike("email", email).maybeSingle();
      if (existing) return json({ ok: false, error: "a profile with that email already exists", id: existing.id, active: existing.active }, 409);
      const cc = testTo ? undefined : await adminCcList(db, email, region);
      if (dry) return json({ ok: true, would_create: { email, full_name, role, region, non_ba }, would_notify: testTo || email, cc });
      const password = "wt-" + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
      const { data: created, error: cErr } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name, role } });
      if (cErr || !created?.user) return json({ ok: false, error: cErr?.message ?? "could not create user" }, 400);
      const { error: pErr } = await db.from("profiles").upsert({ id: created.user.id, email, full_name, role, region, non_ba,
        must_change_password: true, active: true }, { onConflict: "id" });
      if (pErr) { await db.auth.admin.deleteUser(created.user.id).catch(() => {}); return json({ ok: false, error: pErr.message }, 400); }
      const { subject, html, text } = inviteEmail(full_name, email, password);
      const to = testTo || email;
      await sendMail(to, subject, html, text, cc);
      return json({ ok: true, user_id: created.user.id, notified: to, cc });
    }

    if (job === "password_reset") {
      // Same reset as the admin "Reset password" button (admin-reset-ba-password), but
      // triggerable server-side (secret-auth) for a user who can't sign in and asked for one
      // by email (Drew, 2026-10-10). Fresh temp password, must_change_password, the same
      // "your password was reset" email, admins CC'd. The password is never returned.
      const { ba_id } = body;
      if (!ba_id) return json({ ok: false, error: "ba_id required" }, 400);
      const { data: t } = await db.from("profiles").select("id,email,full_name,region,active").eq("id", ba_id).maybeSingle();
      if (!t?.email) return json({ ok: false, error: "that person has no email" }, 400);
      if (t.active === false) return json({ ok: false, error: "that account is deactivated; reactivate it first" }, 400);
      const cc = testTo ? undefined : await adminCcList(db, t.email, t.region);
      if (dry) return json({ ok: true, would_notify: testTo || t.email, cc, subject: "Your Wizard Trees app password was reset" });
      const password = "wt-" + crypto.randomUUID().replace(/-/g, "").slice(0, 8);
      const { error: uErr } = await db.auth.admin.updateUserById(ba_id, { password });
      if (uErr) return json({ ok: false, error: uErr.message }, 500);
      await db.from("profiles").update({ must_change_password: true }).eq("id", ba_id);
      const html = mailShell("Your app password was reset", `
        <p style="margin:0 0 12px">Hi ${esc(t.full_name || "there")}, your password for the Wizard Trees field app was reset.</p>
        ${credBox([["Your login", t.email], ["New temporary password", password]])}
        <p style="margin:0 0 14px;color:#777;font-size:13px">Sign in with it and you'll be prompted to choose a new one.</p>
        <p style="margin:0 0 12px">${btn(APP_URL, "Open the app →")}</p>
        <p style="margin:0;color:#888;font-size:12px">If you didn't ask for this, reply to this email.</p>`);
      const text = `Hi ${t.full_name || "there"}, your Wizard Trees app password was reset.\nLogin: ${t.email}\nNew temporary password: ${password}\nSign in and choose a new one: ${APP_URL}`;
      const to = testTo || t.email;
      await sendMail(to, "Your Wizard Trees app password was reset", html, text, cc);
      return json({ ok: true, notified: to, cc });
    }

    if (job === "reopened") {
      const { ba_id, period_id } = body;
      if (!ba_id || !period_id) return json({ ok: false, error: "ba_id and period_id required" }, 400);
      const [{ data: ba }, { data: period }] = await Promise.all([
        db.from("profiles").select("full_name,email,region,home_region").eq("id", ba_id).single(),
        db.from("pay_periods").select("*").eq("id", period_id).single(),
      ]);
      if (!ba?.email) return json({ ok: false, error: "that person has no email" }, 400);
      let closes = "the deadline";
      if (period?.edit_until) {
        closes = new Date(period.edit_until).toLocaleString("en-US",
          { timeZone: "America/Los_Angeles", weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
      }
      const to = testTo || ba.email;
      const cc = (!testTo && ADMIN_EMAIL && ADMIN_EMAIL !== to) ? [ADMIN_EMAIL] : undefined;
      const { subject, html, text } = reopenedEmail(ba.full_name, period, closes);
      if (dry) return json({ ok: true, would_notify: to, cc, subject, closes });
      await sendMail(to, subject, html, text, cc);
      return json({ ok: true, notified: to, cc });
    }

    return json({ ok: false, error: "unknown job" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message ?? e) }, 500);
  }
});
