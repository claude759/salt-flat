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
//     Every invite email copies the addresses in cult_invite_cc (Gianni, 2026-12-02: "when an invite to a user is sent I
//     should be cc'd"), set from his Mac; dry says how many it would copy.
//   action:'reset' {email} - a new temporary password for someone on the People page, chosen again at their next sign-in;
//     emailed and returned once. The email copies cult_invite_cc like an invite, and so does Restore login's (Gianni,
//     2026-12-02, of a reset: "i should be cced on it").
//   action:'delete' {user_id} - Delete login (Gianni, 2026-12-02: "a delete user option as well, that signs them out and
//     deletes there login credentials so they can't get back in"): any admin of this app ("Let them delete too"), never
//     yourself or an admin.
//     Bans the login, gives it a password nobody knows and ends its sign-ins (cult_people_signout), so it can't sign in to
//     any Wizard Trees app; its history stays (cult_deleted, cult_people_log).
//   action:'undelete' {user_id} - Restore login: lifts the ban and emails a new temporary password, returned once.
// Invite and reset don't touch someone whose access was removed (cult_removed) or whose login was deleted until an admin
// restores it.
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
function inviteMail(name: string, email: string, pw: string | null, admin = false) {
  const hi = `Hi ${esc(name || "there")},`;
  const adm = admin ? `<p style="margin:0 0 12px">${esc(ADMIN_LINE)}</p>` : "", admT = admin ? `\n\n${ADMIN_LINE}` : "";
  if (!pw) {
    const html = shell("You're set up on the cultivation app", `<p style="margin:0 0 12px">${hi} you can now use the Wizard Trees cultivation app: the rooms, the daily opening and closing checklists and the alerts.</p>
      <p style="margin:0 0 12px">Sign in with the email and password you already use for the Wizard Trees field app (<b>${esc(email)}</b>).</p>${adm}${button}${tip}`);
    const text = `${name ? `Hi ${name}` : "Hi"}, you can now use the Wizard Trees cultivation app. Sign in with the email and password you already use for the Wizard Trees field app (${email}).${admT}\n\nOpen the app: ${PAGE_URL}\nOpen it in Safari or Chrome, not the preview inside your email or text app.`;
    return { subject: "You're set up on the Wizard Trees cultivation app", html, text };
  }
  const html = shell("You're set up on the cultivation app", `<p style="margin:0 0 12px">${hi} you're set up on the Wizard Trees cultivation app: the rooms, the daily opening and closing checklists and the alerts.</p>
    ${adm}${button}${tip}${creds(email, pw)}<p style="margin:0;color:#777;font-size:13px">You'll choose your own password the first time you sign in.</p>`);
  const text = `${name ? `Hi ${name}` : "Hi"}, you're set up on the Wizard Trees cultivation app.${admT}\n\nOpen the app: ${PAGE_URL}\nOpen it in Safari or Chrome, not the preview inside your email or text app.\n\nLogin: ${email}\nTemporary password: ${pw} (you'll choose your own when you first sign in)`;
  return { subject: "You're set up on the Wizard Trees cultivation app", html, text };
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
  const { data: p, error } = await db.from("profiles").select("id,email,full_name,role,non_ba,region").eq("email", email).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p) return null;
  const { data: u, error: uErr } = await db.auth.admin.getUserById(p.id);
  if (uErr || !u?.user) return null;
  const providers = (u.user.identities || []).map((i: any) => i.provider);
  return { id: p.id as string, name: p.full_name as string | null, password: providers.includes("email") };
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
// a login whose password also opens timesheets (ts_access.app_signin: the Timesheets page in this app, on its sign-in, 2026-12-03,
// supabase/ts-app-signin.sql): nobody here sets its password, so no admin of this app can sign in as them and reach payroll
// hours. Checked by email, so a login not made yet for such an email is refused too. Gianni resets it from the BA app.
async function timesheetLogin(email: string) {
  const { data, error } = await db.from("ts_access").select("email").eq("email", email).eq("active", true).eq("app_signin", true).maybeSingle();
  if (error) throw new Error(error.message);
  return !!data;
}
const TIMESHEETS = { ok: false, error: "timesheets", message: "This login also opens timesheets, so its password can't be set here. Gianni resets it from the BA app." };
// the addresses copied on every invite (cult_invite_cc), never the person invited
async function inviteCc(to: string) {
  const { data, error } = await db.from("cult_invite_cc").select("email");
  if (error) return [] as string[];
  return (data || []).map((r: any) => String(r.email || "").toLowerCase()).filter((e: string) => WT.test(e) && e !== to);
}

