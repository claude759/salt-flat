// cult-account: the cultivation page's People page (Gianni, 2026-12-01: "It's probably time to set up a sign in system (same as
// BA app with a username[wizardtrees.com email] and password)"). The logins are the BA app's (auth.users, public.profiles).
// Called by the page with the signed-in person's token; only an admin of the cultivation app may use it (cult_is_admin, asked
// as the caller: the BA app's admins of every region and the people made admins on the People page, signed in and not
// removed).
//   action:'invite' {email, name, dry?} - a @wizardtrees.com address only. Someone with no login gets one with a temporary
//     password; someone whose login has no password (they signed in with Google) gets a temporary one; either chooses their
//     own at first sign-in (profiles.must_change_password). Someone who already has a password (the BA app's) keeps it and
//     is told to sign in with it. A login made here is marked non_ba (the BA app's trigger makes every new login a BA
//     profile), so a grower never shows up as a brand ambassador. Emails the person (the BA app's Gmail account) and returns
//     the temporary password once, for the admin to hand over if the email doesn't arrive. dry: says what would happen and
//     changes nothing. access: {admin, sites, work, setup, lists, yields, veg_alerts} sets what they may do (cult_people_access, asked as
//     the admin; 2026-12-02: Admin, or their facilities and permissions), and the email says when they are an admin;
//     admin: true alone is Admin.
//     Someone outside Wizard Trees only when they are already marked guest (cult_access.guest, set from Gianni's Mac,
//     2026-12-29): their email says it is view only, their access stays as set there, and their profile is switched off for
//     the BA app. Reset works for them too.
//     Every invite email copies the addresses in cult_invite_cc (Gianni, 2026-12-02: "when an invite to a user is sent I
//     should be cc'd"), set from his Mac; dry says how many it would copy.
//   action:'reset' {email} - a new temporary password for someone on the People page, chosen again at their next sign-in;
//     emailed and returned once. The email copies cult_invite_cc like an invite, and so does Restore login's (Gianni,
//     2026-12-02, of a reset: "i should be cced on it"). The owner (cult_pw_owner_of: an address in cult_pw_owners, set from
//     Gianni's Mac, while its login is the BA app's admin of every region, who can already set any password there) may reset
//     anyone's here, admins' and timesheet logins' included, never their own (Gianni, 2026-12-10: "yes" to Reset password on
//     admin rows, for him only).
//   action:'delete' {user_id} - Delete login (Gianni, 2026-12-02: "a delete user option as well, that signs them out and
//     deletes there login credentials so they can't get back in"): any admin of this app ("Let them delete too"), never
//     yourself or an admin.
//     Bans the login, gives it a password nobody knows and ends its sign-ins (cult_people_signout), so it can't sign in to
//     any Wizard Trees app; its history stays (cult_deleted, cult_people_log).
//   action:'undelete' {user_id} - Restore login: lifts the ban and emails a new temporary password, returned once. Only a login
//     deleted here (cult_deleted, claimed first so two Restores can't both go on); Delete login only someone added or given
//     access on the People page, and not one already deleted. A login protected since its delete (below) comes back with no
//     password: the BA app sets one.
// Invite and reset don't touch someone whose access was removed (cult_removed) or whose login was deleted until an admin
// restores it. Invite, reset, delete and undelete never set or take away the password of someone with timesheet access
// (ts_access) or of an admin (the BA app's, any region, or this app's): keepPassword() below; only the owner's Reset password
// (above) skips it.
// Self-contained (no _shared import). Deploy from the repo root (the gateway checks the sign-in token):
//   supabase functions deploy cult-account --project-ref dhiqhgtmelxwelyoowle --use-api
import { createClient } from "jsr:@supabase/supabase-js@2";
import { SMTPClient } from "https://deno.land/x/denomailer@1.6.0/mod.ts";