async function invite(by: By, b: any) {
  const email = String(b.email ?? "").trim().toLowerCase(), name = String(b.name ?? "").trim().slice(0, 120), dry = b.dry === true;
  const acc = b.access && typeof b.access === "object" ? b.access : b.admin === true ? { admin: true } : null;
  if (!WT.test(email)) return json({ ok: false, error: "bad_input", message: "Use their @wizardtrees.com email." }, 400);
  const was = await findLogin(email);
  if (was && await removedLogin(was.id)) return json(REMOVED, 400);
  if (was && await deletedLogin(was.id)) return json(DELETED, 400);
  const what = !was ? "new login" : was.password ? "has a password" : "no password yet";
  if ((!was || !was.password) && await timesheetLogin(email)) return json(TIMESHEETS, 400);   // it would set a password
  if (dry) return json({ ok: true, dry: true, what, cc: (await inviteCc(email)).length });
  let pw: string | null = null, created = false;
  if (!was) {
    pw = tempPw();
    const { data: c, error } = await db.auth.admin.createUser({ email, password: pw, email_confirm: true, user_metadata: { full_name: name || email } });
    if (error || !c?.user) return json({ ok: false, error: "create_failed", message: error?.message ?? "could not make the login" }, 400);
    created = true;
    // the BA app's trigger made a BA profile for the new login: a grower is not a brand ambassador
    const { error: pErr } = await db.from("profiles").upsert({ id: c.user.id, email, full_name: name || email, role: "ba", non_ba: true, must_change_password: true, active: true }, { onConflict: "id" });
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
  try { const m = inviteMail(name || was?.name || "", email, pw, made); await sendMail(email, m.subject, m.html, m.text, cc); emailed = true; } catch (_) { /* the admin has the password */ }
  return json({ ok: true, what, created, temp_password: pw, emailed, listed: !cErr, admin: made, access: given, access_error: accErr, cc: cc.length });
}

async function reset(b: any) {
  const email = String(b.email ?? "").trim().toLowerCase();
  if (!WT.test(email)) return json({ ok: false, error: "bad_input", message: "Use their @wizardtrees.com email." }, 400);
  const { data: c } = await db.from("cult_people").select("email,name").eq("email", email).maybeSingle();
  if (!c) return json({ ok: false, error: "not_listed", message: "Add them on the People page first." }, 400);
  const was = await findLogin(email);
  if (!was) return json({ ok: false, error: "no_login", message: "They have no login yet. Add them again." }, 400);
  if (await removedLogin(was.id)) return json(REMOVED, 400);
  if (await deletedLogin(was.id)) return json(DELETED, 400);
  if (await timesheetLogin(email)) return json(TIMESHEETS, 400);
  const pw = tempPw();
  const { error } = await db.auth.admin.updateUserById(was.id, { password: pw });
  if (error) return json({ ok: false, error: "password_failed", message: error.message }, 400);
  await db.from("profiles").update({ must_change_password: true }).eq("id", was.id);
  let emailed = false;
  const cc = await inviteCc(email);
  try { const m = resetMail(c.name || was.name || "", email, pw); await sendMail(email, m.subject, m.html, m.text, cc); emailed = true; } catch (_) { /* the admin has the password */ }
  return json({ ok: true, temp_password: pw, emailed, cc: cc.length });
}

// Delete login / Restore login: any admin of this app; never yourself; never an admin
async function target(by: By, b: any): Promise<{ err?: Response; id?: string; email?: string; name?: string }> {
  const id = String(b.user_id ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return { err: json({ ok: false, error: "bad_input", message: "Which login?" }, 400) };
  if (id === by.id) return { err: json({ ok: false, error: "self", message: "You can't delete your own login." }, 400) };
  const { data: u, error } = await db.auth.admin.getUserById(id);
  if (error || !u?.user) return { err: json({ ok: false, error: "no_login", message: "There is no such login." }, 400) };
  const email = String(u.user.email || "").toLowerCase();
  const { data: p } = await db.from("profiles").select("full_name,role,region,active").eq("id", id).maybeSingle();
  const { data: a } = await db.from("cult_admins").select("email").eq("email", email).maybeSingle();
  if ((p && p.role === "admin" && p.active !== false && !p.region) || a) return { err: json({ ok: false, error: "admin", message: "An admin's login can't be deleted here." }, 400) };
  return { id, email, name: (p?.full_name as string) || email };
}
async function note(by: By, id: string, email: string, action: string, detail: string | null = null) {
  await db.from("cult_people_log").insert({ by_email: by.email, by_name: by.name, user_id: id, email, action, detail });
}
async function del(by: By, b: any) {
  const t = await target(by, b);
  if (t.err) return t.err;
  const { error } = await db.auth.admin.updateUserById(t.id!, { ban_duration: "876000h", password: crypto.randomUUID() + crypto.randomUUID() });
  if (error) return json({ ok: false, error: "delete_failed", message: error.message }, 400);
  const so = await by.as.rpc("cult_people_signout", { p_user: t.id });   // ends every sign-in (logged as a sign-out)
  await db.from("cult_deleted").upsert({ user_id: t.id, email: t.email, deleted_at: new Date().toISOString(), deleted_by: by.name || by.email }, { onConflict: "user_id" });
  await note(by, t.id!, t.email!, "delete");
  return json({ ok: true, signed_out: so.error ? null : (so.data?.signed_out ?? 0), signout_error: so.error?.message ?? null });
}
async function undel(by: By, b: any) {
  const t = await target(by, b);
  if (t.err) return t.err;
  if (await timesheetLogin(t.email!)) return json(TIMESHEETS, 400);   // Restore login sets a password
  const pw = tempPw();
  const { error } = await db.auth.admin.updateUserById(t.id!, { ban_duration: "none", password: pw });
  if (error) return json({ ok: false, error: "restore_failed", message: error.message }, 400);
  await db.from("profiles").update({ must_change_password: true }).eq("id", t.id);
  await db.from("cult_deleted").delete().eq("user_id", t.id);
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
    if (b.action === "reset") return await reset(b);
    if (b.action === "delete") return await del(by, b);
    if (b.action === "undelete") return await undel(by, b);
    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message || e) }, 500);
  }
});