const PAGE_URL = "https://claude759.github.io/salt-flat/cultivation.html";
const GMAIL_USER = Deno.env.get("GMAIL_USER") ?? "";
const GMAIL_PASS = Deno.env.get("GMAIL_APP_PASSWORD") ?? "";
const FROM_NAME = Deno.env.get("GMAIL_FROM_NAME") ?? "Wizard Trees";
const SB_URL = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const db = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const cors: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const tempPw = () => "wt-" + crypto.randomUUID().replace(/-/g, "").slice(0, 6);   // the BA app's temporary passwords
const WT = /^[a-z0-9._%+-]+@wizardtrees\.com$/;

async function sendMail(to: string, subject: string, html: string, text: string, cc: string[] = []) {
  if (!GMAIL_USER || !GMAIL_PASS) throw new Error("email_not_configured");
  const c = new SMTPClient({ connection: { hostname: "smtp.gmail.com", port: 465, tls: true, auth: { username: GMAIL_USER, password: GMAIL_PASS } } });
  try {
    await c.send({ from: `${FROM_NAME} <${GMAIL_USER}>`, to, ...(cc.length ? { cc } : {}), subject: subject.replace(/[^\x20-\x7E]/g, ""), content: text, html: html.replace(/\n\s*/g, "") } as never);
  } finally { await c.close(); }
}
function shell(title: string, body: string) {
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:520px;margin:0 auto;color:#1a1a1a">
    <div style="background:#2f6b45;color:#fff;padding:16px 20px;border-radius:12px 12px 0 0;font-weight:700;font-size:17px">${esc(title)}</div>
    <div style="border:1px solid #e6e6e6;border-top:0;border-radius:0 0 12px 12px;padding:20px;font-size:15px;line-height:1.5">${body}</div>
  </div>`;
}
const button = `<p style="margin:16px 0 6px"><a href="${PAGE_URL}" style="background:#2f6b45;color:#fff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">Open the cultivation app</a></p>
  <p style="margin:0 0 12px;font-size:13px;color:#555">or paste this into your browser: <a href="${PAGE_URL}">${PAGE_URL}</a></p>`;
const tip = `<p style="margin:0 0 14px;padding:9px 12px;background:#fff6e5;border-left:3px solid #e8a33d;border-radius:6px;font-size:13px">Open the link in <b>Safari or Chrome</b>, not the preview inside your email or text app, or the sign-in won't stick.</p>`;
const creds = (email: string, pw: string) => `<div style="background:#f2f6f3;border-radius:10px;padding:12px 14px;margin:12px 0">
  <div style="font-size:12px;color:#555">Your login</div><b style="font-size:15px">${esc(email)}</b>
  <div style="font-size:12px;color:#555;margin-top:6px">Temporary password</div><b style="font-size:15px">${esc(pw)}</b></div>`;
const ADMIN_LINE = "You're an admin: on the People page you can add people, reset passwords and sign people out.";
function inviteMail(name: string, email: string, pw: string | null, admin = false, temp = false) {
  const hi = `Hi ${esc(name || "there")},`;
  const adm = admin ? `<p style="margin:0 0 12px">${esc(ADMIN_LINE)}</p>` : "", admT = admin ? `\n\n${ADMIN_LINE}` : "";
  if (!pw) {
    // the login keeps the password it has (2026-12-03: it may be one an admin set, not the field app's)
    const how = temp ? "the temporary password in your latest Wizard Trees email that gave you one (you'll choose your own when you sign in)" : "the password you already have for it";
    const html = shell("You're set up on the cultivation app", `<p style="margin:0 0 12px">${hi} you can now use the Wizard Trees cultivation app: the rooms, the daily opening and closing checklists and the alerts.</p>
      <p style="margin:0 0 12px">Sign in with your Wizard Trees email (<b>${esc(email)}</b>) and ${esc(how)}.</p>${adm}${button}${tip}`);
    const text = `${name ? `Hi ${name}` : "Hi"}, you can now use the Wizard Trees cultivation app. Sign in with your Wizard Trees email (${email}) and ${how}.${admT}\n\nOpen the app: ${PAGE_URL}\nOpen it in Safari or Chrome, not the preview inside your email or text app.`;
    return { subject: "You're set up on the Wizard Trees cultivation app", html, text };
  }
  const html = shell("You're set up on the cultivation app", `<p style="margin:0 0 12px">${hi} you're set up on the Wizard Trees cultivation app: the rooms, the daily opening and closing checklists and the alerts.</p>
    ${adm}${button}${tip}${creds(email, pw)}<p style="margin:0;color:#777;font-size:13px">You'll choose your own password the first time you sign in.</p>`);
  const text = `${name ? `Hi ${name}` : "Hi"}, you're set up on the Wizard Trees cultivation app.${admT}\n\nOpen the app: ${PAGE_URL}\nOpen it in Safari or Chrome, not the preview inside your email or text app.\n\nLogin: ${email}\nTemporary password: ${pw} (you'll choose your own when you first sign in)`;
  return { subject: "You're set up on the Wizard Trees cultivation app", html, text };
}
// someone outside Wizard Trees who may look and change nothing (cult_access.guest)
function guestMail(name: string, email: string, pw: string | null) {
  const what = "It's view only: you can look around, and nothing you do there changes anything.", keep = "Sign in with this email address and the password you already have for it.";
  const html = shell("Your view-only login for the cultivation app", `<p style="margin:0 0 12px">Hi ${esc(name || "there")}, here is your login for the Wizard Trees cultivation app: the rooms, the schedules and what Metrc shows for them.</p>
    <p style="margin:0 0 12px">${esc(what)}</p>${button}${tip}${pw ? `${creds(email, pw)}<p style="margin:0;color:#777;font-size:13px">You'll choose your own password the first time you sign in.</p>` : `<p style="margin:0">${esc(keep)}</p>`}`);
  const text = `${name ? `Hi ${name}` : "Hi"}, here is your login for the Wizard Trees cultivation app: the rooms, the schedules and what Metrc shows for them.\n${what}\n\nOpen the app: ${PAGE_URL}\nOpen it in Safari or Chrome, not the preview inside your email or text app.\n\n${pw ? `Login: ${email}\nTemporary password: ${pw} (you'll choose your own when you first sign in)` : keep}`;
  return { subject: "Your view-only login for the Wizard Trees cultivation app", html, text };
}
function resetMail(name: string, email: string, pw: string) {
  const html = shell("A new password for the cultivation app", `<p style="margin:0 0 12px">Hi ${esc(name || "there")}, here is a temporary password for the Wizard Trees cultivation app.</p>
    ${button}${tip}${creds(email, pw)}<p style="margin:0;color:#777;font-size:13px">You'll choose your own password when you sign in with it.</p>`);
  const text = `${name ? `Hi ${name}` : "Hi"}, here is a temporary password for the Wizard Trees cultivation app.\n\nOpen the app: ${PAGE_URL}\n\nLogin: ${email}\nTemporary password: ${pw} (you'll choose your own when you sign in)`;
  return { subject: "A new password for the Wizard Trees cultivation app", html, text };
}

// the caller, from the bearer token: an admin of this app (cult_is_admin, asked as them), or nobody. as: a client acting as
// the caller, for the People functions.
async function caller(req: Request) {
  const authz = req.headers.get("Authorization") ?? "";
  if (!authz.startsWith("Bearer ")) return null;
  const { data, error } = await db.auth.getUser(authz.slice(7));
  if (error || !data?.user) return null;
  const as = createClient(SB_URL, ANON, { global: { headers: { Authorization: authz } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: ok, error: aErr } = await as.rpc("cult_is_admin");
  if (aErr || ok !== true) return null;
  const { data: p } = await db.from("profiles").select("full_name").eq("id", data.user.id).maybeSingle();
  return { id: data.user.id, email: String(data.user.email || "").toLowerCase(), name: (p?.full_name as string) || null, as };
}
type By = NonNullable<Awaited<ReturnType<typeof caller>>>;
async function findLogin(email: string) {
  const { data: p, error } = await db.from("profiles").select("id,email,full_name,role,non_ba,region,must_change_password").eq("email", email).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p) return null;
  const { data: u, error: uErr } = await db.auth.admin.getUserById(p.id);
  if (uErr) throw new Error(uErr.message);
  if (!u?.user) return null;
  // a password set by an admin (here or in the BA app) adds no email identity, and an email identity can exist without a
  // password, so ask the database whether the login has one
  const { data: hp, error: hErr } = await db.rpc("cult_login_has_password", { p_user: p.id });
  if (hErr) throw new Error(hErr.message);
  return { id: p.id as string, name: p.full_name as string | null, password: hp === true, email: String(u.user.email || "").toLowerCase(), temp: p.must_change_password === true };
}

// someone outside Wizard Trees who may look and change nothing: marked in cult_access from Gianni's Mac (2026-12-29), so no
// address from outside can be let in here
async function guestEmail(email: string) {
  const { data, error } = await db.from("cult_access").select("email").eq("email", email).eq("guest", true).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}
// someone whose access was removed on the People page is not added or given a password until an admin restores them
async function removedLogin(id: string) {
  const { data, error } = await db.from("cult_removed").select("user_id").eq("user_id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}
const REMOVED = { ok: false, error: "removed", message: "Their access was removed. Press Restore access first." };
// a login deleted on the People page (cult_deleted) stays deleted until Restore login
async function deletedLogin(id: string) {
  const { data, error } = await db.from("cult_deleted").select("user_id").eq("user_id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}
const DELETED = { ok: false, error: "deleted", message: "Their login was deleted. Press Restore login first." };
// someone with Timesheet access (a ts_access row: its app_signin lets their password open their payroll hours in this app's
// Timesheets page, 2026-12-03, supabase/ts-app-signin.sql): nobody here sets or takes away their password, so no admin of this
// app can sign in as them and reach payroll hours. Any row, switched on or not and active or not, since a password set before
// it is switched on would open their hours after. Checked by email, so a login not made yet for such an email is refused too.
async function timesheetLogin(email: string) {
  const { data, error } = await db.from("ts_access").select("email").eq("email", email).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}
const TIMESHEETS = { ok: false, error: "timesheets", message: "They have timesheet access, so only the BA app can set their password. Ask Gianni." };
const TIMESHEETS_DEL = { ok: false, error: "timesheets", message: "They have timesheet access, so their login can't be deleted here. Ask Gianni." };
// an admin of the BA app (profiles.role 'admin', any region: its admins set passwords there) or of this app (cult_admins, by the
// login's address, as cult_admin_of reads it). Signing in as one would let an admin here reach the logins above through the BA
// app, or act as another admin, so nobody here sets or takes away an admin's password either. A failed read refuses.
async function adminLogin(emails: string[], id: string | null) {
  if (id) {
    const { data, error } = await db.from("profiles").select("id").eq("id", id).eq("role", "admin").maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return true;
  }
  for (const e of emails) {
    const { data: p, error: pErr } = await db.from("profiles").select("id").eq("email", e).eq("role", "admin").limit(1);
    if (pErr) throw new Error(pErr.message);
    if (p && p.length) return true;
    const { data: a, error: aErr } = await db.from("cult_admins").select("email").eq("email", e).maybeSingle();
    if (aErr) throw new Error(aErr.message);
    if (a) return true;
  }
  return false;
}
const ADMIN_PW = { ok: false, error: "admin", message: "This is an admin's login, so only the BA app can set its password. Ask Gianni." };
const ADMIN_DEL = { ok: false, error: "admin", message: "An admin's login can't be deleted here." };
// before any action that sets or takes away a password: the address typed and the login's own (they can differ), and the login.
// del: the words for Delete login.
async function keepPassword(emails: string[], id: string | null, del = false): Promise<Response | null> {
  const es = [...new Set(emails.map((e) => String(e || "").trim().toLowerCase()).filter(Boolean))];
  for (const e of es) if (await timesheetLogin(e)) return json(del ? TIMESHEETS_DEL : TIMESHEETS, 400);
  if (await adminLogin(es, id)) return json(del ? ADMIN_DEL : ADMIN_PW, 400);
  return null;
}
// the addresses copied on every invite (cult_invite_cc), never the person invited
async function inviteCc(to: string) {
  const { data, error } = await db.from("cult_invite_cc").select("email");
  if (error) return [] as string[];
  return (data || []).map((r: any) => String(r.email || "").toLowerCase()).filter((e: string) => WT.test(e) && e !== to);
}

async function invite(by: By, b: any) {
  const email = String(b.email ?? "").trim().toLowerCase(), name = String(b.name ?? "").trim().slice(0, 120), dry = b.dry === true;
  const guest = await guestEmail(email);
  if (!guest && !WT.test(email)) return json({ ok: false, error: "bad_input", message: "Use their @wizardtrees.com email." }, 400);
  const acc = guest ? null : b.access && typeof b.access === "object" ? b.access : b.admin === true ? { admin: true } : null;   // a guest's stays as set
  const was = await findLogin(email);
  if (was && await removedLogin(was.id)) return json(REMOVED, 400);
  if (was && await deletedLogin(was.id)) return json(DELETED, 400);
  const what = !was ? "new login" : was.password ? "has a password" : "no password yet";
  if (!was || !was.password) { const no = await keepPassword([email, was?.email ?? ""], was?.id ?? null); if (no) return no; }   // it would set a password
  if (dry) return json({ ok: true, dry: true, what, guest, cc: (await inviteCc(email)).length });
  let pw: string | null = null, created = false;
  if (!was) {
    pw = tempPw();
    const { data: c, error } = await db.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { full_name: name || email } });
    if (error || !c?.user) return json({ ok: false, error: "create_failed", message: error?.message ?? "could not make the login" }, 400);
    created = true;
    // the BA app's trigger made a BA profile for the new login: a grower is not a brand ambassador, and a guest is nobody there
    const { error: pErr } = await db.from("profiles").upsert({ id: c.user.id, email, full_name: name || email, role: "ba", non_ba: true, must_change_password: true, active: !guest }, { onConflict: "id" });
    if (pErr) { await db.auth.admin.deleteUser(c.user.id).catch(() => {}); return json({ ok: false, error: "profile_failed", message: pErr.message }, 400); }
  } else if (!was.password) {
    pw = tempPw();
    const { error } = await db.auth.admin.updateUserById(was.id, { password: pw, email_confirm: true });
    if (error) return json({ ok: false, error: "password_failed", message: error.message }, 400);
    await db.from("profiles").update({ must_change_password: true }).eq("id", was.id);
  }
  const { error: cErr } = await db.from("cult_people").upsert({ email, name: name || was?.name || null, added_by: by.email, invited_at: new Date().toISOString() }, { onConflict: "email" });
  let made = false, given: boolean | null = null, accErr: string | null = null;
  if (acc) {
    const { error: aErr } = await by.as.rpc("cult_people_access", { p_email: email, p_admin: acc.admin === true,
      p_sites: Array.isArray(acc.sites) ? acc.sites.map(String) : null, p_work: acc.work !== false, p_setup: acc.setup === true,
      p_lists: acc.lists === true, p_yields: acc.yields === true, p_veg_alerts: acc.veg_alerts === true });
    given = !aErr; accErr = aErr ? aErr.message : null; made = given && acc.admin === true;
  }
  let emailed = false;
  const cc = await inviteCc(email);
  const temp = !pw && !!was?.temp;   // kept, but still the temporary one they were given
  try { const m = guest ? guestMail(name || was?.name || "", email, pw) : inviteMail(name || was?.name || "", email, pw, made, temp); await sendMail(email, m.subject, m.html, m.text, cc); emailed = true; } catch (_) { /* the admin has the password */ }
  return json({ ok: true, what, created, temp_password: pw, temp, emailed, listed: !cErr, admin: made, access: given, access_error: accErr, guest, cc: cc.length });
}

// the owner (Gianni, 2026-12-10: "yes" to "Reset password on admin rows of People, for you only? You can already do this in the
// BA app"): an address in cult_pw_owners (set from his Mac, never in this repo) while its login is the BA app's admin of every
// region, who can already set any password there; their Reset password skips keepPassword and the People listing. A failed
// read says no.
async function pwOwner(id: string) {
  const { data, error } = await db.rpc("cult_pw_owner_of", { p_user: id });
  return !error && data === true;
}

async function reset(by: By, b: any) {
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!WT.test(email) && !(await guestEmail(email))) return json({ ok: false, error: "bad_input", message: "Use their @wizardtrees.com email." }, 400);
  const owner = await pwOwner(by.id);
  const { data: c } = await db.from("cult_people").select("email,name").eq("email", email).maybeSingle();
  if (!c && !owner) return json({ ok: false, error: "not_listed", message: "Add them on the People page first." }, 400);
  const was = await findLogin(email);
  if (!was) return json({ ok: false, error: "no_login", message: "They have no login yet. Add them again." }, 400);
  if (was.id.toLowerCase() === by.id.toLowerCase()) return json({ ok: false, error: "self", message: "That's your own login: Reset password is for other people." }, 400);
  if (await removedLogin(was.id)) return json(REMOVED, 400);
  if (await deletedLogin(was.id)) return json(DELETED, 400);
  if (!owner) { const no = await keepPassword([email, was.email], was.id); if (no) return no; }
  const pw = tempPw();
  const { error } = await db.auth.admin.updateUserById(was.id, { password: pw });
  if (error) return json({ ok: false, error: "password_failed", message: error.message }, 400);
  await db.from("profiles").update({ must_change_password: true }).eq("id", was.id);
  let emailed = false;
  const cc = await inviteCc(email);
  try { const m = resetMail(c?.name || was.name || "", email, pw); await sendMail(email, m.subject, m.html, m.text, cc); emailed = true; } catch (_) { /* the admin has the password */ }
  return json({ ok: true, temp_password: pw, emailed, cc: cc.length });
}

// Delete login / Restore login: any admin of this app; never yourself; Delete never an admin
async function target(by: By, b: any, restore = false): Promise<{ err?: Response; id?: string; email?: string; name?: string }> {
  const id = String(b.user_id ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { err: json({ ok: false, error: "bad_input", message: "Which login?" }, 400) };
  if (id.toLowerCase() === by.id.toLowerCase()) return { err: json({ ok: false, error: "self", message: restore ? "That's your own login." : "You can't delete your own login." }, 400) };
  const { data: u, error } = await db.auth.admin.getUserById(id);
  if (error || !u?.user) return { err: json({ ok: false, error: "no_login", message: "There is no such login." }, 400) };
  const email = String(u.user.email || "").toLowerCase();
  const { data: p, error: pErr } = await db.from("profiles").select("full_name,role,region,active").eq("id", id).maybeSingle();
  if (pErr) throw new Error(pErr.message);
  const { data: a, error: aErr } = await db.from("cult_admins").select("email").eq("email", email).maybeSingle();
  if (aErr) throw new Error(aErr.message);
  // an admin of the BA app (any region, active or not) or of this app
  if (!restore && ((p && p.role === "admin") || a)) return { err: json(ADMIN_DEL, 400) };
  return { id, email, name: (p?.full_name as string) || email };
}
// added on the People page (cult_people) or given access there (cult_access). Not someone who only opened the page (cult_seen)
// or was only removed (cult_removed: Remove access takes any id without a trace): Delete then Restore would hand their login's
// new password to the admin. A failed read refuses.
async function onPeople(email: string) {
  for (const [t, col, v] of [["cult_people", "email", email], ["cult_access", "email", email]] as const) {
    const { data, error } = await db.from(t).select(col).eq(col, v).maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return true;
  }
  return false;
}
async function note(by: By, id: string, email: string, action: string, detail: string | null = null) {
  await db.from("cult_people_log").insert({ by_email: by.email, by_name: by.name, user_id: id, email, action, detail });
}
async function del(by: By, b: any) {
  const t = await target(by, b);
  if (t.err) return t.err;
  if (!(await onPeople(t.email!))) return json({ ok: false, error: "not_listed", message: "They were never added here, so their login can't be deleted here." }, 400);
  { const no = await keepPassword([t.email!], t.id!, true); if (no) return no; }
  if (await deletedLogin(t.id!)) return json({ ok: false, error: "deleted", message: "Their login is already deleted." }, 400);
  // the record first: Restore login only lifts a delete it can find, so a ban without one could never be undone here
  const stamp = new Date().toISOString();
  const { error: rErr } = await db.from("cult_deleted").insert({ user_id: t.id, email: t.email, deleted_at: stamp, deleted_by: by.name || by.email });
  if (rErr) return json(rErr.code === "23505" ? { ok: false, error: "deleted", message: "Their login is already deleted." } : { ok: false, error: "delete_failed", message: rErr.message }, 400);
  const { error } = await db.auth.admin.updateUserById(t.id!, { ban_duration: "876000h", password: crypto.randomUUID() + crypto.randomUUID() });
  if (error) {
    // the answer may be lost after the ban took: take this call's record back only when a fresh read shows for sure that the
    // login isn't banned; banned, or it can't be told, goes on as a delete (Restore login undoes it either way)
    const { data: now, error: nErr } = await db.auth.admin.getUserById(t.id!);
    const until = (now?.user as any)?.banned_until;
    if (!nErr && now?.user && !(until && Date.parse(until) > Date.now())) {
      const { error: dErr } = await db.from("cult_deleted").delete().eq("user_id", t.id!).eq("deleted_at", stamp);
      return json({ ok: false, error: "delete_failed", message: error.message + (dErr ? " Its record stays: Restore login clears it." : "") }, 400);
    }
  }
  const so = await by.as.rpc("cult_people_signout", { p_user: t.id });   // ends every sign-in (logged as a sign-out)
  await note(by, t.id!, t.email!, "delete");
  return json({ ok: true, signed_out: so.error ? null : (so.data?.signed_out ?? 0), signout_error: so.error?.message ?? null });
}
async function undel(by: By, b: any) {
  const t = await target(by, b, true);
  if (t.err) return t.err;
  // claim the record first (taking it is the claim), so two Restores, or a Restore and a Delete's rollback, can't both go on;
  // it goes back if the restore doesn't happen
  const { data: rec, error: cErr } = await db.from("cult_deleted").delete().eq("user_id", t.id!).select("user_id,email,deleted_at,deleted_by");
  if (cErr) throw new Error(cErr.message);
  if (!rec || !rec.length) return json({ ok: false, error: "not_deleted", message: "That login wasn't deleted here, so it can't be restored here." }, 400);
  const putBack = async () => { await db.from("cult_deleted").insert(rec[0]); };
  let prot: Response | null;
  try { prot = await keepPassword([t.email!], t.id!); } catch (e) { await putBack(); throw e; }
  // protected since the delete (timesheet access, or an admin now): lift the ban with no password; the BA app sets one
  if (prot) {
    const { error } = await db.auth.admin.updateUserById(t.id!, { ban_duration: "none" });
    if (error) { await putBack(); return json({ ok: false, error: "restore_failed", message: error.message }, 400); }
    await note(by, t.id!, t.email!, "undelete", "no password: the BA app sets it");
    return json({ ok: true, temp_password: null, emailed: false, cc: 0, no_password: true });
  }
  const pw = tempPw();
  const { error } = await db.auth.admin.updateUserById(t.id!, { ban_duration: "none", password: pw });
  if (error) { await putBack(); return json({ ok: false, error: "restore_failed", message: error.message }, 400); }
  await db.from("profiles").update({ must_change_password: true }).eq("id", t.id);
  await note(by, t.id!, t.email!, "undelete");
  let emailed = false;
  const cc = await inviteCc(t.email!);
  try { const m = resetMail(t.name!, t.email!, pw); await sendMail(t.email!, m.subject, m.html, m.text, cc); emailed = true; } catch (_) { /* the admin has the password */ }
  return json({ ok: true, temp_password: pw, emailed, cc: cc.length });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const by = await caller(req);
    if (!by) return json({ ok: false, error: "forbidden", message: "Only a Wizard Trees admin can add people." }, 403);
    const b = await req.json().catch(() => ({}));
    if (b.action === "invite") return await invite(by, b);
    if (b.action === "reset") return await reset(by, b);
    if (b.action === "delete") return await del(by, b);
    if (b.action === "undelete") return await undel(by, b);
    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message || e) }, 500);
  }
});
