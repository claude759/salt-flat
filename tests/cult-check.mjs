// Checks the Cultivation page (cultivation.html): the page is whole and its script parses, nothing private is in it, every
// pick-list is typable (no <select>), and the pure CULT MODEL gives the right answers on made-up rooms, run under a far-off
// time zone so a date shifted through the local clock shows up.
// Run: node tests/cult-check.mjs   (before every push that touches cultivation.html; any failure means do not push)
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

if (process.env.TZ !== 'Pacific/Kiritimati') {   // re-run under UTC+14 so a date pushed through the local clock moves a day
  try { execFileSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, TZ: 'Pacific/Kiritimati' } }); }
  catch { process.exit(1); }
  process.exit(0);
}
const html = readFileSync(new URL('../cultivation.html', import.meta.url), 'utf8');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

// ---- the page as a whole
ok(html.length > 30_000 && /<\/html>\s*$/i.test(html), `cultivation.html is complete (${Math.round(html.length / 1024)} KB, ends with </html>)`);
{
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const tmp = path.join(os.tmpdir(), `cult-inline-${process.pid}.js`);
  writeFileSync(tmp, scripts.join('\n;\n'));
  try { execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); }
  catch (e) { assert.fail('an inline script does not parse:\n' + String(e.stderr || e.message).split('\n').slice(0, 6).join('\n')); }
  finally { rmSync(tmp, { force: true }); }
  n++;
}
const markup = html.replace(/<script[\s\S]*?<\/script>/g, '');
ok(!/<select\b/i.test(html), 'no <select>: every pick-list is a typable text box with suggestions');
ok(/list="strain-list"/.test(html) && /function pickFrom\(/.test(html), 'the zone strain box is typable and resolves what was typed with pickFrom');
// nothing private: no email address, no Google file id, no token or key beyond the publishable Supabase key and the Google client id
{
  const emails = (html.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).filter(e => !/^(?:supabase-js|supabase)@/i.test(e));
  ok(!emails.length, `no email addresses in the page (${emails.join(', ')})`);
  ok(!/docs\.google\.com|\/d\/[A-Za-z0-9_-]{25,}/.test(html), 'no Google file ids in the page');
  ok(!/CCL\d{2}-\d{7}[^']*'\s*[,}]\s*(?:token|key)/i.test(html) && !/sb_secret_|service_role|eyJhbGci/.test(html), 'no secret keys in the page');
  ok(!/\b(?:2504|2548|5324)\b[^\n]{0,20}(?:Zangbanger|Bluebanger|Tidebanger)/i.test(html), 'strain names come from the database, not the page');
}
ok(/storageKey: 'wt-cultivation-auth'/.test(html), "the app keeps its own sign-in, apart from the other apps on this address (2026-12-02)");
ok(/\.wt-logo\{display:block;flex:none;background:url\("data:image\/png;base64,[A-Za-z0-9+\/=]{2000,}"\) center\/contain no-repeat\}/.test(html)
  && /<div class="brand" id="home" role="link" tabindex="0" title="Overview">\n\s*<span class="wt-logo" role="img" aria-label="Wizard Trees"><\/span>/.test(html)
  && /<div id="gate" class="gate">\n\s*<span class="wt-logo" role="img" aria-label="Wizard Trees"><\/span>\n\s*<h1>Cultivation<\/h1>/.test(html)
  && (html.match(/data:image\/png;base64,/g) || []).length === 1, "the Wizard Trees logo in the top bar and on the sign-in card, one copy of it in the page (2026-12-10)");
// sign-in and reads: Google -> Supabase, then cult_whoami; the page reads the cult_* tables only, writes only through the RPCs
ok(/sb\.rpc\('cult_whoami'\)/.test(html) && /sb\.auth\.signInWithPassword\(\{ email, password \}\)/.test(html) && !/signInWithIdToken|accounts\.google\.com\/gsi/.test(html)
  && /if \(data\.must_change\) \{ gateShow\('gate-setpw'\)/.test(html) && /await sb\.rpc\('cult_password_changed'\);/.test(html),
  "sign-in is a Wizard Trees email and password (the BA app's logins); someone on a temporary password chooses their own first; the gate asks cult_whoami");
{   // People (2026-12-01): admins add people; the edge function makes or resets logins, never touching a BA password that exists
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), fn = readFileSync(new URL('../supabase/functions/cult-account/index.ts', import.meta.url), 'utf8');
  ok(/p\.role = 'admin' and coalesce\(p\.active, true\) and p\.region is null/.test(sql) && /function public\.cult_people_list\(\)[\s\S]*?if not public\.cult_is_admin\(\) then raise exception 'not allowed'/.test(sql)
    && /revoke all on table public\.cult_people from anon, authenticated/.test(sql), "admins are the BA app's admins of every region; the People list is theirs only");
  ok(/const \{ data: ok, error: aErr \} = await as\.rpc\("cult_is_admin"\);\s+if \(aErr \|\| ok !== true\) return null;/.test(fn) && /non_ba: true, must_change_password: true/.test(fn) && /\} else if \(!was\.password\) \{/.test(fn)
    && /const WT = \/\^\[a-z0-9\._%\+-\]\+@wizardtrees\\\.com\$\/;/.test(fn) && !/@wizardtrees\.com"/.test(fn),
    "cult-account: admins only, Wizard Trees addresses only, a new login is non-BA and on a temporary password, an existing password is kept");
  ok(/data-pg="people" hidden>People<\/button>/.test(html) && /nav\.querySelector\('\[data-pg="people"\]'\)\.hidden = !\(S\.me && S\.me\.admin\);/.test(html) && /sb\.functions\.invoke\('cult-account'/.test(html),
    'the People page is in the top bar for admins only');
}
{   // Sign out and Remove access (2026-12-02): every read needs an open sign-in and no removal; admins end sign-ins, remove access
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), fn = readFileSync(new URL('../supabase/functions/cult-account/index.ts', import.meta.url), 'utf8');
  ok(/function public\.cult_can_view\(\)[\s\S]{0,160}select \(public\.is_staff\(\) or public\.cult_guest\(\)\) and public\.cult_session_live\(\)\s+and not exists \(select 1 from public\.cult_removed r where r\.user_id = auth\.uid\(\)\) and public\.cult_may\('view'\);/.test(sql)
    && /from auth\.sessions s where s\.id = public\.cult_session_id\(\) and s\.user_id = auth\.uid\(\)/.test(sql), "every read needs the caller's sign-in still open and their access not removed");
  for (const f of ['cult_people_sessions(uuid)', 'cult_people_signout(uuid, uuid)', 'cult_people_remove(uuid)', 'cult_people_restore(uuid)', 'cult_session_state()', 'cult_whoami()'])
    ok(sql.includes(`revoke all on function public.${f} from public, anon;`) && sql.includes(`grant execute on function public.${f} to authenticated;`), `${f}: signed-in callers only`);
  ok(/function public\.cult_people_signout[\s\S]*?if not public\.cult_is_admin\(\)[\s\S]*?if p_session = cur then raise exception[\s\S]*?if tot > 2000 then raise exception[\s\S]*?s\.id is distinct from cur/.test(sql)
    && /revoke all on function public\.cult_people_note\(uuid, text, text, text\) from public, anon, authenticated;/.test(sql), "sign-outs are admins' only, never this device's own sign-in nor a server job's thousands, and logged");
  ok(/function public\.cult_people_remove[\s\S]*?if p_user = auth\.uid\(\) then raise exception[\s\S]*?if adm then raise exception/.test(sql) && /revoke all on table public\.cult_removed from anon, authenticated;/.test(sql),
    'nobody removes their own access or an admin\'s');
  ok(/async function removedLogin\(/.test(fn) && /if \(was && await removedLogin\(was\.id\)\) return json\(REMOVED, 400\);/.test(fn) && /if \(await removedLogin\(was\.id\)\) return json\(REMOVED, 400\);/.test(fn),
    "cult-account won't add or reset someone whose access was removed");
  ok(/sessTimer = setInterval\(sessCheck, 60e3\)/.test(html) && /sb\.rpc\('cult_session_state'\)/.test(html) && /if \(data && data\.live === false\) \{ sessGone\(\); return; \}/.test(html)
    && /data && data\.removed \? "Your access to the cultivation app was removed/.test(html) && /if \(wasOut\) gateErr\(OUT_SAID\);/.test(html),
    'the page asks every minute and as it comes to the front, then shows the sign-in again or says the access was removed');
  // facilities and permissions (2026-12-02): a login needs an admin or a cult_access row; reads and saves stay in its facilities
  { const veg = readFileSync(new URL('../supabase/cult-veg.sql', import.meta.url), 'utf8'), gl = readFileSync(new URL('../supabase/cult-growlink.sql', import.meta.url), 'utf8'),
      ck = readFileSync(new URL('../supabase/cult-checklists.sql', import.meta.url), 'utf8'), all = sql + veg + gl + ck;
    ok(/revoke all on table public\.cult_access from anon, authenticated;/.test(sql) && /revoke all on function public\.cult_may\(text\) from public, anon, authenticated;/.test(sql)
      && /when 'work' then a\.can_work or a\.can_setup when 'setup' then a\.can_setup/.test(sql), 'cult_access: what each non-admin may do, read only through the functions');
    for (const [t, k] of [['cult_rooms', 'site = any((select public.cult_my_sites())::text[])'], ['cult_zones', 'room_id = any((select public.cult_my_rooms())::text[])'],
      ['cult_task_done', 'room_id = any'], ['cult_strain_codes', 'license = any'], ['cult_metrc_plants', 'license = any'], ['cult_metrc_meta', 'license = any'], ['cult_room_tasks', 'room_id = any'],
      ['cult_runoff', 'room_id = any'], ['cult_metrc_batches', 'license = any'], ['cult_runs', 'room_id = any'], ['cult_questions', 'room_id = any'], ['cult_metrc_veg', 'license = any'],
      ['cult_metrc_veg_meta', 'license = any'], ['cult_growlink_now', 'room_id = any'], ['cult_growlink_log', 'room_id = any'], ['cult_growlink_hourly', 'room_id = any'],
      ['cult_checklists', 'site = any'], ['cult_checklist_ticks', 'l.site = any']]) {
      const m = all.match(new RegExp(`create policy ${t}_select on public\\.${t} for select to authenticated using \\((.*)\\);`));
      ok(m && m[1].includes(k) && m[1].includes('public.cult_can_view()'), `${t}: read only in the caller's facilities`);
    }
    ok(/foreach t in array array\['cult_rooms', 'cult_zones', 'cult_task_done', 'cult_room_tasks', 'cult_runoff', 'cult_runs', 'cult_strain_codes', 'cult_questions'\]/.test(sql)
      && /foreach t in array array\['cult_checklists', 'cult_checklist_ticks'\]/.test(ck) && /raise exception 'That room or facility isn''t one of yours'/.test(sql),
      'saves stay in the caller\'s facilities (cult_scope_guard on every table the page writes)');
    ok(/if not \(public\.cult_can_view\(\) and p_room = any\(public\.cult_my_rooms\(\)\)\) then raise exception 'not allowed'/.test(sql)
      && (ck.match(/if not public\.cult_can_lists\(\) then raise exception 'not allowed'/g) || []).length === 2, "a room's history only in their facilities; editing checklists is its own permission");
    ok(/function public\.cult_people_access[\s\S]*?if not public\.cult_is_admin\(\)[\s\S]*?cult_ba_admin_of\(uid\)[\s\S]*?if uid = auth\.uid\(\) then raise exception[\s\S]*?Pick at least one facility/.test(sql),
      "Change access: admins only, never the BA app's admins or your own admin, at least one facility");
    ok(/by\.as\.rpc\("cult_people_access"/.test(fn) && /ppCall\(\{ action: 'invite', email, name, access: acc \}\)/.test(html) && /ppAct\('cult_people_access', \{ p_email: r\.email, p_admin: a\.admin/.test(html),
      'People: Add a person and Change access set Admin, or facilities and permissions');
    ok(/data && data\.listed === false \? "Your account isn't set up for the cultivation app yet/.test(html) && /d\.acc !== S\.me\.acc\) \{ S\.leaving = true; location\.reload\(\); \}/.test(html)
      && /nav\.querySelector\('\[data-pg="trims"\]'\)\.hidden = !\(S\.me && S\.me\.yields !== false\);/.test(html), 'a login with no access is told so; a change of access reloads their page; Trim Yields needs its permission');
  }
  // Grower view (2026-12-02, Gianni: "Just for me, Up at the top I need a F Grower View, Sl Grower View, ect")
  ok(/if public\.cult_preview_site\(\) is not null then return p_what = 'view'; end if;/.test(sql) && /if public\.cult_preview_site\(\) is not null then return array\[public\.cult_preview_site\(\)\]; end if;/.test(sql)
    && /revoke all on table public\.cult_preview_ok from anon, authenticated;/.test(sql) && /revoke all on table public\.cult_preview from anon, authenticated;/.test(sql)
    && /function public\.cult_preview_set\(p_site text\)[\s\S]{0,300}not exists \(select 1 from public\.cult_preview_ok o join auth\.users u on lower\(u\.email\) = o\.email where u\.id = auth\.uid\(\)\) then\s+raise exception 'not allowed';/.test(sql)
    && /now\(\) \+ interval '8 hours'/.test(sql) && /'preview', public\.cult_preview_site\(\),/.test(sql) && !/cult_preview_ok \(email\) values/.test(sql),
    "Grower view: only the logins the server lists; it keeps them to one facility, refuses every save and ends after 8 hours; no address in the repo");
  ok(/function topNav\(\) \{\n  gvRender\(\);/.test(html) && /sb = demoClient\(D\); S\.demo = true; gvGuard\(\);/.test(html) && /storageKey: 'wt-cultivation-auth' \}, global: \{ fetch: netFetch \} \}\);\n  gvGuard\(\);/.test(html)
    && /S\.me && S\.me\.preview && !GV_READ\.has\(fn\)/.test(html) && /g\.hidden = !me\.preview_ok;/.test(html) && /const \{ error \} = await sb\.rpc\('cult_preview_set', \{ p_site: site \}\);/.test(html),
    'Grower view at the top for those listed (F, Sl, I, O), a line with Exit while it is on, and the page\'s saves stopped there');
  // this app's own admins and Delete login (2026-12-02)
  ok(/function public\.cult_is_admin\(\) returns boolean\s+language sql stable security definer set search_path = public as \$\$\s+select public\.cult_can_view\(\) and public\.cult_admin_of\(auth\.uid\(\)\) and public\.cult_preview_site\(\) is null;/.test(sql)
    && /revoke all on table public\.cult_admins from anon, authenticated;/.test(sql) && /revoke all on function public\.cult_admin_of\(uuid\) from public, anon, authenticated;/.test(sql)
    && /revoke all on table public\.cult_deleted from anon, authenticated;/.test(sql), "admins are the BA app's admins of every region or this app's own (cult_admins), set on the People page");
  ok(/function public\.cult_people_admin[\s\S]*?if not public\.cult_is_admin\(\)[\s\S]*?restore it first[\s\S]*?if uid = auth\.uid\(\) then raise exception/.test(sql)
    && /select lower\(u\.email\), public\.cult_admin_of\(u\.id\) into em, adm from auth\.users u where u\.id = p_user;/.test(sql), "any admin makes or unmakes this app's admins, never their own; admins can't be removed");
  ok(!/by\.ba\b/.test(fn) && /if \(id\.toLowerCase\(\) === by\.id\.toLowerCase\(\)\) return \{ err:/.test(fn) && /An admin's login can't be deleted here/.test(fn)
    && /ban_duration: "876000h", password: crypto\.randomUUID\(\) \+ crypto\.randomUUID\(\)/.test(fn) && /await by\.as\.rpc\("cult_people_signout", \{ p_user: t\.id \}\)/.test(fn)
    && /ban_duration: "none", password: pw/.test(fn) && /if \(was && await deletedLogin\(was\.id\)\) return json\(DELETED, 400\);/.test(fn) && /if \(await deletedLogin\(was\.id\)\) return json\(DELETED, 400\);/.test(fn),
    "Delete login: any admin, never yourself or an admin; banned, password gone, signed out; Restore login emails a new one");
  ok(/revoke all on table public\.cult_invite_cc from anon, authenticated;/.test(sql) && /const cc = await inviteCc\(email\);[\s\S]{0,200}await sendMail\(email, m\.subject, m\.html, m\.text, cc\)/.test(fn)
    && /\.\.\.\(cc\.length \? \{ cc \} : \{\}\)/.test(fn), 'every invite email copies cult_invite_cc (set on the server, never in this repo)');
  ok(/async function reset\(by: By, b: any\) \{[\s\S]*?const cc = await inviteCc\(email\);\s*try \{ const m = resetMail\([^)]*\); await sendMail\(email, m\.subject, m\.html, m\.text, cc\);/.test(fn)
    && /async function undel\(by: By, b: any\) \{[\s\S]*?const cc = await inviteCc\(t\.email!\);\s*try \{ const m = resetMail\([^)]*\); await sendMail\(t\.email!, m\.subject, m\.html, m\.text, cc\);/.test(fn)
    && !/await sendMail\([^)]*m\.text\);/.test(fn), 'reset and Restore login emails copy cult_invite_cc too (Gianni, 2026-12-02: "i should be cced on it")');
  ok(/if \(id && !r\.self && !r\.admin\) acts\.push\(`<button class="btn ghost" type="button" data-ppdel=/.test(html) && !/S\.me\.ba_admin/.test(html) && /ppCall\(\{ action: 'invite', email, name, access: acc \}\)/.test(html)
    && /ppCall\(\{ action: 'delete', user_id: r\.id \}\)/.test(html) && /ppCall\(\{ action: 'undelete', user_id: r\.id \}\)/.test(html), 'People: Admin or facilities when adding someone, Delete login and Restore login');
  ok(/sb\.rpc\('cult_people_sessions', \{ p_user: id \}\)/.test(html) && /ppAct\('cult_people_signout', \{ p_user: r\.id \}/.test(html) && /ppAct\('cult_people_remove', \{ p_user: r\.id \}/.test(html)
    && /if \(id && !r\.self && !r\.admin\) acts\.push/.test(html), 'People: sign-ins by device, Sign out, Remove access (never yourself or an admin)');
}
for (const t of ['cult_rooms', 'cult_zones', 'cult_strain_codes', 'cult_metrc_plants', 'cult_metrc_meta', 'cult_task_done'])
  ok(html.includes(`sb.from('${t}')`), `the page reads ${t}`);
ok(!/\.(?:insert|update|upsert|delete)\(/.test(html), 'the page never writes a table directly');
for (const f of ['cult_task_mark', 'cult_zones_set', 'cult_room_set', 'cult_strain_code_set']) ok(html.includes(`sb.rpc('${f}'`), `the page saves through ${f}`);
ok(/<section id="view-rooms"/.test(markup) && /<section id="view-room"/.test(markup), 'the page has the rooms and the room views');
ok(/\.select\('license,location,strain,state,day,plants'\)/.test(html), 'the Metrc read asks only for the columns it uses (egress)');
{
  const source = html.slice(html.indexOf('const checkClock ='), html.indexOf("$('fresh').addEventListener('click'"));
  const S = { loadedAt: true, rooms: [{ site: 'S', license: 's', id: 'S1' }, { site: 'F', license: 'f', id: 'F1' }], checkTimes: {} };
  const now = Date.parse('2026-12-21T16:50:00Z');
  class Clock extends Date { static now() { return now; } }
  const stamp = (license, synced_at) => ({ license, synced_at, changed_at: '2026-12-21T16:48:00Z' });
  const el = { setAttribute(k,v) { this[k] = v; } }, rows = {}, msg = {};
  const nodes = { fresh: el, 'metrc-checks': { open: true, close() { this.open = false; } }, 'metrc-rows': rows, 'metrc-info': msg };
  const run = new Function('S', '$', 'siteName', 'Date', 'CM', 'ovOn', 'genPg', 'esc', source + '\nsetFresh();');
  const refresh = () => run(S, id => nodes[id], id => id === 'S' ? '23rd St' : '25th St', Clock,
    { todayLA: d => d.toLocaleDateString('en-CA',{ timeZone:'America/Los_Angeles' }) },
    () => !S.room && !S.veg && !S.strainsPg, () => ({hunt:5}), String);
  S.checkTimes.flower = [stamp('s','2026-12-21T16:00:00Z'),stamp('f','2026-12-21T16:15:00Z'),stamp('not-visible','2026-12-21T16:47:00Z')];
  S.checkTimes.veg = [stamp('s','2026-12-21T16:01:00Z'),stamp('f','2026-12-21T16:15:00Z')];
  refresh();
  assert.match(el.innerHTML,/Metrc · 25th St.*8:15 AM PT/);
  assert.match(el.title,/23rd St \(:00\).*8:00 AM.*8:01 AM/);
  assert.match(rows.innerHTML,/8:00 AM.*50 min ago.*8:01 AM.*8:15 AM/);
  assert.doesNotMatch(rows.innerHTML,/8:47 AM|8:48 AM/);
  assert.equal(el.className,'btn');
  S.room='S1'; refresh(); assert.match(el.innerHTML,/23rd St.*8:00 AM PT/);
  S.room=null; S.veg='S'; refresh(); assert.match(el.innerHTML,/23rd St.*8:01 AM PT/);
  S.veg=null; S.ovf='S'; refresh(); assert.match(el.innerHTML,/23rd St.*8:01 AM PT/);
  S.ovf='all'; S.strainsPg=true; S.gen={hunts:[{id:5,site:'S'}]}; refresh();
  assert.match(el.innerHTML,/23rd St.*8:01 AM PT/);
  S.strainsPg=false;
  S.checkTimes.flower[0].synced_at = '2026-12-21T07:00:00Z'; refresh();
  assert.match(el.className,/stale/); assert.match(rows.innerHTML,/11:00 PM.*Dec 20/);
  S.checkTimes.flower.shift(); refresh(); assert.match(rows.innerHTML,/No check/);
  S.checkTimes.veg=[]; S.checkTimes.flower=[stamp('s','bad-date')]; refresh();
  assert.match(el.innerHTML,/No check yet/); assert.doesNotMatch(rows.innerHTML,/Invalid|NaN/);
  S.checkTimes.failed=true; refresh(); assert.match(msg.textContent,/could not be refreshed/);
  S.me={evalOnly:true}; refresh(); assert.ok(el.hidden && !nodes['metrc-checks'].open);
  ok(html.includes('aria-controls="metrc-checks"') && html.includes('Promise.all([READS.meta(), READS.vegMeta()])'),
    'Metrc status shows only accessible facilities and Pacific check times by room, veg and hunt, including older reads and refresh failures');
}
ok(/15 \* 60e3/.test(html) && /visibilityState === 'visible'/.test(html), 'the page re-reads at most every 15 minutes, and only while it is on screen');

// ---- the pure model
const src = html.split('/* ===== CULT MODEL START =====')[1].split('/* ===== CULT MODEL END ===== */')[0];
const CM = new Function(`/*${src}; return CM;`)();
{   // a sign-in's device on the People page (2026-12-02)
  const UA = { ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1',
    gmail: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
    crios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
    mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    macsafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    wv: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36' };
  assert.deepEqual([UA.ios, UA.gmail, UA.crios, UA.mac, UA.macsafari, UA.edge, UA.android, UA.wv, 'node', ''].map(CM.device),
    ['iPhone · Safari', 'iPhone · inside another app', 'iPhone · Chrome', 'Mac · Chrome', 'Mac · Safari', 'Windows computer · Edge', 'Android phone · Chrome',
     'Android phone · inside another app', 'A server job', 'Unknown device'], "a sign-in's device from its user agent"); n++;
}

// dates stay plain YYYY-MM-DD at UTC+14
assert.equal(CM.addDays('2026-10-29', 62), '2026-12-30'); n++;
assert.equal(CM.addDays('2026-11-30', 1), '2026-12-01'); n++;
assert.equal(CM.diff('2026-10-29', '2026-11-24'), 26); n++;
assert.equal(CM.wday('2026-11-24'), 'Tue 11/24'); n++;
assert.match(CM.todayLA(new Date('2026-11-25T07:30:00Z')), /^2026-11-24$/, 'today is Los Angeles time, not the machine clock'); n++;
assert.equal(CM.todayLA(new Date('2026-11-25T08:30:00Z')), '2026-11-25'); n++;
assert.equal(CM.nice('BLUE BANGER'), 'Blue Banger'); n++;
assert.equal(CM.nice('BB X TB #2'), 'BB x TB #2'); n++;
assert.equal(CM.nice('Silver Tongue'), 'Silver Tongue'); n++;

// strain codes
const codes = { 'CCL25-0000358|2504': { name: 'Zangbanger', source: 'sheet' }, 'CCL25-0000358|2548': { name: 'Bluebanger', source: 'inferred' } };
assert.deepEqual(CM.strainOf('CCL25-0000358', '2504', codes), { name: 'Zangbanger', code: '2504', named: true, sure: true }); n++;
assert.equal(CM.strainOf('CCL25-0000358', '2548', codes).sure, false, 'an inferred name is not settled'); n++;
assert.deepEqual(CM.strainOf('CCL25-0000358', '2999', codes), { name: '#2999', code: '2999', named: false, sure: false }); n++;
assert.equal(CM.strainOf('CCL22-0001216', 'BlueBanger', codes).name, 'BlueBanger', 'a Metrc name is used as it is'); n++;

// a room: 23rd Room 3-like, Metrc moved plants in on two days and one stray plant earlier
const room = { id: 'S3', license: 'CCL25-0000358', metrc_location: 'Room 3', harvest_day: 56, flip_date: '2026-10-14',
  tasks: [{ day: 1, kind: 'ACTION', text: 'FLIP' }, { day: 3, kind: 'SPRAY', text: 'CAL 58' }, { day: 42, kind: 'ACTION', text: 'FINAL LEAF PULL' },
    { day: 56, kind: 'ACTION', text: 'HARVEST' }, { day: 66, kind: 'ACTION', text: 'TRIM' }],
  env: [{ week: 1, temp: '82f - 82f' }, { week: 6, temp: '74f - 70f' }, { week: 7, temp: '72f - 70f' }] };
const rows = [
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2504', state: 'flowering', day: '2026-10-16', plants: 200 },
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2548', state: 'flowering', day: '2026-10-21', plants: 250 },
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2999', state: 'flowering', day: '2026-10-14', plants: 1 },
  { license: 'CCL25-0000358', location: 'Room 2', strain: '2504', state: 'flowering', day: '2026-11-03', plants: 99 },
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2504', state: 'harvested', day: '2026-10-01', plants: 300 },
  { license: 'CCL19-0003836', location: 'Room 3', strain: '2504', state: 'flowering', day: '2026-10-16', plants: 5 },
];
const P = CM.roomPlants(room, rows, codes);
assert.equal(P.total, 451, 'only this license and location count'); n++;
assert.equal(P.first, '2026-10-16', "Metrc's flip is the first day that moved at least 10% of the room, not the stray plant"); n++;
assert.deepEqual(P.strains.map(s => [s.name, s.plants]), [['Bluebanger', 250], ['Zangbanger', 200], ['#2999', 1]]); n++;
assert.deepEqual(P.harvested, [{ day: '2026-10-01', plants: 300, strains: 1 }]); n++;

const today = '2026-11-24';
let C = CM.cycle(room, P, today);
assert.equal(C.flip, '2026-10-14', 'the typed flip wins when it is within 3 weeks of Metrc'); n++;
assert.equal(C.source, 'typed'); n++;
assert.equal(C.day, 42, 'day 1 is the flip day'); n++;
assert.equal(C.week, 6); n++;
assert.equal(C.harvestDate, '2026-12-08', 'harvest = flip + harvest day - 1 (the sheet: 10/14 + 55)'); n++;
assert.equal(C.state, 'flower'); n++;
assert.ok(C.notes.some(x => x.k === 'metrc-day'), "the room says when Metrc moved the plants in"); n++;

// a typed flip from an earlier cycle gives way to Metrc's day
C = CM.cycle({ ...room, flip_date: '2026-08-01' }, P, today);
assert.equal(C.flip, '2026-10-16'); assert.equal(C.source, 'metrc'); assert.ok(C.notes.some(x => x.k === 'old-typed')); n += 3;
// no typed flip: Metrc's
assert.equal(CM.cycle({ ...room, flip_date: null }, P, today).flip, '2026-10-16'); n++;
// flipped in the app, nothing in Metrc yet: the typed flip counts, with a warning
const empty = CM.roomPlants(room, [], codes);
C = CM.cycle({ ...room, flip_date: '2026-11-18' }, empty, today);
assert.equal(C.state, 'flower'); assert.equal(C.day, 7); assert.ok(C.notes.some(x => x.k === 'no-metrc' && x.warn)); n += 3;
// long after a typed flip with no plants: empty
assert.equal(CM.cycle({ ...room, flip_date: '2026-06-01' }, empty, today).state, 'empty'); n++;
// harvested: plants gone from flower, a harvest after the flip
const harv = CM.roomPlants(room, [{ license: 'CCL25-0000358', location: 'Room 3', strain: '2504', state: 'harvested', day: '2026-12-08', plants: 450 }], codes);
C = CM.cycle(room, harv, '2026-12-10');
assert.equal(C.state, 'harvested'); assert.equal(C.lastHarvest.day, '2026-12-08'); n += 2;
// a flip ahead
C = CM.cycle({ ...room, flip_date: '2026-11-30' }, empty, today);
assert.equal(C.state, 'upcoming'); assert.equal(C.day, -5); n += 2;

// tasks: dates from the flip, ticks of this cycle only, late for three days then just past
C = CM.cycle(room, P, today);
const done = [{ room_id: 'S3', cycle: '2026-10-14', task_key: CM.taskKey({ day: 3, text: 'CAL 58' }), done_by: 'someone' },
  { room_id: 'S3', cycle: '2026-08-01', task_key: CM.taskKey({ day: 1, text: 'FLIP' }) }];
let T = CM.tasks(room, C, done, today);
assert.deepEqual(T.map(t => [t.day, t.date, t.status]), [[1, '2026-10-14', 'past'], [3, '2026-10-16', 'done'], [42, '2026-11-24', 'today'],
  [56, '2026-12-08', 'next'], [66, '2026-12-18', 'next']]); n++;
T = CM.tasks(room, C, done, '2026-11-26');
assert.equal(T.find(t => t.day === 42).status, 'late', 'two days after, not ticked: late'); n++;
T = CM.tasks(room, C, done, '2026-11-28');
assert.equal(T.find(t => t.day === 42).status, 'past', 'four days after: just past'); n++;
assert.equal(CM.taskKey({ day: 3, text: '  cal   58 ' }), '3|CAL 58', 'task keys ignore spacing and case'); n++;

// environment weeks
const E = CM.envRows(room, C);
assert.deepEqual(E.map(e => [e.week, e.from, e.to, e.now]), [[1, '2026-10-14', '2026-10-20', false], [6, '2026-11-18', '2026-11-24', true], [7, '2026-11-25', '2026-12-01', false]]); n++;

// zones <-> Metrc: exact, then a unique start; a strain on two zones splits by lights; leftovers are reported
const P2 = { strains: [{ name: 'King Tide', plants: 39, code: null }, { name: 'Riptide', plants: 42 }, { name: 'Riptide x TB', plants: 11 },
  { name: 'Tide', plants: 51 }, { name: 'Cream', plants: 81 }] };
const zones = [{ zone: 1, slot: 1, strain: 'KINGTIDE #3', lights: 4 }, { zone: 2, slot: 1, strain: 'RIPTIDE', lights: 5 },
  { zone: 2, slot: 2, strain: 'RIPTIDE X TB #6 , #1', lights: null }, { zone: 3, slot: 1, strain: 'TIDE', lights: 3 },
  { zone: 4, slot: 1, strain: 'TIDE', lights: 6 }, { zone: 5, slot: 1, strain: 'PHENOS', lights: 2 }];
const pl = CM.place(zones, P2);
assert.deepEqual(pl.slots.map(z => [z.zone, z.name, z.plants]), [[1, 'King Tide', 39], [2, 'Riptide', 42], [2, 'Riptide x TB', 11],
  [3, 'Tide', 17], [4, 'Tide', 34], [5, 'Phenos', 0]]); n++;
assert.deepEqual(pl.unplaced.map(s => s.name), ['Cream']); n++;
assert.deepEqual(pl.missing.map(z => z.name), ['Phenos']); n++;
// a short zone name never grabs a longer strain when two could match
assert.equal(CM.place([{ zone: 1, strain: 'TIDE' }], { strains: [{ name: 'Tidebanger', plants: 5 }, { name: 'Tide X', plants: 2 }] }).slots[0].metrc, null); n++;

// the map: tables split by lights, a dot per plant, lights traced or spread, tall rooms turned on their side
const col = CM.colors(pl);
assert.equal(new Set(Object.values(col)).size, Object.keys(col).length, 'each strain in a room gets its own colour'); n++;
const layout = { w: 20, h: 40, outline: [[0, 0], [20, 0], [20, 40], [0, 40]], doors: [{ x: 10, y: 40, width: 3 }],
  tables: [{ n: 1, x: 2, y: 3, w: 4, h: 30, lights: null, light_spots: [] }, { n: 2, x: 8, y: 3, w: 4, h: 30, light_spots: [[10, 5], [10, 15]], light_kinds: ['V', 'D'] }] };
let M = CM.mapModel(layout, pl, col, { rotate: false });
assert.equal(M.tables.length, 2); n++;
assert.equal(M.tables[0].dots.length, 39, 'zone 1: a dot per Metrc plant'); n++;
assert.equal(M.tables[0].lights.length, 4, 'zone 1: its 4 lights spread along the table'); n++;
assert.equal(M.tables[1].segs.length, 2, 'zone 2 holds two strains'); n++;
// Riptide (5 lights, 42 plants) and Riptide x TB (no lights, 11 plants): the unlit strain takes what its plants need at
// Riptide's plants per light, so the table splits 5 : 5 x 11/42
assert.equal(Math.round(M.tables[1].segs[0].h * 100) / 100, Math.round(30 * 5 / (5 + 5 * 11 / 42) * 100) / 100, 'a strain with no lights still gets its share of the table'); n++;
assert.ok(M.tables[1].segs[1].h > 5, 'Riptide x TB is not squeezed to nothing'); n++;
assert.deepEqual(M.tables[1].lights.map(l => l.kind), ['V', 'D'], 'traced fixtures keep their kind'); n++;
for (const T of M.tables) for (const d of T.dots) ok(d.x >= T.x - 1e-9 && d.x <= T.x + T.w + 1e-9 && d.y >= T.y - 1e-9 && d.y <= T.y + T.h + 1e-9, 'every dot sits on its table');
M = CM.mapModel(layout, pl, col, { rotate: true });
assert.deepEqual([M.w, M.h], [40, 20], 'a tall room turned on its side'); n++;
const t0 = M.tables[0];
assert.deepEqual([t0.x, t0.y, t0.w, t0.h], [40 - 33, 2, 30, 4], 'tables turn with the room'); n++;
for (const T of M.tables) for (const d of T.dots) ok(d.x >= T.x - 1e-9 && d.x <= T.x + T.w + 1e-9 && d.y >= T.y - 1e-9 && d.y <= T.y + T.h + 1e-9, 'every dot sits on its turned table');
assert.equal(CM.mapModel(null, pl, col, {}), null, 'no layout, no map'); n++;

// ---- the review's cases (2026-11-24)
// a harvest never moves the crop's flip: harvested plants come back as 'left' rows by the day they went into flower
const crop = [
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2548', state: 'flowering', day: '2026-10-21', plants: 250 },
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2504', state: 'harvested', day: '2026-12-10', plants: 200 },
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2504', state: 'left', day: '2026-10-16', plants: 200 },
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2504', state: 'left', day: '2026-07-20', plants: 300 },   // an earlier crop
];
const roomM = { ...room, flip_date: null };
let Pc = CM.roomPlants(roomM, crop, codes);
assert.equal(Pc.first, '2026-10-16', 'part of the room harvested: the flip stays the crop\'s first day'); n++;
assert.deepEqual(Pc.cropDays.map(d => d.day), ['2026-10-16', '2026-10-21'], 'an earlier crop is not part of this one'); n++;
Pc = CM.roomPlants(roomM, crop.filter(r => r.state !== 'flowering').concat({ license: 'CCL25-0000358', location: 'Room 3', strain: '2548', state: 'left', day: '2026-10-21', plants: 250 },
  { license: 'CCL25-0000358', location: 'Room 3', strain: '2548', state: 'harvested', day: '2026-12-11', plants: 250 }), codes);
C = CM.cycle(roomM, Pc, '2026-12-12');
assert.equal(C.state, 'harvested', 'all of it harvested: harvested, not empty'); assert.equal(C.flip, '2026-10-16'); n += 2;
assert.ok(CM.tasks(roomM, C, [], '2026-12-12').some(t => t.text === 'TRIM' && t.status === 'next'), 'the trim after harvest is still listed'); n++;
assert.equal(CM.cycle(roomM, Pc, '2027-01-05').state, 'empty', 'three weeks after the harvest the room is empty'); n++;
// a typed flip for the next cycle
C = CM.cycle({ ...room, flip_date: '2026-12-20' }, P, today);
assert.equal(C.flip, '2026-10-16'); assert.ok(C.notes.some(x => x.k === 'next-typed') && !C.notes.some(x => x.k === 'old-typed')); n += 2;
C = CM.cycle({ ...room, flip_date: '2026-12-14' }, Pc, '2026-12-12');
assert.equal(C.flip, '2026-12-14'); assert.equal(C.state, 'upcoming', 'nothing left in flower: the typed next flip counts'); n += 2;
// ticks survive a corrected flip (up to 3 weeks); an untick clears every date the task is ticked under
const done2 = [{ room_id: 'S3', cycle: '2026-10-14', task_key: CM.taskKey({ day: 3, text: 'CAL 58' }) },
  { room_id: 'S3', cycle: '2026-10-16', task_key: CM.taskKey({ day: 3, text: 'CAL 58' }) }];
T = CM.tasks({ ...room, flip_date: '2026-10-15' }, CM.cycle({ ...room, flip_date: '2026-10-15' }, P, today), done2, today);
const cal = T.find(t => t.day === 3);
assert.equal(cal.status, 'done'); assert.deepEqual(cal.cycles.sort(), ['2026-10-14', '2026-10-16']); n += 2;
assert.ok(/data-cycles=/.test(html) && /cb\.dataset\.cycles\.split/.test(html), 'unticking clears the task under every cycle date it is stored under'); n++;
// a strain under its name and its number is one strain; a zone name only extends Metrc's by a number
let pl2 = CM.place([{ zone: 3, strain: 'Riptide', lights: 5 }], { strains: [{ name: 'Riptide', plants: 42 }, { name: 'Riptide', plants: 18, code: '2556' }] });
assert.equal(pl2.slots[0].plants, 60); assert.equal(pl2.unplaced.length, 0); n += 2;
pl2 = CM.place([{ zone: 3, strain: 'TIDE', lights: 3 }, { zone: 4, strain: 'TIDEBANGER', lights: 4 }], { strains: [{ name: 'Tide', plants: 51 }, { name: 'Tidebanger 23', plants: 40 }] });
assert.deepEqual(pl2.slots.map(z => [z.zone, z.name, z.plants]), [[3, 'Tide', 51], [4, 'Tidebanger 23', 40]], 'TIDEBANGER is never Tide (it is Tidebanger 23, its one numbered cut)'); n++;
// whole plants that add up, never below zero
pl2 = CM.place([{ zone: 1, strain: 'Tide', lights: 3 }, { zone: 2, strain: 'Tide', lights: 3 }, { zone: 3, strain: 'Tide', lights: null }], { strains: [{ name: 'Tide', plants: 51 }] });
assert.deepEqual(pl2.slots.map(z => z.plants), [26, 25, 0]); n++;
pl2 = CM.place([1, 2, 3, 4].map(z => ({ zone: z, strain: 'Tide', lights: 1 })), { strains: [{ name: 'Tide', plants: 2 }] });
assert.ok(pl2.slots.every(z => z.plants >= 0) && pl2.slots.reduce((a, z) => a + z.plants, 0) === 2); n++;
// colours stay distinct past 14 strains
const many = CM.colors({ slots: Array.from({ length: 20 }, (v, i) => ({ name: `Strain ${String.fromCharCode(65 + i)}` })), unplaced: [] });
assert.equal(new Set(Object.values(many)).size, 20); n++;
// turned on its side, each strain keeps its end of a north-south table
const tall = { w: 10, h: 40, outline: [[0, 0], [10, 0], [10, 40], [0, 40]], doors: [], tables: [{ n: 1, x: 3, y: 2, w: 4, h: 36 }] };
const plT = CM.place([{ zone: 1, strain: 'North', lights: 6 }, { zone: 1, strain: 'South', lights: 3 }], { strains: [{ name: 'North', plants: 6 }, { name: 'South', plants: 3 }] });
const colT = CM.colors(plT);
const up = CM.mapModel(tall, plT, colT, { rotate: false }), turned = CM.mapModel(tall, plT, colT, { rotate: true });
const northUp = up.tables[0].segs.find(g => g.name === 'North'), northTurned = turned.tables[0].segs.find(g => g.name === 'North');
const southTurned = turned.tables[0].segs.find(g => g.name === 'South');
assert.ok(northUp.y < 10 && northTurned.x > southTurned.x, 'North is at the top upright and at the right (the old top) when turned'); n++;
// a door on a slanted wall runs along that wall
const slant = { w: 48.7, h: 23.8, outline: [[0, 0], [46.0, 0], [42.3, 23.8], [0, 23.8]], doors: [{ x: 44.15, y: 11.9, side: 'e', width: 3 }], tables: [] };
const dm = CM.mapModel(slant, { slots: [] }, {}, { rotate: false }).doors[0];
assert.ok(Math.abs(dm.a[0] / dm.a[1] - (42.3 - 46.0) / 23.8) < 0.01 && dm.nv[0] < 0, 'the gap follows the slanted east wall and swings into the room'); n++;
// a malformed map never throws
assert.doesNotThrow(() => CM.mapModel({ w: 20, h: 10, outline: {}, doors: {}, tables: [null, 7, { n: 1, x: 0, y: 0, w: 4, h: 4, lights: 1e9, light_spots: [null, [1]] }] }, { slots: [] }, {}, {})); n++;
assert.ok(CM.mapModel({ w: 20, h: 10, tables: [{ n: 1, x: 0, y: 0, w: 4, h: 4, lights: 1e9 }] }, { slots: [] }, {}, {}).tables[0].lights.length <= 400); n++;
assert.deepEqual([...CM.tableNs({ tables: [{ n: 1 }, { n: 2 }, null] })], [1, 2]); n++;
// a zone strain recorded in Metrc under another name (25th Room 1: Metrc's Cream is zone 1's Pool Party and King Tide 23)
const plC = CM.place([{ zone: 1, slot: 1, strain: 'Pool Party', lights: 4.5, metrc_strain: 'Cream' }, { zone: 1, slot: 2, strain: 'King Tide 23', lights: 4.5, metrc_strain: 'Cream' },
  { zone: 2, slot: 1, strain: 'Tidebanger', lights: 4 }], { strains: [{ name: 'Cream', plants: 81 }, { name: 'Tidebanger', plants: 42 }] });
assert.deepEqual(plC.slots.map(z => [z.zone, z.name, z.plants, z.metrc && z.metrc.name]), [[1, 'Pool Party', 41, 'Cream'], [1, 'King Tide 23', 40, 'Cream'], [2, 'Tidebanger', 42, 'Tidebanger']],
  "Cream's plants go to zone 1, split by lights, under the zone's own names"); n++;
assert.deepEqual(plC.unplaced, [], 'nothing left over'); assert.deepEqual(plC.missing, []); n += 2;
const colC = CM.colors(plC);
assert.notEqual(colC[CM.key('Pool Party')], colC[CM.key('King Tide 23')], 'each keeps its own colour'); n++;
assert.equal(CM.place([{ zone: 1, strain: 'Pool Party', metrc_strain: 'Cream' }], { strains: [] }).missing.length, 1, 'a Metrc name Metrc does not have here is reported'); n++;
ok(/select\('room_id,zone,slot,strain,lights,pack,metrc_strain,plan_plants,sent,updated_at,updated_by'\)/.test(html) && /list="metrc-list"/.test(html), 'the zones read and the editor carry "in Metrc as"');
// corrected in Metrc since: the zone goes back to its own strain, never onto one another zone already holds
{ const fixed = CM.place([{ zone: 3, slot: 1, strain: 'Zoltron 22', lights: 4 }, { zone: 3, slot: 2, strain: 'Magic Mirror 7', lights: 4, metrc_strain: 'Magic Mirror 4' }], { strains: [{ name: 'Zoltron 22', plants: 36 }, { name: 'Magic Mirror 7', plants: 36 }] });
  assert.deepEqual([fixed.slots.map(z => [z.name, z.plants, z.metrcAs]), fixed.unplaced, fixed.missing], [[['Zoltron 22', 36, null], ['Magic Mirror 7', 36, null]], [], []], "In Metrc as gives way to the zone's own strain once Metrc has it"); n++;
  const held = CM.place([{ zone: 1, strain: 'Pool Party', metrc_strain: 'Cream' }, { zone: 2, strain: 'Pool Party' }], { strains: [{ name: 'Pool Party', plants: 50 }] });
  assert.deepEqual([held.slots.map(z => [z.zone, z.plants, z.metrcAs]), held.missing.length], [[[1, 0, 'Cream'], [2, 50, null]], 1], "a strain another zone holds isn't shared out by it"); n++;
}
// Edit zones lists Metrc's strains on no zone (Raul, 2026-12-29, 23rd Room 3: Metrc has zone 3's Magic Mirror 7 as Magic Mirror 4)
{ const { zedLeft, zedLeftHTML } = new Function('CM', 'esc', 'num', html.slice(html.indexOf('function zedLeft(V, rows)'), html.indexOf('function zonesEditor(V)')) + '\nreturn { zedLeft, zedLeftHTML };')(CM, x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'), String);
  const V = { P: { strains: [{ name: 'Zoltron 22', named: true, plants: 36 }, { name: 'Magic Mirror 4', named: true, plants: 36 }] } };
  const row = (zone, name, metrcAs) => ({ zone: String(zone), name, metrcAs: metrcAs || '' }), names = r => { const x = zedLeft(V, r); return [x.left.map(y => y.name), x.same]; };
  assert.deepEqual(names([row(3, 'Zoltron 22'), row(3, 'Magic Mirror 7')]), [['Magic Mirror 4'], ['Magic Mirror 7']], 'what Metrc has on no zone, and what it can really be'); n++;
  assert.deepEqual(names([row(3, 'Zoltron 22'), row(3, 'Magic Mirror 7', 'Magic Mirror 4')]), [[], []], 'named In Metrc as, it is on its zone'); n++;
  assert.deepEqual(names([row(3, 'Zoltron 22'), row('', 'Magic Mirror 4')]), [[], []], 'a row added for it counts before its zone is typed'); n++;
  assert.deepEqual([names([row(1, ''), row(2, '')]), zedLeftHTML(V, [row(1, '')])], [[[], []], ''], 'a blank form lists nothing'); n++;
  const one = zedLeftHTML(V, [row(3, 'Zoltron 22'), row(3, 'Magic Mirror 7')]), none = zedLeftHTML(V, [row(3, 'Zoltron 22')]);
  ok(/<b>Magic Mirror 4<\/b> · 36 plants/.test(one) && /list="same-list" data-same/.test(one) && /data-leftadd/.test(one) && !/data-same/.test(none) && /data-leftadd/.test(none), 'Same plants as (typable) only while a zone strain is missing in Metrc; Add to a zone always');
  ok(/in Metrc, on no zone<\/span>/.test(html) && /e\.target\.matches\('\[data-same\]'\)\) \{ e\.preventDefault\(\); e\.target\.blur\(\); \}/.test(html) && /m\.value = m\.dataset\.ok = x\.name; r\.classList\.add\('haspk'\);/.test(html)
    && /#zed \.row\.haspk \.pk\{display:flex;/.test(html), "the table says the row is Metrc's; Enter answers once; the answer goes in that row's In Metrc as, shown on phones too");
}
// the harvest email, Copy for text and the Metrc check (2026-12-02, Gianni after the meeting with Raul)
{ const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), fn = readFileSync(new URL('../supabase/functions/cult-notify/index.ts', import.meta.url), 'utf8');
  ok(/function public\.cult_harvest_due\(\)[\s\S]*?m\.fl = 0 and m\.hv >= \(now\(\) at time zone 'America\/Los_Angeles'\)::date - 14[\s\S]*?!~\* '\^seed'/.test(sql)
    && /select cron\.schedule\('cult-harvest-check', '23 \* \* \* \*', \$cron\$select public\.cult_harvest_check\(\)\$cron\$\);/.test(sql)
    && /revoke all on table public\.cult_harvest_recipients from anon, authenticated;/.test(sql) && /unique \(room_id, harvest_day\)/.test(sql),
    'the hourly harvest check makes one notice a harvest (recent, nothing in flower, no strains entered since)');
  ok(/and m\.hv >= \(select s\.emails_from from public\.cult_harvest_settings s where s\.id\)/.test(sql) && /if \(select s\.emails_from from public\.cult_harvest_settings s where s\.id\) is null then return 0; end if;/.test(sql)
    && /insert into public\.cult_harvest_settings \(id, emails_from\) values \(true, null\)/.test(sql), 'harvest emails have an off switch, off to start (emails_from null)');
  ok(/and m\.hv >= date '2026-12-02'/.test(sql) && /const LEAF = " =\?UTF-8\?B\?8J\+Mvw==\?= ";/.test(fn) && /const ascii = LEAF \+ subject/.test(fn),
    'no harvest email for a harvest from before the app was in use; every alert subject starts with a leaf, as plain ASCII');
  ok(/if \(body\.job === "harvest"\) return json\(await harvest\(Number\(body\.id\), body\.dry === true, body\.preview === true\)\);/.test(fn) && /const day = dayLabel\(n\.harvest_day\), link = `\$\{PAGE_URL\}#room=\$\{room\.id\}&nextrun`/.test(fn)
    && /if \(n\.note && !dry && !preview\) return \{ sent: 0, why: "not to be emailed" \};/.test(fn) && /if \(preview\) \{ await sendMail\(to, subject, html, plain\); return \{ sent: to\.length, preview: true \}; \}/.test(fn) && !/@wizardtrees\.com"/.test(fn), "the harvest email links to the room's next run's plan, once a notice");
  ok(/const cc = preview \? \[\] : await harvestCc\(to\);/.test(fn) && /await sendMail\(to, subject, html, plain, cc\);/.test(fn) && /\.\.\.\(cc\.length \? \{ cc \} : \{\}\)/.test(fn)
    && /filter\(\(e: string\) => e\.includes\("@"\) && !on\.has\(e\)\)/.test(fn), 'every harvest email copies cult_invite_cc (Gianni), never someone already on To; previews copy no one');
  ok(/S\.toStrains = \/\(\?:\^#\|&\)strains\\b\/\.test\(location\.hash\);/.test(html) && /S\.toPlan = \/\(\?:\^#\|&\)nextrun\\b\/\.test\(location\.hash\) \? \{ at: Date\.now\(\), y: null, open: true \} : null;/.test(html)
    && /data-runact="copy" data-key="\$\{esc\(r\.key \|\| ''\)\}">\$\{esc\(copyLabel\(r\.plan\)\)\}<\/button>/.test(html) && /await copyOut\(planText\(V\.room, r, rows, D\.fresh\.length > 0 && D\.fresh\.length < D\.all\.length\), b\)/.test(html) && !/zones-copy|strainsText/.test(html)
    && /function metrcCheckHTML\(V, canEdit\) \{\n  const K = mcOf\(V\);\n  if \(!K \|\| !K\.raul\) return '';/.test(html) && !/^function metrcCheck\(/m.test(html) && /h \+= zonesHTML\(rows\) \+ metrcCheckHTML\(V, canEdit\);/.test(html) && !/return h \+ metrcCheckHTML\(V\);/.test(html) && /data-zp>/.test(html) && /plan_plants: pp \}\);/.test(html),
    "the harvest link opens the next run's plan (the first drafts' link, Strains); Copy for text on a planned run's card, the Metrc check on the run in the room's");
  // a bit at a time (2026-12-02, Gianni after Raul: "I'll load 1 strain today and 2 more strain in 6 days"; "when he copies for text
  // it should only take the completed portions")
  ok(/const planHas = z => z\.plants != null && z\.plants !== '' && \+z\.plants > 0;/.test(html) && /const all = plan && Array\.isArray\(plan\.zones\) \? plan\.zones\.filter\(z => z && z\.strain && planHas\(z\)\) : \[\];/.test(html)
    && /return \{ all, fresh: all\.filter\(z => !z\.sent\) \};/.test(html) && /const D = planDone\(plan\), rows = D\.fresh\.length \? D\.fresh : D\.all;/.test(html)
    && /if \(ok && D\.fresh\.length && canEdit\) await markSent\(V, plan, D\.fresh, key\);/.test(html) && /\.\.\.\(took\.has\(z\) \? \{ sent: t \} : z\.sent \? \{ sent: z\.sent \} : \{\}\)/.test(html),
    'Copy for text takes only finished rows (a strain and its plants), those not sent to Art yet (else all again), and marks them sent today');
  ok(/const sent = x\.dataset\.sent && CM\.key\(si\.value\.trim\(\)\) === CM\.key\(x\.dataset\.ss \|\| ''\) && String\(plants \?\? ''\) === \(x\.dataset\.sp \|\| ''\) \? x\.dataset\.sent : null;/.test(html)
    && /sent: own && z\.sent \? z\.sent : ''/.test(html) && /jsonb_build_object\('sent', to_char\(sn, 'YYYY-MM-DD'\)\)/.test(sql) && /if sn < la - 400 or sn > la \+ 1 then raise exception/.test(sql),
    "a row keeps the day it went to Art only while its strain and plants are the ones sent; a copied run's rows never carry it");
  ok(/const cp = r\.plan && V\.zonesPlan && r\.plan\.run_key === V\.zonesPlan \? r\.plan : null, sp = cp \|\| sendList\(V, r\);/.test(html) && /if \(cp && S\.planEdit === cp\.run_key\) h \+= planFormHTML\(V, RN, \{ \.\.\.r, key: cp\.run_key \}, today\);/.test(html)
    && /if \(cp && canEdit\) h \+= `<button class="btn" type="button" data-runact="plan" data-key="\$\{esc\(cp\.run_key\)\}">Edit plan<\/button>`;/.test(html)
    && /&& !\(RN\.cur && RN\.cur\.plan && RN\.cur\.plan\.run_key === S\.planEdit && V\.zonesPlan === S\.planEdit\)\)/.test(html),
    "the run in the room keeps Edit plan and Copy for text while its zones are its plan's, so strains loaded later are added there");
  ok(/\(z->>'plan_plants'\)::int, \(z->>'sent'\)::date, now\(\), public\.cult_jwt_email\(\)/.test(sql), 'Save zones keeps the plants going in, and the day each row went to Art');
}
// Plants typed as plants per light (Gianni, 2026-12-28, "Fix all three": 23rd Room 1's plan had 12, the plants a light, on every row)
{ const at = (usual, ...rows) => CM.perLight(rows.map(([plants, lights]) => ({ plants, lights })), usual).map(x => [x.i, x.total]);
  for (const u of [8.9, 9.6, 9.9, 10.7, 8.8, 9, 12, 8.6, 6.7, 7.9]) assert.deepEqual(at(u, [12, 7.5], ['12', '3.5'], [88, 7]), [[0, 90], [1, 42]], `12 on 7.5 lights is 90, on 3.5 is 42, in a room that usually takes ${u} a light`), n++;
  assert.deepEqual(at(8.9, [88, 7], [84, 7], [66, 7.5], [45, 5], [15, 2], [9, 1], [12, 1]), [], 'totals as the crew types them, and small rows on a light or two, ask nothing'); n++;
  assert.deepEqual(at(8.9, ['', 7.5], [null, 7], [0, 7.5], [12, ''], [12, null], [12, 0]), [], 'a row with no plants or no lights yet asks nothing'); n++;
  assert.deepEqual([at(8.9, [12, 7.5], [12, 1.5], [12, 1], [10, 1.5]), at(8.9, [12, 1.5])], [[[0, 90], [1, 18]], []], 'the same number beside a caught one is caught too, over more than one light; alone it is not'); n++;
  assert.deepEqual([at(null, [12, 7.5]), at(0, [12, 7.5]), CM.perLight(null, 9)], [[[0, 90]], [[0, 90]], []], 'with no usual, 12 a light; no rows, nothing'); n++;
  const store = {}, page = kept => new Function('CM', 'localStorage', 'roomPpl', html.slice(html.indexOf('const perKept = '), html.indexOf("// a form's rows as typed")) + '\nreturn { perKeep, perUsual, perOdd };')
    (CM, { getItem: () => kept, setItem: (k, v) => { store[k] = v; } }, () => ({ v: 8.9 }));
  const room = { id: 'S1' }, rows = [{ zone: 2, strain: 'Orange Siren', lights: 7.5, plants: 12 }, { zone: 1, strain: 'Bluebanger', lights: 7, plants: 88 }], P = page(null);
  assert.deepEqual(P.perOdd(room, rows, 8.9), [{ ...rows[0], total: 90 }], 'the rows asked about carry their totals'); n++;
  P.perKeep(room, [{ ...rows[0], lights: '7.5', plants: '12' }]);
  assert.deepEqual([P.perOdd(room, rows, 8.9), page(store['cult.asTyped']).perOdd(room, rows, 8.9), page('not a list').perOdd(room, rows, 8.9).length, P.perOdd({ id: 'S2' }, rows, 8.9).length, P.perOdd(room, [{ ...rows[0], lights: 8 }], 8.9).length],
    [[], [], 1, 1, 1], '"as typed" is remembered in this browser for that room, strain, plants and lights, and for nothing else'); n++;
  assert.deepEqual([P.perUsual({ room }, { plants_per_light: 10 }), P.perUsual({ room }, { plants_per_light: null }), P.perUsual({ room }, null)], [10, 8.9, 8.9], "the plan's own plants per light, else the room's usual"); n++;
  ok((html.match(/if \(!asked && !perOk\(V, box, msg, perUsual\(V, /g) || []).length === 2 && /\['total', `Save the total\$\{s\}`\], \['typed', 'Save as typed'\]/.test(html) && /if \(a === 'total'\) for \(const r of read\(\)\) r\.box\.value = r\.total; else perKeep\(V\.room, read\(\)\);\n    save\(true\);/.test(html)
    && /\$\('ped-save'\)\.addEventListener\('click', \(\) => save\(\)\);/.test(html) && /\$\('zed-save'\)\.addEventListener\('click', \(\) => save\(\)\);/.test(html),
    'the plan form and Edit zones ask before they save: the totals, or as typed');
  ok(/if \(!odd\.length\) \{ await take\(\); return; \}/.test(html) && /\.\.\.\(canEdit \? \[\['edit', plan\.own \? 'Edit zones' : 'Edit plan'\]\] : \[\]\), \['typed', 'Copy as typed'\]/.test(html), 'Copy for text asks too, before a text with 12 plants on 7.5 lights goes to Art');
  ok(/placeholder="Total" aria-label="Plants going in" data-zp>/.test(html) && /placeholder="Total" value="\$\{z\.plants === ''/.test(html) && /Plants: the row's total, not per light\./.test(html), 'both Plants boxes say Total');
}
// Copy for text stays after Edit zones (Gianni, 2026-12-28: the first Save zones took 23rd Room 1's button away)
{ const { sendList, planDone, planSentHTML, copyLabel } = new Function('CM', 'esc', 'md', html.slice(html.indexOf('const planHas = '), html.indexOf('// Copy for text marks the rows it took')) + '\nreturn { sendList, planDone, planSentHTML, copyLabel };')(CM, String, String);
  const plan = { run_key: 'f1', flip_on: '2026-12-22', zones: [{ zone: 1, strain: 'Tidebanger', lights: 7.5, plants: 90 }] }, cur = { kind: 'cur', state: 'flowering', plan };
  const zones = [{ zone: '1', slot: 1, strain: 'Bluebanger', lights: 7, plan_plants: 88, sent: '2026-12-28' }, { zone: 1, slot: 2, strain: 'Gravitide', lights: 7, plan_plants: 84, sent: null }, { zone: 2, slot: null, strain: 'Orange Siren', lights: 7.5, plan_plants: null }];
  const own = sendList({ zones }, cur);
  assert.deepEqual([own.own, own.run_key, own.flip_on, own.zones], [true, 'f1', '2026-12-22', [{ zone: 1, slot: 1, strain: 'Bluebanger', lights: 7, plants: 88, sent: '2026-12-28' }, { zone: 1, slot: 2, strain: 'Gravitide', lights: 7, plants: 84, sent: null }, { zone: 2, slot: 1, strain: 'Orange Siren', lights: 7.5, plants: null, sent: null }]],
    "once Edit zones has saved the room's own list, the text is made from it, each row with the day it was sent"); n++;
  assert.deepEqual([planDone(own).fresh.map(z => z.strain), copyLabel(own), planDone(own).all.length], [['Gravitide'], 'Copy for text (1 new)', 2], 'only what is new since the last text'); n++;
  ok(/Bluebanger/.test(planSentHTML(own)) && !/No plants entered/.test(planSentHTML(own)) && /No plants entered/.test(planSentHTML({ zones: [{ zone: 1, strain: 'A', plants: 9 }, { zone: 2, strain: 'B' }] })), "the line under it says what went and what hasn't; a plan's says what has no plants yet");
  assert.deepEqual([sendList({ zonesPlan: 'f1', zones }, cur) === plan, sendList({ zonesPlan: 'f2', zones }, cur), sendList({ zones }, { kind: 'next', plan }) === plan, sendList({ zones }, { ...cur, plan: null }), sendList({ zones }, null),
    sendList({ zones: [] }, cur), sendList({ zones, zonesLast: '2026-12-01' }, cur), sendList({ zones }, { ...cur, state: 'turnover' }), !!sendList({ zones }, { ...cur, state: 'veg' })],
    [true, null, true, null, null, null, null, null, true], "the plan while it holds the room's zones, and a next run's plan as before; nothing with no plan, no zones, or the last run's zones"); n++;
  ok(/if \(sp\) h \+= planSentHTML\(sp\);/.test(html) && /if \(sp && planDone\(sp\)\.all\.length\) h \+= `<button class="btn" type="button" data-runact="copy"/.test(html)
    && /await sb\.rpc\('cult_zones_sent', \{ p_room: V\.room\.id, p_rows: rows\.map\(z => \(\{ zone: z\.zone, slot: z\.slot, strain: z\.strain, plants: \+z\.plants \}\)\) \}\)/.test(html), "the card's button and line, and the rows it took marked sent on the room's own zones");
  ok(/const was = V\.zones\.filter\(z => z\.sent && z\.strain\);/.test(html) && /if \(i >= 0\) z\.sent = was\.splice\(i, 1\)\[0\]\.sent;/.test(html), 'Save zones carries the day a row went to Art while its strain and plants are the ones sent, each once');
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), zs = (sql.match(/create or replace function public\.cult_zones_sent\([\s\S]*?end \$\$;/) || [''])[0];
  ok(/alter table public\.cult_zones add column if not exists sent date;/.test(sql) && /if exists \(select 1 from jsonb_array_elements\(p_zones\) z where \(z->>'sent'\)::date not between la - 400 and la \+ 1\) then raise exception/.test(sql)
    && /if not public\.cult_can_edit\(\) then raise exception 'not allowed'; end if;/.test(zs) && /where z\.room_id = p_room and z\.zone = \(x->>'zone'\)::int and z\.slot = \(x->>'slot'\)::int and z\.strain = x->>'strain' and z\.plan_plants = \(x->>'plants'\)::int;/.test(zs) && !/updated_at|delete|insert/.test(zs)
    && /revoke all on function public\.cult_zones_sent\(text, jsonb\) from public, anon;\ngrant execute on function public\.cult_zones_sent\(text, jsonb\) to authenticated;/.test(sql),
    'the server marks only the rows still as they were copied, by those who set up rooms, and leaves who entered them and when');
}
// an open page takes a new version by itself (Gianni, 2026-12-28: an open tab kept the version, and the dates, it was opened with)
{ ok(!/\r|\0/.test(html) && html.split('<style id="page-css">').length === 2 && /createClient\(SB_URL, SB_KEY, \{ auth: \{ [^}]*\}, global: \{ fetch: netFetch \} \}\)/.test(html) && /\n  route\(\);\n  verBack\(\);\n/.test(html), "the page can tell itself from a new version, and counts the database client's saves");
  const src = html.slice(html.indexOf('const VER = {'), html.indexOf("for (const k of ['pointerdown'")), MIN = 60e3, whole = (js, css) => `<header id="topnav"></header><style id="page-css">${css}</style><script>${js}</script></html>\n`;
  const open = (o = {}) => {
    let now = 1.8e12; const T = { site: { ok: true, text: whole('js1', 'css1') }, asks: 0, reloads: 0, urls: [], form: false, boxes: [], dialog: null, bar: { hidden: true }, later: [], store: o.store || {}, ls: true };
    class Clock extends Date { static now() { return now; } }
    const S = { nt: { pend: {}, dirty: {}, saving: {}, mdirty: null, msaving: false, send: null }, ck: { noteOpen: null, subNote: '', draft: {} }, ph: {}, pp: {}, gen: {}, tp: { plants: null, target: null, strains: null }, qEdit: null, qDraft: {}, ...(o.S || {}) };
    const loc = { pathname: '/salt-flat/cultivation.html', search: '', hash: o.hash || '#room=S1', reload: () => { T.reloads++; } };
    const doc = { hidden: !!o.hidden, currentScript: { textContent: 'js1' }, querySelector: () => T.dialog, querySelectorAll: () => T.boxes };
    const X = new Function('Date', 'document', 'location', 'history', 'sessionStorage', 'window', 'setTimeout', 'fetch', '$', 'S', 'formOpen', 'EV', 'ntTimers', 'sched', 'otherSchedule', 'GV_READ', src + '\nreturn { VER, verFree, verTick, verAsk, netFetch, netN: () => netN };')(
      Clock, doc, loc, { replaceState: (a, b, u) => { T.urls.push(u); loc.hash = u.slice(u.indexOf('#')); } }, { getItem: k => T.store[k] ?? null, setItem: (k, v) => { if (!T.ls) throw Error('full'); T.store[k] = v; } }, { scrollY: 640.4 }, (f, ms, ...a) => { T.later.push(() => f(...a)); },
      async (u, i) => { T.asks++; T.last = [u, i]; if (T.site.lost) throw Error('offline'); return { ok: T.site.ok, text: async () => T.site.text }; }, id => (id === 'page-css' ? { textContent: 'css1' } : T.bar), S, () => T.form, o.EV || null, o.timers || {},
      { manual: [], delays: {}, pulls: {}, ...(o.sched || {}) }, { manual: [], delays: {}, pulls: {}, ...(o.other || {}) }, new Set(['cult_whoami']));
    return { T, S, loc, doc, X, pass: ms => { now += ms; }, tick: () => X.verTick(), fresh: (js = 'js2', css = 'css1') => { T.site = { ok: true, text: whole(js, css) }; } };
  };
  let p = open();
  await p.tick(); assert.equal(p.T.asks, 0, 'nothing asked as it opens'); n++;
  p.pass(MIN + 1); await p.tick(); assert.deepEqual([p.T.asks, p.T.last, p.X.VER.next, p.T.reloads], [1, ['/salt-flat/cultivation.html', { cache: 'no-cache' }], '', 0], 'a minute on, it asks the site for itself: the same version, nothing done'); n++;
  p.fresh(); p.pass(9 * MIN); await p.tick(); assert.equal(p.T.asks, 1, 'then every 10 minutes'); n++;
  p.pass(MIN + 1); await p.tick(); assert.deepEqual([p.T.asks, p.T.reloads, p.S.leaving], [2, 1, true], 'a new version, and nobody touching it: it opens again'); n++;
  await p.tick(); assert.equal(p.T.asks, 2, 'and does nothing more while it leaves'); n++;
  for (const [text, want] of [[whole('js1', 'css2'), true], [whole('js1', 'css1') + '\n', false], ['<!doctype html><title>Sign in to the wifi</title></html>', null], [whole('js2', 'css1').slice(0, 60), null]]) {
    p = open(); p.T.site.text = text; const v = await p.X.verAsk(); assert.deepEqual(v == null ? null : !!v, want, 'a changed style is a new version; half a page, or another page, is no answer'); n++;
  }
  p = open(); p.T.site.ok = false; const a1 = await p.X.verAsk(); p.T.site.lost = true; assert.deepEqual([a1, await p.X.verAsk()], [null, null], 'an error or no connection is no answer'); n++;
  // what holds it back, and that it goes on once that is over
  const box = (value, defaultValue, near = '', shown = true) => ({ value, defaultValue, offsetParent: shown ? {} : null, closest: q => (near && q.includes(near) ? {} : null) });
  const held = { 'a form open': q => { q.T.form = true; return () => { q.T.form = false; }; }, 'a card open': q => { q.T.dialog = {}; return () => { q.T.dialog = null; }; }, 'an Undo up': q => { q.T.bar.hidden = false; return () => { q.T.bar.hidden = true; }; },
    'something typed': q => { q.T.boxes = [box('84', '')]; return () => { q.T.boxes = [box('84', '', '', false), box('blue', '', '[data-genf]'), box('Feed', '', '.ntl'), box('9', '9')]; }; }, 'being used': q => { q.X.VER.touched = 1.8e12 + 11 * MIN; return () => {}; },
    'a photo open': q => { q.S.ph.view = { id: 1 }; return () => { q.S.ph.view = null; }; }, 'the Timesheets page': q => { q.S.ts = true; return () => { q.S.ts = false; }; }, 'a checklist note typed': q => { q.S.ck.draft = { a: 'x' }; return () => { q.S.ck.draft = {}; }; },
    'a line in Notes not saved': q => { q.S.nt.dirty = { 7: 'x' }; return () => { q.S.nt.dirty = {}; }; }, 'a new line in Notes': q => { q.S.nt.pend = { k: { text: 'Feed' } }; return () => { q.S.nt.pend = { k: { text: ' ' } }; }; },
    'a temporary password showing': q => { q.S.people = true; q.S.pp.res = 'x'; return () => { q.S.pp.res = ''; }; }, 'an answer being typed': q => { q.S.qDraft = { 3: { text: 'x' } }; return () => { q.S.qDraft = {}; }; } };
  for (const [why, hold] of Object.entries(held)) {
    const q = open(), off = hold(q); q.fresh(); q.pass(11 * MIN); await q.tick(); const kept = q.T.reloads;
    off(); q.pass(3 * MIN); await q.tick(); assert.deepEqual([kept, q.T.reloads], [0, 1], `${why}: it waits, then opens`); n++;
  }
  for (const [why, o] of Object.entries({ 'an evaluation open': { EV: {} }, 'a Notes save waiting': { timers: { 7: {} } }, 'an unsaved Schedule preview': { S: { schedule: true }, sched: { manual: [{}] } }, 'the other forecast with one': { S: { schedule: true }, other: { delays: { S1: 2 } } } })) {
    const q = open(o); q.fresh(); q.pass(11 * MIN); await q.tick(); assert.equal(q.T.reloads, 0, `${why}: it waits`); n++;
  }
  // a save on its way: waited for, then opened; a read isn't counted
  p = open(); p.fresh(); let done = null; const rpc = f => 'https://x.supabase.co/rest/v1/rpc/' + f, real = p.T.site;
  const send = p.X.netFetch(rpc('cult_zones_set'), { method: 'POST' }); assert.equal(p.X.netN(), 1, 'a save counts from when it is sent'); n++;
  await send; p.pass(11 * MIN); await p.tick(); assert.deepEqual([p.T.reloads, p.X.netN()], [0, 1], 'until a moment after its answer'); n++;
  while (p.T.later.length) p.T.later.shift()(); assert.deepEqual([p.T.reloads, p.X.netN()], [1, 0], 'then the page opens again'); n++;
  p = open(); const g = [p.X.netFetch(rpc('cult_whoami'), { method: 'POST' }), p.X.netFetch('https://x.supabase.co/rest/v1/cult_rooms?select=*', { method: 'GET' }), p.X.netFetch('https://x.supabase.co/rest/v1/cult_rooms')]; assert.equal(p.X.netN(), 0, 'reads hold nothing back'); n++; await Promise.all(g);
  p.T.site.lost = true; const bad = p.X.netFetch('https://x.supabase.co/auth/v1/token?grant_type=refresh_token', { method: 'POST' }); assert.equal(p.X.netN(), 1, "a sign-in's renewal counts"); n++;
  await assert.rejects(bad, /offline/, 'a request that fails still fails for the one who made it'); n++; while (p.T.later.length) p.T.later.shift()(); assert.equal(p.X.netN(), 0, 'and is no longer on its way'); n++;
  // asked again right before opening; never twice in half an hour for one version; no way to remember it, no opening
  p = open(); p.fresh(); p.T.form = true; p.pass(11 * MIN); await p.tick(); p.T.form = false; p.T.site.lost = true; p.pass(MIN); await p.tick(); assert.deepEqual([!!p.X.VER.next, p.T.reloads], [true, 0], 'never into a lost connection'); n++;
  p.T.site.lost = false; p.pass(MIN); await p.tick(); assert.equal(p.T.reloads, 1, 'once it is back, it opens'); n++;
  const again = open({ store: p.T.store }); again.fresh(); again.pass(20 * MIN); await again.tick(); assert.deepEqual([again.T.reloads, again.X.VER.next], [0, ''], 'opened again for this version and still not it: not twice in half an hour'); n++;
  again.pass(25 * MIN); await again.tick(); assert.equal(again.T.reloads, 1, 'later, once more'); n++;
  p = open(); p.fresh(); p.T.ls = false; p.pass(11 * MIN); await p.tick(); assert.equal(p.T.reloads, 0, 'with nowhere to remember it, it stays as it is'); n++;
  p = open({ hash: '#room=S1&nextrun&zone=3' }); p.fresh(); p.pass(11 * MIN); await p.tick(); const kept = JSON.parse(p.T.store['cult.ver']);
  assert.deepEqual([p.T.urls, kept.hash, kept.y], [['/salt-flat/cultivation.html#room=S1'], '#room=S1', 640], "a link's form doesn't open a second time; where it was scrolled is kept"); n++;
  p = open({ hidden: true }); p.fresh(); p.pass(60 * MIN); await p.tick(); assert.equal(p.T.asks, 0, 'behind another tab it asks nothing'); n++;
  p = open(); p.fresh(); p.T.form = true; p.pass(11 * MIN); await p.tick(); p.T.form = false; p.doc.hidden = true; p.pass(MIN); await p.tick(); assert.equal(p.T.reloads, 1, 'a new version it already knows of opens there too'); n++;
  ok(/if \(Date\.now\(\) - VER\.left > VER\.away\) VER\.touched = VER\.at = 0;\n  verTick\(\);/.test(html) && /setInterval\(verTick, 30e3\);/.test(html), 'coming back after 5 minutes away, it asks and opens at once');
}
// after a harvest (2026-12-02, Raul): the zones are the last run's until the new run's strains are entered; replaced maps are kept
{ const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  ok(/ZL = CM\.zonesLast\(all, P, C, hvMailDays\(room\.id\)\);/.test(html) && !/^function zonesLast\(/m.test(html)
    && /const PZ = ZL && P\.total \? planZonesOf\(room, C\) : null;/.test(html) && /updated_at: null, updated_by: 'plan' \}\)\) : ZL \? \[\] : all;/.test(html) && /zonesLast: PZ \? null : ZL, zonesPlan:/.test(html)
    && /data-zseed="blank">Enter strains<\/button><button class="btn" type="button" data-zseed="last">Same as last run<\/button>/.test(html) && !/data-zseed="plan"/.test(html)
    && /canEdit && !S\.editZones && !V\.zonesLast \? '<button class="btn" type="button" id="zones-edit">Edit zones<\/button>'/.test(html),
    "a harvested room shows no zones; in flower, its run's plan holds the zones, else Enter strains (blank) or Same as last run");
  ok(/data-toplan>/.test(html) && /function toNextPlan\(room\) \{/.test(html) && /S\.planEdit = nx\.key \|\| NOKEY;/.test(html) && /S\.planSeed = nxPlanned\(nx\) \? null : \{ key: S\.planEdit, rows: lastZoneRows\(V\) \};/.test(html)
    && /aria-label="Plants going in">\n    <button class="btn ghost" type="button" data-pdel/.test(html) && /\.\.\.\(plants != null \? \{ plants \} : \{\}\)/.test(html)
    && /S\.planEdit = key \|\| \(RN\.next\[0\] && RN\.next\[0\]\.key\) \|\| NOKEY;/.test(html),
    "after a harvest the next run is entered on its plan (Plan Run N opens its form, seeded with the last run's zones; a run with no flip yet too), plants per row");
  ok(/if \(z - array\['zone', 'slot', 'strain', 'lights', 'plants', 'sent'\]\) <> '\{\}'::jsonb then/.test(sql) && /raise exception 'plants are whole numbers from 0 to 5000'/.test(sql)
    && /\|\| case when pl is null then '\{\}'::jsonb else jsonb_build_object\('plants', pl::int\) end/.test(sql), 'a run plan keeps the plants per row (whole numbers to 5,000)');
  ok(/insert into public\.cult_zone_history \(room_id, zones, replaced_by\)[\s\S]{0,200}having count\(\*\) > 0;\s+delete from public\.cult_zones where room_id = p_room;/.test(sql)
    && /revoke all on table public\.cult_zone_history from anon, authenticated;/.test(sql), 'Save zones keeps the zones it replaces');
}

// the zones after a harvest (CM.zonesLast), on 23rd Room 1 as it was on 2026-12-02: harvested 11/21 (444 plants), nothing in
// flower since, its zones copied from the sheet on 11/24 (they were the run harvested 11/21)
{ const seed = [1, 2, 3, 4].map(z => ({ zone: z, slot: 1, strain: 'S' + z, updated_at: '2026-11-24T18:00:50Z', updated_by: 'seed: cultivation sheet' }));
  const hv = [{ day: '2026-11-21', plants: 444 }];
  const empty = { total: 0, harvested: hv }, Cempty = { flip: '2026-09-25', state: 'harvested', lastHarvest: { day: '2026-11-21', plants: 444 } };
  let z = CM.zonesLast(seed, empty, Cempty);
  assert.ok(z && z.hv === '2026-11-21' && z.metrc === false && z.rows === seed, 'a harvest before 12/2 with nothing in flower since: the zones are the last run\'s and the room waits for its next run like any other (2026-12-02: "shouldn\'t there be an alert/task for the new run in this room??")'); n++;
  // Art puts the new run into flower on 12/3: the sheet's copy of 11/24 is still the run before, never this one's
  z = CM.zonesLast(seed, { total: 300, harvested: hv }, { flip: '2026-12-03', state: 'flower', lastHarvest: { day: '2026-11-21' } });
  assert.ok(z && z.hv === '2026-11-21' && z.metrc === true, 'a sheet copy made before the run went into flower is not that run\'s'); n++;
  // a room already in flower on the copy day (25th Room 3: harvested 11/17, flipped 11/20, copied 11/24): the copy is its
  assert.equal(CM.zonesLast(seed, { total: 215, harvested: [{ day: '2026-11-17', plants: 200 }] }, { flip: '2026-11-20', state: 'flower', lastHarvest: { day: '2026-11-17' } }), null, 'a sheet copy of a run in flower counts'); n++;
  // zones a person saved after the harvest are the new run's
  assert.equal(CM.zonesLast(seed.concat([{ zone: 1, slot: 2, strain: 'X', updated_at: '2026-11-25T20:00:00Z', updated_by: 'someone' }]), empty, Cempty), null, 'zones saved after the harvest are the new run\'s'); n++;
  // a harvest from 12/2 on: Raul enters the new run (not Metrc's)
  z = CM.zonesLast(seed, { total: 0, harvested: [{ day: '2026-12-05', plants: 400 }] }, { flip: '2026-10-10', state: 'harvested', lastHarvest: { day: '2026-12-05' } });
  assert.ok(z && z.metrc === false && CM.RAUL_FROM === '2026-12-02', 'a harvest from 12/2 on waits for Raul\'s strains'); n++;
  assert.equal(CM.zonesLast([], empty, Cempty), null, 'no zones: nothing to empty'); n++;
  // a harvest the email went out for is Raul's whatever its day (15th Room A's of 11/29, emailed to him by hand on 12/2)
  z = CM.zonesLast(seed, empty, Cempty, ['2026-11-21']);
  assert.ok(z && z.metrc === false && z.hv === '2026-11-21', 'a harvest emailed waits for Raul\'s strains, whatever its day'); n++;
  assert.equal(CM.zonesLast(seed, { total: 300, harvested: hv }, { flip: '2026-12-03', state: 'flower', lastHarvest: { day: '2026-11-21' } }, ['2026-10-02']).metrc, true, 'an email for an earlier harvest is not this one\'s'); n++;
}
// answers to alerts (2026-12-02, Gianni: "we need to add some obvious response options to the alerts", and "Once Raul start
// putting number into this room it should show 'In Progress'")
{ const ps = CM.planState([{ zone: 1, strain: 'A', plants: 40, sent: '2026-12-02' }, { zone: 2, strain: 'B', plants: 30 }, { zone: 3, strain: null, lights: 12 }]);
  assert.deepEqual([ps.rows, ps.entered, ps.strains, ps.plants, ps.unsent, ps.started, ps.done], [3, 2, 2, 70, 1, true, false], 'a plan partly entered is under way'); n++;
  assert.equal(CM.planState([{ zone: 1, strain: null, lights: 12 }, { zone: 2, strain: '', lights: 10 }]).started, false, "the last run's zones with their lights only: not started"); n++;
  assert.equal(CM.planState([{ zone: 1, strain: 'A', plants: 40, sent: '2026-12-02' }, { zone: 2, slot: 2, strain: 'B', plants: 30, sent: '2026-12-03' }]).done, true, 'every zone entered and sent to Art: done'); n++;
  assert.equal(CM.planState([{ zone: 1, strain: 'A', plants: 40 }]).done, false, 'entered but not sent to Art yet: still under way'); n++;
  assert.deepEqual([CM.planState([{ zone: 1, strain: 'A', plants: '' }]).entered, CM.planState([{ zone: 1, strain: 'A', plants: '' }]).started], [0, true], 'a strain with its plants blank is started, not entered'); n++;
  assert.deepEqual(CM.planState(null), { rows: 0, entered: 0, strains: 0, plants: 0, unsent: 0, started: false, done: false }, 'no plan'); n++;
  assert.ok(CM.hkey('a warning') === CM.hkey('a warning') && CM.hkey('a warning') !== CM.hkey('a warning.'), 'a warning is keyed by its words'); n++;
  const A = CM.attention({ state: 'harvested', lastHarvest: { day: '2026-11-21' } }, [], '2026-12-02', [{ over: true, letter: 'A', zone: 1, used: 30, has: 24 }], ['w1']);
  assert.deepEqual(A.map(a => a.rk), ['empty:2026-11-21', 'over:A:30:24', 'warn:' + CM.hkey('w1')], 'each alert has its key: the harvest, the table and its numbers, the words'); n++;
  assert.equal(CM.trimWait([{ state: 'waiting', last: '2026-11-01', waitDays: 20 }], '2026-11-21')[0].rk, 'trim:2026-11-01', 'a trim not on the sheets: keyed by its harvest'); n++;
  // when each alert began (2026-12-03, Gianni: "there should probably be dates here right, like when did these alerts show up?")
  const A2 = CM.attention({ state: 'harvested', lastHarvest: { day: '2026-11-21' } }, [{ key: 'k1', date: '2026-11-30', status: 'late', text: 'TRIM', day: 68 }], '2026-12-03', [{ over: true, letter: 'B', zone: 2, used: 30, has: 24 }], ['w1']);
  assert.deepEqual(A2.map(a => [a.k, a.since || null, a.sk || null]), [['missed', '2026-11-30', null], ['empty', '2026-11-21', null], ['over', null, 'over:B'], ['warn', null, null]],
    "a task began on its day, an empty room at its harvest; a table over its lights is dated by the first day the app saw it (the page keys warnings)"); n++;
  assert.equal(CM.trimWait([{ state: 'waiting', last: '2026-11-01', waitDays: 20 }], '2026-11-21')[0].since, '2026-11-16', 'a trim not on the sheets began the day after its drying days'); n++;
  assert.ok(CM.raulHv('2026-12-01', ['2026-11-29']) && !CM.raulHv('2026-11-21', ['2026-10-02']) && CM.MAIL_SAME === 21,
    "an email counts for its harvest when Metrc moves the day (15th Room A: emailed for 11/29, Metrc's 12/1), never for a later harvest"); n++;
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  ok(/create table if not exists public\.cult_alert_responses \(/.test(sql)
    && /create policy cult_alert_responses_select on public\.cult_alert_responses for select to authenticated using \(public\.cult_can_view\(\) and room_id = any\(\(select public\.cult_my_rooms\(\)\)::text\[\]\)\);/.test(sql)
    && /revoke insert, update, delete on table public\.cult_alert_responses from anon, authenticated;/.test(sql)
    && /create or replace trigger cult_scope_guard before insert or update or delete on public\.cult_alert_responses for each row/.test(sql)
    && /function public\.cult_alert_respond\(p_room text, p_key text, p_status text, p_reason text default null, p_text text default null\)\nreturns jsonb language plpgsql security definer set search_path = public as \$\$\nbegin\n  if not public\.cult_can_work\(\) then raise exception 'not allowed'; end if;/.test(sql)
    && /revoke all on function public\.cult_alert_respond\(text, text, text, text, text\) from public, anon;\ngrant execute on function public\.cult_alert_respond\(text, text, text, text, text\) to authenticated;/.test(sql)
    && /\nnotify pgrst, 'reload schema';\n$/.test(sql),
    'answers to alerts: read in your own rooms, saved only through cult_alert_respond by people who may check off tasks, in their own facilities');
  ok(/sb\.from\('cult_alert_responses'\)\.select\('room_id,akey,status,reason,resp_by,resp_at'\)/.test(html) && /sb\.rpc\('cult_alert_respond', \{ p_room: room, p_key: key, p_status: st, p_reason: reason,/.test(html)
    && /const AR_NO = \{ glnone: 'No readings expected' \};/.test(html) && /const arNo = a => AR_NO\[a\.k\] \|\| 'Not an issue';/.test(html)
    && /const L = alertItems\(x, today, now\);\n      for \(const a of L\) alSince\(x\.room\.id, a\);[^\n]*\n      n \+= L\.filter\(a => !arHeld\(x\.room\.id, a\)\)\.length;/.test(html)
    && /const arHeld = \(room, a\) => !!\(a\.auto \|\| arOf\(room, a\.rk\)\);/.test(html) && /qLoad\(\); arLoad\(\); seenLoad\(\);\n  const n = alertCount\(\)/.test(html)
    && /if \(arb\) \{ e\.stopPropagation\(\); arSet\(arb\); return; \}/.test(html) && /aside\.length\) h \+= `<div class="pbody">\$\{arAsideHTML\(aside, canWork, true\)\}<\/div>`/.test(html)
    && /shown = list\.filter\(a => !arAside\(id, a\)\), aside = list\.filter\(a => arAside\(id, a\)\);/.test(html),
    'an alert answered In progress stays listed and leaves the count; one set aside folds under Set aside, on Alerts and the room page');
  ok(/if \(ps\.done\) return null;/.test(html) && /auto: \{ by: nx\.plan\.updated_by \|\| null, at: nx\.plan\.updated_at \|\| null \}/.test(html)
    && /left \? `\$\{left\} zone\$\{left === 1 \? '' : 's'\} still blank` : ''/.test(html) && /ps\.unsent === ps\.strains \? 'not sent to Art yet' : `\$\{ps\.unsent\} not sent to Art yet`/.test(html),
    "a harvest waiting on its next run says In progress once its plan has numbers, until every zone is entered and sent to Art");
  // Skip (Gianni, 2026-12-08): admins skip any task; it leaves Still open and shows under All with who and when, and Undo
  ok(/const canSkip = \(\) => !!\(S\.me && S\.me\.admin && !S\.me\.preview\);/.test(html)
    && /if \(t\.status === 'skipped'\) return `<button class="lnk tskipb" type="button" data-skip="0" \$\{data\}/.test(html)
    && /\+ \(canSkip\(\) \? `<button class="btn ghost tskipb" type="button" data-skip="1" \$\{data\}/.test(html)
    && /const skip = b\.dataset\.skip != null, want = skip \? 'skipped' : 'progress'/.test(html) && /el\.querySelectorAll\('\.tprogb, \.tskipb'\)/.test(html)
    && /data-ovroskip="1" \$\{sd\}/.test(html) && /roSkipSet\(roomView\(room, CM\.todayLA\(\)\), b\.dataset\.roday, b\.dataset\.ovroskip === '1', b\)/.test(html)
    && /data-skip="1" \$\{data\} aria-label="Skip: \$\{esc\(t\.text\)\}">Skip<\/button>` : ''\);/.test((html.match(/function vegTaskRow[\s\S]*?\n\}/) || [''])[0])
    && /\(next && canSkip\(\) \? b\('skipped', 'Skip', 'nt-back'\) : ''\)/.test(html) && /if \(t\.status === 'done' \|\| t\.status === 'skipped'\) return t\.done_day/.test(html)
    && /if \(t\.nt\) return !\['done', 'skipped'\]\.includes\(/.test(html),
    'admins have Skip on every task row (room tasks, runoff days, veg and Notes tasks); a skipped one leaves Still open, shows under All with who and when, and has Undo');
  { const ns = readFileSync(new URL('../supabase/cult-notes.sql', import.meta.url), 'utf8'), cn = readFileSync(new URL('../supabase/functions/cult-notify/index.ts', import.meta.url), 'utf8');
    ok(/if p_set->>'status' = 'skipped' and not public\.cult_admin_of\(auth\.uid\(\)\) then raise exception/.test(ns) && /when p_set->>'status' in \('done', 'skipped'\) then greatest\(today, day\)/.test(ns)
      && /const done = t\.daily \? dailyDone\.has\(t\.id\) : t\.status === "done" \|\| t\.status === "skipped";/.test(cn),
      'a skipped Notes task is an admin\'s, stops rolling over and is never in the undone-tasks email'); }
  ok(/return `<button class="btn tick" type="button" data-done="1" \$\{data\}>Mark complete<\/button>\$\{t\.status === 'progress' \? '' : `<button class="btn tprogb" type="button" data-prog="1" \$\{data\}>In progress<\/button>`\}`/.test(html)
    && /const act = canWork && !t\.old && !t\.replaced \? taskBtns\(t, room\) : '';/.test(html) && /const act = !canWork \|\| t\.replaced \? '' : taskBtns\(t, null\);/.test(html)
    && /for \(const b of document\.querySelectorAll\('#view-room \.tprogb, #view-room \.tskipb'\)\) b\.addEventListener\('click', e => \{ e\.stopPropagation\(\); progTask\(V, b\); \}\);/.test(html)
    && /if \(room\) progTask\(roomView\(room, CM\.todayLA\(\)\), b\);/.test(html)
    && /data-prog="1" \$\{data\}>In progress<\/button>/.test((html.match(/function vegTaskRow[\s\S]*?\n\}/) || [''])[0]) && /el\.querySelectorAll\('\.vprog'\)/.test(html)
    && /if \(a\.k === 'missed'\) \{ const t = x\.V\.T\.find\(y => y\.key === a\.key\); return t && canWork \? `<span class="al-acts">\$\{taskBtns\(t, x\.room\)\}<\/span>` : ''; \}/.test(html),
    'In progress sits beside Mark complete on every task row (the Overview, the room page, Alerts, the veg schedule)');
  ok(/create table if not exists public\.cult_alert_seen \(/.test(sql) && /first_seen timestamptz not null default now\(\),/.test(sql)
    && /create policy cult_alert_seen_select on public\.cult_alert_seen for select to authenticated using \(public\.cult_can_view\(\) and room_id = any\(\(select public\.cult_my_rooms\(\)\)::text\[\]\)\);/.test(sql)
    && /revoke insert, update, delete on table public\.cult_alert_seen from anon, authenticated;/.test(sql)
    && /create or replace trigger cult_scope_guard before insert or update or delete on public\.cult_alert_seen for each row/.test(sql)
    && /function public\.cult_alert_seen_add\(p_room text, p_keys text\[\]\)[\s\S]{0,200}if not public\.cult_can_view\(\) or public\.cult_eval_viewer\(\) then raise exception 'not allowed'; end if;[\s\S]{0,600}on conflict \(room_id, akey\) do nothing;/.test(sql)
    && /grant execute on function public\.cult_alert_seen_add\(text, text\[\]\) to authenticated;/.test(sql),
    'the first day an alert was seen: kept once, never changed, read in your own rooms, evaluation viewers cannot record it');
  ok(/<th>Location<\/th><th>Room<\/th><th>Since<\/th><th>For<\/th><th>What needs attention<\/th>/.test(html) && /<td class="al-d">\$\{d \? esc\(CM\.wday\(d\)\) : ''\}<\/td>/.test(html)
    && /\$\{j \? '' : ovRoomTd\(x\.room, items\.length\)\}/.test(html) && /sb\.from\('cult_alert_seen'\)\.select\('room_id,akey,first_seen'\)/.test(html)
    && /sb\.rpc\('cult_alert_seen_add', \{ p_room: room, p_keys \}\)/.test(html) && /if \(g === undefined\) return null;   \/\/ still being read: nothing noted/.test(html)
    && /\.gt\('temp', -100\)\.order\('hour', \{ ascending: false \}\)\.limit\(1\)/.test(html) && /\.map\(x => \(x\.k === 'warn' \? \{ \.\.\.x, sk: 'warn:' \+ \(wsk\.get\(x\.text\) \|\| CM\.hkey\(x\.text\)\) \} : x\)\)/.test(html)
    && /since: late\[late\.length - 1\]\.date/.test(html) && /k: 'next', rk, since: ZL\.hv,/.test(html) && /<small class="al-since"> · since \$\{esc\(CM\.wday\(d\)\)\}<\/small>/.test(html)
    && /find\(m => m\.day >= CM\.addDays\(hv, -CM\.MAIL_SAME\)\)/.test(html),
    "Alerts: a row per alert with the day it began (Since); the room page says since when an item's words don't");
}
// the Metrc check (2026-12-02, "Yes, add it" to flagging it on Alerts, after three reviews): a strain matches when Metrc's plants
// in flower now <= the plants planned <= the plants that went in since the harvest before the run; more in flower than planned,
// or a strain in flower that isn't on the plan, don't match at once; fewer wait 21 days from the first day a tenth went in
{ const R = (strain, state, day, plants) => ({ license: 'CCL25-0000358', location: 'Room 3', strain, state, day, plants });
  const rows = [R('2504', 'flowering', '2026-11-03', 180), R('2504', 'left', '2026-11-03', 2), R('2548', 'flowering', '2026-11-05', 100),
    R('2504', 'destroyed', '2026-11-20', 2), R('2504', 'harvested', '2026-10-29', 400), R('2504', 'left', '2026-09-01', 400)];
  const Pm = CM.roomPlants(room, rows, codes), Cm = CM.cycle({ ...room, flip_date: null }, Pm, '2026-11-10');
  assert.deepEqual(Pm.went.map(s => [s.name, s.plants, s.now]), [['Zangbanger', 182, 180], ['Bluebanger', 100, 100]], 'the crop by strain: went in (culled since included) and in flower now, this crop only'); n++;
  assert.equal(CM.harvestBefore(Pm, Cm), '2026-10-29'); n++;
  const zs = (a, b, by) => [{ zone: 1, slot: 1, strain: 'Zangbanger', lights: 20, plan_plants: a, updated_by: by || 'someone' }, { zone: 2, slot: 1, strain: 'Bluebanger', lights: 10, plan_plants: b, updated_by: by || 'someone' }];
  let K = CM.metrcCheck(zs(182, 100), Pm, Cm, '2026-11-10', []);
  assert.ok(K && K.metrc === 282 && K.planned === 282 && !K.off.length && !K.going.length && !K.due, 'planned what went in: it matches, a cull since too'); n++;
  K = CM.metrcCheck(zs(180, 100), Pm, Cm, '2026-11-30', []);
  assert.ok(!K.off.length && !K.going.length, 'planned what is in flower now (after the cull): it matches too, past the fill window'); n++;
  assert.equal(K.raul, false, 'the harvest before this run (10/29) came before 12/2 and was not emailed'); n++;
  assert.ok(CM.metrcCheck(zs(182, 100), Pm, Cm, '2026-11-10', ['2026-10-29']).raul && CM.metrcCheck(zs(182, 100, 'plan'), Pm, Cm, '2026-11-10', []).raul
    && CM.metrcCheck(zs(182, 100), Pm, Cm, '2026-11-10', [], { plan: true }).raul,
    "Raul's: the harvest email went out for the harvest before, the zones are the run's plan, or the run has a plan (saved as the room's own zones since)"); n++;
  K = CM.metrcCheck(zs(200, 100), Pm, Cm, '2026-11-23', []);
  assert.ok(!K.off.length && K.going.length === 1 && K.going[0].kind === 'under' && !K.due && K.fillTo === '2026-11-24' && K.sofar === 282, 'fewer went in than planned: still going in for 21 days'); n++;
  K = CM.metrcCheck(zs(200, 100), Pm, Cm, '2026-11-24', []);
  assert.ok(K.off.length === 1 && K.off[0].kind === 'under' && K.due, 'then it doesn\'t match'); n++;
  K = CM.metrcCheck(zs(182, 90), Pm, Cm, '2026-11-05', []);
  assert.ok(K.off.length === 1 && K.off[0].kind === 'over' && K.off[0].now === 100 && K.due, 'more in flower than planned: at once (time never fixes it)'); n++;
  K = CM.metrcCheck(zs(182, 100).slice(0, 1), Pm, Cm, '2026-11-05', []);
  assert.ok(K.off.length === 1 && K.off[0].kind === 'notOn' && K.off[0].name === 'Bluebanger' && K.due, 'a strain in flower not on the plan: at once'); n++;
  K = CM.metrcCheck(zs(182, null), Pm, Cm, '2026-11-30', []);
  assert.ok(!K.off.length && K.partial.length === 1 && K.partial[0].name === 'Bluebanger' && !K.due && K.planned === 182, 'a strain whose Plants are blank is not checked, never a mismatch'); n++;
  K = CM.metrcCheck(zs(182, null).concat({ zone: 3, slot: 1, strain: 'Zangbanger', lights: 5, plan_plants: null }), Pm, Cm, '2026-11-30', []);
  assert.ok(K.strains === 0 && !K.off.length && K.partial.length === 2, 'every strain has a blank Plants box: nothing compared (the card says only that)'); n++;
  assert.equal(CM.metrcCheck([{ zone: 1, slot: 1, strain: null, lights: 5, plan_plants: 40 }], Pm, Cm, '2026-11-30', []), null, 'Plants on a zone with no strain: no check'); n++;
  assert.equal(CM.metrcCheck(zs(null, null), Pm, Cm, '2026-11-05', []), null, 'no plants planned: no check'); n++;
  K = CM.metrcCheck(zs(182, 100), CM.roomPlants(room, [], codes), Cm, '2026-11-30', ['2026-10-29']);
  assert.ok(K.metrc === 0 && !K.due && K.raul === false, 'nothing in flower: not in Metrc yet, never due'); n++;
  assert.equal(CM.metrcCheck(zs(182, 90), Pm, Cm, '2026-11-05', [], { fresh: false }).due, false, 'an old Metrc read raises nothing'); n++;
  // the last run harvested over two days (12/3 and 12/7), the new run in between (12/5): the harvest before it is 12/3
  const two = [R('2504', 'harvested', '2026-12-03', 150), R('2504', 'harvested', '2026-12-07', 150), R('2504', 'left', '2026-10-08', 300),
    R('2504', 'flowering', '2026-12-05', 180), R('2548', 'flowering', '2026-12-05', 100)];
  const P2 = CM.roomPlants(room, two, codes), C2 = CM.cycle({ ...room, flip_date: null }, P2, '2026-12-10');
  assert.equal(CM.harvestBefore(P2, C2), '2026-12-03', 'a harvest over two days, the run going in between: the first'); n++;
  K = CM.metrcCheck(zs(180, 100), P2, C2, '2026-12-10', []);
  assert.ok(K.metrc === 280 && !K.off.length && !K.going.length, "the run's own plants are counted"); n++;
  assert.equal(CM.zonesLast(zs(180, 100).map(z => ({ ...z, updated_at: '2026-12-06T18:00:00Z' })), P2, C2, []), null, 'zones saved on 12/6 are the run\'s own'); n++;
  // the last run's harvest recorded in Metrc a day after the new run went in: the run is still counted, and a mismatch still raised
  const late = [R('2504', 'harvested', '2026-12-03', 300), R('2504', 'left', '2026-10-01', 300), R('2504', 'flowering', '2026-12-01', 182), R('2548', 'flowering', '2026-12-01', 100)];
  const PL = CM.roomPlants(room, late, codes), CL = CM.cycle({ ...room, flip_date: null }, PL, '2026-12-10');
  K = CM.metrcCheck(zs(182, 90), PL, CL, '2026-12-10', ['2026-12-03']);
  assert.ok(K.metrc === 282 && K.off.length === 1 && K.off[0].kind === 'over' && K.due, 'a harvest recorded after the run went in: the run is counted, the mismatch raised'); n++;
  // a zone pairs with the strain in flower, as the Strains panel pairs it, not with one destroyed whole (25th's King Tide 23 and 3)
  const KT = (strain, state, day, plants) => ({ license: 'CCL22-0001216', location: 'Flower 1', strain, state, day, plants });
  const roomF1 = { id: 'F1', license: 'CCL22-0001216', metrc_location: 'Flower 1', harvest_day: 63, flip_date: null };
  const Pk = CM.roomPlants(roomF1, [KT('King Tide 23', 'flowering', '2026-12-05', 60), KT('King Tide 3', 'left', '2026-12-05', 12), KT('King Tide 3', 'destroyed', '2026-12-10', 12), KT('Tidebanger', 'flowering', '2026-12-05', 40)], {});
  K = CM.metrcCheck([{ zone: 1, slot: 1, strain: 'KINGTIDE', plan_plants: 60 }, { zone: 2, slot: 1, strain: 'Tidebanger', plan_plants: 40 }], Pk, CM.cycle(roomF1, Pk, '2026-12-12'), '2026-12-12', []);
  assert.ok(!K.off.length && !K.going.length && K.list.some(r => r.name === 'King Tide 23' && r.planned === 60), 'KINGTIDE is the King Tide 23 in flower, not the King Tide 3 destroyed'); n++;
  // a strain number with no name here can't be matched: it says so (a naming job, not Metrc's fault)
  K = CM.metrcCheck(zs(182, 100), CM.roomPlants(room, rows.concat(R('2611', 'flowering', '2026-11-05', 60)), codes), Cm, '2026-11-06', []);
  assert.ok(K.off.length === 1 && K.off[0].kind === 'name' && K.off[0].codes.join() === '2611' && K.due, 'an unnamed Metrc number: a naming problem'); n++;
  // a few plants moved in early don't start the fill clock: it starts the day a tenth of the run went in
  const early = rows.map(r => (r.day === '2026-11-03' ? { ...r, day: '2026-11-12' } : r.day === '2026-11-05' ? { ...r, day: '2026-11-13' } : r)).concat(R('2548', 'flowering', '2026-11-01', 3));
  const Pe = CM.roomPlants(room, early, codes);
  K = CM.metrcCheck(zs(182, 103), Pe, CM.cycle({ ...room, flip_date: null }, Pe, '2026-11-24'), '2026-11-24', []);
  assert.ok(K.anchor === '2026-11-12' && K.fillTo === '2026-12-03' && !K.due, 'three plants on 11/1 don\'t start the clock; 11/12 (a tenth of the run) does'); n++;
  assert.ok(CM.raulHv('2026-12-05', []) && CM.raulHv('2026-11-21', ['2026-11-21']) && !CM.raulHv('2026-11-21', []) && !CM.raulHv(null, ['2026-11-21']) && CM.FILL_DAYS === 21,
    "Raul's harvests: from 12/2, or emailed"); n++;
}
// replays of real rooms (cult_metrc_plants as it stood on the days named)
{ // 15th Room A: 8 plants moved into flower 9/29 (before the 10/2 harvest), the run on 10/14, the 8 destroyed 10/29
  const A = (strain, state, day, plants) => ({ license: 'CCL19-0003836', location: 'A', strain, state, day, plants });
  const roomA = { id: 'IA', license: 'CCL19-0003836', metrc_location: 'A', harvest_day: 56, flip_date: '2026-10-07' };
  const run = [['2558', 63], ['2559', 36], ['2565', 36], ['2666', 36], ['2669', 36], ['2670', 36], ['2671', 36], ['2674', 72]];
  const strays = ['2558', '2559', '2666', '2674'];
  const codesA = Object.fromEntries(run.map(([c], i) => [`CCL19-0003836|${c}`, { name: 'Strain ' + 'ABCDEFGH'[i], source: 'sheet' }]));
  const zonesA = run.map(([c, n], i) => ({ zone: i + 1, slot: 1, strain: 'Strain ' + 'ABCDEFGH'[i], lights: n / 9, plan_plants: n, updated_by: 'plan' }));
  const prev = [A('2504', 'harvested', '2026-10-02', 72), A('2504', 'left', '2026-08-14', 72)];
  const on = (day, rowsA) => { const P = CM.roomPlants(roomA, rowsA, codesA); return CM.metrcCheck(zonesA, P, CM.cycle(roomA, P, day), day, []); };
  let rowsA = prev.concat(strays.map(c => A(c, 'flowering', '2026-09-29', 2)));
  let K = on('2026-10-10', rowsA);
  assert.ok(K.hv === '2026-10-02' && K.metrc === 8 && !K.due && !K.off.length && K.going.length === 8 && K.anchor === '2026-09-29',
    '15th Room A, 10/10: only the 8 early plants: still going in (no day holds a tenth of the plan, so the clock is the first day)'); n++;
  rowsA = rowsA.concat(run.map(([c, n]) => A(c, 'flowering', '2026-10-14', n)));
  K = on('2026-10-20', rowsA);
  assert.ok(K.hv === '2026-10-02' && K.off.length === 4 && K.off.every(r => r.kind === 'over' && r.now === r.planned + 2) && K.due && !K.going.length,
    '15th Room A, 10/20: 2 more of 4 strains in flower than planned (the early plants)'); n++;
  rowsA = prev.concat(strays.flatMap(c => [A(c, 'left', '2026-09-29', 2), A(c, 'destroyed', '2026-10-29', 2)]), run.map(([c, n]) => A(c, 'flowering', '2026-10-14', n)));
  K = on('2026-10-30', rowsA);
  assert.ok(!K.off.length && !K.going.length && K.metrc === 359 && K.planned === 351 && K.anchor === '2026-10-14', '15th Room A, 10/30: the early plants destroyed, it matches; the clock started 10/14'); n++;
  const zA2 = zonesA.map(z => ({ ...z, plan_plants: z.plan_plants + (['Strain A', 'Strain B', 'Strain D', 'Strain H'].includes(z.strain) ? 2 : 0) }));
  const P10 = CM.roomPlants(roomA, prev.concat(strays.map(c => A(c, 'flowering', '2026-09-29', 2)), run.map(([c, n]) => A(c, 'flowering', '2026-10-14', n))), codesA);
  K = CM.metrcCheck(zA2, P10, CM.cycle(roomA, P10, '2026-11-05'), '2026-11-05', []);
  assert.ok(!K.off.length && !K.going.length, '15th Room A: a plan that counts the early plants matches too (they went into flower in the crop)'); n++;
}
{ // 23rd Room 3: 4 of a strain destroyed 10/21 and 4 new ones moved in that day (in flower 21, went in 25)
  const R3 = (strain, state, day, plants) => ({ license: 'CCL25-0000358', location: 'Room 3', strain, state, day, plants });
  const rows3 = [R3('2563', 'flowering', '2026-10-16', 17), R3('2563', 'left', '2026-10-16', 4), R3('2563', 'destroyed', '2026-10-21', 4), R3('2563', 'flowering', '2026-10-21', 4),
    R3('2564', 'flowering', '2026-10-16', 22), R3('2564', 'left', '2026-10-16', 1), R3('2564', 'destroyed', '2026-10-21', 1), R3('2666', 'flowering', '2026-10-16', 80), R3('2548', 'harvested', '2026-10-07', 72)];
  const c3 = { 'CCL25-0000358|2563': { name: 'Gas A', source: 'sheet' }, 'CCL25-0000358|2564': { name: 'Gas B', source: 'sheet' }, 'CCL25-0000358|2666': { name: 'Gas C', source: 'sheet' } };
  const P3 = CM.roomPlants(room, rows3, c3), z3 = (a, b) => [{ zone: 1, slot: 1, strain: 'Gas A', plan_plants: a }, { zone: 2, slot: 1, strain: 'Gas B', plan_plants: b }, { zone: 3, slot: 1, strain: 'Gas C', plan_plants: 80 }];
  for (const [a, b] of [[21, 22], [25, 23]]) assert.ok(!CM.metrcCheck(z3(a, b), P3, CM.cycle(room, P3, '2026-11-20'), '2026-11-20', ['2026-10-07']).off.length, `23rd Room 3: a cull replaced matches (${a}, ${b})`), n++;
}
{ // 25th Room 1: the flip was typed on the harvest day (10/29), Metrc's is 10/31: the harvest before the run is 10/29, not 8/24
  const F = (strain, state, day, plants) => ({ license: 'CCL22-0001216', location: 'Flower 1', strain, state, day, plants });
  const roomF = { id: 'F1', license: 'CCL22-0001216', metrc_location: 'Flower 1', harvest_day: 63, flip_date: '2026-10-29' };
  const rowsF = [F('Cream', 'flowering', '2026-10-31', 81), F('Tidebanger', 'flowering', '2026-10-31', 42), F('Riptide', 'flowering', '2026-11-03', 42),
    F('Cream', 'harvested', '2026-10-29', 89), F('Cream', 'harvested', '2026-08-24', 89), F('Cream', 'left', '2026-08-26', 89)];
  const PF = CM.roomPlants(roomF, rowsF, {}), CF = CM.cycle(roomF, PF, '2026-11-20');
  assert.ok(CF.flip === '2026-10-29' && CM.harvestBefore(PF, CF) === '2026-10-29', '25th Room 1: a flip typed on the harvest day keeps that harvest'); n++;
  const old = [1, 2].map(z => ({ zone: z, slot: 1, strain: 'Old ' + z, updated_at: '2026-10-01T18:00:00Z', updated_by: 'someone' }));
  const zl = CM.zonesLast(old, PF, CF, []);
  assert.ok(zl && zl.hv === '2026-10-29' && zl.metrc === true, "zones saved before that harvest are the last run's, never this one's"); n++;
}
// Timesheets (2026-12-03, "add a timesheets page at the top ... so raul doesn't have to log into a separate app", "Use app
// sign-in"): the Timesheet app in a frame on this app's sign-in, the button only for the sign-ins the Timesheet allowlist lets in
{ ok(/<button type="button" data-pg="timesheets" hidden>Timesheets<\/button>/.test(html) && /nav\.querySelector\('\[data-pg="timesheets"\]'\)\.hidden = !S\.tsOk;/.test(html)
    && /const ok = !r\.error && !!\(r\.data && r\.data\.active\);/.test(html) && /if \(!sb \|\| S\.me\?\.preview \|\| S\.me\?\.eval_viewer\) return;/.test(html),
    'the Timesheets button shows only with active Timesheets access, never in Grower view or for evaluation viewers');
  ok(/const src = S\.demo \? 'timesheets\.html\?demo' : 'timesheets\.html\?app=cult';/.test(html) && /<iframe title="Timesheets" src="\$\{src\}"><\/iframe>/.test(html)
    && /new ResizeObserver\(tsFit\)\.observe\(\$\('top'\)\)/.test(html) && /if \(!S\.tsOk\) tsLoad\(\);/.test(html) && /!S\.notes && !S\.photos && !S\.strainsPg && !S\.ts && !S\.schedule;/.test(html)
    && /@media \(max-width:640px\)\{ \.seg\.topnav\{max-width:100%;overflow-x:auto;/.test(html) && /S\.ts = !S\.room && !S\.veg && !S\.trims && !S\.alerts && !S\.check && !S\.people && !S\.notes && !S\.photos && !S\.strainsPg && \/\(\?:\^#\|&\)timesheets\\b\/\.test\(location\.hash\) && !!S\.tsOk;/.test(html)
    && /tsShow\(ts\);/.test(html) && /else if \(!ts\) renderRooms\(\);/.test(html),
    'the page is the Timesheet app (?app=cult: this sign-in) in a frame kept for the visit, at #timesheets');
  const sql = readFileSync(new URL('../supabase/ts-app-signin.sql', import.meta.url), 'utf8');
  ok(/add column if not exists app_signin boolean not null default false/.test(sql)
    && /create or replace function public\.ts_google_email\(\)[\s\S]{0,700}coalesce\(auth\.jwt\(\)->'amr', '\[\]'::jsonb\) @> '\[\{"method": "oauth"\}\]'::jsonb/.test(sql)
    && /select coalesce\(public\.ts_google_email\(\),[\s\S]{0,400}and exists \(select 1 from public\.ts_access a where a\.email = lower\(u\.email\) and a\.active and a\.app_signin\)\s+and public\.cult_can_view\(\)/.test(sql)
    && /where a\.email = public\.ts_google_email\(\) and a\.active and a\.is_admin\)/.test(sql) && /'is_admin', public\.ts_is_admin\(\),/.test(sql)
    && /where a\.email = public\.ts_google_email\(\) and a\.active and is_staff\(\)\),/.test(sql) && !/@wizardtrees\.com'(?!\s*$)/m.test(sql.replace(/'automation@wizardtrees\.com'/g, '')),
    "the server takes this app's sign-in only for an allowlist row marked app_signin while this app counts the session; admin (who sees what) and Crew hours stay Google-only; no one's address in the file");
  const fn = readFileSync(new URL('../supabase/functions/cult-account/index.ts', import.meta.url), 'utf8');
  // (2026-12-03, after two independent reviews before the switch-on) nobody with Timesheet access (any ts_access row, switched on
  // or not) nor any admin (the BA app's of any region, whose admins set passwords there, or this app's), by the address typed
  // and the login's own
  const adm = (fn.match(/async function adminLogin\(emails: string\[\], id: string \| null\) \{[\s\S]*?\n\}/) || [''])[0];
  const tsl = (fn.match(/async function timesheetLogin\(email: string\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/\.from\("ts_access"\)\.select\("email"\)\.eq\("email", email\)\.maybeSingle\(\);/.test(tsl) && !/app_signin|active/.test(tsl.replace(/\/\/[^\n]*/g, ''))
    && /\.eq\("id", id\)\.eq\("role", "admin"\)\.maybeSingle\(\)/.test(adm) && /\.eq\("email", e\)\.eq\("role", "admin"\)\.limit\(1\)/.test(adm) && /\.from\("cult_admins"\)\.select\("email"\)\.eq\("email", e\)/.test(adm) && !/region|active/.test(adm)
    && /for \(const e of es\) if \(await timesheetLogin\(e\)\) return json\(del \? TIMESHEETS_DEL : TIMESHEETS, 400\);\s+if \(await adminLogin\(es, id\)\) return json\(del \? ADMIN_DEL : ADMIN_PW, 400\);/.test(fn)
    && /if \(!was \|\| !was\.password\) \{ const no = await keepPassword\(\[email, was\?\.email \?\? ""\], was\?\.id \?\? null\); if \(no\) return no; \}   \/\/ it would set a password\n  if \(dry\)/.test(fn)
    && /if \(!owner\) \{ const no = await keepPassword\(\[email, was\.email\], was\.id\); if \(no\) return no; \}\n  const pw = tempPw\(\);/.test(fn)
    && /\{ const no = await keepPassword\(\[t\.email!\], t\.id!, true\); if \(no\) return no; \}\n  if \(await deletedLogin\(t\.id!\)\) return json\(\{ ok: false, error: "deleted"/.test(fn)
    && /try \{ prot = await keepPassword\(\[t\.email!\], t\.id!\); \} catch \(e\) \{ await putBack\(\); throw e; \}/.test(fn)
    && /if \(prot\) \{\n    const \{ error \} = await db\.auth\.admin\.updateUserById\(t\.id!, \{ ban_duration: "none" \}\);\n    if \(error\) \{ await putBack\(\);/.test(fn) && /no_password: true \}\);/.test(fn),
    "no admin of this app sets or takes away the password of anyone with Timesheet access or of any admin (Add, Reset password, Delete login, Restore login)");
  { // (2026-12-10, Gianni: "yes" to Reset password on admin rows, for him only) the owner: an address in cult_pw_owners (set from
    // his Mac, no address in the repo) while the BA app's admin of every region; only their Reset password skips the guard, never their own
    const own = readFileSync(new URL('../supabase/cult-owner-reset.sql', import.meta.url), 'utf8');
    const rs = (fn.match(/async function reset\(by: By, b: any\) \{[\s\S]*?\n\}/) || [''])[0];
    ok(/alter table public\.cult_pw_owners enable row level security;\nrevoke all on public\.cult_pw_owners from public, anon, authenticated;/.test(own)
      && /where u\.id = p_user and p\.role = 'admin' and coalesce\(p\.region, ''\) = '' and p\.active is distinct from false\)/.test(own)
      && /revoke all on function public\.cult_pw_owner_of\(uuid\) from public, anon, authenticated;\ngrant execute on function public\.cult_pw_owner_of\(uuid\) to service_role;/.test(own)
      && /select auth\.uid\(\) is not null and public\.cult_is_admin\(\) and public\.cult_pw_owner_of\(auth\.uid\(\)\)/.test(own) && !/@wizardtrees\.com'/.test(own)
      && /const \{ data, error \} = await db\.rpc\("cult_pw_owner_of", \{ p_user: id \}\);\n  return !error && data === true;/.test(fn)
      && /if \(b\.action === "reset"\) return await reset\(by, b\);/.test(fn) && /const owner = await pwOwner\(by\.id\);/.test(rs)
      && /if \(!c && !owner\) return json\(\{ ok: false, error: "not_listed"/.test(rs) && /if \(was\.id\.toLowerCase\(\) === by\.id\.toLowerCase\(\)\) return json\(\{ ok: false, error: "self"/.test(rs)
      && (fn.match(/pwOwner\(/g) || []).length === 2 && (fn.match(/if \(!owner\) \{ const no = await keepPassword/g) || []).length === 1
      && /const \[r, o\] = await Promise\.all\(\[sb\.rpc\('cult_people_list'\), sb\.rpc\('cult_pw_owner'\)\]\);/.test(html) && /P\.owner = !o\.error && o\.data === true;/.test(html),
      "the owner (listed from Gianni's Mac, while the BA app's admin of every region) may reset an admin's or a timesheet login's password on People, never their own; nobody else may, and no address is in the repo");
  }
  // Restore claims the record first (two Restores can't both go on) and puts it back when it doesn't restore; Delete records it
  // before the ban, once, and takes this call's record back only when a fresh read proves the login isn't banned
  ok(/const \{ data: rec, error: cErr \} = await db\.from\("cult_deleted"\)\.delete\(\)\.eq\("user_id", t\.id!\)\.select\("user_id,email,deleted_at,deleted_by"\);\n  if \(cErr\) throw new Error\(cErr\.message\);\n  if \(!rec \|\| !rec\.length\) return json\(\{ ok: false, error: "not_deleted"/.test(fn)
    && /if \(error\) \{ await putBack\(\); return json\(\{ ok: false, error: "restore_failed"/.test(fn) && /if \(!\(await onPeople\(t\.email!\)\)\) return json\(\{ ok: false, error: "not_listed"/.test(fn)
    && /\["cult_people", "email", email\], \["cult_access", "email", email\]\] as const\)/.test(fn) && !/"cult_seen", "user_id"/.test(fn)
    && /const stamp = new Date\(\)\.toISOString\(\);\n  const \{ error: rErr \} = await db\.from\("cult_deleted"\)\.insert\(\{ user_id: t\.id, email: t\.email, deleted_at: stamp, /.test(fn)
    && /if \(rErr\) return json\(rErr\.code === "23505" \? \{ ok: false, error: "deleted"/.test(fn)
    && /if \(!nErr && now\?\.user && !\(until && Date\.parse\(until\) > Date\.now\(\)\)\) \{\n      const \{ error: dErr \} = await db\.from\("cult_deleted"\)\.delete\(\)\.eq\("user_id", t\.id!\)\.eq\("deleted_at", stamp\);/.test(fn)
    && /if \(id\.toLowerCase\(\) === by\.id\.toLowerCase\(\)\) return/.test(fn) && /if \(!restore && \(\(p && p\.role === "admin"\) \|\| a\)\) return \{ err: json\(ADMIN_DEL, 400\) \};/.test(fn)
    && /if \(pErr\) throw new Error\(pErr\.message\);\n  const \{ data: a, error: aErr \} = await db\.from\("cult_admins"\)/.test(fn),
    "Restore login only for a login deleted here, claimed first; one protected since comes back with no password; Delete records first, once, and takes back only its own record when the ban surely didn't take; Delete only for someone added or given access; the admin test fails closed and counts every BA admin");
  ok(/const \{ data: hp, error: hErr \} = await db\.rpc\("cult_login_has_password", \{ p_user: p\.id \}\);\s+if \(hErr\) throw new Error\(hErr\.message\);/.test(fn)
    && /create or replace function public\.cult_login_has_password\(p_user uuid\) returns boolean[\s\S]{0,300}u\.encrypted_password <> ''/.test(readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'))
    && /revoke all on function public\.cult_login_has_password\(uuid\) from public, anon, authenticated;\ngrant execute on function public\.cult_login_has_password\(uuid\) to service_role;/.test(readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'))
    && /if \(r\.login && !r\.removed_at && !r\.self && \(r\.added && !r\.admin \|\| P\.owner && r\.admin\)\) acts\.push\(`<button class="btn ghost" type="button" data-ppreset=/.test(html)
    && /if \(uErr\) throw new Error\(uErr\.message\);/.test(fn) && /password: hp === true, email:/.test(fn) && /temp: p\.must_change_password === true \};/.test(fn) && /const temp = !pw && !!was\?\.temp;/.test(fn)
    && /the temporary password in your latest Wizard Trees email that gave you one/.test(fn) && /P\.res = x\.no_password \? /.test(html)
    && !/field app \(|the BA app's\), so it stays|their BA app password/.test(fn + html) && /already has a password for their Wizard Trees login, so it stays as it is\$\{r\.temp \?/.test(html),
    "Add keeps a working password an admin set (no email identity), asked through a service-only function, and says truly what to sign in with; Reset password isn't offered on an admin's row");
}
// the Metrc check on the page: on a run Raul entered only, words say "planned", Alerts and Needs attention for those who set up
// rooms whatever the task use, a naming problem opens Strains, the plans that hold runs' zones read again, every plant row read
{ const card = (html.match(/function metrcCheckHTML\(V, canEdit\) \{[\s\S]*?\n\}/) || [''])[0], item = (html.match(/function metrcItems\(x, today\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/if \(!K \|\| !K\.raul\) return '';/.test(card) && /Metrc doesn't match the plan\./.test(card) && /Still going in:/.test(card) && /plants planned have gone into flower in Metrc\./.test(card)
    && /if \(!K\.strains && !K\.off\.length\) return part;/.test(card) && /const part = K\.partial\.length && !V\.zonesPlan \? `<p class="mc mc-0">\$\{esc\(`Plants blank: \$\{K\.partial\.map\(r => r\.name\)\.join\(', '\)\}\.`\)\}<\/p>` : '';/.test(card)
    && /if \(!K\.metrc && !K\.off\.length\) return/.test(card) && /const edit = canEdit && !S\.editZones && !V\.zonesPlan \?/.test(card)
    && /Metrc matches the plan: /.test(card) && !/entered/.test(card) && /data-runact="zones">Edit zones<\/button>/.test(card) && !/in flower now/.test(card),
    "the run's card: the check only on a run Raul entered, in the plan's words (never \"entered\", Metrc's word for clones), with Edit zones");
  ok(/if \(!K \|\| !K\.raul \|\| !K\.due\) return \[\];/.test(item) && /k: 'mcname', rk: 'mcname:' \+ codes\.join\(','\),[\s\S]{0,300}go: `room=\$\{x\.room\.id\}&strains`/.test(item)
    && /rest = K\.off\.filter\(r => r\.kind !== 'name'\)/.test(item) && /if \(rest\.length\) out\.push\(\{ k: 'metrc', rk: `metrc:\$\{x\.V\.C\.flip \|\| ''\}:\$\{CM\.hkey\(rest\.map\(mcRow\)\.join\('\|'\)\)\}`, sk: `metrc:\$\{x\.V\.C\.flip \|\| ''\}:\$\{rest\.map\(r => CM\.key\(r\.name\)\)\.sort\(\)\.join\(','\)\}`, text: `Metrc doesn't match \$\{plan\}/.test(item) && /go: `room=\$\{x\.room\.id\}&metrc`/.test(item),
    'the alert: a strain number with no name opens Strains, and what else does not match is its own item, opening the check');
  ok(/if \(setupMine\(\)\) att\.unshift\(\.\.\.metrcItems\(\{ room: V\.room, V, RN \}, today\)\);/.test(html) && /out\.unshift\(\.\.\.mc\);\n  if \(nr\) out\.unshift\(nr\);/.test(html)
    && /if \(a\.k === 'mcname'\) \{ openPanel\('zones'\); return; \}/.test(html) && /if \(a\.k === 'metrc'\) \{\n    const p = openPanel\('runs', false\)/.test(html)
    && /S\.toCheck = \/\(\?:\^#\|&\)metrc\\b\/\.test\(location\.hash\)/.test(html) && /if \(a === 'zones'\) \{   \/\/ the Metrc check's Edit zones/.test(html),
    "Needs attention and Alerts carry it for those who set up rooms; a press opens the check (or Strains), the link too");
  ok(/const plansMatter = V => !!\(V\.zonesPlan \|\| \(V\.zonesLast && \(V\.P\.total > 0 \|\| !V\.zonesLast\.metrc\)\)\);/.test(html) && (html.match(/plansMatter\(/g) || []).length === 3
    && /\(plansMatter\(x\.V\) \|\| \(!read && planted\)\)/.test(html)
    && /\(setupMine\(\) && plansMatter\(roomView\(r, today\)\)\)/.test(html) && /if \(setupMine\(\)\) for \(const r of S\.rooms\) if \(plansMatter\(roomView\(r, today\)\)\) loadRuns\(r, true\)/.test(html)
    && /return !!\(m && m\.synced_at && Date\.now\(\) - Date\.parse\(m\.synced_at\) < 7 \* 36e5 && !\/ran out before\|refused part of\/i\.test\(m\.note \|\| ''\)\); \};/.test(html)
    && /\{ fresh: metrcFresh\(V\.room\), plan: !!\(V\.P\.total > 0 && planZonesOf\(V\.room, V\.C\)\) \}/.test(html),
    "the plans that hold a run's zones are read again on Alerts, the count and Refresh (for those who set up rooms); an old Metrc read raises nothing; a run with a plan keeps its check once its zones are saved");
  ok(/if \(e\.busy && e\.p\) \{   \/\/ a read under way: wait for it;[\s\S]{0,160}if \(!force\) return true;/.test(html), "a plans read under way is shared, so the room page still redraws when the count started it");
  ok(/const unplaced = placed\.unplaced\.filter\(s => !listed\.has\(CM\.key\(s\.name\)\)\);/.test(html) && /S\.toCheck = null; S\.toStrains = false; S\.toPlan = null;/.test(html)
    && /`\$\{r\.name\}: \$\{num\(r\.planned\)\} planned, \$\{num\(r\.now\)\} in flower`/.test(html) && /went into flower/.test(html),
    "the 'on no zone' warning stays for strains the check doesn't list; Edit zones isn't pulled back by the link's scroll; 'in flower' and 'went into flower' are said apart");
  ok(/\.range\(i, i \+ 999\);/.test(html) && /if \(!r\.data \|\| r\.data\.length < 1000\) break;/.test(html) && /range: \(a, z\) => \{ r = r\.slice\(a, z \+ 1\); return b; \}/.test(html)
    && !/for \(const r of S\.plants\) if \(r\.license === V\.room\.license\) add\(/.test(html),
    "every plant row is read, a page at a time; the strain pick-lists stay as they were");
}// Alerts (2026-12-02): answered questions on their own page, and a harvest waiting on its next run's strains
{ const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  ok(/function public\.cult_harvest_emailed\(\) returns table \(room_id text, harvest_day date, sent_at timestamptz\)[\s\S]{0,200}where n\.sent_at is not null and public\.cult_can_view\(\) and n\.room_id = any\(public\.cult_my_rooms\(\)\);/.test(sql)
    && /revoke all on function public\.cult_harvest_emailed\(\) from public, anon;\ngrant execute on function public\.cult_harvest_emailed\(\) to authenticated;/.test(sql)
    && !/cult_harvest_emailed\(\) returns table \([^)]*sent_to/.test(sql), "the page reads which harvests were emailed (the rooms it sees), never who they went to");
  ok(/const ans = \/\(\?:\^#\|&\)answered\\b\/\.test\(location\.hash\);/.test(html) && /data-alpg="answered" aria-pressed="\$\{ans\}">Answered questions/.test(html)
    && /if \(a !== ans\) location\.hash = a \? 'alerts&answered' : 'alerts';/.test(html) && !/<h4 class="q-h">Answered<\/h4>/.test(html)
    && /if \(!Q\.rows \|\| open\.length\) \{/.test(html) && /S\.qSaved = q\.id;/.test(html),
    'Alerts has two pages, Open and Answered questions (#alerts&answered); an answer saved says where it went');
  ok(/function nextRunItem\(x\) \{\n  const ZL = x\.V\.zonesLast, e = S\.runsBy\[x\.room\.id\];\n  if \(!ZL \|\| ZL\.metrc \|\| !e \|\| !e\.at\) return null;/.test(html)
    && /if \(ps\.done\) return null;/.test(html) && /go: `room=\$\{x\.room\.id\}&nextrun`/.test(html) && /if \(nr\) out\.unshift\(nr\);/.test(html)
    && /<a class="al-go" href="#\$\{esc\(t\.go\)\}">/.test(html) &&/hvMailLoad\(\);\n  tsLoad\(\);\n  clearInterval\(pollTimer\);/.test(html) && /cult_harvest_emailed: \(\) => D\.harvest_emailed \|\| \[\]/.test(html),
    "a harvest waiting on its next run's strains is listed on Alerts whatever the task use, and opens that run's plan");
}
{ ok(/fromM && P\.total \? '<button class="btn primary" type="button" data-zseed="metrc">From Metrc<\/button>' : ''/.test(html)
    && !/Nothing in flower here in Metrc yet\./.test(html) && /if \(k === 'metrc'\) rows = V\.P\.strains\.filter\(x => x\.plants > 0\)/.test(html)
    && /if \(V\.zonesLast && !fromM && setupMine\(\) && \(P\.total \|\| !nxPlanned\(V\.nx\)\)\) w\.push/.test(html) && /if \(unplaced\.length && !\(V\.zonesLast && V\.zonesLast\.metrc\)\) warns\.push/.test(html)
    && !/' and nothing in flower here in Metrc since'/.test(html) && /<button class="btn\$\{pz \? '' : ' primary'\}" type="button" data-toplan>/.test(html),
    'after a past harvest the Strains panel takes the new run from Metrc once Metrc has it in flower (From Metrc fills the zone editor); a room still empty asks for its next run like any other');
  ok(/function cutWords\(r, today, use = true, from = null\)/.test(html) && /: \['', false\];   \/\/ a task reminder: follows use/.test(html)
    && /cutWords\(nx, today, tasksInUse\(V\.room\.site\), tasksFrom\(V\.room\.site\)\)/.test(html) && /cutWords\(r, today, tasksInUse\(room\.site\), tasksFrom\(room\.site\)\)/.test(html)
    && /V\.P\.total \? ' · no flip day yet' : ' · not in Metrc yet'/.test(html),
    'the next run\'s passed clone cut follows use, and an empty room\'s next run says it is not in Metrc yet');
}

// what applies to whom (2026-12-02, Gianni, of the hourly growers: alerts "just for their facility and only if it applies to
// them, like the new run thing is only for admins"): room setup items go only to those who set up rooms
{ ok(/const setupMine = \(\) => !!\(S\.me && S\.me\.edit\) && !vegAlerts\(\);/.test(html)
    && /const appliesTo = \(a, setup\) => \(vegAlerts\(\) \? a\.k === 'missed' && \(a\.veg \|\| CM\.vegTask\(a\.task\)\) : setup \|\| a\.k === 'missed' \|\| a\.k === 'runoff'\);/.test(html)
    && /const setup = setupMine\(\), nr = setup \? nextRunItem\(x\) : null, mc = setup \? metrcItems\(x, today\) : \[\], use = tasksInUse\(x\.room\.site\);/.test(html)
    && /\.filter\(a => \(use \|\| a\.k === 'runoff' \|\| a\.flush\) && !\(nr && a\.k === 'empty'\) && appliesTo\(a, setup\)\)/.test(html)
    && /roomAttn\(V, RN, today, warns\)\.filter\(a => \(use \|\| a\.k !== 'missed' \|\| a\.flush\) && appliesTo\(a, canEdit\)\)/.test(html)
    && /const b = pz \? `Open \$\{nm\}'s plan` : canEdit \? `Plan \$\{nm\}` : '';/.test(html) && /if \(V\.zonesLast && canEdit\) \{   \/\/ in flower with no plan/.test(html),
    'growers see task, Growlink and question alerts; the next run and other room setup items go to those who set up rooms');
}
// veg alerts only (2026-12-02, Gianni, of Nick and Liz: "they should only see veg related alerts")
{ for (const t of ['CUT CLONES', 'CUT ZANGBANGER', 'TRANSPLANT CLONES', 'Check the moms', 'Veg room clean']) { assert.ok(CM.vegTask(t), `veg work: ${t}`); n++; }
  for (const t of ['CAL 58 - ( @8GR PER GALLON )', 'HARVEST', 'TRIM', 'FINAL LEAF PULL', 'LOLIPOP AND DELEAF ( MAKE SURE WE HAVE TEAM )', 'FLIP ( ALL 3 LAYERS OF TRELLIS, DRIP LINES )',
    'SULFUR - ( @8 - 15G PER GALLON )', 'OXYPHOS ( @15ML ) + ZEROTOL ( @15ML )', 'LIGHT LEAF PULL ( OUR TEAM )', '', null]) { assert.ok(!CM.vegTask(t), `not veg work: ${t}`); n++; }
  const A = CM.attention({ state: 'flower' }, [{ key: 'k1', date: '2026-11-22', status: 'late', text: 'CUT CLONES', day: 25 }], '2026-11-24', [], []);
  assert.equal(A[0].task, 'CUT CLONES', 'a missed task carries its words'); n++;
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), fn = readFileSync(new URL('../supabase/functions/cult-account/index.ts', import.meta.url), 'utf8');
  ok(/alter table public\.cult_access add column if not exists veg_alerts boolean not null default false;/.test(sql)
    && /function public\.cult_veg_alerts\(\) returns boolean[\s\S]{0,120}select auth\.uid\(\) is not null and not public\.cult_admin_of\(auth\.uid\(\)\)/.test(sql)
    && /public\.cult_can_yields\(\), case when public\.cult_veg_alerts\(\) then 'veg' end,\s+case when public\.cult_eval_viewer\(\) then 'eval_viewer' end, 'view:' \|\| public\.cult_preview_site\(\)\);/.test(sql) && /'veg_alerts', public\.cult_veg_alerts\(\)/.test(sql)
    && /'yields', a\.can_yields, 'veg_alerts', a\.veg_alerts, 'eval_viewer', a\.eval_viewer, 'guest', a\.guest\)/.test(sql)
    && /drop function if exists public\.cult_people_access\(text, boolean, text\[\], boolean, boolean, boolean, boolean\);/.test(sql)
    && /p_yields boolean default false, p_veg_alerts boolean default null\) returns jsonb/.test(sql) && /veg_alerts = coalesce\(p_veg_alerts, ca\.veg_alerts\)/.test(sql)
    && /alter table public\.cult_questions add column if not exists veg boolean not null default false;/.test(sql) && /p_veg_alerts: acc\.veg_alerts === true/.test(fn),
    'veg alerts only: set per person (never for an admin), on Add a person and Change access; it reloads their page; questions can be marked veg');
  ok(/const vegAlerts = \(\) => !!\(S\.me && S\.me\.veg_alerts\);/.test(html) && /const glAttMine = \(V, cycle\) => \(vegAlerts\(\) \? \[\] : glAtt\(V, cycle\)\);/.test(html)
    && (html.match(/concat\(glAttMine\(/g) || []).length === 3 && !/concat\(glAtt\(/.test(html) && /if \(row && !vegAlerts\(\)\) \{\s+const GV = CM\.glView\(row/.test(html)
    && /let n = \(qMine\(S\.qs\.rows\) \|\| \[\]\)\.filter\(q => !q\.answer\)\.length;/.test(html) && /const QR = qMine\(Q\.rows\) \|\| \[\];/.test(html)
    && /select\('id,room_id,site,kind,veg,question,why,answer,answered_by,answered_at,created_at'\)/.test(html)
    && /data-ppal="1" aria-pressed="\$\{!!a\.veg_alerts\}">Veg only<\/button>/.test(html) && /p_yields: a\.yields, p_veg_alerts: a\.veg_alerts \}/.test(html),
    "veg alerts only: Alerts, its count and each room's Needs attention show only veg work and veg questions, never Growlink or setup");
}

// Arrange zones: each table holds a zone (default zone n = table n; 0 = none); a zone repeated on a second table is not
// drawn twice
assert.equal(CM.tableZone({ n: 3 }, 0), 3); assert.equal(CM.tableZone({ n: 3, zone: 1 }, 0), 1); assert.equal(CM.tableZone({ zone: 0 }, 4), 0); n += 3;
assert.equal(CM.letter(0), 'A'); assert.equal(CM.letter(3), 'D'); n += 2;
const two = { w: 20, h: 12, outline: [[0, 0], [20, 0], [20, 12], [0, 12]], tables: [{ n: 1, x: 1, y: 1, w: 18, h: 4, zone: 2 }, { n: 2, x: 1, y: 7, w: 18, h: 4, zone: 1 }] };
const plA = CM.place([{ zone: 1, strain: 'Tide', lights: 2 }, { zone: 2, strain: 'Nebula', lights: 2 }], { strains: [{ name: 'Tide', plants: 10 }, { name: 'Nebula', plants: 4 }] });
let MA = CM.mapModel(two, plA, CM.colors(plA), {});
assert.deepEqual(MA.tables.map(t => [t.letter, t.z, t.dots.length]), [['A', 2, 4], ['B', 1, 10]], "zone 1's plants are on table B once it holds zone 1"); n++;
assert.deepEqual([...CM.tableNs(two)].sort(), [1, 2]); n++;
MA = CM.mapModel({ ...two, tables: [{ ...two.tables[0], zone: 1 }, { ...two.tables[1], zone: 1 }] }, plA, CM.colors(plA), {});
assert.deepEqual(MA.tables.map(t => t.z), [1, 0], 'a zone is drawn on one table only'); n++;
assert.deepEqual([...CM.tableNs({ tables: [{ n: 1, zone: 0 }, { n: 2 }] })], [2], 'a table with no zone adds none'); n++;
ok(/id="arrange"/.test(html) && /list="zone-list"/.test(html) && /p_set: \{ layout: L \}/.test(html), 'Arrange zones saves the table-to-zone map through cult_room_set');

// step 1 of parity with Cultivation Command: lights per table, coming up, needs attention, the door sheet
const capL = { tables: [{ n: 1, x: 0, y: 0, w: 4, h: 30, light_spots: [[1, 1], [1, 5], [1, 9]] }, { n: 2, x: 6, y: 0, w: 4, h: 30, lights: 8, zone: 1 }, { n: 3, x: 12, y: 0, w: 4, h: 30 }] };
const capZ = CM.place([{ zone: 1, strain: 'A', lights: 9 }, { zone: 2, strain: 'B', lights: 2 }], { strains: [] });
const cap = CM.capacity(capL, capZ);
assert.deepEqual(cap.map(c => [c.letter, c.zone, c.has, c.used, c.over]), [['A', 1, 3, 9, true], ['B', 0, 8, 0, false], ['C', 3, null, 0, false]],
  'traced fixtures, else typed lights; zone 1 sits on its first table (A), as the map draws it; over when given more than it has'); n++;
{ // a room's lights beside its name (Gianni, 2026-12-11: "Can we show the number of lights to the right of each room button?")
  const tabsRL = [{ start: '2026-10-02', lights: 48 }, { start: '2026-11-08', lights: 54 }, { start: '2026-12-01', lights: 45, repeatOf: 'Room 1 (2)' }];
  const tr = { tables: [{ n: 1, light_spots: [[1, 1], [1, 2]] }, { n: 2, light_spots: [[2, 1]] }] }, ty = { tables: [{ n: 1, light_spots: [[1, 1]] }, { n: 2, lights: 8 }] };
  // the last trim sheet first (Gianni, same day, of 23rd Room 2's 60 on the diagram and 54 on the sheets: "Use the trim sheets")
  assert.deepEqual(CM.roomLights(tr, tabsRL, 40), { n: 54, src: 'sheet', day: '2026-11-08', plan: { n: 3, src: 'diagram' } }, 'the last trim sheet that is not a copy, before the diagram'); n++;
  assert.equal(CM.roomLights(ty, null, 40), null, 'nothing while its trim sheets are still being read, even with every table counted'); n++;
  assert.deepEqual(CM.roomLights(ty, [], 40), { n: 9, src: 'typed', day: null, plan: { n: 9, src: 'typed' } }, 'no trim sheet: the tables, traced or typed'); n++;
  assert.deepEqual(CM.roomLights(capL, tabsRL, 40), { n: 54, src: 'sheet', day: '2026-11-08', plan: null }, 'a table with none: the last trim sheet'); n++;
  assert.equal(CM.roomLights(capL, null, 40), null, 'nothing while its trim sheets are still being read'); n++;
  assert.deepEqual(CM.roomLights(capL, [], 6), { n: 6, src: 'zones', day: null, plan: null }, 'no trim sheet and a table with none: what the zones give this run'); n++;
  assert.equal(CM.roomLights({ tables: [] }, [], 0), null, 'nothing known: nothing shown'); n++;
  assert.deepEqual(CM.roomLights({ tables: [{ n: 1, lights: 4 }, { n: 2, floor: true }] }, [], 0), { n: 4, src: 'typed', day: null, plan: { n: 4, src: 'typed' } }, 'a floor spot needs no lights'); n++;
  ok(/<td class="rm">\$\{btn\}\$\{roomLtHTML\(room, V, today\)\}\$\{ovxRoomPill\(V, RN\)\}<\/td>/.test(html), 'the Overview shows the lights beside each room');
  ok(/<div class="ot-c ot-rm\$\{f\}"><div class="rl">\$\{btn\}\$\{roomLtHTML\(room, V, today\)\}<\/div>/.test(html), 'and so does the timeline');
  ok(/if \(S\.rooms\.some\(r => r\.id === x\.room\.id\) && !\(S\.hist\[x\.room\.id\] && S\.hist\[x\.room\.id\]\.data\)\) loadHistory\(x\.room\.id\);\n/.test(html), 'the Overview reads every room it can open, for its last trim sheet');
  ok(/\(e && e\.err\) \|\| !can \? \[\] : null/.test(html), 'a room it cannot open, or whose read failed, goes by its tables and zones');
  ok(/has \$\{num\(L\.plan\.n\)\}/.test(html) && html.includes('title="${esc(title)}"') &&
    html.includes('title="Edit lights · ${esc(title)}"'), 'the hover shows the count source and any difference for viewers and editors');
  assert.equal(CM.roomLights(tr, tabsRL, 40, [0, 2]).n, 2, 'room setting wins over a previous trim and assigned lights'); n++;
  assert.equal(CM.roomLights(tr, null, 40, [0, 0]).n, 0, 'an empty room can explicitly have zero fixtures'); n++;
  assert.equal(CM.roomLights(tr, tabsRL, 40, null).n, 54, 'reset returns to the automatic count'); n++;
}
{ // Physical lights follow the tables. Past runs, zone allocations and the original diagram stay intact.
  const layout = { w: 14, h: 34, tables: [{ ...capL.tables[0], light_kinds: ['D','V','V'] }, { ...capL.tables[1], zone: 2 }] };
  const saved = JSON.stringify({layout,capZ});
  const room = { layout, fixture_counts:[3, 0] };
  const rendered = CM.fixtureLayout(room);
  assert.deepEqual(CM.capacity(rendered,capZ).map(t => [t.has,t.used,t.over]), [[3,9,true],[0,2,true]]); n++;
  for (const rotate of [true,false]) {
    const model = L => CM.mapModel(L,capZ,CM.colors(capZ),{rotate});
    assert.deepEqual(model(rendered).tables[0].lights, model(layout).tables[0].lights, 'keep original positions and types on unchanged tables'); n++;
    assert.deepEqual(model(rendered).tables.map(t=>t.lights.length), [3,0], 'zero suppresses any allocated lights on that table'); n++;
    const edited = CM.fixtureLayout({...room,fixture_counts:[7,4]});
    assert.deepEqual(model(edited).tables.map(t=>t.lights.length), [7,4], 'redraw edited tables even with traced fixtures or a different assignment'); n++;
  }
  assert.equal(JSON.stringify({layout,capZ}),saved); n++;
  assert.equal(CM.fixtureLayout({layout}),layout); n++;
  assert.deepEqual(CM.fixtureRows(room).map(z=>[z.zone,z.lights]), [[1,3]], 'blank plan uses the new count and skips unlit tables'); n++;
  const swapped = { tables: layout.tables.map((t,i)=>({...t,zone:2-i})) };
  assert.deepEqual(CM.fixtureRows({...room,layout:swapped,fixture_counts:[5,105]}).map(z=>[z.zone,z.lights]), [[1,100],[1,5],[2,5]], 'a zone swap keeps physical counts and slot limits'); n++;
  assert.deepEqual(CM.fixtureSplit(22, layout.tables), [6,16], 'split by the original fixture counts'); n++;
  assert.deepEqual(CM.fixtureSplit(20, layout.tables, [3,1]), [15,5], 'respect a custom split'); n++;
  assert.deepEqual(CM.fixtureSplit(11, [{w:4,h:1},{w:6,h:1}]), [4,7], 'use area and keep every fixture when there are no counts'); n++;
  assert.deepEqual(CM.fixtureSplit(0, layout.tables), [0,0]); n++;
  assert.deepEqual(CM.fixtureSplit(9, []), [9], 'a room with no map can have a total'); n++;
  ok([-1,2.5,401,NaN].every(x=>CM.fixtureSplit(x, layout.tables)===null), 'reject invalid counts');
  for (let total=0;total<=400;total++) {
    const split = CM.fixtureSplit(total, layout.tables, [199,1]);
    assert.ok(split.every(x=>Number.isInteger(x) && x>=0 && x<=200) && CM.fixtureTotal(split)===total);
  }
  n++;
  const history = [{full:true,lights:8,lbPerLight:2}];
  assert.equal(CM.estimate(history, 11, [3,2]).lb,10); n++;
  assert.equal(CM.estimate(history, 11, [0,0]),null); n++;
  assert.equal(CM.estimate(history, 11).lb,16, 'past rates and counts are unaffected'); n++;
  const sql = readFileSync(new URL('../supabase/cult-room-lights.sql', import.meta.url), 'utf8');
  ok(html.includes("sb.rpc('cult_fixture_set'") && html.includes('p_version:version') && html.includes('id="room-fixtures"') &&
    html.includes('S.me?.edit && room.active !== false') && html.includes('data-back=') && html.includes('Use automatic'), 'setup editors can save and restore from the map');
  ok(sql.includes('public.cult_can_edit() is not true') && sql.includes('active and id=any(public.cult_my_rooms()) for update') &&
    sql.includes('r.updated_at is distinct from p_version') && sql.includes('insert into public.cult_fixture_edits') &&
    sql.includes('enable row level security') && sql.includes('grant select on public.cult_fixture_edits to authenticated'), 'scoped saves check versions and log each change');
}
const Cn = CM.cycle(room, P, today), Tn = CM.tasks(room, Cn, [], today);
assert.deepEqual(CM.comingUp(Cn, Tn, today, 30).map(x => [x.date, x.text]), [['2026-11-24', 'FINAL LEAF PULL'], ['2026-12-08', 'HARVEST'], ['2026-12-18', 'TRIM']].filter(x => x[0] <= CM.addDays(today, 30))); n++;
assert.deepEqual(CM.comingUp(Cn, Tn, today, 0).map(x => x.text), ['FINAL LEAF PULL'], 'Today: only today'); n++;
const att = CM.attention(Cn, CM.tasks(room, Cn, [], '2026-11-27'), '2026-11-27', cap, ['a warning']);
assert.deepEqual(att.map(a => a.k), ['missed', 'over', 'warn'], 'a task not ticked in the last 7 days, an over-full table, the warnings'); n++;
{ // In progress (2026-12-02, Gianni: "Can we add some more options to the task like in progress?"): who started it and when,
  // in view with what is due, never "not marked complete"
  const fk = Tn.find(x => x.text === 'FINAL LEAF PULL');
  const dP = [{ room_id: room.id, cycle: Cn.flip, task_key: fk.key, status: 'progress', done_by: 'someone', done_at: '2026-11-25T17:00:00Z' }];
  const TP = CM.tasks(room, Cn, dP, '2026-11-27'), tp = TP.find(x => x.key === fk.key);
  assert.deepEqual([tp.status, tp.doneBy, tp.doneAt], ['progress', 'someone', '2026-11-25T17:00:00Z'], 'In progress keeps who started it and when'); n++;
  assert.ok(!CM.attention(Cn, TP, '2026-11-27', cap, []).some(a => a.k === 'missed' && a.key === fk.key), 'In progress is never "not marked complete"'); n++;
  assert.ok(CM.taskGroups(Cn, TP, '2026-11-27', 7).now.some(x => x.key === fk.key), 'and stays in view with what is due'); n++;
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  ok((sql.match(/not in \('open', 'done', 'skipped', 'progress'\) then raise exception 'status must be open, done, skipped or progress'/g) || []).length === 2
    && /cult_task_done_status_check check \(status in \('open', 'done', 'skipped', 'progress'\)\)/.test(sql) && /cult_room_tasks_status_check check \(status in \('open', 'done', 'skipped', 'progress'\)\)/.test(sql),
    'the database takes In progress for calendar tasks and one-offs');
  ok(/id="tm-prog">\$\{t\.status === 'progress' \? 'Not in progress' : 'In progress'\}<\/button>/.test(html) && /send\(\{ status: t\.status === 'progress' \? 'open' : 'progress'/.test(html)
    && (html.match(/\$\{by\}\$\{roReplLine\(t\)\}\$\{taskProgLine\(t, (?:room|null), canWork\)\}/g) || []).length === 2 && /function taskProgLine\(t, room, canWork\) \{\n  if \(t\.status !== 'progress'\) return '';\n  return `<small class="tprog">In progress/.test(html) && /const st = t\.status === 'done' \? 'done' : t\.status === 'late' \? 'late' : '';/.test(html),
    "a task's menu sets In progress; the room page's and the Overview's rows say who and when, and it isn't late");
}
const harvestedC = CM.cycle(roomM, Pc, '2026-12-14');
assert.ok(CM.attention(harvestedC, [], '2026-12-14', [], []).some(a => a.k === 'empty' && /3 days ago/.test(a.text)), 'days since the harvest with no next flip'); n++;
ok(/function buildPrint\(/.test(html) && /Runoff log · week/.test(html) && /&#9744;/.test(html) && /@page\{size:letter portrait/.test(html), 'the door sheet and the weekly runoff log pages print');
ok(/data-range="\$\{d\}"/.test(html) && /cult\.range2/.test(html) && /\[-1, 'Whole cycle'\]/.test(html), 'Tasks has Whole cycle (the default, like the sheet) / Today / 7 days / 30 days, remembered on the device');
ok(/\[#&\]zone=/.test(html), 'a zone in the address opens its card');

// step 2: tasks done, skipped or moved, with notes; one-off tasks; the runoff log
const done3 = [{ room_id: 'S3', cycle: '2026-10-14', task_key: CM.taskKey({ day: 3, text: 'CAL 58' }), status: 'skipped', note: 'rain' },
  { room_id: 'S3', cycle: '2026-10-14', task_key: CM.taskKey({ day: 42, text: 'FINAL LEAF PULL' }), status: 'open', moved_to: '2026-11-26' }];
const one = [{ id: 7, room_id: 'S3', due: '2026-11-25', kind: 'IPM', text: 'Mites on zone 4', status: 'open', created_by: 'a@wizardtrees.com' },
  { id: 8, room_id: 'S3', due: '2026-01-01', kind: 'NOTE', text: 'Old and done', status: 'done' }, { id: 9, room_id: 'S1', due: '2026-11-25', text: 'Another room' }];
const T3 = CM.tasks(room, CM.cycle(room, P, today), done3, today, one);
const cal3 = T3.find(t => t.day === 3), leaf = T3.find(t => t.text === 'FINAL LEAF PULL'), mites = T3.find(t => t.src === 'one');
assert.equal(cal3.status, 'skipped'); assert.equal(cal3.note, 'rain'); n += 2;
assert.deepEqual([leaf.date, leaf.planned, leaf.moved, leaf.status], ['2026-11-26', '2026-11-24', true, 'next'], 'a moved task sits on its new day, still open'); n++;
assert.deepEqual([mites.date, mites.kind, mites.day, mites.status], ['2026-11-25', 'IPM', 43, 'next'], "a one-off task joins the room's list on its due day"); n++;
assert.equal(T3.filter(t => t.src === 'one').length, 1, "an old closed one-off and another room's are left out"); n++;
assert.deepEqual(T3.map(t => t.date), [...T3.map(t => t.date)].sort(), 'tasks run by date'); n++;
assert.ok(!CM.comingUp(CM.cycle(room, P, today), T3, '2026-10-15', 7).some(t => t.text === 'CAL 58'), 'a skipped task is not coming up'); n++;
assert.ok(!CM.attention(CM.cycle(room, P, today), T3, '2026-10-17', [], []).some(a => /CAL 58/.test(a.text)), 'nor missed'); n++;
assert.equal(CM.runoffPct({ cup_ml: 500, tray_ml: 100 }), 20); assert.equal(CM.runoffPct({ cup_ml: 0, tray_ml: 5 }), null); n += 2;
// the daily runoff task (2026-12-02, the growers' RUN OFF & FEED LOG sheet: "a runoff task ... daily, for each room each day"):
// each day in flower, every zone's feed and runoff; done when every zone has a row; a day not done stays 3 days (late)
{ const Cf = { state: 'flower', flip: '2026-11-20' }, Pf = { total: 300 }, R = (day, zone, by, at) => ({ day, zone, created_by: by || 'a@x', created_at: at || day + 'T17:00:00Z' });
  const rows = [R('2026-12-07', 1), R('2026-12-07', 2, 'b@x', '2026-12-07T18:30:00Z'), R('2026-12-06', 1), R('2026-12-06', 2), R('2026-12-06', 3), R('2026-12-06', 4), R('2026-12-04', 1), R('2026-12-07', 9)];
  const D = CM.runoffDays(Cf, Pf, rows, [4, 1, 2, 3], '2026-12-07', 3);
  assert.deepEqual(D.map(r => [r.date, r.status, r.got.join(), r.left.join()]), [['2026-12-04', 'late', '1', '2,3,4'], ['2026-12-05', 'late', '', '1,2,3,4'], ['2026-12-06', 'done', '1,2,3,4', ''], ['2026-12-07', 'today', '1,2', '3,4']],
    'a day per day in flower: done when every zone has a row, today, or late for 3 days; a zone not asked for is not counted'); n++;
  assert.ok(D[3].day === 18 && D[3].by === 'b@x', 'day of flower and who logged last'); n++;
  const Ds = CM.runoffDays(Cf, Pf, rows, [1, 2, 3, 4], '2026-12-07', 3, { '2026-12-05': { by: 'c@x', at: '2026-12-06T01:00:00Z' } });
  assert.ok(Ds[1].status === 'skipped' && Ds[1].by === 'c@x' && Ds[0].status === 'late', 'a day someone said had no runoff is skipped, never late'); n++;
  assert.equal(CM.RUNOFF_FROM, '2026-12-03'); n++;
  assert.deepEqual(CM.runoffDays(Cf, Pf, rows, [1, 2], '2026-12-04', 3).map(r => r.date), ['2026-12-03', '2026-12-04'], 'nothing before 12/3 (12/2 was logged on paper)'); n++;
  assert.deepEqual(CM.runoffDays(Cf, Pf, rows, [1, 2], '2026-12-02', 3).map(r => [r.date, r.status]), [['2026-12-02', 'today']], 'before 12/3 only today shows'); n++;
  assert.deepEqual(CM.runoffDays({ state: 'flower', flip: '2026-12-06' }, Pf, rows, [1, 2, 3, 4], '2026-12-07').map(r => r.date), ['2026-12-06', '2026-12-07'], 'nothing before the flip'); n++;
  assert.equal(CM.runoffDays({ state: 'harvested', flip: '2026-10-01' }, { total: 0 }, rows, [1], '2026-12-07').length, 0, 'a room not in flower has no runoff task'); n++;
  assert.equal(CM.runoffDays(Cf, { total: 0 }, rows, [1], '2026-12-07').length, 0, 'nothing in flower in Metrc: no runoff task'); n++;
  assert.deepEqual(CM.runoffDays(Cf, Pf, [{ day: '2026-12-07', zone: null }], [], '2026-12-07', 0).map(r => r.status), ['done'], 'a room with no zones: any row that day'); n++;
}
{ const roForm = (html.match(/function roFormHTML\(V, canEdit\) \{[\s\S]*?\n\}/) || [''])[0], wire = (html.match(/function wireRunoff\(V\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/const RO_F = \[\['cup_ml', 'Feed amount \(ml\)'[\s\S]{0,80}\['feed_ec', 'Feed EC'[\s\S]{0,40}\['feed_ph', 'Feed pH'[\s\S]{0,40}\['tray_ml', 'Runoff amount \(ml\)'[\s\S]{0,60}\['runoff_ec', 'Runoff EC'[\s\S]{0,40}\['runoff_ph', 'Runoff pH'/.test(html)
    && /<th>Zone<\/th>\$\{RO_F\.map\(f => `<th>\$\{f\[1\]\}<\/th>`\)\.join\(''\)\}<th>Runoff %<\/th><th>Initials<\/th>/.test(html) && /const roNum = v => /.test(html)
    && /data-rz="\$\{z\}"/.test(roForm) && /data-rp>/.test(roForm) && /id="ro-day" value="\$\{day\}" max="\$\{today\}"/.test(roForm),
    "the runoff form: a line per zone in the sheet's order (feed amount, EC, pH; runoff amount, EC, pH), the % as it is typed, a day today or before");
  ok(/await sb\.rpc\('cult_runoff_add', \{ p_room: V\.room\.id, p_row: row \}\)/.test(wire) && /else delete F\.draft\[row\.zone \|\| 0\];/.test(wire) && /d\[i\.dataset\.rf\] = i\.value;/.test(wire),
    'Save logs each zone typed (what failed stays typed); what is typed survives a redraw');
  ok(/const RO = roDays\(V, today\)\.filter\(r => \(r\.status !== 'done' && r\.status !== 'skipped'\) \|\| \(open \? !!\(carry && carry\.has\('r:' \+ r\.date\)\) : r\.date === today\)\);/.test(html) && /runoffRow\(r, canWork\)/.test(html) && /data-roday="\$\{r\.date\}"/.test(html)
    && /data-roskip="\$\{r\.date\}"/.test(html) && /p_task: 'RUNOFF\|' \+ day, p_set: \{ status: skip \? 'skipped' : 'open' \}/.test(html)
    && /\.concat\(HV\.R \? CM\.trimWait\(HV\.R\.crops, today\) : \[\], roMissed\(V, today\)\);/.test(html) && /if \(a\.k === 'runoff'\) \{ roOpen\(room, a\.key\.slice\(7\)\); return; \}/.test(html)
    && /return CM\.runoffDays\(V\.C, V\.P, V\.runoff, roNeed\(V\), today, 3, roSkips\(V\)\)\.filter\(r => r\.date === today \|\| use\);/.test(html)
    && /if \(!\(S\.me && \(S\.me\.work \|\| S\.me\.edit\)\)\) \{ openPanel\('runoff'\); return; \}/.test(html),
    "the room's Tasks list the day's runoff (and, where runoff is logged in the app, days not done) with Skip; Needs attention says which days weren't logged and opens that day; read-only people get the log");
  ok(/for \(const r of roDays\(x\.V, today\)\) list\.push\(\{ t: \{ date: r\.date, ro: r \}, x \}\);/.test(html)
    && /for \(const r of roHist\(x\.V, today\)\) list\.push\(\{ t: \{ date: r\.date, ro: r \}, x \}\);/.test(html)
    && /function ovRunoffRow\(r, room, canWork, today, band\)/.test(html) && /S\.roGoDay = b\.dataset\.roday \|\| null; location\.hash = `room=\$\{b\.dataset\.rogo\}&runoff`;/.test(html)
    && /if \(S\.toRunoff && S\.room && S\.me && \(S\.me\.work \|\| S\.me\.edit\)\) S\.runoffForm = \{ day: CM\.isDay\(S\.roGoDay\) && S\.roGoDay <= CM\.todayLA\(\) \? S\.roGoDay : CM\.todayLA\(\), draft: \{\} \};/.test(html)
    && /if \(S\.toRunoff\) history\.replaceState\(null, '', location\.pathname \+ location\.search \+ location\.hash\.replace\(\/&runoff\(=\[\\d-\]\+\)\?\(\?=&\|\$\)\/, ''\)\);/.test(html)
    && /go: `room=\$\{V\.room\.id\}&runoff=\$\{late\[0\]\.date\}`/.test(html) && /if \(rq && rq\[1\]\) S\.roGoDay = rq\[1\];/.test(html),
    "the Overview lists the runoff still to log (today's in every room in flower), and its button opens the room's form for that day; the link leaves the address");
}
assert.deepEqual(CM.latestRunoff([{ zone: 2, day: '2026-11-24' }, { zone: 1, day: '2026-11-24' }, { zone: 2, day: '2026-11-20' }]).map(r => [r.zone, r.day]), [[1, '2026-11-24'], [2, '2026-11-24']]); n++;
for (const f of ['cult_task_set', 'cult_room_task_add', 'cult_room_task_set', 'cult_runoff_add', 'cult_runoff_delete', 'cult_runoff_set'])
  ok(html.includes(`sb.rpc('${f}'`), `the page uses ${f}`);
ok(/canWork = !!\(S\.me && \(S\.me\.work \|\| S\.me\.edit\)\)/.test(html), 'the crew (work) can tick, the editors too');
ok(/list="kind-list"/.test(html) && /list="ro-zl"/.test(html), "the pick-lists are typable (the runoff form's zone box, in an edit, too)");
// no roles yet (Gianni 2026-11-24: "My app doesn't really need login stuff yet"): one sign-in, then everyone can do everything
ok(!/access-btn|accessPop|cult_crew_/.test(html), 'no Access list or crew on the page');
{
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  const body = f => (sql.match(new RegExp(`function public\\.${f}\\(\\)[\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$`)) || [])[1] || '';
  ok(/^\s*select public\.cult_can_view\(\) and public\.cult_may\('setup'\);\s*$/.test(body('cult_can_edit')) && /^\s*select public\.cult_can_view\(\) and public\.cult_may\('work'\);\s*$/.test(body('cult_can_work')),
    'room setup and checking off follow each person\'s permissions (2026-12-02; before, whoever could open the page)');
  ok(/drop function if exists public\.cult_crew_list\(\)/.test(sql) && !/create or replace function public\.cult_crew_list/.test(sql), 'the list of Wizard Trees accounts is no longer handed out');
}

// ---- step 3: harvests and trims, crop by crop (made-up rooms and weights; grams in, pounds out)
{
  const codes = { 'L1|2504': { name: 'Zangbanger', source: 'sheet' }, 'L1|2912': { name: 'Voodoo', source: 'sheet' }, 'L1|2559': { name: 'King Tide 23', source: 'sheet' } };
  const hv = (name, day, code, plants, wet, packaged, extra) => ({ name, day, code, strain: null, plants, wet_g: wet, packaged_g: packaged || 0, finished: null, dry_room: 'Dry Room', ...(extra || {}) });
  const tl = (tab, start, end, lights, strain, code, b, l, t, line, room) => ({ file: 'GROW 2026.xlsx', tab, block: 0, line: line || 0, room: room || '1', start, end, lights, strain, code, bigs_g: b, littles_g: l, trim_g: t });
  const H = {
    trims_from: '2026-01-16',
    harvests: [
      hv('F1-ZB-12012025', '2025-12-01', 'ZB', 25, 25000, 4000),
      hv('F1-Zoza-04062026', '2026-04-06', 'Zoza', 10, 5000, 4000),
      hv('F1-2504-04202026', '2026-04-20', '2504', 20, 20000, 3000), hv('F1-2912-04202026', '2026-04-20', '2912', 15, 15000, 2000),
      hv('F1-Cream-04202026', '2026-04-20', 'Cream', 5, 4000, 500), hv('F1-Void-04202026', '2026-04-20', 'Void', 9, 0, 0),
      hv('F1-2504-06222026', '2026-06-22', '2504', 30, 30000, 0), hv('F1-SmoZang-06222026', '2026-06-22', 'SmoZang', 8, 8000, 0),
      hv('F1-2559-11102026', '2026-11-10', '2559', 12, 12000, 0),
    ],
    trims: [
      tl('Jan 20', '2026-01-20', '2026-01-20', 0, 'Wizzy', null, 2000, 300, 500),
      tl('April 16', '2026-04-16', '2026-04-16', 20, 'Zoza', null, 3000, 500, 1500),
      tl('April 30', '2026-04-30', '2026-05-01', 20, 'Zoza', null, 0, 0, 1500, 0), tl('April 30', '2026-04-30', '2026-05-01', 20, 'Zangbanger', '2504', 9000, 1000, 3000, 1),
      tl('April 30', '2026-04-30', '2026-05-01', 20, 'M8', '2912', 6000, 1500, 2500, 2), tl('April 30', '2026-04-30', '2026-05-01', 20, 'Phenos', null, 1000, 200, 300, 3),
      tl('April 30', '2026-04-30', '2026-05-01', 20, 'Floorbuds', null, 0, 100, 0, 4),
      tl('June 30 (early)', '2026-06-30', '2026-06-30', 20, 'Smoothie x Zang #5', null, 1500, 400, 600),
      tl('July 2', '2026-07-02', '2026-07-03', 20, 'Zangbanger', '2504', 12000, 2000, 4000, 0), tl('July 2', '2026-07-02', '2026-07-03', 20, 'Smoothie x Zang #6', null, 2000, 500, 700, 1),
      tl('July 2', '2026-07-02', '2026-07-03', 20, 'Smoothie x Zang #5', null, 1500, 400, 600, 2),
    ],
  };
  const O = { license: 'L1', codes, today: '2026-11-20', room: '1', site: 'F' };
  const R = CM.history(H, O);
  const by = (R0, d) => R0.crops.find(c => c.days.includes(d));
  const A = by(R, '2026-04-20'), B = by(R, '2026-06-22'), Cc = by(R, '2026-11-10'), D = by(R, '2025-12-01'), Lz = R.crops.find(c => c.noHarvest);
  assert.deepEqual(R.crops.map(c => c.days.join('+') || 'none'), ['2025-12-01', 'none', '2026-04-06+2026-04-20', '2026-06-22', '2026-11-10'], 'crops are the harvest days cut at 3 weeks, a trim with no harvest is its own, oldest first'); n++;
  assert.ok(!R.harvests.some(h => h.name === 'F1-Void-04202026'), 'a harvest with no wet weight is left out'); n++;
  assert.deepEqual(A.tabs.map(T => T.tab), ['April 16', 'April 30'], 'each tab goes to the latest harvest day 3 to 30 days before it'); n++;
  assert.deepEqual([A.tabs[0].partial, A.state, A.mainTab.tab], [true, 'trimmed', 'April 30'], 'a crop is trimmed by the full tab after its last harvest, not by a small early one'); n++;
  assert.equal(A.tabs[1].lines.find(x => x.strain === 'Zoza').counted, false, "a no-bigs line repeating an earlier tab's trim counts once"); n++;
  assert.deepEqual([A.bigs, A.littles, A.trim, A.flower, A.plants, A.lights], [19000, 3300, 7300, 22300, 50, 20], "the crop's grams, plants and lights"); n++;
  assert.equal(+A.lbPerLight.toFixed(4), +(22300 / CM.LB / 20).toFixed(4), 'lb per light = (bigs + littles) in pounds / lights'); n++;
  assert.equal(+A.bigsPct.toFixed(2), +(19000 / 22300 * 100).toFixed(2), 'bigs % of the flower'); n++;
  assert.equal(+A.gPerPlant.toFixed(2), +(22300 / 50).toFixed(2), 'g per plant over all its Metrc plants'); n++;
  assert.deepEqual(A.wetSuspect, ['F1-Zoza-04062026'], 'a harvest that packaged more than half its wet weight is flagged'); n++;
  const st = Object.fromEntries(A.strains.map(x => [x.name, x]));
  assert.deepEqual([st.Zoza.plants, st.Zangbanger.plants, st.Voodoo.plants], [10, 20, 15], 'sheet lines meet their Metrc harvests by strain number, else by name; M8 2912 is Voodoo'); n++;
  assert.ok(st.Phenos.room && st.Floorbuds.room && st.Phenos.plants == null && A.strains[A.strains.length - 1].room, "Phenos and Floorbuds are the room's, last"); n++;
  assert.deepEqual([A.metrcOnly.map(x => x.label), A.sheetOnly], [['Cream'], []], 'a Metrc harvest no line names is listed'); n++;
  const copy = R.tabs.find(T => T.tab === 'June 30 (early)');
  assert.ok(copy.repeatOf === 'July 2' && !B.tabs.includes(copy) && B.flower === 12000 + 2000 + 2000 + 500 + 1500 + 400, 'a tab shown again, the same, on a later tab within 3 weeks is a copy and counts once'); n++;
  const s5 = B.strains.find(x => x.name === 'Smoothie x Zang #5'), s6 = B.strains.find(x => x.name === 'Smoothie x Zang #6');
  assert.ok(s5.shared && s6.shared && s5.plants == null && B.metrcOnly.length === 0, 'two lines sharing one Metrc harvest get no plants, and the harvest is not missing'); n++;
  assert.equal(+B.vsLast.lbPerLight.toFixed(2), +((B.lbPerLight - A.lbPerLight) / A.lbPerLight * 100).toFixed(2), 'against the crop before'); n++;
  assert.deepEqual([Cc.state, Cc.dryDay, D.state, Lz.state, Lz.full], ['drying', 11, 'before', 'trimmed', false], 'drying (day 11), trimmed before the trim sheets, a trim with no harvest'); n++;
  const w = CM.trimWait(CM.history(H, { ...O, today: '2026-12-05' }).crops, '2026-12-05');
  assert.ok(w.length === 1 && /25 days ago/.test(w[0].text) && /not on the trim sheets yet/.test(w[0].text) && CM.trimWait(R.crops, '2026-11-20').length === 0, 'harvested 15 to 45 days ago with no trim: needs attention (drying is not)'); n++;
  assert.equal(CM.trimWait(CM.history(H, { ...O, today: '2027-02-01' }).crops, '2027-02-01').length, 0, 'not after 45 days'); n++;
  // the estimate: the room's rate x the lights it was counted on; the zones' lights only beside it
  const e1 = CM.estimate(R.crops, 30);
  assert.deepEqual([+e1.rate.toFixed(4), e1.lights, e1.zoneLights, +e1.lb.toFixed(2)], [+((A.lbPerLight + B.lbPerLight) / 2).toFixed(4), 20, 30, +(e1.rate * 20).toFixed(2)], "the estimate: the last 3 trimmed crops' rate x their trim sheet's lights"); n++;
  assert.equal(CM.estimate([{ full: true, lbPerLight: 0.5, lights: 20 }, { full: true, lbPerLight: 3, lights: 20 }], 10).rate, 3, 'a crop under 1.2 lb per light is left out'); n++;
  assert.ok(CM.estimate([], 30) === null && CM.history({}, {}).crops.length === 0, 'no history, no crops, no estimate'); n++;
  // a small early tab: the crop is drying, partly on the sheets, with no numbers until its last harvest's trim lands
  const Hp = { ...H, trims: H.trims.filter(t => t.tab === 'April 16') };
  const Ap = by(CM.history(Hp, { ...O, today: '2026-04-27' }), '2026-04-20');
  assert.deepEqual([Ap.state, Ap.partly, Ap.lbPerLight, Ap.gPerPlant, Ap.soFar], ['drying', true, null, null, 3500], 'an early partial tab leaves the crop drying, with what is on the sheets so far'); n++;
  assert.ok(/only partly on the trim sheets/.test(CM.trimWait(CM.history(Hp, { ...O, today: '2026-05-10' }).crops, '2026-05-10')[0].text), 'and waiting says "only partly"'); n++;
  // a tab 0 to 2 days after a harvest is its trim; two full tabs for one harvest are a mix-up with no numbers
  const H2 = { harvests: [hv('F2-2504-10052026', '2026-10-05', '2504', 40, 40000)], trims: [tl('Oct 6', '2026-10-06', '2026-10-06', 20, 'Zangbanger', '2504', 20000, 2000, 5000)] };
  const R2 = CM.history(H2, { ...O, today: '2026-11-20' });
  assert.deepEqual([R2.crops.length, R2.crops[0].state], [1, 'trimmed'], 'a tab the day after a harvest is its trim'); n++;
  const H3 = { harvests: [hv('F1-2504-09282026', '2026-09-28', '2504', 40, 40000)], trims: [tl('Oct 8', '2026-10-08', '2026-10-08', 20, 'Zangbanger', '2504', 20000, 2000, 5000), tl('Oct 20', '2026-10-20', '2026-10-20', 20, 'Zangbanger', '2504', 21000, 2500, 5000)] };
  const C3 = CM.history(H3, { ...O, today: '2026-11-20' }).crops[0];
  assert.deepEqual([C3.state, C3.double, C3.lbPerLight], ['check', ['Oct 8', 'Oct 20'], null], 'two full tabs for one harvest: check the sheets, no numbers'); n++;
  // per strain: the packages' names only when nothing else matched; plants that don't fit the pounds are not shown
  const H4 = { harvests: [hv('F1-2504-08242026', '2026-08-24', '2504', 50, 60000), hv('F1-Wizzy X Tide-08242026', '2026-08-24', 'Wizzy X Tide', 10, 9000, 0, { strain: 'King Tide' }),
    hv('F1-Cream-08242026', '2026-08-24', 'Cream', 4, 5000, 0, { strain: 'Zangbanger' })],
    trims: [tl('Sep 3', '2026-09-03', '2026-09-04', 20, 'Zangbanger', '2504', 6000, 1000, 2000, 0), tl('Sep 3', '2026-09-03', '2026-09-04', 20, 'KINGTIDE', '2559', 1000, 100, 300, 1),
      tl('Sep 3', '2026-09-03', '2026-09-04', 20, 'Floorbuds', null, 0, 50, 0, 2)] };
  const C4 = CM.history(H4, { ...O, today: '2026-11-20' }).crops[0], s4 = Object.fromEntries(C4.strains.map(x => [x.name, x]));
  assert.deepEqual([s4['King Tide 23'].plants, s4['King Tide 23'].byVote, C4.metrcOnly.map(x => x.label)], [10, true, ['Cream']], "a line nothing names takes a harvest no line took whose packages carry its name, said as such"); n++;
  const H5 = { harvests: [hv('B-2546-03172026', '2026-03-17', '2546', 87, 90000), hv('B-BlueMagXZB-03172026', '2026-03-17', 'BlueMagXZB', 5, 3000, 0, { strain: 'Jungle Juice' })],
    trims: [tl('March 27', '2026-03-27', '2026-03-28', 30, 'Antidote', null, 40000, 5000, 9000, 0), tl('March 27', '2026-03-27', '2026-03-28', 30, 'Blue', null, 300, 50, 80, 1)] };
  const s5b = CM.history(H5, { ...O, today: '2026-11-20' }).crops[0].strains.find(x => x.name === 'Antidote');
  assert.deepEqual([s5b.plants, s5b.gPerPlant, s5b.doubt], [null, null, true], "plants that make a strain's g per plant over 3 times the crop's are not shown"); n++;
  assert.ok(CM.skey('Smoothie x Zan #5') === CM.skey('Smoothie X Zangria') && CM.skey('Zang Banger') === 'ZANGBANGER' && CM.skey('ZB') === 'ZANGBANGER', 'Zan and Zang are Zangria in a cross; Zang Banger and ZB are Zangbanger'); n++;
  assert.ok(CM.skey('Black Light #27') === CM.skey('BL') && CM.skey('M8') === CM.skey('Medusa') && CM.skey('Phenos (Room C)') === 'PHENOS', 'BL, M8 and Medusa, and a room named on a line'); n++;
  // Olympic: its sheets number the trims, not the rooms, so a tab goes to the room whose harvest has its strain numbers
  const hvO = (name, day, code, plants) => hv(name, day, code, plants, plants * 1000);
  const HO = { harvests: [hvO('F2-07232026', '2026-07-23', '2507, 2509, 2510, 2513, 2522, 2697', 485), hvO('F2-2502-09282026', '2026-09-28', '2502', 69)],
    site_harvests: [['1', '2026-07-29', '2501'], ['1', '2026-07-29', '2502'], ['1', '2026-07-29', '2508'], ['1', '2026-10-10', '2554'], ['1', '2026-10-10', '2550']],
    trims: [tl('Aug 2', '2026-08-02', '2026-08-02', 54, 'Dark Matter', '2507', 20000, 3000, 6000, 0, '1'), tl('Aug 2', '2026-08-02', '2026-08-02', 54, 'Tea Party', '2509', 20000, 3000, 6000, 1, '1'),
      tl('Aug 2', '2026-08-02', '2026-08-02', 54, 'British Delight', '2510', 10000, 1000, 3000, 2, '1'), tl('Aug 2', '2026-08-02', '2026-08-02', 54, 'Black Light', '2513', 9000, 1000, 2000, 3, '1'),
      tl('Aug 2', '2026-08-02', '2026-08-02', 54, 'Black Magic', '2502', 2000, 300, 600, 4, '1'),
      tl('Aug 8-9', '2026-08-08', '2026-08-09', 54, 'Bruce Banner', '2501', 30000, 4000, 9000, 0, '1'), tl('Aug 8-9', '2026-08-08', '2026-08-09', 54, 'Black Magic', '2502', 25000, 3000, 8000, 1, '1'),
      tl('Oct 8-9', '2026-10-08', '2026-10-09', 54, 'Black Magic', '2502', 30000, 4000, 9000, 0, '2'),
      tl('Oct 20-21', '2026-10-20', '2026-10-21', 54, 'Antidote', '2554', 30000, 4000, 9000, 0, '2'), tl('Oct 20-21', '2026-10-20', '2026-10-21', 54, 'Nebula', '2550', 20000, 3000, 6000, 1, '2')] };
  const RO = CM.history(HO, { license: 'L9', codes: {}, today: '2026-11-24', room: '2', site: 'O' });
  assert.deepEqual(RO.crops.map(c => [c.first, c.tabs.map(T => T.tab + (T.movedFrom ? ' from ' + T.movedFrom : ''))]), [['2026-07-23', ['Aug 2 from 1']], ['2026-09-28', ['Oct 8-9']]], "Olympic: Aug 2 (filed under 1) is room 2's; Oct 20-21 (filed under 2) is room 1's"); n++;
  assert.deepEqual(RO.harvests[0].codes, ['2507', '2509', '2510', '2513', '2522', '2697'], 'a harvest of several strains keeps every strain number'); n++;
  const RF = CM.history({ ...HO, harvests: [hvO('F2-2502-09282026', '2026-09-28', '2502', 69)] }, { license: 'L9', codes: {}, today: '2026-11-24', room: '2', site: 'F' });
  assert.deepEqual([RF.crops.map(c => c.tabs.map(T => T.tab)), RF.crops[0].state], [[['Oct 8-9', 'Oct 20-21']], 'trimmed'], "elsewhere a tab stays in the sheet's room (two that share no strain are one trim, added up)"); n++;
  // a tie between two rooms stays in the sheet's room, the same from every room's page
  const tie = { harvests: [hvO('F2-2502-09282026', '2026-09-28', '2502', 69)], site_harvests: [['1', '2026-10-10', '2550']],
    trims: [tl('Oct 23 cont.', '2026-10-23', '2026-10-23', 54, 'Black Magic', '2502', 5000, 500, 900, 0, '3'), tl('Oct 23 cont.', '2026-10-23', '2026-10-23', 54, 'Nebula', '2550', 4000, 500, 900, 1, '3')] };
  const t2 = CM.history(tie, { license: 'L9', codes: {}, today: '2026-11-24', room: '2', site: 'O' });
  assert.equal(t2.tabs.length, 0, "Olympic: a tab two rooms tie for stays in the sheet's room (3), so neither room counts it"); n++;
  // a line that names another room goes there when that room had a harvest 3 to 30 days before (its lights stay behind)
  const HI = (room, hvs, others) => ({ harvests: hvs, site_harvests: others, trims: [tl('June 16-18', '2026-06-16', '2026-06-18', 40, 'Zangbanger', '2504', 40000, 5000, 9000, 0, 'A'),
    tl('June 16-18', '2026-06-16', '2026-06-18', 40, 'Phenos (Room C)', null, 4300, 0, 1000, 1, 'A'), tl('March 27-28', '2026-03-27', '2026-03-28', 33, 'Room C Phenos', null, 0, 0, 3000, 0, 'B')] });
  const RC = CM.history(HI('C', [hv('FC-06062026', '2026-06-06', '2424', 124, 90000)], [['A', '2026-06-06', '2504'], ['B', '2026-03-17', '2546']]), { license: 'L1', codes, today: '2026-11-24', room: 'C', site: 'I' });
  assert.deepEqual([RC.crops.length, RC.crops[0].flower, RC.crops[0].lights, RC.crops[0].strains[0].movedIn], [1, 4300, null, 'A'], "Room C's line in Room A's tab is Room C's, without A's lights"); n++;
  const RA = CM.history(HI('A', [hv('FA-2504-06062026', '2026-06-06', '2504', 300, 300000)], [['C', '2026-06-06', '2424'], ['B', '2026-03-17', '2546']]), { license: 'L1', codes, today: '2026-11-24', room: 'A', site: 'I' });
  assert.equal(RA.crops[0].flower, 45000, "and leaves Room A's crop"); n++;
  const RB = CM.history(HI('B', [hv('FB-2546-03172026', '2026-03-17', '2546', 80, 80000)], [['C', '2026-06-06', '2424'], ['A', '2026-06-06', '2504']]), { license: 'L1', codes, today: '2026-11-24', room: 'B', site: 'I' });
  assert.equal(RB.crops[0].trim, 3000, "a line naming a room with no harvest then stays where the sheet put it"); n++;
  // trimmed by what is on the sheets: a poor crop under 1.2 lb per light counts once no tab has come for 3 weeks; a
  // harvest trimmed over two tabs that split its strains adds up; a few plants cut late don't hold the crop back
  const Hpoor = { harvests: [hv('F1-2504-10292026', '2026-10-29', '2504', 300, 300000)], trims: [tl('Nov 6', '2026-11-06', '2026-11-07', 37, 'Zangbanger', '2504', 15000, 3000, 6000)] };
  assert.deepEqual(['2026-11-12', '2026-11-30'].map(d => CM.history(Hpoor, { ...O, today: d }).crops[0].state), ['drying', 'trimmed'], 'a poor crop (under 1.2 lb per light) counts as trimmed once no tab has come for 3 weeks'); n++;
  const Hsplit = { harvests: [hv('F1-2504-10292026', '2026-10-29', '2504', 150, 150000), hv('F1-2548-10292026', '2026-10-29', '2548', 150, 150000)],
    trims: [tl('Nov 6', '2026-11-06', '2026-11-06', 37, 'Zangbanger', '2504', 15000, 2000, 6000, 0), tl('Nov 7', '2026-11-07', '2026-11-07', 37, 'Bluebanger', '2548', 14000, 2000, 6000, 0)] };
  const Cs = CM.history(Hsplit, { ...O, today: '2026-11-12' }).crops[0];
  assert.deepEqual([Cs.state, Cs.flower, Cs.double], ['trimmed', 33000, null], 'two tabs that split one harvest between them, each under 1.2 lb per light, add up to the trim'); n++;
  const Hlate = { harvests: [hv('F1-2504-10292026', '2026-10-29', '2504', 300, 300000), hv('F1-2504-11092026', '2026-11-09', '2504', 4, 4000)],
    trims: [tl('Nov 6-7', '2026-11-06', '2026-11-07', 37, 'Zangbanger', '2504', 45000, 5000, 15000)] };
  assert.equal(CM.history(Hlate, { ...O, today: '2026-11-24' }).crops[0].state, 'trimmed', 'a few plants cut after the trim began (under a tenth) leave the crop trimmed'); n++;
  // a tab with no lights is of unknown size: never one of "two full trims"
  const Hnl = { harvests: [hv('FC-2424-06062026', '2026-06-06', '2424', 124, 90000)], site_harvests: [['A', '2026-06-06', '2504']],
    trims: [tl('June 16-18', '2026-06-16', '2026-06-18', 40, 'Phenos (Room C)', null, 4300, 0, 1000, 1, 'A'), tl('June 19 (6L)', '2026-06-19', '2026-06-19', 6, 'Phenos', null, 5000, 400, 900, 0, 'C')] };
  assert.equal(CM.history(Hnl, { license: 'L1', codes, today: '2026-11-24', room: 'C', site: 'I' }).crops[0].state, 'trimmed', 'a moved line with no lights does not make two full trims'); n++;
  // a doubted strain's harvest is listed as not matched; a line naming another room that stays keeps its name
  const C5 = CM.history(H5, { ...O, today: '2026-11-20' }).crops[0];
  assert.ok(C5.metrcOnly.some(x => x.name === 'B-BlueMagXZB-03172026'), "a doubted strain's harvest shows as not matched"); n++;
  const RB2 = CM.history(HI('B', [hv('FB-2546-03172026', '2026-03-17', '2546', 80, 80000)], [['C', '2026-06-06', '2424']]), { license: 'L1', codes, today: '2026-11-24', room: 'B', site: 'I' });
  assert.deepEqual(RB2.crops[0].strains.map(x => x.name), ['Room C Phenos'], 'a line naming another room that stays keeps its name'); n++;
  // a partly trimmed crop lists what is still to trim
  assert.deepEqual(Ap.toTrim.map(x => x.label).sort(), ['Cream', 'Voodoo', 'Zangbanger'], 'a partly trimmed crop lists the harvests still to trim'); n++;
  // the database side
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  const fn = (sql.match(/create or replace function public\.cult_room_history\(p_room text\)[\s\S]*?end \$\$;/) || [''])[0];
  ok(/security definer set search_path = public/.test(fn) && /if not \(public\.cult_can_view\(\) and p_room = any\(public\.cult_my_rooms\(\)\)\) then raise exception 'not allowed'/.test(fn), 'the history is read only by whoever can open the page, for their facilities');
  ok(/revoke all on function public\.cult_room_history\(text\) from public, anon;/.test(sql) && /grant execute on function public\.cult_room_history\(text\) to authenticated;/.test(sql), 'not by anon');
  ok(/archived_date is null/.test(fn) && /coalesce\(h\.wet_weight, 0\) > 0/.test(fn) && /'\^F\(\[0-9A-Z\]\)\$'/.test(fn), "voided and weightless harvests are left out; 'F1-' and 'FA-' are rooms 1 and A");
  ok(/r\.site = 'O'/.test(fn) && /\\mroom\\s\*' \|\| rk/.test(fn) && /'site_harvests'/.test(fn) && /'room', upper\(btrim\(t\.room\)\)/.test(fn), "Olympic's lines, lines naming the room, and the other rooms' harvest days go to the page");
  ok(!/dollar|price|cost|went|buyer|package_count/i.test(fn.replace(/^--.*$/gm, '')), 'pounds only: no money, buyers or packages');
  // the page side
  ok(html.includes("sb.rpc('cult_room_history', { p_room: id })") && html.includes("{ id: 'hv-panel', bodyId: 'hv-body' }"), 'the room page reads and shows its harvests');
  ok(/CM\.trimWait\(HV\.R\.crops, today\)/.test(html) && /CM\.estimate\(HV\.R\.crops, V\.lights, V\.room\.fixture_counts\)/.test(html) && /id="hv-est"/.test(html), 'the wait goes to Needs attention, the estimate with any room setting to the Harvest tile');
  ok(/loadHistory\(S\.room, true\)/.test(html) && /HIST_TTL = 60 \* 60e3/.test(html) && /e\.busy/.test(html), 'read on open, after an hour, and on Refresh; one read at a time');
  const lh = (html.match(/async function loadHistory[\s\S]*?\n\}/) || [''])[0];
  ok(/if \(room\) paintHv\(room\);/.test(lh) && !/renderRoom/.test(lh), 'a late answer repaints only the parts it feeds, never the whole page');
  ok(/pollTimer = setInterval\(async \(\) => \{ if \(document\.visibilityState === 'visible' && !formOpen\(\)\)/.test(html) && /S\.room && !formOpen\(\)\) renderRoom/.test(html), 'the poll and a resize wait while a form is open');
  ok(/<button type="button" class="hvr"/.test(html) && /\.hvl \.hc3,\.hvl \.hc6,\.hvd \.hcb,\.hvd \.hct\{display:none\}/.test(html) && /table\.t th\.n\{text-align:right\}/.test(html), 'crops are buttons; a phone hides two columns of the list and two of the strain table; number headers sit over their numbers');
  ok(/cult_room_history: a =>/.test(html), 'the local preview answers it too');
  ok(/class="ph"/.test(html) && /\.hvl \.ph\{display:inline\}/.test(html) && html.indexOf('.hvl .ph{display:none}') < html.indexOf('.hvl .ph{display:inline}') && /aria-label="\$\{esc\(said \+ '\. Its trim report\.'\)\}"/.test(html), "on a phone a crop's state shows in the list; each crop says what its numbers are");
  ok(/if \(window\.innerWidth === w\) return;/.test(html), 'a resize that only changes the height (a phone\'s address bar) redraws nothing');
  ok(/if \(!focusKey && a && b\.contains\(a\) && a\.dataset && a\.dataset\.crop\) focusKey = a\.dataset\.crop;/.test(html) && /const r = b\.querySelectorAll\('button\.hvr'\)\[n\]; if \(r\) r\.focus\(\);/.test(html), 'focus stays on its crop through a repaint, and Show older moves it to the first crop shown');
  ok(/The harvest history isn't on the server yet\. Ask Gianni\./.test(html) && /Couldn't read them again: showing the copy from/.test(html), 'a failed read says what can help, and a failed re-read says the copy is the last one');
  ok(/if \(c\.double\) \{\s*h \+= '<div class="wrapx"><table class="t"><thead><tr><th>Tab on the trim sheets<\/th>/.test(html), "a crop to check shows each tab's pounds, never the two added up");
  ok(/Still to trim: /.test(html) && /if \(c\.full\) \{\s*const nm = \[\];/.test(html), "a partly trimmed crop lists what is still to trim; 'not matched' is said only of a trimmed crop");
  ok(/paintRuns\(room\);   \/\/ the runs, and Needs attention with this history's trims \(roomAttList\)/.test(html) && /S\.attBase = roomAttList\(V, RN, today\);\n  paintAtt\(S\.attBase\.concat\(glAttMine\(glCompute\(room\)\)\)\);/.test(html),
    "a late history answer (or plans read) redraws Needs attention whole, with Growlink's items, as glRefresh does");
}

// ---- the room page reads in one screen (Gianni 2026-11-24: "Tidy the room page next, folding the panels down so it reads in one screen")
{
  const T = [
    { key: 'a', date: '2026-11-10', status: 'done', day: 13 }, { key: 'b', date: '2026-11-15', status: 'past', day: 18 },
    { key: 'c', date: '2026-11-22', status: 'late', day: 25 }, { key: 'd', date: '2026-11-24', status: 'today', day: 27 },
    { key: 'e', date: '2026-11-26', status: 'skipped', day: 29 }, { key: 'f', date: '2026-11-30', status: 'next', day: 33 },
    { key: 'g', date: '2026-12-20', status: 'next', day: 53 },
  ];
  const C = { flip: '2026-10-29', typed: '2026-12-28' };
  const G7 = CM.taskGroups(C, T, '2026-11-24', 7);
  assert.deepEqual([G7.earlier.map(t => t.key), G7.now.map(t => t.key), G7.later.map(t => t.key)], [['a', 'b'], ['c', 'd', 'e', 'f'], ['g']],
    'Tasks: late and the range in now (done and skipped ones too), older earlier, past the range later'); n++;
  const G30 = CM.taskGroups({ flip: '2026-10-29', typed: '2026-12-01' }, T, '2026-11-24', 30);
  assert.ok(G30.now.some(t => t.src === 'flip' && t.date === '2026-12-01') && G30.now.map(t => t.date).join() === [...G30.now.map(t => t.date)].sort().join(), 'a typed next flip in the range is a plain row, in date order'); n++;
  assert.deepEqual(CM.taskGroups(null, [], 'nope', 7), { earlier: [], now: [], later: [] }, 'no tasks, no groups'); n++;
  const att = CM.attention({ state: 'flower' }, [{ key: 'k1', date: '2026-11-22', status: 'late', text: 'CUT CLONES', day: 25 }], '2026-11-24', [], []);
  assert.equal(att[0].key, 'k1', "a Not ticked item knows its task, so a press can find the row"); n++;
  const rr = (html.match(/function renderRoom\(room\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(!/Coming up <span/.test(html) && !/class="nowbar"/.test(rr), 'Coming up is in Tasks and the progress row is in the Day of flower tile');
  ok(/const FOLD_DEFAULT = \{ tasks: 1, map: 1, zones: 1, env: 1 \};/.test(html), 'the simpler page: the map, strains, targets and tasks open by default; the rest fold (Growlink\'s live tiles sit above them, never folded)');
  ok(/try \{ const f = JSON\.parse\(localStorage\.getItem\('cult\.fold2'\)/.test(html) && /try \{ localStorage\.setItem\('cult\.fold2', JSON\.stringify\(S\.fold\)\); \}/.test(html), 'what is open is remembered on the device, safely');
  ok(/class="ptog" data-fold="\$\{k\}" aria-expanded="\$\{open\}" aria-controls="\$\{bid\}"/.test(html), 'every fold is a button saying whether it is open and what it opens');
  ok(['id="gl"', 'id="att"', 'id="att-n"'].every(x => html.split(x).length === 2), "Growlink's #gl, #att and #att-n are drawn once each");
  ok(/paintSums\(room\);/.test((html.match(/function paintHv[\s\S]*?\n\}/) || [''])[0]) && !/paintSums/.test((html.match(/function glRefresh[\s\S]*?\n\}/) || [''])[0]), "the folded Harvests line follows the history as it lands; Growlink's refresh is left as it was");
  ok(!/<details/.test(html), 'no <details> (the page redraws whole)');
  ok(!/\$\('view-room'\)\.addEventListener/.test(rr) && /\$\('view-room'\)\.addEventListener\('click'/.test(html), "the room page's one listener is bound once, not in renderRoom");
  ok(!/renderRoom/.test((html.match(/function foldToggle[\s\S]*?\n\}/) || [''])[0]), 'a fold never redraws the page (nothing typed is lost)');
  ok(/S\.peek = \/\[#&\]zone=\\d\/\.test\(location\.hash\) \? \{ map: 1 \} : S\.toStrains \? \{ zones: 1 \} : S\.toPlan \|\| S\.toCheck \? \{ runs: 1 \} : S\.toRunoff \? \{ runoff: 1 \} : \{\}/.test(html), "a zone link opens the map for the visit (the harvest link and Alerts' Metrc check, Runs and plans; the Overview's runoff, the Runoff log)");
  ok(/<button type="button" class="ago" data-ai="\$\{i\}">/.test(html) && /function attGo\(i\)/.test(html), 'a Needs attention item opens what it is about');
  ok(/const formIn = k => \(k === 'map' && !!\(S\.arrange \|\| S\.vmEdit\)\) \|\| \(k === 'zones' && !!S\.editZones\) \|\| \(k === 'env' && !!S\.editEnv\) \|\| \(k === 'tasks' && !!S\.editCal\) \|\| \(k === 'runoff' && !!S\.runoffForm\) \|\| \(k === 'notes' && !!S\.editNotes\) \|\| \(k === 'runs' && !!S\.planEdit\);/.test(html), 'a panel with a form open stays open');
  // from the review of the folded page
  ok(/\.ptog \.ptt\{white-space:nowrap\}/.test(html) && !/^\s*\.pt\{white-space:nowrap\}/m.test(html), "a panel title's no-wrap rule leaves the door sheet's tables (table.pt) alone");
  ok(/if \(a\) \{ e\.stopPropagation\(\); closePop\(\); attGo\(\+a\.dataset\.ai\); \}/.test(html), 'a Needs attention press keeps the card it opens open');
  ok(['S.editZones = true; S.peek.zones = 1;', 'S.arrange = true; S.peek.map = 1;', 'S.runoffForm = { day, draft: {} }; S.peek.runoff = 1;', 'S.editNotes = true; S.peek.notes = 1;'].every(x => html.includes(x)), 'a form keeps its panel open for the rest of the visit, after Save or Cancel too');
  ok(/\.panel\[data-p="att"\]:not\(:has\(\.alist\)\)>h3\{border-bottom:0\}/.test(html) && !/:has\([^)]*:has\(/.test(html), 'no :has() inside :has() (browsers drop the rule)');
  ok(/@media \(max-width:900px\)\{\.grid2\{grid-template-columns:minmax\(0,1fr\)\}\}/.test(html) && !/max-width:1050px\)\{\.grid2/.test(html), 'two columns down to 900px wide');
  // In Metrc and Zones are one Strains panel (Gianni 2026-11-24: "the in metrc and zones section seem like they're doing the exact same thing?", then "Yes, merge them")
  ok(/fpanel\('zones', 'Strains', strainsSum\(V, cap\)/.test(html) && !/fpanel\('metrc'/.test(html) && !/'In Metrc'/.test(html), 'one Strains panel, no In Metrc panel beside it');
  ok(!/'metrc'/.test((html.match(/const FOLD_KEYS = \[[^\]]*\]/) || [''])[0]) && /n\.text, 'zones', 'note:' \+ \(n\.k \|\| CM\.hkey\(n\.text\)\)\]/.test(html), "a Metrc warning opens Strains; an old 'metrc' fold choice is ignored");
  ok(/strainsBody\(V, cap, '', canEdit\)/.test(html) && /class="codebtn" type="button" data-code=/.test(html) && /on no zone<\/span>/.test(html)
    && !/Plants are Metrc's \(/.test(html) && !/Dots: plants in Metrc/.test(html) && !/Under each plan: this crop/.test(html),
    "the Strains table carries the strain-number naming and Metrc's strains on no zone; no explanatory notes under the map, strains or targets (Gianni: \"this is clutter\")");
  ok(!/function (metrcPanel|metrcSum|zonesSum|zonesBody|zonesTable)\(/.test(html), 'the two old panels are gone');
  // a strain Metrc holds under its name and its number: both records' days and each record's own number button
  {
    const P2 = { strains: [{ name: 'Tidebanger', code: null, named: true, sure: true, plants: 42, days: { '2026-10-31': 42 } }, { name: 'Tidebanger', code: '5324', named: true, sure: true, plants: 10, days: { '2026-11-03': 10 } }] };
    const pl = CM.place([{ zone: 2, slot: 1, strain: 'Tidebanger', lights: 4 }], P2);
    assert.deepEqual([pl.slots[0].plants, pl.slots[0].metrc.days, pl.slots[0].metrc.parts.map(x => x.code)], [52, { '2026-10-31': 42, '2026-11-03': 10 }, [null, '5324']], "a merged strain keeps both records' days and each record"); n++;
  }
  ok(/\(x\.parts \|\| \[x\]\)\.filter\(r => r\.code && !shown\.has\(r\.code\)\)/.test(html), 'each strain number gets its own button, never a joined one');
  ok(/C\.notes\.find\(n => n\.k === 'old-typed' \|\| n\.k === 'next-typed'\)/.test(html), "the folded line says a typed flip's cycle as the note does");
  ok(/read && \(z\.strain \|\| z\.metrcAs\) && !z\.metrc/.test(html) && /placed\.missing\.length && S\.meta\.some\(x => x\.license === room\.license && x\.synced_at\)/.test(html), "nothing is called 'not in Metrc' before Metrc is read");
  ok(!/withFor|aria-label="Grown for"/.test(html) && /<small class="sph">/.test(html) && /pack: r\.dataset\.pack \|\| null,/.test(html),
    'no For column, in the table or the editor (Gianni, 2026-12-02: "this column feels unnecessary"); a save keeps what a zone had; on phones a row keeps its lights under its name');
  // the map: lights are hollow rings and no strain is yellow (Gianni 2026-11-24: "are yellow dots lights?")
  ok(/fill="none" stroke="var\(--light\)"/.test(html) && !/#d9b23c|#a8a83b/i.test((html.match(/const PALETTE = \[[^\]]*\]/) || [''])[0]), 'lights are hollow rings; no strain colour is yellow');
  ok(/function paintAtt\(list\)/.test(html) && /paintAtt\(all\);/.test((html.match(/function glRefresh[\s\S]*?\n\}/) || [''])[0]) && /paintAtt\(S\.attBase\.concat/.test((html.match(/function paintRuns[\s\S]*?\n\}/) || [''])[0]) && /paintRuns\(room\);/.test((html.match(/function paintHv[\s\S]*?\n\}/) || [''])[0]), 'Needs attention drawn again keeps a focused item focused');
  ok(/daysLeft\}\\u00a0days to harvest/.test(html) && /est\.lb\)\)\}\\u00a0lb/.test(html), 'a tile never breaks a figure from its unit');
  ok(/nothing open still to do in the range/.test(html), 'Tasks says what comes next when nothing open is due in its range');
}

// page wiring the review asked for
ok(!/loadAll\(true\);\s*renderRoom\(V\.room\)/.test(html), 'after a save the room is redrawn from the reloaded rooms');
ok(!/\.select\('\*'\)/.test(html), 'every read names its columns (egress)');
ok(/supabase-js@2\.\d+\.\d+\/dist\/umd\/supabase\.js" integrity="sha384-/.test(html), 'the Supabase library is pinned with an integrity hash');
ok(/:root\[data-look="dark"\]\{\s*color-scheme:dark;/.test(html), 'the dark look sets color-scheme for form controls');
ok(/refusedNow/.test(html) && /pointerdown/.test(html), 'Save zones pressed straight from a refused strain box saves nothing');
ok(/timeZone: 'America\/Los_Angeles', weekday: 'short', month: 'numeric'/.test(html), "a task's completed day and time are the grows' clock");

// ---- Growlink: live readings beside the week's plan (the job only reads Growlink; the page only reads the copy)
{
  const at = x => Date.parse(x), iso = t => new Date(t).toISOString();
  assert.deepEqual(CM.glPlan({ week: 9, temp: '68f - 66f', hum: '47% - 45%', vpd: 1.4, co2: 'n/CO2' }),
    { temp: { day: 68, night: 66 }, hum: { day: 47, night: 45 }, vpd: { day: 1.4, night: 1.4 }, co2: null }, 'the plan: DAY/NIGHT TEMP and HUM, VPD, no CO2'); n++;
  assert.deepEqual(CM.glPlan({ temp: '82f', hum: '70%', vpd: null, co2: 1000 }),
    { temp: { day: 82, night: 82 }, hum: { day: 70, night: 70 }, vpd: null, co2: { day: 1000, night: null } }, 'one number is day and night; CO2 is lights-on only'); n++;
  // Growlink's light schedule on the room's clock (this check runs at UTC+14; Los Angeles is UTC-8 in late November)
  const L = { on: '13:00', off: '01:00', tz: 'America/Los_Angeles' };
  assert.deepEqual(CM.glLights(L, at('2026-11-24T20:26:00Z')), { on: false, since: 686 }, '12:26 PM: off since 1 AM'); n++;
  assert.deepEqual(CM.glLights(L, at('2026-11-24T21:10:00Z')), { on: true, since: 10 }, '1:10 PM: on 10 minutes'); n++;
  assert.deepEqual(CM.glLights(L, at('2026-11-25T08:30:00Z')), { on: true, since: 690 }, '12:30 AM: still on, across midnight'); n++;
  assert.deepEqual(CM.glLights({ on: '08:00', off: '16:00', tz: 'America/Los_Angeles' }, at('2026-11-24T15:59:00Z')), { on: false, since: 959 }, '7:59 AM: off'); n++;
  assert.equal(CM.glLights({ on: '08:00', off: '08:00' }, at('2026-11-24T15:59:00Z')), null); assert.equal(CM.glLights(null, 0), null); n += 2;
  assert.deepEqual(CM.glLights({ ...L, tz: 'Not/AZone' }, at('2026-11-24T21:10:00Z')), { on: true, since: 10 }, 'a zone the browser does not know falls back to Los Angeles'); n++;
  const plan = CM.glPlan({ temp: '70f - 68f', hum: '55% - 48%', vpd: 1.3, co2: 1500 });
  assert.deepEqual([CM.glJudge('temp', 72, plan, true).state, CM.glJudge('temp', 72.1, plan, true).state, CM.glJudge('temp', 65.9, plan, false).state], ['ok', 'high', 'low'], 'within 2°F of the plan is on it'); n++;
  assert.equal(CM.glJudge('co2', 400, plan, false), null, 'CO2 is not judged with the lights off'); assert.equal(CM.glJudge('co2', 1200, plan, true).state, 'low'); n += 2;
  assert.equal(CM.glJudge('temp', 90, plan, null), null, 'no schedule: nothing judged'); assert.equal(CM.glJudge('light', 0, plan, true), null); assert.equal(CM.glJudge('temp', 90, null, true), null); n += 3;
  assert.equal(CM.glLightOdd(0, 'lux', { on: true, since: 20 }), null, 'the lights settle for 30 minutes after a switch'); n++;
  assert.deepEqual([CM.glLightOdd(0, 'lux', { on: true, since: 45 }), CM.glLightOdd(52000, 'lux', { on: false, since: 45 }), CM.glLightOdd(52000, 'lux', { on: true, since: 45 }), CM.glLightOdd(5, 'PPFD', { on: true, since: 45 })],
    ['dark', 'lit', null, null], 'a light level at odds with the schedule (lux sensors only)'); n++;
  // a room as the job saves it: week 2 of a cycle that flipped 11/14 (night: 78°F, 68%), read at 12:29 PM with the lights off
  const room = { env: [{ week: 1, temp: '82f - 82f', hum: '70%', vpd: 1.0, co2: 1000 }, { week: 2, temp: '80f - 78f', hum: '68%', vpd: 1.1, co2: 1300 }] };
  const E = CM.envRows(room, { flip: '2026-11-14', week: 2 });
  const NOW = at('2026-11-24T20:30:00Z'), r1 = iso(NOW - 6e4);
  const G = { growlink: '25th Room 1', reading_at: r1, lights: L, setpoints: { temp: { day: 70, night: 70 }, hum: { day: 55, night: 48 }, co2: { day: 1500, night: null }, use_vpd: false },
    sensors: [
      { m: 'temp', name: 'Room Temp Average', module: 'Climate Sensor Average', v: 82.4, unit: '°F', at: r1,
        parts: [{ name: 'Room Temp', module: 'Climate Sensor 1', v: 82, at: r1 }, { name: 'Room Temp', module: 'Climate Sensor 2', v: 82.8, at: r1 }] },
      { m: 'hum', name: 'Room Humidity Average', module: '', v: 66, unit: '%', at: r1, parts: [{ name: 'Room Humidity', module: 'Climate Sensor 1', v: 66, at: r1 }] },
      { m: 'co2', name: 'Room CO2', module: 'Climate Sensor 1', v: 450, unit: 'ppm', at: r1 },
      { m: 'light', name: 'Room Light Level', module: 'Climate Sensor 1', v: 52000, unit: 'lux', at: r1 },
      { m: 'vwc', name: 'Substrate Moisture 1', module: 'PIC', v: 20, unit: '%', at: r1 },
      { m: 'vwc', name: 'Substrate Moisture 2', module: 'PIC', v: 30, unit: '%', at: iso(NOW - 3 * 3600e3) },
      { m: 'pH', name: 'Tank pH', v: 6 },
    ], alerts: [{ sensor: 'Substrate Moisture 3', dir: 'below', limit: 22 }, { dir: 'above' }] };
  // the log every 5 minutes: temp over the night plan from 11:40 AM, the light on in the dark period from 11:50 AM
  const log = [];
  for (let t = NOW - 3 * 3600e3; t <= NOW - 6e4; t += 5 * 6e4) log.push({ at: iso(t), temp: t >= at('2026-11-24T19:40:00Z') ? 82 : 77, hum: 66, light: t >= at('2026-11-24T19:50:00Z') ? 50000 : 0 });
  const V = CM.glView(G, log, E, NOW, 'flower');
  assert.deepEqual(V.tiles.map(t => t.m), ['temp', 'hum', 'co2', 'light', 'vwc'], "one tile per kind of reading, in order; Growlink's other sensors are left out"); n++;
  const [tT, tH, tC, tL, tW] = V.tiles;
  assert.deepEqual([tT.v, tT.plan, tT.when, tT.set, tT.state, tT.since, tT.open, tT.n, tT.sensors.length], [82.4, 78, 'night', 70, 'high', at('2026-11-24T19:40:00Z'), false, 2, 2],
    "temp: Growlink's average, the night plan, its set point, above the plan since 11:40 AM"); n++;
  assert.deepEqual([tH.state, tH.plan, tC.state, tC.plan, tC.set], ['ok', 68, null, null, null], 'humidity on plan; CO2 not judged or set at night'); n++;
  assert.deepEqual([tL.odd, tL.since], ['lit', at('2026-11-24T19:50:00Z')], 'light in the dark period since 11:50 AM'); n++;
  assert.deepEqual([tW.v, tW.n, tW.sensors.length, tW.stale], [20, 1, 2, false], 'a probe that stopped is listed but not averaged'); n++;
  // (2026-12-03, Gianni: "can we show vwc") the tile reads VWC; a substrate probe at exactly 0 is dead (Growlink sends 0 for an
  // unplugged one): listed with no reading and left out of the average, while a light level of 0 is still a reading
  { const G0 = { ...G, sensors: [...G.sensors, { m: 'vwc', name: 'No Sensor', module: 'PIC', v: 0, unit: '%', at: r1 }, { m: 'ec', name: 'Substrate EC 1', v: 0, unit: 'EC', at: r1 },
      { m: 'ec', name: 'Substrate EC 2', v: 2.4, unit: 'EC', at: r1 }] };
    const W = CM.glView(G0, [], E, NOW, 'flower').tiles, w = W.find(t => t.m === 'vwc'), e = W.find(t => t.m === 'ec');
    assert.deepEqual([w.label, w.v, w.n, w.sensors.length, w.sensors[2].v, e.v, e.n], ['VWC', 20, 1, 3, null, 2.4, 1], 'VWC: a dead probe at 0 is listed with no reading, not averaged'); n++;
    assert.equal(CM.glView({ ...G, sensors: [{ m: 'light', name: 'Room Light Level', v: 0, unit: 'lux', at: r1 }] }, [], E, NOW, 'flower').tiles[0].v, 0, 'a light level of 0 is a reading'); n++; }
  assert.deepEqual([V.stale, V.lights.on, V.hasPlan, V.alerts.length], [false, false, true, 1], 'fresh, lights off, a plan, the one named Growlink alert'); n++;
  assert.deepEqual([tT.lo, tT.hi], [77, 82], "the last day's range"); n++;
  const A = CM.glAttention(V, NOW);
  assert.deepEqual(A, ["Temp 82.4°F is above this week's night plan of 78°F since 11:40 AM", "Light reads 52,000 lux but Growlink's schedule has the lights off since 11:50 AM"],
    'Needs attention: 30 minutes or more off the plan or at odds with the schedule'); n++;
  // AROYA and Grodan (2026-12-03, Gianni: "we also need connect arroya for filifera/olympic", "grodan is for imperial"): a
  // room's own root-zone probes fill the same VWC, Substrate EC and Substrate temp tiles in place of Growlink's substrate
  // sensors; a probe at exactly 0 is dead there too; a room Growlink doesn't read gets a row of its probes alone
  { const U = { room_id: 'F1', source: 'aroya', reading_at: r1, note: null, sensors: [
      { m: 'vwc', name: 'Probe 1', zone: 'Zone 1', v: 44, unit: '%', at: r1 }, { m: 'vwc', name: 'Probe 2', zone: 'Zone 2', v: 0, unit: '%', at: r1 },
      { m: 'ec', name: 'Probe 1', zone: 'Zone 1', v: 3.2, unit: 'mS/cm', at: r1 }, { m: 'sub_temp', name: 'Probe 1', zone: 'Zone 1', v: 71.5, unit: '°F', at: r1 },
      { m: 'temp', name: 'not a probe', v: 1, at: r1 }] };
    const M = CM.subMerge(G, U), W = CM.glView(M, [], E, NOW, 'flower');
    assert.deepEqual(W.tiles.map(t => [t.m, t.src]), [['temp', 'growlink'], ['hum', 'growlink'], ['co2', 'growlink'], ['light', 'growlink'], ['vwc', 'aroya'], ['ec', 'aroya'], ['sub_temp', 'aroya']],
      "AROYA's probes replace Growlink's substrate sensors; Growlink keeps the climate"); n++;
    const w = W.tiles.find(t => t.m === 'vwc');
    assert.deepEqual([w.v, w.n, w.sensors.length, w.sensors[1].v, w.sensors[0].name, w.sensors[0].module, W.tiles.find(t => t.m === 'ec').unit], [44, 1, 2, null, 'Zone 1', 'Probe 1', 'mS/cm'],
      'a dead AROYA probe at 0 is listed with no reading and not averaged; each probe names its zone'); n++;
    assert.deepEqual([W.gl, W.sub.label, W.sub.at, W.readAt], [true, 'AROYA', at(r1), at(r1)], 'the view says AROYA reads the substrate'); n++;
    assert.deepEqual([W.sub.per, CM.glView(CM.subMerge(G, { ...U, sensors: U.sensors.map(x => ({ ...x, per: 'zone' })) }), [], E, NOW, 'flower').sub.per], ['probe', 'zone'],
      "AROYA sends a zone's readings (per: 'zone'), so its rows are called zones"); n++;
    const O = CM.glView(CM.subMerge(null, { ...U, source: 'grodan' }), [], E, NOW, 'flower');
    assert.deepEqual([O.gl, O.tiles.map(t => [t.m, t.src]), O.sub.label, O.readAt, O.lights, O.alerts.length],
      [false, [['temp', 'grodan'], ['vwc', 'grodan'], ['ec', 'grodan'], ['sub_temp', 'grodan']], 'Grodan', at(r1), null, 0],
      "a room Growlink does not read: its own system's readings alone, climate included (2026-12-04)"); n++;
    // the system's light schedule where Growlink has none (GroSens IQ's for 15th St; Gianni, 2026-12-11: "grodan shows if
    // lights are on/off right? Can we include that?"); Growlink's stays where it has one
    { const L = { on: '13:00', off: '01:00', tz: 'America/Los_Angeles' };
      const Q = CM.glView(CM.subMerge(null, { ...U, source: 'grodan', lights: L }), [], E, NOW, 'flower');
      const B = CM.glView(CM.subMerge(G, { ...U, lights: { on: '06:00', off: '18:00', tz: 'America/Los_Angeles' } }), [], E, NOW, 'flower');
      assert.ok(G.lights && CM.glLights(L, NOW), 'the test rows have schedules');
      assert.deepEqual([Q.schedule, Q.lights, Q.tiles.find(t => t.m === 'temp').when, B.schedule, CM.subMerge(null, { ...U, lights: 'x' }).lights],
        [{ ...L, src: 'grodan' }, CM.glLights(L, NOW), CM.glLights(L, NOW).on ? 'day' : 'night', G.lights, null],
        "a room only GroSens reads takes its schedule (lights on or off, day or night plan); Growlink's wins; an odd one is none"); n++; }
    // GroSens IQ's light sensor (Gianni, 2026-12-11: "Yes, add it", so lights stuck on get flagged): a Light tile in lux, held
    // to Grodan's schedule in flower and in veg (a veg room needs no plan for it), never in a dry room; Growlink's light wins
    { const UL = { room_id: 'I-veg', source: 'grodan', reading_at: r1, note: null, lights: L, sensors: [
        { m: 'temp', name: 'GroSens IQ', zone: null, v: 81.9, unit: '°F', at: r1, per: 'room' }, { m: 'light', name: 'GroSens IQ', zone: null, v: 52000, unit: 'lux', at: r1, per: 'room' }] };
      const lg = CM.subLog([], log.map(r => ({ at: r.at, temp: r.temp, light: r.light })), true, []);
      const VV = CM.glView(CM.subMerge(null, UL), lg, [], NOW, 'veg'), li = VV.tiles.find(t => t.m === 'light');
      assert.deepEqual([li.src, li.v, li.unit, li.odd, li.since, CM.glView(CM.subMerge(null, UL), lg, [], NOW, 'dry').tiles.find(t => t.m === 'light').odd],
        ['grodan', 52000, 'lux', 'lit', at('2026-11-24T19:50:00Z'), null], "Grodan's light, lit in the dark period in veg since 11:50 AM; a dry room isn't held to it"); n++;
      assert.deepEqual(CM.glAttention(VV, NOW).filter(x => /^Light/.test(x)), ["Light reads 52,000 lux but Grodan's schedule has the lights off since 11:50 AM"], "the alert names Grodan's schedule"); n++;
      assert.deepEqual(CM.glView(CM.subMerge(G, UL), [], E, NOW, 'flower').tiles.filter(t => t.m === 'light').map(t => t.src), ['growlink'], "Growlink's light wins where it reads one"); n++; }
    // (Gianni, 2026-12-04: "yes") AROYA's climate in Olympic Rooms 1-2, where Growlink reads none: only a kind Growlink doesn't read
    { const C = CM.subMerge(G, { source: 'aroya', reading_at: r1, sensors: [{ m: 'temp', name: 'AROYA climate', v: 71, unit: '°F', at: r1, per: 'room' }, { m: 'vpd', name: 'AROYA climate', v: 1.1, unit: 'kPa', at: r1, per: 'room' }] });
      const T = CM.glView(C, [], E, NOW, 'flower').tiles;
      assert.deepEqual([T.find(t => t.m === 'temp').src, T.find(t => t.m === 'temp').v, T.find(t => t.m === 'vpd').src, T.find(t => t.m === 'vpd').v], ['growlink', 82.4, 'aroya', 1.1],
        "Growlink's temperature stays; AROYA's VPD fills the kind Growlink lacks"); n++; }
    // (Gianni, 2026-12-04: "yes") a zone under 2% VWC is out of the media: its VWC, EC and temperature are all left out
    { const Z = (zone, vwc, ec, tt) => [{ m: 'vwc', name: zone, zone, v: vwc, unit: '%', at: r1, per: 'zone' }, { m: 'ec', name: zone, zone, v: ec, unit: 'mS/cm', at: r1, per: 'zone' }, { m: 'sub_temp', name: zone, zone, v: tt, unit: '°F', at: r1, per: 'zone' }];
      const V3 = CM.glView(CM.subMerge(null, { source: 'aroya', reading_at: r1, sensors: [...Z('Zone 1', 52.3, 7.94, 80.1), ...Z('Zone 2', 0, 0, 69.3), ...Z('Zone 3', 50.2, 8.44, 78.1), ...Z('Zone 4', 0.7, 0, 69.3), ...Z('Zone 5', 2, 3, 70)] }), [], E, NOW, 'flower');
      const g = m => V3.tiles.find(t => t.m === m);
      const r3 = x => Math.round(x * 1000) / 1000;
      assert.deepEqual([r3(g('vwc').v), g('vwc').n, r3(g('ec').v), r3(g('sub_temp').v), g('sub_temp').n, g('sub_temp').sensors.map(x => x.v)],
        [34.833, 3, 6.46, 76.067, 3, [80.1, null, 78.1, null, 70]], "zones 2 and 4 are out (0 and 0.7%); zone 5's 2% is a reading"); n++;
      const GW = CM.glView({ ...G, sensors: [{ m: 'vwc', name: 'Substrate Moisture 1', v: 45, unit: '%', at: r1 }, { m: 'vwc', name: 'Substrate Moisture 2', v: 1.5, unit: '%', at: r1 }] }, [], E, NOW, 'flower').tiles[0];
      assert.deepEqual([GW.v, GW.n, GW.sensors[1].v], [45, 1, null], "a Growlink VWC probe under 2% isn't a reading either"); n++; }
    assert.equal(CM.subMerge(G, null), G, 'no probes: the Growlink row as it is'); assert.equal(CM.subMerge(null, null), null); assert.equal(CM.subMerge(G, { source: 'other', sensors: [] }), G, 'an unknown system is ignored'); n += 3;
    // the logs as one: Growlink's rows lose their substrate numbers, the probes' rows join in time order
    assert.deepEqual(CM.subLog([{ at: '2026-11-24T20:00:00Z', temp: 80, vwc: 30 }, { at: '2026-11-24T20:10:00Z', temp: 81 }], [{ at: '2026-11-24T20:05:00Z', vwc: 44, ec: 3 }], true),
      [{ at: '2026-11-24T20:00:00Z', temp: 80 }, { at: '2026-11-24T20:05:00Z', vwc: 44, ec: 3 }, { at: '2026-11-24T20:10:00Z', temp: 81 }], 'one log, in time order, substrate from the probes only'); n++;
    { const gl = [{ at: 'x', vwc: 1 }]; assert.equal(CM.subLog(gl, [{ at: 'y' }], false), gl, 'no probes: the Growlink log as it is'); n++; }
    assert.deepEqual(CM.subLog([{ at: '2026-11-24T20:00:00Z', temp: 80 }], [{ at: '2026-11-24T20:05:00Z', vwc: 44, temp: 71, vpd: 1.1 }], true, ['temp', 'hum', 'vwc']),
      [{ at: '2026-11-24T20:00:00Z', temp: 80 }, { at: '2026-11-24T20:05:00Z', vwc: 44, vpd: 1.1 }], "the system's climate is dropped where Growlink reads that kind"); n++;
    // Needs attention names the system that stopped (its readings, its job, this page's read); Growlink's lines only where Growlink reads the room
    const oldU = { ...U, source: 'grodan', reading_at: iso(NOW - 45 * 6e4), sensors: U.sensors.map(x => ({ ...x, at: iso(NOW - 45 * 6e4) })) };
    const OV = CM.glView(CM.subMerge(null, oldU), [], E, NOW, 'flower');
    assert.deepEqual(CM.glAttention(OV, NOW), ["Grodan hasn't sent a reading for this room since 11:45 AM"], 'probes that stopped, named by their system'); n++;
    assert.deepEqual(CM.glAttention(OV, NOW, { subJobAt: NOW - 40 * 6e4 }), ["The Grodan job on Gianni's Mac last ran 11:50 AM"], 'its job that stopped'); n++;
    assert.deepEqual(CM.glAttention(OV, NOW, { subReadErr: true, subReadAt: NOW - 40 * 6e4 }), ["This page hasn't been able to read the room's Grodan readings since 11:50 AM"], "this page's read"); n++;
    assert.deepEqual(CM.glAttention(CM.glView(CM.subMerge(null, { ...U, reading_at: null, sensors: [] }), [], E, NOW, 'flower'), NOW, { keyed: true, cycle: '2026-11-14' }),
      [{ k: 'glnone', rk: 'sub:none:aroya:2026-11-14', text: 'AROYA has no recent readings for this room' }], 'no readings yet: answered for this crop'); n++;
    assert.deepEqual(CM.glAttention(CM.glView(M, CM.subLog(log, [], true), E, NOW, 'flower'), NOW), A, "fresh probes add nothing to Growlink's items"); n++;
  }
  { const sql = readFileSync(new URL('../supabase/cult-substrate.sql', import.meta.url), 'utf8');
    ok(/create or replace function public\.cult_substrate_save\(p_token text, p_source text, p_rooms jsonb, p_note text\)/.test(sql)
      && /token_hash = encode\(sha256\(convert_to\(coalesce\(p_token, ''\), 'utf8'\)\), 'hex'\)\) then\s+raise exception 'bad token';/.test(sql)
      && /p_source not in \('aroya', 'grodan'\)/.test(sql) && /revoke insert, update, delete on table public\.cult_substrate_now from anon, authenticated;/.test(sql)
      && /revoke insert, update, delete on table public\.cult_substrate_log from anon, authenticated;/.test(sql)
      && /cult_substrate_now_select on public\.cult_substrate_now for select to authenticated using \(public\.cult_can_view\(\) and \(room_id = any\(\(select public\.cult_my_rooms\(\)\)::text\[\]\) or room_id = any\(\(select public\.cult_my_places\(\)\)::text\[\]\)\)\)/.test(sql)
      && /cult_substrate_log_select on public\.cult_substrate_log for select to authenticated using \(public\.cult_can_view\(\) and \(room_id = any\(\(select public\.cult_my_rooms\(\)\)::text\[\]\) or room_id = any\(\(select public\.cult_my_places\(\)\)::text\[\]\)\)\)/.test(sql)
      && /delete from public\.cult_substrate_now s where s\.source = p_source and not \(s\.room_id = any\(seen\)\);/.test(sql)
      && /from\('cult_substrate_now'\)\.select\('room_id,source,ext_room,read_at,reading_at,sensors,note,lights'\)\.eq\('room_id', roomId\)/.test(html)
      && /add column if not exists lights jsonb;/.test(sql) && /note = excluded\.note, lights = excluded\.lights;/.test(sql),
      "AROYA's and Grodan's probes: written only through the token-gated save, read only by people whose facility it is; a run never clears another system's rooms");
    // 25th St's veg room (2026-12-09): a place with AROYA's probes alone, filed by the save and checked by the rooms-or-places trigger
    const gsql = readFileSync(new URL('../supabase/cult-growlink.sql', import.meta.url), 'utf8');
    ok(/\('F-veg', 'F', 'veg', 'Veg', null, 0\)/.test(gsql) && /alter table public\.cult_places alter column growlink drop not null;/.test(gsql)
      && /create trigger cult_substrate_now_target before insert or update of room_id on public\.cult_substrate_now for each row execute function public\.cult_gl_target_check\(\);/.test(sql)
      && /create trigger cult_substrate_log_target before insert or update of room_id on public\.cult_substrate_log for each row execute function public\.cult_gl_target_check\(\);/.test(sql)
      && /create trigger cult_places_sub_gone after delete on public\.cult_places/.test(sql) && /create trigger cult_rooms_sub_gone after delete on public\.cult_rooms/.test(sql)
      && /\(select p\.id from public\.cult_places p where p\.id = r->>'room_id'\)\) end;/.test(sql),
      "25th Veg: a place with AROYA's probes only, saved and read as a flower room's are");
  }
  assert.equal(CM.glAttention(CM.glView(G, log, E, at('2026-11-24T20:05:00Z'), 'flower'), at('2026-11-24T20:05:00Z')).length, 0, 'not yet at 25 minutes (and the reading counts as current)'); n++;
  const gap = log.filter(r => at(r.at) < at('2026-11-24T19:50:00Z') || at(r.at) >= at('2026-11-24T20:15:00Z'));
  assert.deepEqual([CM.glView(G, gap, E, NOW, 'flower').tiles[0].since, CM.glView(G, gap, E, NOW, 'flower').tiles[0].open], [at('2026-11-24T20:15:00Z'), true],
    'a gap in the log over 20 minutes ends the run, and its start is "at least"'); n++;
  assert.equal(CM.glView(G, log.filter(r => at(r.at) >= at('2026-11-24T19:45:00Z')), E, NOW, 'flower').tiles[0].open, true, 'a run reaching the oldest row read is "since at least"'); n++;
  assert.equal(CM.glView(G, [], E, NOW, 'flower').tiles[0].since, null, 'no log: no since'); n++;
  const old = CM.glView({ ...G, reading_at: iso(NOW - 45 * 6e4), sensors: G.sensors.map(s => ({ ...s, at: iso(NOW - 45 * 6e4), parts: s.parts && s.parts.map(x => ({ ...x, at: iso(NOW - 45 * 6e4) })) })) }, log, E, NOW, 'flower');
  assert.deepEqual([old.stale, old.tiles[0].stale, old.tiles[0].state], [true, true, null], 'readings over 20 minutes old are old and not judged'); n++;
  assert.deepEqual(CM.glAttention(old, NOW), ["Growlink hasn't sent a reading for this room since 11:45 AM"], 'readings that stopped coming'); n++;
  assert.equal(CM.glView({ ...G, lights: null }, log, E, NOW, 'flower').tiles[0].state, null, 'no light schedule: shown, not judged'); n++;
  assert.equal(CM.glView(G, log, [], NOW, 'flower').hasPlan, false); assert.equal(CM.glView(null, log, E, NOW, 'flower'), null); n += 2;
  assert.equal(CM.glClock(at('2026-11-23T19:40:00Z'), NOW), 'Mon 11/23 11:40 AM', 'another day carries its day'); n++;
  assert.deepEqual([CM.glVal('co2', 1224, 'ppm'), CM.glVal('temp', 75.14, '°F'), CM.glVal('vpd', 0.934, 'kPa'), CM.glVal('hum', 70, '%'), CM.glVal('temp', null, '°F')],
    ['1,224 ppm', '75.1°F', '0.93 kPa', '70%', '--']); n++;
  assert.equal(CM.glSpark([[0, 1], [10, 3]], 100, 22, 0, 10), 'M0.0 21.0L100.0 1.0'); assert.equal(CM.glSpark([[0, 5], [10, 5]], 100, 22, 0, 10), 'M0.0 11.0L100.0 11.0'); n += 2;
  assert.equal(CM.glSpark([[0, 1], [6e4, 2], [40 * 6e4, 3]], 100, 22, 0, 40 * 6e4).split('M').length - 1, 2, 'readings that stopped break the line'); n++;
  assert.equal(CM.glSpark([[0, 1]], 100, 22, 0, 10), ''); n++;
  // the review's cases (2026-11-24)
  const notFl = CM.glView(G, log, E, NOW, 'harvested');
  assert.deepEqual([notFl.flower, notFl.tiles[0].state, notFl.tiles[3].odd, CM.glAttention(notFl, NOW)], [false, null, null, []], 'out of flower: shown, never judged'); n++;
  const holes = log.map(r => (r.at === iso(at('2026-11-24T20:05:00Z')) ? { ...r, temp: null } : r));
  assert.equal(CM.glView(G, holes, E, NOW, 'flower').tiles[0].since, at('2026-11-24T19:40:00Z'), 'a row without the reading does not end its run'); n++;
  const none = CM.glView({ ...G, reading_at: null, sensors: G.sensors.map(s => ({ ...s, v: null, at: null, parts: s.parts && s.parts.map(x => ({ ...x, v: null, at: null })) })) }, log, E, NOW, 'flower');
  assert.deepEqual(CM.glAttention(none, NOW), ['Growlink has no recent readings for this room'], 'no readings at all is still listed'); n++;
  // keyed for the answers to alerts (2026-12-02): no readings by the crop, stopped by the last reading, nothing for the job
  assert.deepEqual(CM.glAttention(none, NOW, { keyed: true, cycle: '2026-09-25' }), [{ k: 'glnone', rk: 'gl:none:2026-09-25', text: 'Growlink has no recent readings for this room' }],
    'no readings: answered for this crop (a new run is a new alert)'); n++;
  assert.equal(CM.glAttention(old, NOW, { keyed: true })[0].rk, 'gl:stop:' + old.at, 'readings that stopped: answered until they stop again'); n++;
  assert.deepEqual(CM.glAttention(old, NOW, { keyed: true, jobAt: NOW - 40 * 6e4 })[0], { k: 'glsys', since: NOW - 40 * 6e4, text: "The Growlink job on Gianni's Mac last ran 11:50 AM" }, "the job not running has nothing to answer (it began when the job last ran)"); n++;
  assert.equal(CM.glAttention(old, NOW, { keyed: true })[0].since, old.at, 'readings that stopped began at the last reading'); n++;
  assert.deepEqual(CM.glAttention(old, NOW, { readErr: true, readAt: NOW - 40 * 6e4, jobAt: NOW - 50 * 6e4 }).slice(0, 1), ["This page hasn't been able to read the room's Growlink readings since 11:50 AM"],
    "the page's own failed reads are not blamed on Growlink or the job"); n++;
  assert.deepEqual(CM.glAttention(old, NOW, { jobAt: NOW - 40 * 6e4 }).slice(0, 1), ["The Growlink job on Gianni's Mac last ran 11:50 AM"], 'a job that stopped is named'); n++;
  assert.deepEqual([CM.glPlanAt(E, at('2026-11-21T07:30:00Z')).temp, CM.glPlanAt(E, at('2026-11-21T08:30:00Z')).temp], [{ day: 82, night: 82 }, { day: 80, night: 78 }],
    "a week's plan by the grows' date: 11:30 PM on 11/20 is week 1, 12:30 AM on 11/21 week 2"); n++;
  {   // across the lights coming on at 1 PM: 77°F is on the night plan (78) and below the day plan (80)
    const N2 = at('2026-11-24T21:31:00Z'), r2 = iso(N2 - 6e4);
    const G2 = { ...G, reading_at: r2, sensors: [{ m: 'temp', name: 'Room Temp', v: 77, unit: '°F', at: r2 }] };
    const log2 = [];
    for (let t = at('2026-11-24T20:30:00Z'); t <= N2 - 6e4; t += 5 * 6e4) log2.push({ at: iso(t), temp: 77 });
    const T2 = CM.glView(G2, log2, E, N2, 'flower').tiles[0];
    assert.deepEqual([T2.state, T2.when, T2.since, T2.open], ['low', 'day', at('2026-11-24T21:00:00Z'), false], 'a run starts where the lights switched'); n++;
  }
  {   // a day of log with two readings off the plan builds no date formatter per row
    const big = [];
    for (let t = NOW - 26 * 3600e3; t <= NOW - 6e4; t += 5 * 6e4) big.push({ at: iso(t), temp: 82, hum: 80, light: 0 });
    const Real = Intl.DateTimeFormat;
    let made = 0;
    Intl.DateTimeFormat = function (...a) { made++; return new Real(...a); };
    Intl.DateTimeFormat.prototype = Real.prototype;
    try { CM.glView({ ...G, sensors: G.sensors.map(s => (s.m === 'hum' ? { ...s, v: 80, parts: [] } : s)) }, big, E, NOW, 'flower'); } finally { Intl.DateTimeFormat = Real; }
    assert.ok(made <= 1, `glView reuses its date formatters (${made} built)`); n++;
  }
}
// ---- Growlink equipment and this crop's history (Gianni, 2026-11-24: "Build both")
{
  const at = x => Date.parse(x), NOW = at('2026-11-24T20:30:00Z');
  assert.deepEqual([CM.glHrs(0), CM.glHrs(0.3), CM.glHrs(9.83), CM.glHrs(0.001)], ['0 h', '18 min', '9.8 h', '1 min']); n++;
  const eq = { at: '2026-11-24T20:29:00Z', rows: [
    { kind: 'AC', n: 4, names: ['AC BACK COOLING', 'AC BACK FAN', 'AC FRONT COOLING', 'AC FRONT FAN'], h24: 8.8, runs24: 470, bins: new Array(48).fill(0.6), days: [8, 8.3, 8.1, 8.1, 8.1, 8.5, 8.8] },
    { kind: 'Dehumidifier', n: 1, names: ['Dehum 710 Attic'], h24: 9.8, runs24: 100, bins: new Array(48).fill(0.4), days: [7, 7, 8, 8, 8, 9, 9.8] },
    { kind: 'Dehumidifier', n: 3, names: ['Dehum Roll In', 'Dehum middle', 'Dehum 710 Inside Room'], h24: 0.3, runs24: 5, bins: [1, 2], days: [0, 0, 0, 0, 0, 0, 0.3] },
    { kind: 'CO2', n: 1, names: ['CO2'], h24: 7.2, runs24: 238, bins: new Array(48).fill(0.3), days: [7, 7, 7, 7, 7, 7, 7.2] }, { nope: true }],
    idle: [{ kind: 'AC', n: 6, names: [] }] };
  const hiHum = { tiles: [{ m: 'hum', label: 'Humidity', state: 'high', since: NOW - 40 * 6e4, stale: false, v: 71.3, plan: 62, when: 'day', unit: '%' }] };
  const Q = CM.glEquip(eq, hiHum, NOW);
  assert.deepEqual(Q.flags.map(f => f.text), ["Humidity 71.3% is above this week's day plan of 62%, and Growlink logged only 18 min of finished runs for each of the 3 dehumidifiers in the last 24 hours"],
    'the dehumidifiers that barely ran are named, with the reading and the plan (Gianni: say the plan); the one that ran is not'); n++;
  assert.equal(Q.flags[0].clause, 'Growlink logged only 18 min of finished runs for each of the 3 dehumidifiers in the last 24 hours', "the clause that joins the reading's own item"); n++;
  assert.equal(CM.glEquip({ ...eq, at: '2026-11-24T19:00:00Z' }, hiHum, NOW).flags.length, 0, 'an equipment copy over 20 minutes old raises nothing'); n++;
  assert.equal(CM.glEquip({ ...eq, at: '2026-11-24T19:00:00Z' }, hiHum, NOW).old, true); n++;
  assert.equal(CM.glEquip({ at: eq.at, rows: [{ kind: 'Dehumidifier', n: 1, names: ['D'], h24: 1.2 }] }, hiHum, NOW).flags.length, 0, 'exactly 5% of the day is not under 5%'); n++;
  assert.deepEqual([Q.rows.length, Q.rows[2].flag, Q.rows[1].flag, Q.rows[2].bins.length, Q.rows[2].bins[0], Q.idle], [4, 'hum', null, 48, 0, [{ kind: 'AC', n: 6 }]],
    'a row with odd half hours gets an empty strip, not an error'); n++;
  assert.deepEqual(Q.related('hum').map(r => r.names[0]), ['Dehum 710 Attic', 'Dehum Roll In']); n++;
  assert.equal(CM.glEquip(eq, { tiles: [{ ...hiHum.tiles[0], since: NOW - 20 * 6e4 }] }, NOW).flags.length, 0, 'not before 30 minutes off the plan'); n++;
  assert.equal(CM.glEquip(eq, { tiles: [{ ...hiHum.tiles[0], state: 'low' }] }, NOW).flags.length, 0, 'humidity low wants humidifiers, not dehumidifiers'); n++;
  const one = CM.glEquip({ at: eq.at, rows: [{ kind: 'Dehumidifier', n: 1, names: ['Dehum middle'], h24: 0 }] }, hiHum, NOW);
  assert.equal(one.flags[0].clause, 'Growlink logged no finished run of the dehumidifier "Dehum middle" in the last 24 hours', 'none: said as what the log shows'); n++;
  assert.equal(CM.glEquip(null, hiHum, NOW), null); assert.equal(CM.glEquip({ rows: 'x' }, hiHum, NOW), null); n += 2;
  // this crop's weeks: flipped 11/14 (week 2: 80 / 78°F, 68%), hours on 11/24 by Growlink's day flag
  const E = CM.envRows({ env: [{ week: 1, temp: '82f - 82f', hum: '70%', vpd: 1.0, co2: 1000 }, { week: 2, temp: '80f - 78f', hum: '68%', vpd: 1.1, co2: 1300 }] }, { flip: '2026-11-14', week: 2 });
  const hrs = [
    { hour: '2026-11-24T21:00:00Z', lit: 1, temp: 83, hum: 70, vpd: 1.1, co2: 1290 },      // 1 PM: day, 3 over
    { hour: '2026-11-24T22:00:00Z', lit: 0.83, temp: 81, hum: 68, vpd: 1.1, co2: 1300 },   // day, on plan
    { hour: '2026-11-25T10:00:00Z', lit: 0, temp: 77, hum: 75, vpd: 0.8, co2: 600 },        // 2 AM: night; CO2 not judged
    { hour: '2026-11-25T11:00:00Z', lit: 0.2, temp: 79, hum: 74, vpd: null, co2: 620 },
    { hour: '2026-11-17T21:00:00Z', lit: 1, temp: 82, hum: 70, vpd: 1.0, co2: 1000 },      // week 1
    { hour: '2026-11-24T23:00:00Z', lit: null, temp: 99 }, { hour: 'x', lit: 1, temp: 99 } ];
  const Wk = CM.glWeeks(hrs, E);
  assert.deepEqual([Wk[2].hours, Wk[2].temp.day, Wk[2].temp.night, Wk[2].temp.offPct, Wk[2].temp.dir], [4, 82, 78, 25, 'high'],
    "lights on averages 82°F (plan 80), off 78°F (plan 78); 1 hour in 4 off, above"); n++;
  assert.deepEqual([Wk[2].hum.offPct, Wk[2].hum.dir, Wk[2].co2.day, Wk[2].co2.offPct, Wk[2].vpd.night], [50, 'high', 1295, 0, 0.8],
    'humidity off half the hours; CO2 judged with the lights on only'); n++;
  assert.deepEqual([Wk[1].hours, Wk[1].temp.offPct], [1, 0], 'week 1 apart'); n++;
  assert.deepEqual(Object.keys(CM.glWeeks([], E)), []); n++;
  assert.equal(CM.glWeeks(hrs, E, '2026-11-24')[2].hours, 2, 'nothing after the harvest day is judged'); n++;
  const Dd = CM.glDays(hrs, E);
  assert.deepEqual(Dd.map(d => d.day), ['2026-11-17', '2026-11-24', '2026-11-25'], "days on the grows' clock"); n++;
  assert.deepEqual([Dd[1].temp, Dd[1].plan.temp, Dd[2].hum], [[82, null], { day: 80, night: 78 }, [null, 74.5]]); n++;
  const Cc = CM.glChart(Dd, 'temp', 300, 84);
  assert.ok(Cc && Cc.lo <= 77 && Cc.hi >= 83 && /^M/.test(Cc.planDay) && Cc.first === '2026-11-17', 'a chart of the days with its plan'); n++;
  assert.ok(/^M0\.0 [\d.]+h0\.01M262\.5 [\d.]+h0\.01$/.test(Cc.day), `days placed by date, a break across the 6 missing days, lone values drawn as dots (${Cc.day})`); n++;
  assert.ok(/^M300\.0 [\d.]+h0\.01$/.test(Cc.night), `a lone night value is a dot (${Cc.night})`); n++;
  assert.equal(CM.glChart(Dd.slice(0, 1), 'temp', 300, 84), null, 'one day is no chart'); n++;
}
ok(/sb\.from\('cult_growlink_hourly'\)\.select\('hour,lit,temp,hum,vpd,co2'\)/.test(html), "this crop's history is read by named columns");
ok(/fpanel\('env', 'Environment targets', envSum\(E, GH\.W\)/.test(html) && /envBody\(E, GH\.W, GH\.D\)/.test(html), 'Environment targets shows this crop beside the plan');
ok(/localStorage\.setItem\('cult\.glEq'/.test(html), "the equipment block's fold is remembered on the device");
// the page reads Growlink's copy and never writes it; the job alone writes, through a token
ok(/sb\.from\('cult_growlink_now'\)\.select\('room_id,growlink,read_at,reading_at,lights,setpoints,sensors,alerts,note,equipment'\)\.eq\('room_id', roomId\)/.test(html), "the page reads only the open room's Growlink row, by name");
ok(!/rpc\('cult_growlink/.test(html) && !/api\.developer\.growlink|Gl-Api-Key/i.test(html), 'the page never writes Growlink data or calls Growlink');
ok(/glTimer = setInterval\([\s\S]{0,400}5 \* 60e3\)/.test(html), 'the readings are read again every 5 minutes');
{   // Gianni, 2026-11-24: "can we put this real time growlink stuff up at the top of the page?"
  const i0 = html.indexOf('function renderRoom(');
  const rr = html.slice(i0, html.indexOf('\n}\n', i0));
  const g = rr.indexOf('<div id="gl"');
  ok(g > 0 && g < rr.indexOf('data-p="tl"') && g < rr.indexOf("fpanel('env'") && rr.split('id="gl"').length === 2,
    'the live Growlink tiles sit once, at the top of the room page, under the Now box and above the panels');
}
ok(!/Live readings from Growlink are not connected yet/.test(html), 'the not-connected note is gone');
{
  const sql = readFileSync(new URL('../supabase/cult-growlink.sql', import.meta.url), 'utf8');
  for (const t of ['cult_growlink_now', 'cult_growlink_log', 'cult_growlink_meta']) {
    ok(new RegExp(`create policy ${t}_select on public\\.${t} for select to authenticated using \\(public\\.cult_can_view\\(\\)${t === 'cult_growlink_meta' ? '' : ' and \\(room_id = any\\(\\(select public\\.cult_my_rooms\\(\\)\\)::text\\[\\]\\) or room_id = any\\(\\(select public\\.cult_my_places\\(\\)\\)::text\\[\\]\\)\\)'}\\)`).test(sql),
      `${t}: read by whoever can open the page${t === 'cult_growlink_meta' ? '' : ', for their facilities\' rooms and places (veg, dry)'}`);
    ok(new RegExp(`revoke insert, update, delete on table public\\.${t} from anon, authenticated`).test(sql), `${t}: nobody writes it but the job`);
  }
  ok(/function public\.cult_growlink_save\(p_token text[\s\S]*?raise exception 'bad token'/.test(sql), 'the save checks the job token first');
  ok(!/drop table|truncate/i.test(sql), 'the Growlink SQL drops and truncates nothing');
}

// ---- step 4: runs, from clone cut to trim (a made-up room; days as the page counts them, flip = day 1)
{
  const room = { id: 'F9', harvest_day: 63, turnover_days: 2, flip_date: '2026-10-29',
    tasks: [{ day: 1, kind: 'ACTION', text: 'FLIP' }, { day: 24, kind: 'ACTION', text: 'CUT CLONES' }, { day: 63, kind: 'ACTION', text: 'HARVEST' }, { day: 73, kind: 'ACTION', text: 'TRIM' }] };
  const today = '2026-11-24';
  // a crop as history() gives it: harvest days, the main trim tab (after its key harvest), its verdict
  const crop = (first, last, tS, tE, fin, o) => ({ first, last, days: first === last ? [first] : [first, last], harvests: [{ day: first, plants: 300 }],
    trimStart: tS, trimEnd: tE, mainTab: tS ? { start: tS, end: tE } : null, state: tS ? 'trimmed' : 'before', partly: false, full: !!tS,
    finished: fin, plants: 300, flower: 50000, lights: 30, lbPerLight: 3, ...(o || {}) });
  const crops = [crop('2026-06-22', '2026-06-22', '2026-07-02', '2026-07-03', '2026-07-17'), crop('2026-08-24', '2026-08-24', '2026-09-03', '2026-09-05', '2026-09-07'),
    crop('2026-10-29', '2026-10-29', '2026-11-06', '2026-11-07', '2026-11-18')];
  const b = (flowering_day, planted, o) => ({ flowering_day, planted, batch: 'x', flowering: 0, harvested: 0, destroyed: 0, ...o });
  const batches = [
    b('2026-06-27', '2026-05-19', { harvested: 321 }), b('2026-06-27', '2026-06-25', { harvested: 89 }),
    b('2026-08-26', '2026-07-18', { harvested: 222 }), b('2026-09-01', '2026-07-18', { harvested: 89 }), b('2026-09-05', '2026-07-21', { harvested: 40 }),
    b('2026-10-31', '2026-09-28', { flowering: 81 }), b('2026-10-31', '2026-08-14', { flowering: 92 }), b('2026-11-03', '2026-09-28', { flowering: 90 }),
  ];
  const C = { state: 'flower', flip: '2026-10-29', source: 'typed', H: 63, day: 27, harvestDate: '2026-12-30' };
  const T = CM.tasks(room, C, [], today, []);
  const run = o => CM.runs({ room, C, crops, cropsKnown: true, batches, plans: [], T, today, plantsNow: 263, ...o });
  const R = run();
  assert.deepEqual(R.runs.map(r => [r.n, r.kind]), [[1, 'past'], [2, 'past'], [3, 'past'], [4, 'cur'], [5, 'next']], 'runs are numbered by the crops Metrc has: the current one next, then the planned'); n++;
  const [r1, r2, r3] = R.past;
  assert.deepEqual([r3.flip.d, r3.flip.src, r3.cut.d, r3.cut.src, r3.state, r3.trim.a, r3.trim.z, r3.trim.src], ['2026-08-26', 'metrc', '2026-07-18', 'metrc', 'finished', '2026-11-06', '2026-11-07', 'sheet'],
    "a past run flips on its first day with a tenth of its plants, its clones cut on the planted day half of them had, its trim from the trim sheets"); n++;
  assert.deepEqual([r2.flip.d, r2.cut.d], ['2026-06-27', '2026-05-19'], 'the planted day half the plants had, not the earliest'); n++;
  assert.deepEqual([r1.flip.d, r1.flip.src, r1.cut], ['2026-04-21', 'est', null], 'no batch rows: the flip is worked out from the harvest, and the cut is not known'); n++;
  assert.deepEqual(R.past[2].entered, [{ d: '2026-07-18', n: 311 }, { d: '2026-07-21', n: 40 }], "when its clones were entered in Metrc, most first"); n++;
  const cur = R.cur;
  assert.deepEqual([cur.state, cur.flip.d, cur.flip.src, cur.cut.d, cur.harvest.d, cur.trim.a, cur.trim.z, cur.trim.src],
    ['flowering', '2026-10-29', 'typed', '2026-09-28', '2026-12-30', '2027-01-09', '2027-01-10', 'est'], 'the current run: its cycle, its clones, then the usual dry and trim'); n++;
  assert.deepEqual(R.usual, { dry: 10, trimDays: 2, cutLead: 41, turn: 2, H: 63, veg: 21 }, "this room's usual dry and trim days; clones cut 41 days before the next flip (the calendar's day 24)"); n++;
  const nx = R.next[0];
  assert.deepEqual([nx.flip.d, nx.flip.src, nx.lined, nx.cut.d, nx.cut.src, nx.cut.late, nx.cut.done, nx.state, nx.harvest.d, nx.key],
    ['2027-01-01', 'lined', true, '2026-11-21', 'task', true, false, 'planned', '2027-03-04', 'f20270101'], 'the next run: lined up on this harvest + 2 days, its clones on the calendar'); n++;
  assert.deepEqual(R.align, { k: 'ok', gap: 0 }, 'lined up'); n++;
  assert.equal(run({ room: { ...room, turnover_days: 3 } }).next[0].flip.d, '2027-01-02', 'three days to turn the room over'); n++;
  // plans: a flip set by hand, too early, the current run's own plan, two in the queue
  const P = (k, o) => ({ room_id: 'F9', run_key: k, flip_on: null, cut_by: null, transplant_on: null, plants_per_light: null, zones: [], note: null, ...o });
  const R5 = run({ plans: [P('f20270101', { flip_on: '2027-01-05', zones: [{ zone: 1, slot: 1, strain: 'Pool Party', lights: 4.5 }] })] });
  assert.deepEqual([R5.next[0].flip.d, R5.next[0].lined, R5.next[0].plan.run_key, R5.align.k, R5.align.gap], ['2027-01-05', false, 'f20270101', 'empty', 4], 'a flip set by hand: the room sits empty 4 days'); n++;
  assert.deepEqual([run({ plans: [P('f20270101', { flip_on: '2026-12-28' })] }).align.k, run({ plans: [P('f20270101', { flip_on: '2026-12-28' })] }).align.gap], ['overlap', -4], 'too early: an overlap'); n++;
  const R6 = run({ plans: [P('f20261030')] });
  assert.ok(R6.cur.plan && R6.cur.plan.run_key === 'f20261030' && !R6.next[0].plan, 'a plan made for the run now in flower stays with it'); n++;
  const R7 = run({ plans: [P('f20270305'), P('f20270101', { cut_by: '2026-11-25' })] });
  assert.deepEqual(R7.next.map(r => [r.n, r.flip.d, r.plan.run_key]), [[5, '2027-01-01', 'f20270101'], [6, '2027-03-06', 'f20270305']], 'planned runs queue in flip order, each lined up on the one before'); n++;
  assert.deepEqual([R7.next[0].cut.d, R7.next[0].cut.src, R7.next[1].cut.d, R7.next[1].cut.src], ['2026-11-25', 'plan', '2027-01-24', 'est'], 'a cut day typed on the plan wins; later runs cut 41 days before their flip'); n++;
  // the clones are cut: the calendar's tick
  const T2 = CM.tasks(room, C, [{ room_id: 'F9', cycle: '2026-10-29', task_key: '24|CUT CLONES', status: 'done', done_at: '2026-11-22T17:00:00Z' }], today, []);
  const R8 = run({ T: T2 });
  assert.deepEqual([R8.next[0].state, R8.next[0].cut.done, R8.next[0].cut.late], ['rooting', true, false], 'ticked: the next run is rooting'); n++;
  const st8 = CM.runStages(R8.next[0], today);
  assert.deepEqual(st8.slice(0, 2).map(s => [s.k, s.a, s.z, s.rec]), [['root', '2026-11-21', '2026-11-24', true], ['root', '2026-11-24', '2026-12-09', false]], 'its rooting happened up to today, the rest is planned'); n++;
  assert.ok(run({ cropsKnown: false }).runs.every(r => r.n === null), 'no numbers before the history is read'); n++;
  // the stretches
  const sc = CM.runStages(cur, today);
  assert.deepEqual(sc.map(s => [s.k, s.a, s.z, s.rec]), [['root', '2026-09-28', '2026-10-12', true], ['veg', '2026-10-12', '2026-10-29', true],
    ['flower', '2026-10-29', '2026-11-24', true], ['flower', '2026-11-24', '2026-12-30', false], ['dry', '2026-12-30', '2027-01-09', false], ['trim', '2027-01-09', '2027-01-11', false]],
    'the current run: clones, veg and flower so far happened; the rest of its flower, its dry and its trim are planned'); n++;
  assert.ok(sc[0].est && sc[1].est && !sc[2].est, 'the transplant day is worked out (Metrc has none), the flip is not'); n++;
  // Schedule uses the room calendar for fixed work and a full projected cycle for every later start.
  {
    const calendar = [18,32,45].map(day => ({ day, kind: 'ACTION', text: 'Leaf pull', key: 'pull' + day }));
    const input = { room: { ...room, site: 'S', tasks: [...room.tasks, ...calendar] }, V: { C, T: [
      { src: 'cal', day: 30, date: '2026-12-03', text: 'Light leaf pull', moved: true },
      { src: 'cal', day: 42, date: '2026-12-09', text: 'Final leaf pull', status: 'skipped' }
    ] }, RN: R };
    const saved = JSON.stringify(input), original = CM.crewRoom(input, today), later = CM.crewRoom(input, today, 3);
    {
      const through = CM.forecastThrough(today);
      assert.deepEqual([through, CM.forecastThrough('2027-03-01'), CM.forecastThrough('2028-02-29'),
        CM.forecastThrough('2026-12-13'), CM.forecastThrough('2026-12-14')],
        ['2027-11-23','2028-02-29','2029-02-28','2027-12-12','2027-12-13'],
        'rolling year includes today and ends just before the next anniversary, including leap days'); n++;
      const full = { ...input, through }, row = CM.crewRoom(full,today);
      assert.deepEqual(row.RN.next.map(r=>r.flip.d),['2027-01-01','2027-03-06','2027-05-09','2027-07-12','2027-09-14','2027-11-17'],
        'later starts use the room flower length and turnover even when the final run is partial'); n++;
      ok(row.RN.next.slice(1).every(r=>r.forecast && !r.plan && !r.cut && !r.tr) && row.jobs.every(j=>j.d >= today && j.d <= through) &&
        R.next.length === 1 && JSON.stringify(input) === saved, 'the forecast never extends the saved queue or books work past the last day');
      const blank = { ...nx, flip:null, harvest:null, trim:null };
      const empty = CM.crewRoom({...full,RN:{...R,runs:[blank],next:[blank],cur:null,past:[]}},today);
      ok(!empty.jobs.length && empty.RN.next.length === 1 && !empty.RN.next[0].flip, 'no invented start for an undated room');
      const second = row.RN.next[1], ri = row.RN.runs.indexOf(second), k = second.key;
      const pull = row.jobs.find(j=>j.forecast && j.pull);
      const shifted = CM.crewRoom(full,today,0,{ [pull.pull.key]:-2 },{ delays:{[k]:3},harvests:{[k]:2} });
      const next = shifted.RN.next;
      assert.deepEqual([next[0].flip.d,next[1].flip.d,next[1].harvest.d,next[1].cleaning,next[1].trim.a,next[2].flip.d,next[4].flip.d],
        ['2027-01-01','2027-03-09','2027-05-10','2027-05-11','2027-05-20','2027-05-12','2027-09-17'],
        'only the load delay moves forecast work and later starts, even with a stale harvest offset'); n++;
      assert.deepEqual(shifted.leaves.filter(l=>l.ri===ri).map(l=>[l.day,CM.diff(l.d,l.z)+1]),[[16,2],[32,2],[45,2]],
        'a later forecast uses the room calendar and moves both days of just the selected pull'); n++;
      assert.deepEqual(CM.crewChanges([shifted]),[], 'forecast adjustments never become writes'); n++;
      const pinned = [{ri,kind:'plan',key:k,to:'2027-03-10'}, {ri,kind:'clean',key:'SCHEDULE|CLEAN',to:'2027-05-16'}];
      const manual = CM.crewRoom({...full,forecastEdits:pinned},today,0,{}, {delays:{[k]:3}});
      assert.deepEqual([manual.RN.next[1].flip.d,manual.RN.next[2].flip.d,CM.crewCheck(row,manual,pinned,today)],
        ['2027-03-10','2027-05-17',''], 'manual forecast dates stick and later flower waits for room cleaning'); n++;
      const partial = CM.crewRoom({...full,through:pull.d},today,0,{}, {flex:5});
      ok(partial.jobs.some(j=>j.d===pull.d && j.k==='Leaf pull' && !j.pull) && partial.jobs.every(j=>j.d<=pull.d),
        'a two-day pull crossing the end cannot be optimized as a single day');
      const fixed = {...full,RN:run({plans:[{run_key:nx.key,flip_on:nx.flip.d}]})};
      const hv = row.RN.next[2].harvest.d, flip = CM.addDays(hv,-55);
      const block = {kind:'cur',flip:{d:flip},harvest:{d:hv,last:hv,src:'plan'}};
      const other = {room:{id:'I2',site:'I',harvest_day:56,tasks:[]},through,
        RN:{cur:block,runs:[block],next:[],past:[],usual:{H:56,turn:2}},
        V:{C:{state:'flower',flip,harvestDate:hv},T:[{src:'cal',key:'h',text:'Harvest',date:hv,pinned:true}]}};
      const busy = CM.crewRoom(other,today).jobs, base = CM.crewRoom(fixed,today);
      const answer = CM.crewPlan([fixed,other],today,3,true,0);
      const proposed = CM.crewRoom(fixed,today,0,{},answer);
      ok(CM.crewConflicts([...base.jobs,...busy]).has(hv) && !CM.crewConflicts([...proposed.jobs,...busy]).size &&
        proposed.RN.next[0].flip.d === nx.flip.d && proposed.RN.next[2].flip.d > base.RN.next[2].flip.d,
        'optimizer clears a third-run collision across sites while keeping the saved next start fixed');
      ok(proposed.RN.next.every(r=>CM.diff(r.flip.d,r.harvest.d)+1===R.usual.H && (r.delay || 0)<=3),
        'each suggested load keeps the full cycle through harvest');
      assert.deepEqual(CM.crewPlan([fixed,other],today,0,true,0),{delays:{},pulls:{}},
        'fixed loads leave the collision visible instead of extending the flower cycle'); n++;
      const locked = {...fixed,forecastEdits:[{ri:ri+1,kind:'harvest',key:row.RN.next[2].calendar.harvest.key,to:hv}]};
      assert.deepEqual(CM.crewPlan([locked,other],today,3,true,0),{delays:{},pulls:{}},
        'a pinned harvest cannot be detached from its start by a proposed load shift'); n++;
      // Two turnovers need four days of hold in total. A single three-day
      // hold cannot clear both clusters. Use other sites for the fixed work.
      const blocker = (site,date) => {
        const start = CM.addDays(date,-55);
        const active = {kind:'cur',flip:{d:start},harvest:{d:date,last:date,src:'plan'}};
        return {room:{id:site+'1',site,harvest_day:56,tasks:[]},through,
          RN:{cur:active,runs:[active],next:[],past:[],usual:{H:56,turn:2}},
          V:{C:{state:'flower',flip:start,harvestDate:date},T:[{src:'cal',key:'skip',text:'Leaf pull',date:start,status:'skipped'}]}};
      };
      const cluster = [fixed,blocker('F',second.harvest.d),blocker('I',hv),blocker('O',CM.addDays(hv,2))];
      const several = CM.crewPlan(cluster,today,3,false,0);
      const moved = CM.crewRoom(fixed,today,0,{},several);
      const held = moved.RN.next.slice(1,3);
      ok(held.every(r=>r.delay>0 && r.delay<=3 && CM.diff(r.flip.d,r.harvest.d)+1===R.usual.H) &&
        held[0].delay + held[1].delay === 4, 'the planner can hold two successive loads separately without extending either flower cycle');
      assert.equal(CM.crewConflicts([moved,...cluster.slice(1).map(x=>CM.crewRoom(x,today))].flatMap(x=>x.jobs)).size,0,
        'the two load changes clear both clusters'); n++;
      // The next harvest fits only at +2, the one after that only at +3.
      // Holding the second load by three days works first. Neither changing
      // that hold alone nor adding two more days to the first can finish it.
      const firstHarvest = row.RN.next[0].harvest.d;
      const occupied = [blocker('A',firstHarvest),blocker('B',CM.addDays(firstHarvest,4)),
        blocker('C',CM.addDays(second.harvest.d,1)),blocker('D',CM.addDays(second.harvest.d,5))];
      const balanced = CM.crewPlan([full,...occupied],today,3,true,0);
      const combined = CM.crewRoom(full,today,balanced.delays[room.id],{},balanced);
      assert.deepEqual(combined.RN.next.slice(0,2).map(r=>r.delay),[2,1],
        'rebalance consecutive load delays together while protecting clear days'); n++;
      assert.equal(CM.crewConflicts([...combined.jobs,...occupied.flatMap(x=>CM.crewRoom(x,today).jobs)]).size,0,
        'coordinated loads clear the conflict without pushing it to another room or run'); n++;
    }
    const q = later.RN.next[0];
    assert.deepEqual([original.base, later.movable, later.delay, q.flip.d, q.harvest.d, q.trim.a, q.trim.z],
      ['2027-01-01', true, 3, '2027-01-04', '2027-03-07', '2027-03-17', '2027-03-19'], 'the whole next run moves through its last trim day'); n++;
    assert.deepEqual([q.cut.d, q.tr.d, later.RN.cur.flip.d, JSON.stringify(input)], [nx.cut.d, nx.tr.d, cur.flip.d, saved], 'preview leaves room records and prep dates intact'); n++;
    assert.deepEqual(later.leaves.map(l => [l.day, l.d, l.z]), [[36,'2026-12-03','2026-12-04'], [18,'2027-01-21','2027-01-22'], [32,'2027-02-04','2027-02-05'], [45,'2027-02-17','2027-02-18']],
      'current calendar moves and skips are respected, projected pulls are one-based and cover both crew days'); n++;
    const jobs = (x, k) => x.jobs.filter(j => j.move && j.k === k).map(j => j.d);
    assert.deepEqual([jobs(later,'Harvest'), jobs(later,'Trim')], [['2027-03-07'], ['2027-03-17','2027-03-18','2027-03-19']], 'one harvest day and three trim days, no duplicate marker jobs'); n++;
    assert.deepEqual(jobs(later,'Dry room'), Array.from({ length: 10 }, (_, i) => CM.addDays(q.harvest.d,i)), 'drying capacity is occupied from harvest until the morning trim starts'); n++;
    const key = later.jobs.find(j => j.move && j.pull).pull.key;
    const shifted = CM.crewRoom(input, today, 3, { [key]: 10 });
    const edits = CM.crewChanges([shifted]);
    assert.deepEqual(CM.crewChanges([original]), [], 'no implicit approvals for calculated dates'); n++;
    assert.deepEqual(edits.map(e => [e.kind,e.room,e.key,e.from,e.to,e.cycle]), [
      ['start',room.id,nx.key,'2027-01-01','2027-01-04',undefined],
      ['pull',room.id,'pull18','2027-01-21','2027-01-23','2027-01-04']
    ], 'a delayed start keeps its plan key and leaf moves use the approved cycle'); n++;
    {
      const ri = R.runs.indexOf(cur), next = R.runs.indexOf(nx);
      const stale = { [room.id + ':' + ri]:2, [room.id + ':' + next]:1 };
      const scenario = CM.crewRoom(input,today,2,{ [key]:9 },{ flex:5, harvests:stale });
      const current = scenario.RN.cur, future = scenario.RN.next[0];
      assert.deepEqual([scenario.V.C.harvestDate, current.harvest.d,current.cleaning,current.dryStart,current.trim.a,current.trim.z],
        ['2026-12-30','2026-12-30','2026-12-31','2026-12-31','2027-01-09','2027-01-11'],
        'a room already in flower keeps its harvest, cleaning, drying and trim dates'); n++;
      assert.deepEqual([future.flip.d,future.harvest.d,scenario.leaves.find(l=>l.ri===next).offset],
        ['2027-01-03','2027-03-06',5], 'loading two days later shifts harvest exactly two days, and pull flexibility stops at five'); n++;
      assert.deepEqual(scenario.jobs.filter(j=>j.k==='Dry room' && !j.move && j.d >= cur.harvest.d).map(j=>j.d),
        Array.from({length:10},(_,i)=>CM.addDays(current.harvest.d,i)), 'the dry room is reserved from harvest until trim'); n++;
      assert.deepEqual(CM.crewDiff([original],[scenario],[]).filter(d=>d.kind==='harvest').map(d=>[d.ri,d.source]),
        [[next,'Linked']],'changed harvest dates are linked to the new load, never independent suggestions'); n++;
      const pin = (kind,date) => ({room_id:room.id,cycle:C.flip,task_key:'SCHEDULE|'+kind,status:'open',moved_to:date});
      const pinned = CM.crewRoom({...input,done:[pin('CLEAN','2027-01-03'),pin('DRY','2027-01-04')]},today,2);
      assert.deepEqual([pinned.RN.cur.cleaning,pinned.RN.cur.dryStart], ['2027-01-03','2027-01-04'],'manually pinned downstream dates stay put'); n++;
      for (const status of ['done','progress','skipped']) {
        const immutable = CM.crewRoom({...input,done:[{...pin('HARVEST',null),status}]},today,2,{}, {harvests:stale});
        assert.equal(immutable.RN.cur.harvest.d,cur.harvest.d,'never delay a '+status+' harvest'); n++;
      }
      const wide = CM.crewRoom(input,today,3,{[key]:-8},{flex:5});
      const leaf = wide.leaves.find(l=>l.ri===next);
      assert.deepEqual([leaf.offset,CM.diff(leaf.d,leaf.z)],[-5,1], 'a two-day pull moves earlier as one block'); n++;
      assert.equal(JSON.stringify(input),saved,'load and wider pull scenarios are read-only'); n++;
    }
    const recorded = [{ room_id: room.id, task_key: edits[1].key, cycle: edits[1].cycle, moved_to: edits[1].to, status: 'open' }];
    const applied = CM.crewRoom({ ...input, done: recorded, RN: run({ plans: [{ run_key: nx.key, flip_on: edits[0].to }] }) }, today);
    assert.deepEqual(applied.jobs.map(j => [j.k,j.d]), shifted.jobs.map(j => [j.k,j.d]), 'reloading a saved run and pull preserves every crew and drying date'); n++;
    ok(!applied.movable && !applied.jobs.some(j => j.pull?.key === key), 'approved dates cannot be delayed again');
    const actual = CM.tasks(input.room, { flip: q.flip.d, H: 63 }, recorded, today).find(t => t.key === 'pull18');
    assert.deepEqual([actual.date,actual.moved,actual.status], ['2027-01-23',true,'next'], 'as the run becomes current its real task keeps the approved date'); n++;
    const local = { ...input, room: { ...input.room, tasks: [{ day: 30, text: 'Light leaf pull' },{ day: 42, text: 'Final leaf pull' }] } };
    assert.deepEqual(CM.crewRoom(local,today).leaves.filter(l => l.ri === R.runs.indexOf(nx)).map(l => l.day),[30,42], 'the next cycle uses the actual recurring room calendar'); n++;
    const now = { ...local, V: { C, T: CM.tasks(local.room,C,[],today) } };
    const currentKey = CM.crewRoom(now,today).jobs.find(j => !j.move && j.pull).pull.key;
    {
      const through = CM.forecastThrough(today);
      const renovation = { ...now, through, existingOnly:true };
      const all = CM.crewRoom({ ...now, through },today);
      const held = CM.crewRoom(renovation,today,3,{ [currentKey]:-2 },{ flex:5 });
      ok(!held.movable && !held.RN.next.length && all.RN.next.length > 1 && !held.jobs.some(j => j.move || j.pull || j.forecast),
        'renovation omits the initial automatic load and every later forecast, even with stale suggestions');
      assert.deepEqual(held.jobs.map(j => [j.k,j.d]),all.jobs.filter(j => !j.forecast && !j.move).map(j => [j.k,j.d]),
        'existing pulls and the entire harvest, cleaning, dry room and trim reservations stay fixed'); n++;
      assert.deepEqual(CM.crewChanges([held]),[], 'fixed work cannot produce writes'); n++;
      const booked = CM.crewRoom({ ...renovation, RN:run({plans:[{ run_key:nx.key, flip_on:nx.flip.d }]}) },today,3);
      ok(booked.RN.next.length === 1 && booked.RN.next[0].flip.d === nx.flip.d && !booked.jobs.some(j => j.move || j.pull),
        'an explicitly dated commitment stays on the board without starting a new forecast chain');
      const active = { ...now, through, room:{...now.room,id:'I9',site:'I'} };
      const suggestion = CM.crewPlan([renovation,active],today,3,true,2);
      const moved = CM.crewRoom(active,today,suggestion.delays.I9,suggestion.pulls,suggestion);
      const before = CM.crewConflicts(held.jobs.concat(CM.crewRoom(active,today).jobs));
      const after = CM.crewConflicts(held.jobs.concat(moved.jobs));
      ok(before.has('2026-11-27') && !after.has('2026-11-27') && [...after.keys()].every(d=>before.has(d)) &&
        Object.keys({...suggestion.delays,...suggestion.pulls}).every(k=>k==='I9' || k.startsWith('I9:')),
        'other rooms can work around existing 23rd crew reservations without moving 23rd or creating new overlaps');
    }
    assert.deepEqual(CM.crewChanges([CM.crewRoom(now,today,0,{ [currentKey]: -1 })]), [
      { kind:'pull', room:room.id, key:'30|LIGHT LEAF PULL', cycle:C.flip, from:'2026-11-27', to:'2026-11-26' }
    ], 'a current-cycle leaf move can be approved without creating a future plan'); n++;
    {
      const ri = R.runs.indexOf(cur), cycle = C.flip;
      const edit = (kind,key,to) => ({ room:room.id,ri,kind,cycle,key,to });
      const project = edits => {
        const d = CM.crewDraft(input.room, [], [], edits), T = CM.tasks(d.room,C,d.done,today);
        return CM.crewRoom({ ...d,V:{ C,T }, RN:run({ room:d.room, T, plans:d.plans }) },today);
      };
      const initial = project([]), hv = edit('harvest','63|HARVEST','2027-01-01'), linked = project([hv]);
      assert.deepEqual([linked.RN.cur.harvest.d,linked.RN.cur.cleaning,linked.RN.cur.dryStart,linked.RN.cur.trim.a],
        ['2027-01-01','2027-01-02','2027-01-02','2027-01-11'], 'harvest moves all three unpinned dates'); n++;
      assert.equal(linked.V.T.find(t => t.text === 'TRIM').date,'2027-01-11','the room calendar follows the moved harvest'); n++;
      const pins = [edit('clean','SCHEDULE|CLEAN','2027-01-04'), edit('dry','SCHEDULE|DRY','2027-01-03'),
        edit('trim','73|TRIM','2027-01-16'), edit('leaf','pull32','2026-12-06')];
      const moved = project([...pins,hv]), runNow = moved.RN.cur;
      assert.deepEqual([runNow.cleaning,runNow.dryStart,runNow.trim.a,runNow.trim.z,moved.base],
        ['2027-01-04','2027-01-03','2027-01-16','2027-01-18','2027-01-05'], 'pinned stages stay fixed, cleaning precedes reload and trim stays three days'); n++;
      assert.deepEqual(moved.leaves.filter(l => l.task === 'pull32' && l.ri === ri).map(l => [l.d,l.z]),
        [['2026-12-06','2026-12-07']], 'manual pull dates can exceed two days and preserve duration'); n++;
      ok(moved.jobs.some(j => j.k === 'Dry room' && j.d === '2027-01-01') &&
        !moved.jobs.some(j => j.k === 'Dry room' && j.d === '2027-01-16'), 'dry room reserved from harvest to the new trim even when the display start moved');
      const diff = CM.crewDiff([initial],[linked],[hv]);
      ok(diff.some(d => d.kind === 'harvest' && d.source === 'Manual') &&
        ['clean','dry','trim','plan'].every(k => diff.some(d => d.kind === k && d.source === 'Linked')), 'what changed includes linked movements');
      const plan = { ...edit('plan',nx.key,'2027-01-12'), ri:R.runs.indexOf(nx) }, delayed = project([plan]);
      ok(delayed.RN.next[0].flip.d === plan.to && !CM.crewCheck(initial,delayed,[plan],today), 'a room editor can exceed the automatic delay cap');
      for (const d of [today,CM.addDays(today,-1)]) {
        const invalid = structuredClone(delayed);
        invalid.RN.runs[plan.ri].flip.d = d;
        ok(CM.crewCheck(initial,invalid,[],today).includes('tomorrow'), 'future runs cannot be moved to today or earlier');
      }
      ok(!!CM.crewCheck(initial,project([hv,edit('clean','SCHEDULE|CLEAN',hv.to)]),[],today), 'a pinned cleaning cannot precede or coincide with harvest');
      assert.equal(JSON.stringify(input),saved,'previews do not mutate room dates or task templates'); n++;
    }
    ok(!CM.crewRoom({ ...input, room },today).jobs.some(j => j.pull), 'unmapped estimates never generate task writes');
    assert.deepEqual(jobs(shifted,'Leaf pull').slice(0,2), ['2027-01-23','2027-01-24'], 'a pull can move at most two days relative to its delayed run'); n++;
    ok(later.jobs.every(j => j.move || !j.pull), 'previously rescheduled leaf pulls stay fixed');
    assert.deepEqual([later.RN.cur.cleaning, q.cleaning, jobs(later, 'Cleaning')], ['2026-12-31','2027-03-08',['2027-03-08']],
      'cleaning takes one day after each harvest and moves only with its own run'); n++;
    for (const site of ['S','O','I','F']) assert.equal(jobs(CM.crewRoom({ ...input, room: { ...room, site } }, today), 'Leaf pull').length, 'SO'.includes(site) ? 6 : 3);
    n++;
    for (const RN of [R5, R7, run({ plans: [P('f20270101')] })]) {
      const locked = CM.crewRoom({ ...input, RN }, today, 9);
      ok(!locked.movable && locked.delay === 0 && locked.RN.next[0].flip.d === RN.next[0].flip.d, 'saved and queued plans never slide');
    }
    const early = CM.crewRoom({ ...input, RN: run({ room: { ...room, turnover_days: 1 } }) }, today, -4);
    ok(early.base === '2027-01-01' && !early.delay, 'the day after harvest stays clear for cleaning');
    const manual = CM.crewRoom({ ...input, V: { C, T: [
      { src: 'cal', date: '2027-01-02', text: 'Harvest', moved: true },
      { src: 'cal', date: '2027-01-14', text: 'Trim', moved: true }
    ] } }, today);
    assert.deepEqual([manual.base, manual.trim.d, manual.trim.z, manual.V.C.harvestDate], ['2027-01-04','2027-01-14','2027-01-16','2027-01-02'], 'rescheduled current work stays fixed and constrains the next start'); n++;
    assert.deepEqual(manual.jobs.filter(j => !j.move && j.k === 'Cleaning').map(j => j.d), ['2027-01-03'], 'cleaning follows a moved harvest'); n++;
    const split = { ...R.cur, state: 'drying', harvest: { d: '2026-11-21', last: '2026-11-24' } };
    const cut = CM.crewRoom({ room, V: { C: { state: 'harvested' }, T: [] }, RN: { ...R, runs: [split], cur: split, next: [] } }, '2026-11-25');
    assert.deepEqual(cut.jobs.filter(j => j.k === 'Cleaning').map(j => [j.d, j.move]), [['2026-11-25',false]], 'one fixed cleaning after the last day of a recorded harvest'); n++;
    const lane = CM.ovLane({ ...later.RN, C, trim: later.trim, today, W0: today, W1: '2027-04-01', schedule: true });
    const fromCut = CM.ovLane({ ...later.RN, C, trim: later.trim, today, W0: q.cut.d, W1: '2027-04-01', schedule: true });
    assert.deepEqual(fromCut.marks.map(m => m.k), ['trim', 'trim'], 'Schedule keeps both trims while omitting the in-range clone cut'); n++;
    assert.deepEqual(lane.bars.map(b => b.harvest), ['2026-12-30', '2027-03-07'], 'the two separate harvest cells follow the current and delayed flower spans'); n++;
    assert.deepEqual(later.jobs.filter(j => j.move && j.d === '2027-03-18').map(j => [j.k, j.start]), [['Trim','2027-03-17']], 'a second trim day highlights the trim that began the day before'); n++;
    assert.deepEqual(later.jobs.filter(j => j.d === '2026-12-04').map(j => [j.k, j.start]), [['Leaf pull','2026-12-03']], 'a moved two-day leaf pull retains its first day for conflict selection'); n++;
    assert.deepEqual(lane.marks.filter(m => m.k === 'trim').map(m => m.z), ['2027-01-11','2027-03-19'], 'trim blocks cover every booked day on both runs'); n++;
    const guides = key => CM.ovTaskSpan({ ...lane, leaves: later.leaves }, key);
    assert.equal(guides('b0'), null, 'flower keeps the single-day pointer guide'); n++;
    assert.deepEqual(guides('h1'), { start: '2027-03-07', end: '2027-03-07', until: '2027-03-08' }, 'harvest guides bracket a single date after a preview delay'); n++;
    assert.deepEqual(guides('c1'), { start: '2027-03-08', end: '2027-03-08', until: '2027-03-09' }, 'cleaning guides bracket the next calendar day above drying'); n++;
    assert.deepEqual(guides('l0'), { start: '2026-12-03', end: '2026-12-04', until: '2026-12-05' }, 'leaf pull guides include its second day'); n++;
    assert.deepEqual(guides('d0'), { start: '2026-12-31', end: '2027-01-09', until: '2027-01-09' }, 'a drying bar ends where trim begins'); n++;
    assert.deepEqual(guides('m' + lane.marks.findIndex(m => m.k === 'trim')), { start: '2027-01-09', end: '2027-01-11', until: '2027-01-12' }, 'a trim marker and its caption use the same complete range'); n++;
    const dated = (days, extra) => ({ ...r1, crop: { state: 'trimmed', mainTab: { full: true, end: '2026-10-03' }, ...extra },
      trim: { a: '2026-10-01', z: CM.addDays('2026-10-01', days - 1), src: 'sheet' } });
    const rec = [dated(3), dated(3), dated(2), dated(1, { double: true }), dated(1, { mainTab: { full: false } })];
    const ongoing = { ...r3, trim: { a: today, z: CM.addDays(today, 3), src: 'sheet' } };
    {
      const through = CM.forecastThrough(today);
      const forecast = (id, extra = {}) => CM.crewRoom({ ...input, through, room: { ...input.room, id, site:id[0] }, ...extra }, today, 2);
      for (const [length, ids] of [[1,['IC']], [2,['S1','F1','F2','F3','IA','IB','O1','O2','O3']], [3,['S2','S3','F9']]]) {
        for (const id of ids) {
          const x = forecast(id);
          const runs = [x.RN.cur, ...x.RN.next];
          ok(x.RN.usual.trimDays === length && runs.every(r => CM.diff(r.trim.a,r.trim.z)+1 === length &&
            r.trim.a === CM.addDays(r.harvest.d,10)), id + ' keeps the room trim allowance and drying period across delayed runs');
          const dates = runs.flatMap(r => Array.from({length}, (_,i) => CM.addDays(r.trim.a,i))).filter(d => d <= through);
          assert.deepEqual(x.jobs.filter(j => j.k === 'Trim').map(j => j.d),dates,id + ' books exactly the planned crew days'); n++;
        }
      }
      const booked = ['S2','O1','IC'].map(id => forecast(id));
      const staff = CM.crewBookings(booked.flatMap(x => x.jobs.filter(j => j.k === 'Trim')));
      const start = booked[0].RN.cur.trim.a;
      assert.deepEqual([0,1,2].map(i => {
        const d = CM.addDays(start,i);
        return [staff.byType.get('3+ trims').has(d),staff.doubles.has(d)];
      }),[[true,false],[false,true],[false,false]],'simultaneous one, two and three day trims leave one conflict and one double'); n++;
      const recorded = forecast('IC', { RN:{ ...R, runs:[ongoing,cur,nx] } });
      assert.equal(recorded.jobs.filter(j => j.k === 'Trim' && j.start === today).length,4,
        'the one-day estimate never shortens an actual sheet span'); n++;
      const ri = booked[1].RN.runs.indexOf(booked[1].RN.next[1]);
      const pinned = forecast('O1', { forecastEdits:[{ ri, kind:'trim', to:'2027-05-21' }] });
      assert.deepEqual([pinned.RN.next[1].trim.a,pinned.RN.next[1].trim.z],['2027-05-21','2027-05-22'],
        'a manually rescheduled Olympic trim still reserves two days'); n++;
    }
    const measured = CM.crewRoom({ ...input, RN: { ...R, runs: [...rec, ongoing, cur, nx] } }, today);
    assert.deepEqual([measured.recent, measured.RN.usual.trimDays, jobs(measured,'Trim').length], [[3,3,2],3,3], 'partial, double and ongoing trims do not bias room durations'); n++;
    ok(measured.jobs.filter(j => !j.move && j.k === 'Trim' && j.d < cur.harvest.d).length === 4, 'a recorded trim still in progress overrides its estimated duration');
    const job = (id, d, k = 'Harvest') => ({ id, site: id[0], d, k });
    const opts = (id, d) => [0, 1].map(delay => ({ delay, jobs: [job(id, d + delay)] }));
    const fixed = [job('A', 0)], options = [opts('B', 0), opts('A', 1)];
    assert.deepEqual(CM.crewSuggest(fixed, options).map(t => t.delay), [1,1], 'two linked delays can clear a day even when neither alone can'); n++;
    assert.deepEqual(CM.crewSuggest([...fixed, job('A', 1)], [options[0]]).map(t => t.delay), [0], 'moving a clash one day later is no improvement'); n++;
    const harvest = job('A1', 0), clean = job('A2', 0, 'Cleaning'), trim = job('B1', 0, 'Trim');
    assert.equal(CM.crewConflicts([harvest,trim]).size, 0, 'different rooms can harvest and trim at the same time'); n++;
    assert.equal(CM.crewConflicts([harvest,job('A1',0,'Trim')]).size, 1, 'the same room cannot host both crews'); n++;
    assert.deepEqual(CM.crewConflicts([harvest,trim,clean]).get(0), [harvest,clean], 'only the two conflicting harvest crew tasks turn red'); n++;
    const double = [trim,job('B2',0,'Trim')], triple = [...double,job('C1',0,'Trim')];
    const staffing = CM.crewBookings([harvest,...double]);
    assert.deepEqual([staffing.conflicts.size,staffing.doubles.get(0)], [0,double], 'two different rooms can trim at one site alongside another room’s harvest'); n++;
    assert.deepEqual(CM.crewConflicts([harvest,...double,clean]).get(0), [harvest,clean], 'a staffing heads-up does not hide or join a harvest crew conflict'); n++;
    assert.deepEqual(CM.crewConflicts([harvest,...triple]).get(0), triple, 'three trims across sites flag all three, leaving other crews free'); n++;
    const four = [...triple,job('D1',0,'Trim')];
    assert.deepEqual(CM.crewConflicts(four).get(0), four, 'all trims beyond two are flagged'); n++;
    const duplicate = CM.crewBookings([trim,{ ...trim }]);
    assert.deepEqual([duplicate.conflicts.size,duplicate.doubles.size], [1,0], 'two bookings in the same room remain a conflict'); n++;
    {
      const pulls = ['E1','E2','E3'].map(id => job(id,0,'Leaf pull'));
      const dry = ['F1','F2','G1'].map(id => job(id,0,'Dry room'));
      const later = [job('A1',2),job('B1',2),job('C1',2,'Cleaning'),job('D1',2,'Cleaning')];
      const mixed = [...pulls,clean,harvest,...triple,...dry];
      const {conflicts,byType} = CM.crewBookings([...later,...mixed]);
      assert.deepEqual([...conflicts.keys()],[0,2],'the total counts a day with multiple types only once'); n++;
      assert.deepEqual([...byType.get('Harvest + cleaning').keys()],[0,2],'multiple pairs count once and dates are sorted'); n++;
      assert.deepEqual(byType.get('2+ leaf pulls').get(0),pulls,'three simultaneous pulls are a single day with three tasks'); n++;
      assert.deepEqual(byType.get('Dry room').get(0),dry.slice(0,2),'only competing bookings at the same site appear in the dry room group'); n++;
      assert.deepEqual(byType.get('3+ trims').get(0),triple,'the trim filter omits simultaneous drying and other crew conflicts'); n++;
      assert.deepEqual(byType.get('2+ harvests').get(2),later.slice(0,2),'duplicate harvest days isolate harvests'); n++;
      assert.deepEqual(byType.get('2+ cleanings').get(2),later.slice(2),'duplicate cleaning days isolate cleanings'); n++;
      for (const [name,task] of [['Harvest + leaf pull',harvest],['Leaf pull + cleaning',clean]]) {
        for (const order of [mixed,mixed.slice().reverse()]) {
          const selected = CM.crewBookings(order).byType.get(name).get(0);
          assert.deepEqual(new Set(selected),new Set([...pulls,task]),name + ' depends on the pair, independent of room order'); n++;
        }
      }
      ok(duplicate.byType.get('Same room').has(0) && [...staffing.byType.values()].every(days => !days.size),
        'a same-room exclusion is distinct from a double trim staffing notice');
    }
    for (const k of ['Harvest','Cleaning','Leaf pull'])
      assert.equal(CM.crewConflicts([harvest,job('A2',0,k)]).size, 1, k + ' shares the harvest crew across rooms');
    n++;
    const keepFree = [job('A', 1), job('A', 2), job('A', 4)];
    const moves = [[{ delay: 0, jobs: [job('B', 1), job('B', 2)] }, { delay: 2, jobs: [job('B', 3), job('B', 4)] }]];
    assert.deepEqual([CM.crewSuggest(keepFree, moves)[0].delay, CM.crewSuggest(keepFree, moves, true)[0].delay], [2, 0],
      'No new overlap days rejects a net improvement if another date would become a conflict'); n++;
    assert.equal(CM.crewSuggest(fixed, options, true)[0].delay, 1, 'joint shifts can still clear a conflict without using new days'); n++;
    const other = { ...original, id: 'B', movable: false, jobs: [job('B', original.RN.next[0].trim.z, 'Trim')] };
    const third = { jobs: [job('C', original.RN.next[0].trim.z, 'Trim')] };
    assert.deepEqual([CM.crewDelays([original,other],3),CM.crewClear([original,other]).delays,CM.crewPreview([original,other],3,true,2)],
      [{},{},{ delays:{}, pulls:{} }], 'a double trim alone never shifts a start or leaf pull'); n++;
    assert.deepEqual(CM.crewDelays([original,other,third], 3), { [room.id]: 3 }, 'the last trim day still matters beyond the visible dates, and the shortest clear shift wins'); n++;
    assert.deepEqual(CM.crewClear([original,other,third]).delays, { [room.id]: 3 }, 'the search covers the entire trim even when its last day is off screen'); n++;
    const future = (id, site, d, k = 'Harvest') => ({ id, delay: 0, movable: true, jobs: [{ id, site, d, k, move: true }] });
    const day = n => CM.addDays('2027-01-01', n);
    {
      const light = CM.crewRoom({ ...input, room:{...room,id:'IC',site:'I'} },today);
      const cut = light.jobs.find(j=>j.k==='Harvest');
      const pull = job('other',cut.d,'Leaf pull');
      const shared = CM.crewBookings([cut,pull]);
      ok(cut.short && light.jobs.every(j=>!j.short || j.k==='Harvest') &&
        !CM.crewRoom({ ...input, room:{...room,id:'IA',site:'I'} },today).jobs.some(j=>j.short),
        'only the small room harvest has the shared-day exception');
      assert.deepEqual([shared.extra,shared.conflicts.size,shared.shared.get(cut.d)],[0,0,[cut,pull]],
        'one other room can share the short harvest day with a staffing note'); n++;
      ok(!shared.byType.get('Harvest + leaf pull').size,'a permitted shared day adds no conflict to the type counts');
      const crowded = CM.crewBookings([cut,pull,job('another',cut.d,'Cleaning')]);
      assert.deepEqual([crowded.extra,crowded.conflicts.size,crowded.shared.size],[1,1,0],
        'a third traveling job still needs extra staff'); n++;
      const clean = light.jobs.find(j=>j.k==='Cleaning');
      ok(CM.crewConflicts([clean,{...pull,d:clean.d}]).size && CM.crewConflicts([cut,{...pull,id:cut.id}]).size,
        'small room cleaning and same-room exclusions remain in force');
      const dry = [job('IC',cut.d,'Dry room'),job('IA',cut.d,'Dry room')];
      assert.deepEqual(CM.crewConflicts([cut,pull,...dry]).get(cut.d),dry,'sharing never masks drying conflicts'); n++;
      const other = future('other','F',cut.d,'Leaf pull');
      assert.deepEqual(CM.crewPreview([{jobs:[cut]},other],3,true,0).delays,{},
        'a short harvest alone is no reason to postpone a run'); n++;
    }
    {
      const a = { ...job('F1',day(1),'Leaf pull'),pull:{key:'a',min:0,max:1} };
      const b = { ...job('I1',day(2),'Leaf pull'),pull:{key:'b',min:0,max:1} };
      const chain = [{jobs:[job('S1',day(1)),a,b]}];
      assert.deepEqual(CM.crewPreview(chain,0,true,1).pulls,{a:1,b:1},
        'move a clear pull too when it is the only way to make room for another'); n++;
      const starts = [future('A','A',day(1)),future('B','B',day(2)),{jobs:[job('C',day(1))]}];
      assert.deepEqual(CM.crewPreview(starts,1,true,0).delays,{A:1,B:1},'compare coordinated starts across rooms'); n++;
      const fixed = jobs => [{ jobs }];
      const bottleneck = [fixed([job('S1',day(0)),job('I1',day(0),'Cleaning')]),
        fixed([job('F2',day(8)),job('S2',day(9)),{...a,d:day(8)}]),
        fixed([job('S1',day(0),'Dry room'),job('I2',day(8),'Trim'),{...job('IC',day(8)),short:true}])];
      assert.deepEqual(CM.crewCapacity(bottleneck),{extra:2,spans:[
        {from:day(0),to:day(0),need:2,days:1},{from:day(8),to:day(9),need:3,days:2}]},
        'independent shortages add without counting overlapping windows twice or charging for other crews'); n++;
      bottleneck[1].push({jobs:[job('F2',day(9)),job('S2',day(10)),{...a,d:day(9)}]});
      assert.equal(CM.crewCapacity(bottleneck).extra,1,'a later run widens the possible window before a minimum is claimed'); n++;
      const tight = [{jobs:[a,b,job('C',day(1)),job('D',day(2)),job('E',day(3))]}];
      assert.deepEqual(CM.crewPreview(tight,0,true,1).pulls,{},'protected search cannot move a conflict onto a clear day'); n++;
    }
    {
      // Both rooms are already in flower. Even an unpinned harvest stays on schedule.
      const currentRoom = (id,pinned) => {
        const flip=day(-50), harvestDate=day(5);
        const r={kind:'cur',flip:{d:flip},harvest:{d:harvestDate,last:harvestDate,src:'plan'}};
        return {room:{id,site:id[0],harvest_day:56,tasks:[]},RN:{cur:r,runs:[r],next:[],past:[],usual:{H:56,turn:2}},
          V:{C:{state:'flower',flip,harvestDate},T:[{src:'cal',key:'h',text:'Harvest',date:harvestDate,pinned}]}};
      };
      const pair=[currentRoom('F1',true),currentRoom('I1',false)];
      for (const cap of [0,1,2,3]) {
        assert.deepEqual(CM.crewPlan(pair,day(0),cap,true,5),{delays:{},pulls:{}},
          'a '+cap+'-day hold applies only to future loads'); n++;
      }
      const fixedJobs = pair.flatMap(x=>CM.crewRoom(x,day(0)).jobs);
      assert.deepEqual([...CM.crewConflicts(fixedJobs).keys()],[day(5),day(6)],
        'overlapping harvests and cleaning stay visible for crew planning'); n++;
      for (const limit of [3,4,5]) {
        const pull={key:'window',min:-5,max:5};
        const jobs=[{...job('S1',day(8),'Leaf pull'),pull}];
        for(let i=-5;i<limit;i++) jobs.push(job('F1',day(8+i)));
        assert.deepEqual(CM.crewPreview([{jobs}],0,true,limit-1).pulls,{},'smaller pull window leaves a blocked task alone'); n++;
        assert.deepEqual(CM.crewPreview([{jobs}],0,true,limit).pulls,{window:limit},'the planner considers the outer day of a ±'+limit+' day window'); n++;
      }
    }
    const booked = { jobs: [job('A',day(0),'Trim'),job('B',day(0),'Trim'),job('B',day(1),'Trim')] };
    const extraTrim = [booked,future('C','C',day(0),'Trim')];
    assert.deepEqual([CM.crewClear(extraTrim).delays,CM.crewDelays(extraTrim,3,true),CM.crewPreview(extraTrim,3,true,2).delays],
      [{ C:1 },{ C:1 },{ C:1 }], 'a third trim can move onto a single trim even with no new overlap days checked'); n++;
    const tied = [future('A','A',day(0)), future('B','B',day(0)), { jobs: [job('C',day(11),'Trim')] }];
    tied[1].jobs.push({ ...job('B',day(10),'Trim'), move:true });
    for (const order of [tied,tied.slice().reverse()]) {
      assert.deepEqual([CM.crewClear(order,1).delays,CM.crewDelays(order,1,true),CM.crewDelays(order,1),CM.crewPreview(order,1,true,2).delays],
        [{ A:1 },{ A:1 },{ A:1 },{ A:1 }], 'prefer fewer double trims for equal delays regardless of room order'); n++;
    }
    // Room evidence and timesheet activity are independent. A checkoff may happen on another LA date.
    {
      const clock = { from:day(0), through:day(5), days:[
        { site:'S', day:day(1), sources:['gusto'] }, { site:'S', day:day(2), sources:['sheet'] },
        { site:'S', day:day(4), sources:['open'] }, { site:'F', day:day(2), sources:['check'] }
      ] };
      const task = { key:'p', date:day(1), status:'done', doneAt:day(4)+'T03:00:00Z' };
      const run = { kind:'cur', harvest:{ d:day(7), src:'plan' }, calendar:{ pulls:[task], harvest:{} } };
      const row = { room:{ site:'S', id:'S1', name:'One' }, RN:{ cur:run, runs:[run] }, V:{ C:{} },
        leaves:[{ ri:0, task:'p', d:day(1), z:day(2) }] };
      const saved = JSON.stringify([row,clock]);
      const [leaf] = CM.crewChecks([row],clock);
      assert.deepEqual([leaf.record,leaf.evidence],['Checked off 1/4',[
        { d:day(1),sources:['gusto'] },{ d:day(2),sources:['sheet'] },{ d:day(3),sources:[],tick:true }
      ]], 'two days of crew activity stay distinct from a later room checkoff'); n++;
      assert.equal(JSON.stringify([row,clock]),saved,'checking timesheets never changes room dates or time records'); n++;
      task.status='open';
      const other = { ...row, room:{ site:'F', id:'F2', name:'Two' } };
      const recent = CM.crewChecks([row,other],clock);
      assert.deepEqual(recent.map(t=>[t.record,t.evidence.map(e=>e.sources)]),
        [['No room confirmation',[['gusto'],['sheet']]], ['No room confirmation',[[],['check']]]],
        'same-site time cannot verify a specific room and another site never supplies a match'); n++;
      task.status='skipped';
      assert.deepEqual(CM.crewChecks([row],clock),[],'skipped pulls and future harvests do not need checking'); n++;
      run.harvest = { d:day(1), last:day(4), src:'metrc' };
      run.kind='past';
      run.calendar.harvest={ status:'done', doneAt:day(4)+'T03:00:00Z' };
      const [record] = CM.crewChecks([row],clock);
      assert.deepEqual([record.record,record.evidence.map(e=>[e.d,e.sources])],['Metrc harvest · Checked off 1/4',
        [[day(1),['gusto']],[day(4),['open']],[day(3),[]]]], 'Metrc dates remain authoritative even without closed shifts or with gaps'); n++;
    }
    const block = { jobs: [job('A',day(0)), job('B',day(0)), job('C',day(1))] };
    const preview = [block, future('x','A',day(0)), future('y','B',day(2))];
    assert.deepEqual(CM.crewClear(preview, 2), { delays: { x: 2, y: 1 }, limit: 2, complete: true },
      'Auto keeps future work off already conflicting dates and moves a second room to get the smallest maximum delay'); n++;
    assert.deepEqual(CM.crewClear(preview, 1), { delays: null, complete: true }, 'a short limit cannot falsely report a clear plan'); n++;
    assert.deepEqual(CM.crewClear([block, future('x','C',day(0),'Trim')]).delays, {}, 'a trim can use a different room on a day with a fixed harvest crew conflict'); n++;
    const sameSite = [{ jobs: [job('A1',day(0),'Leaf pull'), job('B1',day(1),'Trim')] },future('A2','A',day(0),'Cleaning')];
    assert.deepEqual([CM.crewDelays(sameSite, 3, true), CM.crewClear(sameSite).delays], [{ A2: 1 },{ A2: 1 }],
      'both planners move cleaning away from a same-site leaf pull and allow it alongside another room’s trim'); n++;
    const drying = { jobs: [job('A1',day(0),'Dry room'),job('A1',day(1),'Trim')] };
    const dryRun = id => future(id,id[0],day(0),'Dry room');
    assert.deepEqual(CM.crewPreview([drying,dryRun('A2')],3,true,2).delays, { A2: 1 }, 'one drying room per site is available again on trim day one'); n++;
    assert.deepEqual(CM.crewPreview([drying,dryRun('B2')],3,true,2).delays, {}, 'other sites have their own drying rooms'); n++;
    {
      const reservation = (id, start) => ({ jobs:Array.from({length:10},(_,i)=>job(id,day(start+i),'Dry room')) });
      const sites = [reservation('A1',0),reservation('B1',0),reservation('C1',4)];
      const load = { ...future('A2','A',day(7),'Dry room'), jobs:reservation('A2',7).jobs.map(j=>({...j,move:true})) };
      const byDay = CM.crewBookings([...sites,load].flatMap(x=>x.jobs)).byType.get('Dry room');
      assert.deepEqual([...byDay].map(([d,js])=>[d,...js.map(j=>j.id)]),[7,8,9].map(i=>[day(i),'A1','A2']),
        'three days of dry room overlap involve only the two rooms at the same facility'); n++;
      assert.deepEqual(CM.crewPreview([...sites,load],3,true,2).delays,{A2:3},
        'start on the first free day at the site even while a different facility is still drying'); n++;
    }
    const pull = { key: 'p', min: -2, max: 2 };
    const pair = [4,5].map(i => ({ ...job('S1',day(i),'Leaf pull'), pull }));
    const collision = [{ jobs: [...pair,job('A1',day(4),'Cleaning'),job('B1',day(5))] }];
    assert.deepEqual(CM.crewPreview(collision,0,true,2), { delays: {}, pulls: { p: -2 } }, 'a conflicting two-day leaf pull moves as one block without delaying starts'); n++;
    const single = { ...job('F1',day(4),'Leaf pull'), pull: { ...pull, key: 'single' } };
    const linked = [{ jobs: [single,...collision[0].jobs,job('B2',day(7))] }];
    assert.deepEqual(CM.crewPreview(linked,0,true,2).pulls, { p: -2, single: 2 }, 'a one-day pull leaves the only two-day opening for the other room'); n++;
    assert.deepEqual(CM.crewPreview(collision,3,true,0).pulls, {}, 'fixed pulls stay locked'); n++;
    assert.deepEqual(CM.crewPreview([{ jobs: pair }],3,true,2).pulls, {}, 'a pull without a conflict stays in place'); n++;
    const busy = { jobs: Array.from({ length: 4 }, (_, i) => job('A',day(i))) };
    assert.equal(CM.crewClear([busy, future('x','B',day(0))],42).delays, null, 'a clear start beyond three days is never suggested'); n++;
    const long = CM.crewRoom(input, today, CM.CREW_LIMIT + 1);
    assert.deepEqual([long.delay, long.RN.next[0].trim.z, long.RN.next[0].cut.d, JSON.stringify(input)],
      [3, CM.addDays(original.RN.next[0].trim.z, 3), nx.cut.d, saved], 'manual previews stay within three days and move through trim without changing prep or source data'); n++;
  }
  // Room lanes retain the original run, history and stage semantics.
  {
    const L = CM.ovLane({ runs: R.runs, cur: R.cur, C, trim: { d: '2027-01-09', st: '' }, today, W0: '2026-11-16', W1: '2027-02-08' });
    assert.deepEqual(L.bars.map(b => [b.k, b.a, b.z, b.run]), [['fl', '2026-10-29', '2026-12-31', 4], ['pl', '2027-01-01', '2027-03-05', 5]],
      'the run in flower through its harvest day, then the next run (dashed) from its flip; the runs before it end before the window'); n++;
    assert.deepEqual([L.bars[0].txt[0], L.bars[1].txt[0]], [['Run 4 \u00b7 day 27 of 63', 'harvest Wed 12/30'], ['Run 5 \u00b7 flip Fri 1/1', 'harvest 3/4']], 'their words, longest first'); n++;
    assert.deepEqual(L.dry, [{ a: '2026-12-31', z: '2027-01-09', done: false, ri: 3 }], 'a dry line from the day after the harvest to the trim, with its run'); n++;
    assert.deepEqual([L.bars.map(b => b.ri), L.marks.map(m => m.ri)], [[3, 4], [3, 4]], "each bar and mark knows its run (for its card)"); n++;
    assert.deepEqual(L.marks.map(m => [m.k, m.d, m.st, m.txt[0]]), [['trim', '2027-01-09', '', 'trim Sat 1/9'], ['cut', '2026-11-21', 'late', 'clone cut Sat 11/21 \u00b7 overdue']],
      "the trim, and the next run's clone cut overdue as the Overview had it"); n++;
    assert.deepEqual(CM.ovTaskSpan(L, 'm1'), { start: '2026-11-21', end: '2026-11-21', until: '2026-11-22' }, 'clone cut labels point to their one-day marker'); n++;
    const Ll = CM.ovLane({ runs: R.runs, cur: R.cur, C, trim: { d: '2027-01-09', st: '' }, today: '2027-01-01', W0: '2026-12-21', W1: '2027-03-15' });
    assert.deepEqual(Ll.bars.filter(b => b.ri === 3 && b.harvest).map(b => b.harvest), ['2027-01-01'], 'one overdue harvest bubble on the day booked for the crew'); n++;
    assert.deepEqual([Ll.bars.filter(b => b.k !== 'pl').map(b => [b.k, b.a, b.z]), Ll.bars[0].txt[0][1], Ll.dry, Ll.marks.map(m => m.k)],
      [[['fl', '2026-10-29', '2026-12-31'], ['late', '2026-12-31', '2027-01-02']], 'harvest Wed 12/30 \u00b7 overdue', [{ a: '2027-01-02', z: '2027-01-09', done: false, ri: 3 }], ['trim']],
      'still in flower past its harvest day: a red stretch through today, the harvest overdue, the dry from tomorrow, the cut before the window'); n++;
    const hr = { n: 4, kind: 'cur', state: 'drying', flip: { d: '2026-10-29' }, harvest: { d: '2026-12-30', last: '2026-12-30' }, trim: { a: '2027-01-09', z: '2027-01-10', src: 'est' } };
    const Lh = CM.ovLane({ runs: [hr], cur: hr, C: { state: 'harvested', flip: '2026-10-29', H: 63, lastHarvest: { day: '2026-12-30' } }, trim: { d: '2027-01-08', st: 'done' }, today: '2027-01-12', W0: '2026-12-28', W1: '2027-03-22' });
    assert.deepEqual([Lh.bars.map(b => [b.k, b.z, b.txt[0][1]]), Lh.dry, Lh.marks.map(m => m.txt[0])], [[['hd', '2026-12-31', '\u2713 harvested 12/30']], [{ a: '2026-12-31', z: '2027-01-08', done: true, ri: 0 }], ['\u2713 trimmed 1/8']],
      'a harvested run: grey through its harvest, its trim done as the Overview has it'); n++;
    // (2026-12-10, Gianni: "there should be more historical data as well", "Trim, drying, clone cuts need to stand out more")
    // further back, the past runs: their drying, their trims over their days on the sheets, and every run's clone cut
    const Lp = CM.ovLane({ runs: R.runs, cur: R.cur, C, trim: { d: '2027-01-09', st: '', z: '2027-01-10' }, today, W0: '2026-05-04', W1: '2027-02-08' });
    assert.deepEqual(Lp.bars.map(b => [b.k, b.ri]), [['hd', 0], ['hd', 1], ['hd', 2], ['fl', 3], ['pl', 4]], 'the past runs harvested (grey) before the run in flower'); n++;
    assert.deepEqual(Lp.dry.map(d => [d.a, d.z, d.done]), [['2026-06-23', '2026-07-02', true], ['2026-08-25', '2026-09-03', true], ['2026-10-30', '2026-11-06', true], ['2026-12-31', '2027-01-09', false]],
      "each run's drying, from the day after its harvest to its trim"); n++;
    assert.deepEqual(Lp.marks.filter(m => m.k === 'trim').map(m => [m.d, m.z, m.st]), [['2026-07-02', '2026-07-03', 'done'], ['2026-09-03', '2026-09-05', 'done'], ['2026-11-06', '2026-11-07', 'done'], ['2027-01-09', '2027-01-10', '']],
      "each trim over its days: the sheets' first to last, the one to come its worked-out days"); n++;
    assert.deepEqual(Lp.marks.filter(m => m.k === 'cut').map(m => [m.d, m.st, m.ri, m.txt[0]]),
      [['2026-05-19', 'done', 1, '\u2713 clones cut 5/19'], ['2026-07-18', 'done', 2, '\u2713 clones cut 7/18'], ['2026-09-28', 'done', 3, '\u2713 clones cut 9/28'], ['2026-11-21', 'late', 4, 'clone cut Sat 11/21 \u00b7 overdue']],
      "every run's clone cut: Metrc's for the runs in the room or past, the next run's as the calendar has it"); n++;
  }
  { // the crew's HARVEST check-off (Gianni, 2026-12-18, of 25th Room 2's grower: "we harvested in the 8th of this month and trim
    // start today 18, for some reason it says it starts on the 19. We dry for 10 days and not 11 days"; Metrc dated it 12/9)
    assert.deepEqual(CM.harvestChecks([{ room_id: 'F9', cycle: '2026-10-07', task_key: '63|HARVEST', status: 'done', done_at: '2026-12-09T00:43:38Z' },
      { room_id: 'F9', cycle: '2026-08-01', task_key: '58|Harvest', status: 'done', done_at: '2026-09-27T18:00:00Z' }, { room_id: 'F9', cycle: '2026-12-11', task_key: '63|HARVEST', status: 'skipped', done_at: '2026-12-12T00:00:00Z' },
      { room_id: 'F8', cycle: '2026-10-07', task_key: '63|HARVEST', status: 'done', done_at: '2026-12-01T20:00:00Z' }, { room_id: 'F9', cycle: '2026-10-07', task_key: '5|DR ZYMES', status: 'done', done_at: '2026-10-12T20:00:00Z' }], 'F9'),
      ['2026-12-08', '2026-09-27'], "a room's HARVEST check-offs, in LA days (4:43 PM on 12/8, not UTC's 12/9); skipped ones, other rooms and other tasks are not"); n++;
    const hv9 = crop('2026-12-09', '2026-12-09', null, null, null, { state: 'drying', full: false }), C12 = { state: 'flower', flip: '2026-12-11', source: 'typed', H: 63, day: 8, harvestDate: '2027-02-11' };
    const base = { room, C: C12, crops: crops.concat([hv9]), cropsKnown: true, batches, plans: [], T: CM.tasks(room, C12, [], '2026-12-18', []), today: '2026-12-18', plantsNow: 263 };
    const last = R => R.past[R.past.length - 1], hvT = r => [r.harvest.d, r.harvest.last, r.harvest.metrc || '', r.trim.a, r.trim.z];
    assert.deepEqual([hvT(last(CM.runs(base))), hvT(last(CM.runs({ ...base, cutDays: ['2026-12-08'] }))), hvT(last(CM.runs({ ...base, cutDays: ['2026-11-30', '2026-12-10'] }))), hvT(last(CM.runs({ ...base, cutDays: ['2026-12-04'] })))],
      [['2026-12-09', '2026-12-09', '', '2026-12-19', '2026-12-20'], ['2026-12-08', '2026-12-08', '2026-12-09', '2026-12-18', '2026-12-19'], ['2026-12-09', '2026-12-09', '', '2026-12-19', '2026-12-20'],
        ['2026-12-04', '2026-12-04', '2026-12-09', '2026-12-14', '2026-12-15']],
      "harvest checked off before Metrc's day (up to a week, a weekend's late entry): cut then, 10 days' drying from it; 9 days before, or after, is another day's"); n++;
    const Ch = { state: 'harvested', flip: '2026-10-07', source: 'typed', H: 63, lastHarvest: { day: '2026-12-09', plants: 263 } };
    const hc = CM.runs({ ...base, C: Ch, T: CM.tasks(room, Ch, [], '2026-12-12', []), today: '2026-12-12', cutDays: ['2026-12-08'] });
    const hn = CM.runs({ ...base, crops: crops.slice(0, 2), C: Ch, T: CM.tasks(room, Ch, [], '2026-12-12', []), today: '2026-12-12', cutDays: ['2026-12-08'] });
    assert.deepEqual([hvT(hc.cur), hc.cur.state, hvT(hn.cur)], [['2026-12-08', '2026-12-08', '2026-12-09', '2026-12-18', '2026-12-19'], 'drying', ['2026-12-08', '2026-12-08', '2026-12-09', '2026-12-18', '2026-12-19']],
      "the room just cut, from the harvest copy or (before it has it) Metrc's plants: the check-off still leads"); n++;
    // checked off before Metrc has any harvest: the run in the room is cut that day (Gianni to the grower, 2026-12-18: "I'll
    // just make it prioritize what you guys enter over Metrc"); a tick more than a week before the calendar's harvest is a slip
    const live = (today, cutDays) => CM.runs({ ...base, crops, C, T, today, cutDays }).cur, lv = r => [r.state, r.harvest.d, r.harvest.src, !!r.harvest.ticked, r.late, r.trim.a];
    assert.deepEqual([lv(live('2026-12-31', ['2026-12-29'])), lv(live('2026-12-30', ['2026-12-20'])), lv(live('2027-01-02', [])), lv(live('2026-12-25', ['2026-12-24']))],
      [['drying', '2026-12-29', 'metrc', true, false, '2027-01-08'], ['flowering', '2026-12-30', 'plan', false, false, '2027-01-09'], ['flowering', '2027-01-02', 'plan', false, true, '2027-01-12'],
        ['drying', '2026-12-24', 'metrc', true, false, '2027-01-03']],
      "HARVEST checked off while Metrc still shows the plants in flower: drying from the check-off, trim 10 days on, never late; a tick 10 days early is a slip"); n++;
    ok(/r\.harvest\.ticked \? r\.harvest\.d : null/.test(html) && /marked complete in the app, not in Metrc yet/.test(html), "the run line says a harvest marked complete before Metrc has it");
    ok(/else if \(r\.harvest && r\.harvest\.ticked\) h \+= `<div class="rn-mt">\$\{esc\(`Harvest marked complete in the app, not in Metrc yet/.test(html), "a run card with a harvest marked complete before Metrc has it doesn't say Metrc harvested it");
    ok(/cutDays: CM\.harvestChecks\(S\.done, room\.id\)/.test(html) && /cutDays:CM\.harvestChecks\(done,room\.id\)/.test(html), 'the room pages and the evaluators\' timeline pass the check-offs');
    // every page follows the check-off and a moved TRIM (Gianni, 2026-12-18: "1 yes", to fixing the gaps so every page shows the
    // same harvest and trim dates: checked off two days early, the Overview still said "Harvest in 2 days" and the TRIM task
    // stayed 10 days after the planned harvest; a TRIM moved to 12/26 left the Runs card at 12/28)
    const hk = day => ({ room_id: 'F9', cycle: '2026-10-29', task_key: '63|HARVEST', status: 'done', done_at: day + 'T20:00:00Z' });
    const trimOn = (done, Cx, td) => CM.tasks(room, Cx || C, done, td || '2026-12-29', []).find(t => /^TRIM/.test(t.text)).date;
    const pinT = { room_id: 'F9', cycle: '2026-10-29', task_key: '73|TRIM', status: 'open', moved_to: '2027-01-12' };
    const Chv = { state: 'harvested', flip: '2026-10-29', source: 'typed', H: 63, lastHarvest: { day: '2026-12-29', plants: 263 } };
    assert.deepEqual([trimOn([]), trimOn([hk('2026-12-28')]), trimOn([hk('2026-12-19')]), trimOn([hk('2026-12-28'), pinT]), trimOn([hk('2026-12-28')], Chv, '2026-12-31'), trimOn([hk('2026-12-30')], Chv, '2026-12-31')],
      ['2027-01-09', '2027-01-07', '2027-01-09', '2027-01-12', '2027-01-07', '2027-01-09'],
      "the calendar's TRIM is 10 days after a HARVEST check-off (a week early at most; once Metrc has the harvest, only one before Metrc's day), never over a moved TRIM"); n++;
    const tz = done => { const r = run({ T: CM.tasks(room, C, done, today, []) }).cur; return [r.trim.a, r.trim.z, r.trim.src]; }, z2 = d => CM.addDays(d, R.usual.trimDays - 1);
    assert.deepEqual([tz([]), tz([{ room_id: 'F9', cycle: '2026-10-29', task_key: '73|TRIM', status: 'open', moved_to: '2027-01-07' }]),
      tz([{ room_id: 'F9', cycle: '2026-10-29', task_key: '73|TRIM', status: 'done', done_at: '2026-11-24T18:00:00Z' }])],
      [['2027-01-09', z2('2027-01-09'), 'est'], ['2027-01-07', z2('2027-01-07'), 'cal'], ['2027-01-09', z2('2027-01-09'), 'cal']],
      "the run's trim follows the calendar's TRIM once it is moved, started or done, so the Runs card shows the Overview's day"); n++;
    const tk = run({ today: '2026-12-29', cutDays: ['2026-12-28'] }), ki = tk.runs.indexOf(tk.cur);
    const Lk = CM.ovLane({ runs: tk.runs, cur: tk.cur, C: { ...C, lastHarvest: { day: '2026-10-29', plants: 300 } }, trim: { d: '2027-01-07', st: '' }, today: '2026-12-29', W0: '2026-12-01', W1: '2027-02-08' });
    assert.deepEqual([CM.runCut(tk), CM.runCut(R), Lk.bars.filter(b => b.ri === ki).map(b => [b.k, b.z]), Lk.dry.filter(d => d.ri === ki).map(d => [d.a, d.z])],
      ['2026-12-28', null, [['hd', '2026-12-29']], [['2026-12-29', '2027-01-07']]],
      "the Overview's timeline: a run checked off is harvested that day (never the room's last Metrc harvest, the run before's), drying to its trim"); n++;
    ok(/hv = ck \? \{ d: ck, st: 'done' \}/.test(html) && /function ovxDay\(C, today, ck\)/.test(html) && /if \(C\.state === 'flower' && !ck\)/.test(html) && /x\.V\.C\.state === 'flower' && !CM\.runCut\(x\.RN\)/.test(html),
      "the Overview's harvest and day cells, the room's pill and the facility's in-flower count follow a check-off");
    ok(/const ck = live \? runCut\(RN\) : null/.test(html) && /&& !\(current && r\.harvest\.ticked\)\) \{/.test(html) && /r === RN\.cur && !\(r\.harvest && r\.harvest\.ticked\);/.test(html),
      "the Schedule: a room checked off was cut that day, its harvest is never rolled to today, and its table says harvested");
    ok(/const nowBig = \(C, RN\) => `Harvested \$\{CM\.runCut\(RN\)/.test(html) && /CM\.runCut\(RN\) \? ` · Metrc has /.test(html), "the room's run line: the check-off day, Metrc's beside it when Metrc has another");
    ok(/S\.rnStrip && S\.rnStrip\.room === V\.room\.id\) strip\.scrollLeft = S\.rnStrip\.left/.test(html), 'the run cards keep their place through a save or a re-read');
  }
  const old = CM.runs({ room, C, crops: [crop('2026-03-01', '2026-03-01', null, null, '2026-03-30')], cropsKnown: true, batches: [], plans: [], T, today });
  assert.deepEqual(CM.runStages(old.past[0], today).map(s => s.k), ['flower'], 'a past run the trim sheets lack: no dry or trim drawn'); n++;
  // review fixes (2026-11-24): a part cut early stays with the run in flower; plans keep their own run; the history's
  // trim verdict; a late harvest; a flip from the plan's own day; the clones' tick day; veg once transplanted
  const Cl = { ...C, day: 51 };
  const Rp = CM.runs({ room, C: Cl, crops: crops.concat([crop('2026-12-15', '2026-12-15', null, null, null, { state: 'drying', full: false, plants: 36 })]), cropsKnown: true, batches, plans: [], T, today: '2026-12-18', plantsNow: 227 });
  assert.deepEqual([Rp.past.length, Rp.cur.n, Rp.cur.state, Rp.cur.early, Rp.next[0].n], [3, 4, 'flowering', ['2026-12-15'], 5], 'plants cut early stay with the run in flower: no run number moves'); n++;
  const Rq = run({ plans: [P('f20270306', { zones: [{ zone: 1, slot: 1, strain: 'King Tide 23', lights: 4.5 }] })] });
  assert.deepEqual(Rq.next.map(r => [r.n, r.flip.d, r.plan ? r.plan.run_key : null]), [[5, '2027-01-01', null], [6, '2027-03-06', 'f20270306']], 'a plan for the run after next leaves the next one unplanned (+ Plan new run)'); n++;
  const Rd = run({ plans: [P('f20270101', { zones: [{ zone: 1, slot: 1, strain: 'Pool Party', lights: 4.5 }] }), P('f20270306')] });
  assert.deepEqual(Rd.next.map(r => r.plan && r.plan.run_key), ['f20270101', 'f20270306'], 'two plans, each on its own run'); n++;
  const part = crop('2026-04-06', '2026-04-20', '2026-04-16', '2026-04-16', null, { state: 'drying', partly: true, full: false, mainTab: null, days: ['2026-04-06', '2026-04-20'],
    harvests: [{ day: '2026-04-06', plants: 36 }, { day: '2026-04-20', plants: 315 }] });
  const Rh = CM.runs({ room, C: { state: 'harvested', flip: '2026-02-17', source: 'metrc', H: 63 }, crops: [crop('2026-02-16', '2026-02-16', '2026-02-26', '2026-02-27', '2026-03-10'), part], cropsKnown: true, batches: [], plans: [], T: [], today: '2026-04-24' });
  assert.deepEqual([Rh.cur.state, Rh.cur.trim.src, Rh.cur.lb, Rh.cur.flip.d], ['partly', 'est', null, '2026-02-17'], "a run harvested in parts: the history's verdict (part trimmed, no pounds yet), and Metrc's flip"); n++;
  const Rn = CM.runs({ room, C: { state: 'harvested', flip: '2026-02-17', source: 'metrc', H: 63 }, crops: [crop('2026-02-16', '2026-02-16', '2026-02-26', '2026-02-27', '2026-03-10'), part], cropsKnown: true, batches: [], plans: [], T: [], today: '2026-04-24' });
  assert.ok(Rn.past[0].flip.src === 'est' && Rn.past[0].flip.d >= '2025-12-15', 'a worked-out flip comes from the main harvest day'); n++;
  const Rl = run({ C: { ...C, day: 66 }, today: '2027-01-02' });
  assert.deepEqual([Rl.cur.harvest.d, Rl.cur.late, Rl.next[0].flip.d, Rl.next[0].flip.src, Rl.align.k], ['2027-01-02', true, '2027-01-04', 'lined', 'ok'], 'still in flower past its day: the next run waits for the harvest'); n++;
  const Rk = CM.runs({ room, C: { state: 'empty' }, crops: crops.slice(0, 2), cropsKnown: true, batches, plans: [P('f20261201')], T: [], today });
  assert.deepEqual([Rk.next[0].flip.d, Rk.next[0].flip.src, Rk.next[0].lined], ['2026-12-01', 'key', false], "the room sat empty: a plan flips on its own day, not 'lined up'"); n++;
  const tick = at => CM.tasks(room, C, [{ room_id: 'F9', cycle: '2026-10-29', task_key: '24|CUT CLONES', status: 'done', done_at: at }], today, []);
  assert.deepEqual([run({ T: tick('2026-11-15T18:00:00Z') }).next[0].cut.d, run({ T: tick('2026-11-23T18:00:00Z') }).next[0].cut.d, run({ T: tick('2026-11-15T18:00:00Z') }).next[0].cut.src],
    ['2026-11-15', '2026-11-21', 'tick'], 'the clones were cut on the tick day when it came first, else on the calendar day'); n++;
  assert.deepEqual(['2026-12-08', '2026-12-09'].map(d => run({ T: tick('2026-11-21T18:00:00Z'), today: d }).next[0].state), ['rooting', 'veg'], 'cut: rooting until the transplant, then in veg'); n++;
  // the transplant (Liz, 2026-12-23; the growers' sheet): 21 days of veg before the harvest that empties the room
  assert.deepEqual([nx.tr.d, nx.tr.src, CM.addDays(cur.harvest.d, -21), CM.diff(nx.tr.d, nx.flip.d)], ['2026-12-09', 'est', '2026-12-09', 23], 'worked out: 21 days before this harvest, the turnover included in its veg'); n++;
  assert.deepEqual([CM.vegIn('2026-12-01', '2027-01-01', 2), CM.vegIn('2026-12-25', '2027-01-01', 2), CM.vegIn('2026-12-01', null, 2), CM.vegIn(null, '2027-01-01', 3), CM.vegIn(null, null, 2)],
    ['2026-12-15', '2027-01-01', '2026-12-15', '2026-12-08', null], 'a late cut roots 14 days first, never past the flip; no flip: 14 days after the cut'); n++;
  {
    const T3 = CM.tasks({ ...room, tasks: [...room.tasks, { day: 35, kind: 'ACTION', text: 'TRANSPLANT CLONES' }] }, C, [], today, []);
    const own = run({ T: T3 }).next[0].tr, typed = run({ T: T3, plans: [P('f20270101', { transplant_on: '2026-12-12' })] }).next[0].tr;
    assert.deepEqual([own.d, own.src, typed.d, typed.src, typed.task === own.task && !!own.task], ['2026-12-02', 'task', '2026-12-12', 'plan', true], "the calendar's TRANSPLANT, then a day typed on the plan, win over the worked-out one"); n++;
  }
  assert.deepEqual(['2027-01-01', '2026-12-11'].map(flip => { const t = run({ plans: [P('f20270101', { transplant_on: '2026-12-12', flip_on: flip })] }).next[0].tr; return [t.d, t.on || null]; }), [['2026-12-12', null], ['2026-12-11', '2026-12-12']],
    'a transplant after its flip shows on the flip, and keeps its own day'); n++;
  // Veg Schedule (Liz, 2026-12-23): a round before every run, past, now and forecast, filled in from its flower start
  {
    const row = CM.crewRoom({ room: { ...room, site: 'S' }, V: { C, T }, RN: R, through: CM.forecastThrough(today) }, today), rounds = CM.vegRounds(row, today);
    assert.deepEqual(rounds.slice(0, 6).map(v => [v.n, v.cut.d, v.cut.src, v.tr.d, v.flip, v.stage, v.forecast]), [
      [1, '2026-03-11', 'est', '2026-03-29', '2026-04-21', 'done', false], [2, '2026-05-19', 'metrc', '2026-06-04', '2026-06-27', 'done', false],
      [3, '2026-07-18', 'metrc', '2026-08-03', '2026-08-26', 'done', false], [4, '2026-09-28', 'metrc', '2026-10-12', '2026-10-29', 'done', false],
      [5, '2026-11-21', 'task', '2026-12-09', '2027-01-01', 'clones', false], [6, '2027-01-24', 'est', '2027-02-11', '2027-03-06', 'planned', true]],
      'every run has its clone cut, transplant and flower start; the forecast ones fill in from the flower schedule'); n++;
    ok(rounds.length === row.RN.runs.length && rounds.every((v, i) => v.ri === i && v.cut.d < v.tr.d && v.tr.d < v.flip), 'a round for each run, in its order, cut before transplant before flower');
    const later = CM.vegRounds(CM.crewRoom({ room: { ...room, site: 'S' }, V: { C, T }, RN: run({ plans: [P('f20270101', { flip_on: '2027-01-05' })] }), through: CM.forecastThrough(today) }, today), today);
    assert.deepEqual(later.slice(4, 6).map(v => [v.cut.d, v.tr.d, v.flip]), [['2026-11-21', '2026-12-13', '2027-01-05'], ['2027-01-28', '2027-02-15', '2027-03-10']], 'a later flower start moves its transplant and every round after it'); n++;
    const own = CM.vegRounds(CM.crewRoom({ room: { ...room, site: 'S' }, V: { C, T }, RN: run({ plans: [P('f20270101', { cut_by: '2026-11-25', transplant_on: '2026-12-12' })] }), through: CM.forecastThrough(today) }, today), today)[4];
    assert.deepEqual([own.cut.d, own.cut.src, own.tr.d, own.tr.src, own.flip], ['2026-11-25', 'plan', '2026-12-12', 'plan', '2027-01-01'], 'dates saved on the round win, and leave its flower start alone'); n++;
    const one = (cut, flip = '2026-08-26') => CM.vegRounds({ RN: { usual: { cutLead: 41, turn: 2 }, runs: [{ kind: 'past', n: 1, flip: { d: flip, src: 'metrc' }, cut, tr: null }] } }, today).map(v => [v.cut.d, v.cut.src])[0];
    assert.deepEqual([one({ d: '2026-07-29', src: 'metrc' }), one({ d: '2026-07-30', src: 'metrc' }), one(null), one({ d: '2026-08-10', src: 'tick' }), one({ d: '2026-08-27', src: 'tick' })],
      [['2026-07-29', 'metrc'], ['2026-07-16', 'est'], ['2026-07-16', 'est'], ['2026-08-10', 'tick'], ['2026-07-16', 'est']],
      "clones entered in Metrc under 4 weeks before the flip were entered late: that day isn't the cut"); n++;
    assert.deepEqual(CM.vegRounds({ RN: { usual: { cutLead: 41, turn: 2 }, runs: [{ kind: 'next', n: 1, flip: null }] } }, today), [], 'no flower start, no round'); n++;
    // a cut of its own on the calendar, ahead of CUT CLONES (Gianni, 2026-12-23: "yes, show the early Zangbanger cuts too"): the
    // next round's is its task, later ones as many days ahead, past ones only when they were marked done
    {
      const zang = { day: 17, kind: 'ACTION', text: 'CUT  ZANGBANGER' }, key = '17|CUT ZANGBANGER', roomZ = { ...room, site: 'S', tasks: [...room.tasks, zang] };
      const rs = (done = []) => { const T = CM.tasks(roomZ, C, done, today, []); return CM.vegRounds({ id: roomZ.id, ...CM.crewRoom({ room: roomZ, V: { C, T }, RN: run({ room: roomZ, T }), through: CM.forecastThrough(today), done }, today), V: { C, T }, done }, today); };
      const says = l => l.map(v => v.early.map(e => [e.name, e.d, e.src, e.done].join(' ')).join());
      const tick = (cycle, o) => ({ room_id: room.id, cycle, task_key: key, status: 'open', done_at: null, ...o });
      assert.deepEqual(says(rs().slice(0, 6)), ['', '', '', '', 'Zangbanger 2026-11-14 task false', 'Zangbanger 2027-01-17 est false'], 'the early cut: the calendar task for the next round, a week before the clone cut after that, none invented for rounds past'); n++;
      assert.deepEqual([rs()[4].from, rs()[4].cut.d, rs()[4].stage], ['2026-11-14', '2026-11-21', 'clones'], "a round starts at its first cut; the main one is still the round's clone cut"); n++;
      assert.deepEqual([says(rs([tick('2026-10-29', { moved_to: '2026-11-17' })]))[4], says(rs([tick('2026-10-29', { status: 'done', done_at: '2026-11-13T20:00:00Z' })]))[4], says(rs([tick('2026-10-29', { status: 'skipped' })]))[4], says(rs([tick('2026-08-26', { status: 'done', done_at: '2026-09-12T20:00:00Z' })]))[3]],
        ['Zangbanger 2026-11-17 task false', 'Zangbanger 2026-11-13 tick true', '', 'Zangbanger 2026-09-11 tick true'], 'moved, marked done and skipped follow the task; a past round shows one that was marked done'); n++;
      assert.deepEqual(['CUT ZANGBANGER', ' cut small strains ', 'CUT CLONES', 'Cut Clones - 230', 'CUTTINGS', 'TRANSPLANT', null].map(CM.cutName), ['Zangbanger', 'Small strains', '', '', '', '', ''], 'only a cut other than CUT CLONES has a name of its own'); n++;
    }
    // what people add themselves (Gianni, 2026-12-23: "I feel like we should have a add button? ... that thing will show up on
    // tasks lists and other places it might be needed", then "so they can handle all the scheduling and task themselves")
    {
      const one = (id, due, text, o) => ({ id, room_id: room.id, due, kind: 'ACTION', text, status: 'open', created_by: 'liz', ...o });
      const add = (day, text, o) => ({ day, kind: 'ACTION', text, add: true, from: today, ...o });
      const look = ({ tasks = [], veg_tasks = [], ones = [], done = [], usual, day = today } = {}) => {
        const rm = { ...room, site: 'S', veg_tasks, tasks: [...room.tasks, ...tasks], ...(usual ? { usual } : {}) }, TA = CM.tasks(rm, C, done, day, ones), near = CM.nextOfSeries(TA, day), V = { C, T: near, TA };
        const row = CM.crewRoom({ room: rm, V, RN: run({ room: rm, T: near, today: day, vegDone: CM.transplantChecks(done, rm.id) }), through: CM.forecastThrough(day), done }, day), all = { ...row, id: rm.id, room: rm, V, done };
        return { V, row: { ...all, rounds: CM.vegRounds(all, day) } };
      };
      const says = (veg, o) => CM.addedWork(look(o).row, veg, o.done || [], o.day || today).map(t => `${t.date} ${t.text}`), both = o => [says(true, o), says(false, o)];
      assert.deepEqual(both({ ones: [one(1, '2026-12-10', 'Flush lines', { veg: true }), one(2, '2026-12-11', 'Check pH'), one(3, '2026-12-12', 'Clean clone trays'), one(4, '2026-12-13', 'Runoff high', { created_by: 'runoff check' }), one(5, '2026-12-14', 'Old', { status: 'skipped' })] }),
        [['2026-12-10 Flush lines', '2026-12-12 Clean clone trays'], ['2026-12-11 Check pH']],
        "an added task is on the schedule it is about: Veg's by its mark or its words, the rest on Cult Schedule; the runoff check's and skipped ones on neither"); n++;
      const wk = [0, 7, 14].map((d, i) => one(i + 1, CM.addDays('2026-11-26', d), 'Swap filters', { series: 9 })), onList = ones => look({ ones }).V.T.filter(t => t.series).map(t => t.date);
      assert.deepEqual([says(false, { ones: wk }), onList(wk), onList([{ ...wk[0], status: 'done' }, wk[1], wk[2]]), onList([{ ...wk[0], due: '2026-11-20' }, wk[1], wk[2]])],
        [['2026-11-26 Swap filters', '2026-12-03 Swap filters', '2026-12-10 Swap filters'], ['2026-11-26'], ['2026-11-26', '2026-12-03'], ['2026-11-20', '2026-12-03']],
        'a weekly task: every date on the schedule; on the lists the next one still to do, with the done and the late ones'); n++;
      assert.deepEqual([says(false, { tasks: [add(40, 'Check pH')] }).slice(0, 3), says(false, { tasks: [add(20, 'Check pH')] }).slice(0, 2), says(false, { tasks: [{ day: 40, kind: 'ACTION', text: 'Check pH' }] })],
        [['2026-12-07 Check pH', '2027-02-09 Check pH', '2027-04-14 Check pH'], ['2027-01-20 Check pH', '2027-03-25 Check pH'], []],
        "one for every cycle: this run's when its day was still to come when it was added, then each run's after it, the forecast ones too; the calendar's own tasks are not drawn"); n++;
      const ec = o => look({ tasks: [add(12, 'CUT SMALL STRAINS', o)] }).row.rounds.filter(v => v.run.kind === 'next').slice(0, 3).map(v => v.early.map(e => `${e.name} ${CM.diff(e.d, v.cut.d)}`).join());
      assert.deepEqual([ec(), ec({ from: undefined, add: undefined })], [['', 'Small Strains 12', 'Small Strains 12'], ['Small Strains 12', 'Small Strains 12', 'Small Strains 12']],
        'an early cut added for every cycle is on the rounds from its date on, as many days before their clone cut; not on one already past'); n++;
      const vt = [add(9, 'Top plants')];
      assert.deepEqual([says(true, { veg_tasks: vt }).slice(0, 2), says(false, { veg_tasks: vt }), look({ veg_tasks: vt }).row.rounds.slice(4, 6).map(v => v.tr.d)],
        [['2026-12-17 Top plants', '2027-02-19 Top plants'], [], ['2026-12-09', '2027-02-11']], "one for every veg round counts from that round's transplant"); n++;
      assert.deepEqual([both({ tasks: [add(41, 'Deleaf row 2'), add(42, 'Harvest tags'), add(43, 'Trim samples'), add(44, 'Wash fans')] }).map(l => l.slice(0, 2)), both({ ones: [one(1, '2026-12-10', 'Deleaf row 2')] })],
        [[[], ['2026-12-11 Wash fans', '2027-02-13 Wash fans']], [[], ['2026-12-10 Deleaf row 2']]], 'a calendar task the schedule already draws as a leaf pull, a harvest or a trim is not drawn twice; one added for a day always is'); n++;
      // the room's own usual days move everything worked out from them
      const days = o => { const L = look(o), c = L.row.RN.cur; return [L.V.T.find(t => t.text === 'TRIM').date, c.trim.a, c.trim.z, ...L.row.rounds.slice(4, 6).map(v => v.tr.d)]; };
      assert.deepEqual([days(), days({ usual: { veg: 25, dry: 12, trim: 4 } })], [['2027-01-09', '2027-01-09', '2027-01-11', '2026-12-09', '2027-02-11'], ['2027-01-11', '2027-01-11', '2027-01-14', '2026-12-05', '2027-02-07']],
        "a room's own drying, trim and transplant days: its TRIM task, its run and its veg rounds follow them"); n++;
      assert.deepEqual([CM.usualOf({ usual: { veg: 2, dry: 31, trim: '3' } }), CM.usualOf({}), CM.usualOf({ usual: { dry: 12 } }), CM.usualAuto({ id: 'F2' }), CM.usualAuto(room)],
        [{ veg: null, dry: null, trim: null }, { veg: null, dry: null, trim: null }, { veg: null, dry: 12, trim: null }, { veg: 21, dry: 10, trim: 2 }, { veg: 21, dry: 10, trim: 3 }], 'usual days outside their limits are nobody\'s; the standard ones'); n++;
      // a transplant marked done (from Veg Schedule or the Veg page)
      const tick = { room_id: room.id, cycle: '2027-01-01', task_key: 'VEG|1|TRANSPLANT', status: 'done', done_at: '2026-12-08T20:00:00Z' };
      assert.deepEqual([[tick], [{ ...tick, done_at: '2026-12-11T20:00:00Z' }], [{ ...tick, status: 'progress' }], [{ ...tick, room_id: 'F8' }]].map(done => { const v = look({ done, day: '2026-12-15' }).row.rounds[4]; return [v.tr.d, v.tr.src, !!v.tr.done, v.stage]; }),
        [['2026-12-08', 'tick', true, 'veg'], ['2026-12-09', 'tick', true, 'veg'], ['2026-12-09', 'est', false, 'veg'], ['2026-12-09', 'est', false, 'veg']], 'a transplant marked done is that day, or the day it was planned for when it was marked later'); n++;
      // Every cycle keeps the day picked, on either side of a harvest that isn't on the calendar's day
      const back = (H, date) => { const p = CM.calDay(room, '2026-10-29', H, date), k = { ...add(p.day, 'Swap socks'), ...('hv' in p ? { hv: p.hv } : {}) }; return CM.tasks({ ...room, tasks: [...room.tasks, k] }, { ...C, H }, [], today, []).find(t => t.text === 'Swap socks').date; };
      for (const [H, d] of [[63, '2026-12-07'], [56, '2026-12-07'], [56, '2026-12-22'], [56, '2026-12-23'], [56, '2026-12-28'], [70, '2027-01-03'], [70, '2027-01-05'], [70, '2027-01-06'], [70, '2027-01-08']]) { assert.equal(back(H, d), d, `every cycle, picked on ${d}, harvest day ${H}`); n++; }
      const FT = [{ id: 1, site: 'S', day: '2026-12-01', text: 'Order trays', status: 'todo', place: 'veg' }, { id: 2, site: 'S', day: '2026-11-20', text: 'Fix gate', status: 'todo', section: 'fix' }, { id: 3, site: 'S', day: today, text: 'Swap filters', status: 'progress', place: 'dry' },
        { id: 4, site: 'T', day: today, text: 'Other', status: 'todo' }, { id: 5, site: 'S', day: today, text: 'Mist', status: 'todo', section: 'veg' }, { id: 6, site: 'S', day: today, text: 'No', status: 'skipped' }, { id: 7, site: 'S', day: today, text: 'Daily', status: 'todo', daily: true }];
      assert.deepEqual([true, false].map(veg => CM.facilityWork(FT, 'S', veg, today).map(t => `${t.date} ${t.text} ${t.status}`)), [['2026-11-24 Mist today', '2026-12-01 Order trays next'], ['2026-11-20 Fix gate late', '2026-11-24 Swap filters progress']],
        "a facility's own tasks: the veg room's on Veg Schedule, the dry room's and the whole facility's on Cult Schedule, only its own site's"); n++;
    }
    // two rooms of a facility in veg on the same days
    const X = (id, ...r) => ({ id, rounds: r.map(([a, z], ri) => ({ ri, cut: { d: CM.addDays(a, -18) }, tr: { d: a }, flip: z })) });
    const A = X('A', ['2026-12-09', '2027-01-01']), B = X('B', ['2026-12-31', '2027-01-23']), D = X('D', ['2027-01-01', '2027-01-10']);
    const over = (rooms, from = '2026-12-01', to = '2027-12-01') => CM.vegOverlaps(rooms, from, to).map(o => [o.a, o.z, o.on.map(p => p.id + p.ri).join('+')]);
    assert.deepEqual(over([A, B, D]), [['2026-12-31', '2026-12-31', 'A0+B0'], ['2027-01-01', '2027-01-09', 'B0+D0']], 'in veg from the transplant through the day before the flower start; clones rooting never count'); n++;
    assert.deepEqual([over([A, D]), over([X('A', ['2026-12-09', '2027-01-01'], ['2026-12-20', '2027-01-20'])]), over([B, D], '2027-01-05'), over([B, D], '2026-12-01', '2027-01-03')],
      [[], [], [['2027-01-05', '2027-01-09', 'B0+D0']], [['2027-01-01', '2027-01-03', 'B0+D0']]],
      'one room out the day the next goes in is no overlap, nor is a room with itself; the window clips the ends'); n++;
    assert.deepEqual(over([X('A', ['2027-01-01', '2027-01-20']), X('B', ['2027-01-05', '2027-01-15']), X('D', ['2027-01-10', '2027-01-30'])]),
      [['2027-01-05', '2027-01-09', 'A0+B0'], ['2027-01-10', '2027-01-14', 'A0+B0+D0'], ['2027-01-15', '2027-01-19', 'A0+D0']], 'three at once: a stretch for each set of rooms'); n++;
  }
  const Rm = CM.runs({ room, C: { state: 'harvested', flip: '2026-10-29', source: 'typed', H: 63, lastHarvest: { day: '2026-12-30', plants: 263 } }, crops, cropsKnown: true, batches, plans: [], T: [], today: '2027-01-01' });
  assert.deepEqual([Rm.cur.n, Rm.cur.state, Rm.cur.harvest.d, Rm.cur.flip.d], [4, 'drying', '2026-12-30', '2026-10-29'], "harvested by Metrc's plants before the harvest copy has it: still that run"); n++;
  // second review round: a flip set by hand keeps its run; a plan whose run passed is listed apart; waiting; dry to today
  const Rf = run({ plans: [P('f20270101', { flip_on: '2027-01-25', note: 'Run 9: Riptide' })] });
  assert.deepEqual([Rf.next.length, Rf.next[0].plan && Rf.next[0].plan.run_key, Rf.next[0].flip.d, Rf.next[0].flip.src, Rf.align.k, Rf.align.gap], [1, 'f20270101', '2027-01-25', 'plan', 'empty', 24],
    'a flip set by hand weeks later moves the flip, never the plan to another run'); n++;
  const Ro = run({ plans: [P('f20270101'), P('f20270103')] });
  assert.deepEqual([Ro.next.map(r => r.plan && r.plan.run_key), Ro.orphans.map(p => p.run_key)], [['f20270101'], ['f20270103']], 'two plans for one run: the second is listed apart, never pushed onto the run after'); n++;
  assert.equal(new Set(run({ plans: [P('f20270306')] }).next.map(r => r.key)).size, 2, 'no two runs share a key'); n++;
  const waitC = crop('2026-10-29', '2026-10-29', null, null, null, { state: 'waiting', full: false });
  const Rw = CM.runs({ room, C: { state: 'harvested', flip: '2026-08-26', source: 'metrc', H: 63 }, crops: crops.slice(0, 2).concat([waitC]), cropsKnown: true, batches, plans: [], T: [], today: '2026-11-16' });
  assert.equal(Rw.cur.state, 'waiting', "the history's 'waiting' (not on the trim sheets two weeks on)"); n++;
  assert.deepEqual(CM.runStages(Rw.cur, '2026-11-16').slice(-1).map(s => [s.k, s.a, s.z, s.rec]), [['dry', '2026-10-29', '2026-11-16', true]], 'still drying past its usual days: its dry runs to today'); n++;
  const roomT = { ...room, tasks: room.tasks.concat([{ day: 35, kind: 'ACTION', text: 'TRANSPLANT CLONES' }]) };
  const Tt = CM.tasks(roomT, C, [{ room_id: 'F9', cycle: '2026-10-29', task_key: '24|CUT CLONES', status: 'done', done_at: '2026-11-21T18:00:00Z' }], '2026-12-06', []);
  assert.equal(CM.runs({ room: roomT, C, crops, cropsKnown: true, batches, plans: [], T: Tt, today: '2026-12-06' }).next[0].state, 'rooting', 'a calendar with TRANSPLANT CLONES: veg only once that is ticked'); n++;
  const lag = CM.runs({ room, C: { state: 'harvested', flip: '2026-10-29', source: 'typed', H: 63, lastHarvest: { day: '2026-12-30', plants: 227 } },
    crops: crops.concat([crop('2026-12-22', '2026-12-22', null, null, null, { state: 'drying', full: false, plants: 36 })]), cropsKnown: true, batches, plans: [], T: [], today: '2026-12-31' });
  assert.deepEqual([lag.cur.harvest.d, lag.cur.harvest.last, lag.next[0].flip.d], ['2026-12-22', '2026-12-30', '2027-01-01'], "the harvest copy has only the early part: Metrc's plants give the last harvest day"); n++;
  // a room cut down lately (the run in it is the last crop), and one that sat empty
  const R9 = CM.runs({ room, C: { state: 'harvested', flip: '2026-08-26', source: 'metrc', H: 63 }, crops, cropsKnown: true, batches, plans: [], T: [], today: '2026-10-30' });
  assert.deepEqual([R9.cur.n, R9.cur.kind, R9.cur.state, R9.next[0].flip.d, R9.past.length], [3, 'cur', 'drying', '2026-10-31', 2], 'harvested lately: that crop is the current run, drying'); n++;
  const R10 = CM.runs({ room, C: { state: 'empty' }, crops: crops.slice(0, 2), cropsKnown: true, batches, plans: [], T: [], today });
  assert.deepEqual([R10.cur, R10.next[0].flip, R10.align], [null, null, null], 'empty past its turnover: no flip until one is planned'); n++;
  assert.equal(CM.runs({ room, C: { state: 'empty' }, crops: crops.slice(0, 2), cropsKnown: true, batches, plans: [P('f20261201')], T: [], today }).next[0].flip.d, '2026-12-01', 'a planned run in an empty room flips on its key day'); n++;
  // the plan's flip; the 8 or 9 week switch moves the calendar's harvest and what follows it
  assert.deepEqual([CM.planFlip({ run_key: 'f20270101' }), CM.planFlip({ run_key: 'f20270101', flip_on: '2027-01-05' }), CM.planFlip({ run_key: 'next' }), CM.planFlip({ run_key: 'f20270231' })],
    ['2027-01-01', '2027-01-05', null, null], "a plan's flip: the day set on it, else its key's day"); n++;
  const T56 = CM.tasks({ ...room, harvest_day: 56 }, { ...C, H: 56 }, [], today, []);
  const tk = k => T56.find(t => t.text === k);
  assert.deepEqual([tk('HARVEST').date, tk('HARVEST').day, tk('HARVEST').key, tk('TRIM').date, tk('CUT CLONES').date], ['2026-12-23', 56, '63|HARVEST', '2027-01-02', '2026-11-21'],
    'an 8-week flower moves the harvest and the trim (keys kept, so ticks stay), never the tasks before it'); n++;
}
{
  const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  ok(/create policy cult_runs_select on public\.cult_runs for select to authenticated using \(public\.cult_can_view\(\) and deleted_at is null and room_id = any/.test(sql)
    && /revoke insert, update, delete on table public\.cult_runs from anon, authenticated/.test(sql), 'runs: read by whoever can open the page, written only through the functions');
  ok(/function public\.cult_run_save\(p_room text, p_run jsonb\)[\s\S]*?if not public\.cult_can_edit\(\) then raise exception 'not allowed'/.test(sql)
    && /function public\.cult_run_delete\(p_room text, p_key text\)[\s\S]*?if not public\.cult_can_edit\(\) then raise exception 'not allowed'/.test(sql), 'saving or deleting a run needs edit');
  ok(/function public\.cult_metrc_batches_save\(p_token text[\s\S]*?raise exception 'bad token'/.test(sql) && /revoke insert, update, delete on table public\.cult_metrc_batches from anon, authenticated/.test(sql),
    "Metrc's batch rows come only from the job (token first)");
  ok(/'turnover_days', 'env', 'tasks', 'veg_tasks', 'lights', 'usual'\)\) then/.test(sql) && /check \(turnover_days between 1 and 3\)/.test(sql), 'turnover days: 1 to 3, set through cult_room_set');
}

// ---- step 4 on the page: the Now box, Growlink's tiles and the map on top, then the room timeline, the runs, the panels
{
  const i0 = html.indexOf('function renderRoom(');
  const rr = html.slice(i0, html.indexOf('\n}\n', i0));
  const at = x => rr.indexOf(x);
  ok(at('data-p="att"') < at('<div id="gl"') && at('<div id="gl"') < at("fpanel('chart'") && at("fpanel('chart'") < at('data-p="tl"') && at('data-p="tl"') < at('<div class="pair">')
    && at('<div class="pair">') < at("fpanel('map'") && at("fpanel('map'") < at("fpanel('zones'") && at("fpanel('zones'") < at("fpanel('env'") && at("fpanel('env'") < at('tasksPanel(')
    && at('tasksPanel(') < at('more-h') && at('more-h') < at('runsPanelHTML('), 'the simpler page: attention, Growlink and its charts, the timeline, the map beside the strains, targets, tasks, then More');
  const rl = (html.match(/function runLineHTML[\s\S]*?\n\}/) || [''])[0];
  ok(/id="flip-edit"/.test(rl) && /id="hv-est"/.test(rl) && !/class="nowbar"/.test(html) && !/href="#/.test(html.match(/function nowNextHTML[\s\S]*?\n\}/)[0]), "the run's line over the timeline keeps the flip's Change and the harvest's estimate");
  ok(/\$\{d === today \? 'td'/.test(html) && /TL_MON\[/.test(html) && /const TL_BACK = 63, TL_DAYS = 200, TL_DW = 26/.test(html), 'the timeline: a column a day under month, weekday and date rows, today marked');
  ok(/data-done="1" \$\{data\}>Mark complete<\/button>/.test(html) && /'Completed' : 'Skipped'\}\$\{t\.doneBy \? ` by \$\{esc\(whoName\(t\.doneBy\)\)\}`/.test(html) && /whenSaid\(t\.doneAt\)/.test(html), 'Mark complete, then who completed it and when');
  // the Overview (2026-11-25): the rooms switched on, their next dates, every room's tasks for 30 days, the next trims
  ok(/S\.rooms\.length === 1 && !\/\(\^#\|&\)overview\\b\/\.test\(location\.hash\)/.test(html) && /: 'overview'; \}/.test(html), 'the Overview has its own address; one room on still opens straight into it');
  ok(/<h1>Overview<\/h1>/.test(html) && !html.slice(html.indexOf('function renderRooms()'), html.indexOf('const ovSoon =')).includes('id="ov-tl"') && /<h3>Tasks\$\{list\.length \? tshowSeg\(\) : ''\}<span class=\"grow\"><\/span>\$\{list\.length \? '<button class=\"btn ghost\" type=\"button\" id=\"ov-today\">Today<\/button>' : ''\}<label class=\"ov-ntsw\">/.test(html) && /<h3>Next trims<\/h3>/.test(html), 'Overview retains tasks and next trims and keeps the Schedule editor separate');
  // The room's four green date cells precede Air in the same row as its readings.
  {
    const table = html.slice(html.indexOf('function ovRoomsHTML('), html.indexOf('/* ----- Schedule. Keep'));
    ok(/colspan="4"><i class="dot"><\/i>Next dates<\/th>/.test(table)
      && /Day of flower<\/th><th class="gx1">Clone cut<\/th><th class="gx1">Harvest<\/th><th class="gx1">Trim<\/th>/.test(table)
      && table.includes('${ovxDay(C, today, ck)}${ovxDate(cut.d, cut.st, today)}${ovxDate(hv.d, hv.st, today, gs.flip)}${ovxDate(tr.d, tr.st, today, gs.trim)}')
      && table.includes('all = 1 + 4 + sCols') && (table.match(/\$\{dashes\}/g) || []).length === 2,
      'Next dates lines up with the room and sensor columns, including on veg, dry and chart rows');
    const { ovxDay, ovxDate } = new Function('CM', 'esc', html.slice(html.indexOf('const ovxDays ='), html.indexOf("// a room's lights beside its name")) + '\nreturn { ovxDay, ovxDate };')(CM, String);
    const day = '2026-12-14';
    ok(ovxDay({ state:'flower', day:19, H:56, week:3 }, day).includes('19 of 56</b><small>week 3')
      && ovxDay({ state:'upcoming', flip:'2026-12-16' }, day).includes('Flips 12/16')
      && ovxDay({ state:'harvested', lastHarvest:{ day:'2026-12-13' } }, day).includes('Harvested')
      && ovxDay({ state:'empty' }, day).includes('Empty')
      && ovxDay({ state:'flower', day:19, H:56, week:3 }, day, '2026-12-12').includes('Harvested</b><small>12/12'), 'Flower day follows room state, and a HARVEST check-off');
    ok(ovxDate(day,'',day).includes('Mon </span>12/14</b><small>today')
      && ovxDate('2026-12-15','',day).includes('tomorrow') && ovxDate('2026-12-20','',day).includes('in 6 days')
      && ovxDate('2026-12-13','done',day).includes('gx1 dn') && ovxDate('2026-12-13','late',day).includes('overdue')
      && ovxDate(null,'',day).includes('dash'), 'Dates show timing and distinguish completed, overdue and missing work');
  }
  // between the opening and closing lists, a day's tasks are grouped by facility (2026-12-04), a line where it changes
  ok(/\|\| ntSiteN\(siteOf\(a\)\) - ntSiteN\(siteOf\(b\)\) \|\| \(a\.t\.nt \? 1 : 0\) - \(b\.t\.nt \? 1 : 0\)/.test(html)
    && /if \(gap\) row = row\.replace\('<tr class="', '<tr class="facgap '\);/.test(html) && /\.ovk tr\.facgap td\{border-top:1px solid/.test(html),
    "the Overview's tasks: opening lists first, closing lists last, everything else grouped by facility with a line between");
  ok(/const ckOrd = y => \(y\.t\.ck \? \(y\.t\.ck\.kind === 'open' \? -1 : 1\) : 0\);/.test(html) && /a\.t\.date > b\.t\.date \? 1 : ckOrd\(a\) - ckOrd\(b\)/.test(html)
    && /if \(ckT \|\| S\.ovCk\.err\) for \(const site of ckSites\) for \(const kind of \['open', 'close'\]\)/.test(html) && /status: ckT \? 'none' : 'unread'/.test(html) && /let row = t\.ck \? ovCkRow\(t\.ck, canWork, today, band\)/.test(html)
    && /\.lt\('day', today\)\.gte\('day', CM\.addDays\(today, -200\)\)/.test(html) && /location\.hash = `check&site=\$\{site\}&kind=\$\{kind\}&day=\$\{day\}`;/.test(html),
    "the Overview's tasks: each facility's opening checklist first in its day and its closing checklist last, today's always, earlier days' when started");
  ok(/<td class="ov-k">\$\{c\.kind === 'open' \? 'OPENING' : 'CLOSING'\}<\/td>/.test(html) && !/ovck-k/.test(html), "a checklist row's task reads OPENING or CLOSING, with no fill of its own");
  ok(/\.ovt \.ov-d\.dn\{color:var\(--gx-cyc-t\);font-weight:700\}/.test(html) && /\.ovt \.ov-d\.dn::before\{content:'\\2713'/.test(html) && !/line-through;color:var\(--muted\)\}/.test(html.match(/\.ovt \.ov-d\.up[^\n]*/)[0])
    && /\$\{c\.status === 'unread' \? 'Open list' : !canWork \|\| shut \? 'View' : c\.status === 'none' \? 'Start' : 'Continue'\}/.test(html) && /\$\{shut \? 'View' : 'Enter numbers'\}/.test(html) && !/\? 'Open' : /.test(html),
    "a finished date on the Overview (task lists, the Rooms table, Next trims) is green with a check, not struck through, and a finished checklist's or runoff's button reads View");
  // the Overview's tasks scroll (2026-12-03, Gianni: "scroll down for future stuff and up for all past tasks[saved in the database]
  // with today kind of highlighted")
  ok(/for \(const t of x\.V\.T\) if \(t\.status !== 'past'\) list\.push\(\{ t, x \}\);/.test(html) && /for \(const t of CM\.taskHistory\(x\.room, x\.V\.C, S\.done, S\.oneoffs, today\)\) list\.push\(\{ t, x \}\);/.test(html)
    && /<div class="wrapx ovt-scroll" id="ov-tasks">/.test(html) && /h \+= t\.date === today \? row\.replace\('<tr class="', '<tr class="now '\) : row;/.test(html)
    && /if \(box\) \{ const nw = box\.querySelector\('#ov-now'\); if \(keep != null && nw\) box\.scrollTop = nw\.offsetTop \+ keep; else ovToToday\(box\); \}/.test(html)
    && /const act = canWork && !t\.old && !t\.replaced \? taskBtns\(t, room\) : '';/.test(html) && /\$\{canWork && !t\.old \? `<button class="btn ghost tmenu"/.test(html) && /\.ovt-scroll thead th\{position:sticky;top:0;z-index:2\}/.test(html)
    && /\.in\('status', \['done', 'skipped'\]\)\.lt\('done_day', today\)/.test(html) && /\.\.\.\(O\.past \|\| \[\]\)\.map\(t => \(\{ \.\.\.t, ovDay: t\.done_day \}\)\)/.test(html),
    "the Overview's tasks: one list to scroll, the database's past above today's line (today's rows marked), all to come below; it opens on today and keeps its place");
  {
    const room = { id: 'R1', tasks: [{ day: 5, kind: 'SPRAY', text: 'Cal 58' }, { day: 36, kind: 'ACTION', text: 'Final leaf pull' }] }, C = { flip: '2026-12-01' };
    const done = [{ room_id: 'R1', cycle: '2026-12-01', task_key: '5|CAL 58', status: 'done' },          // this cycle: tasks() has it
      { room_id: 'R1', cycle: '2026-09-20', task_key: '5|CAL 58', status: 'done', done_by: 'a@x' },      // an earlier cycle
      { room_id: 'R1', cycle: '2026-09-20', task_key: '9|OLD TASK', status: 'skipped' },                  // gone from the calendar
      { room_id: 'R1', cycle: '2026-09-20', task_key: 'VEG|3|WATER', status: 'done' },                    // a veg tick
      { room_id: 'R2', cycle: '2026-09-20', task_key: '5|CAL 58', status: 'done' }];                       // another room
    const one = [{ id: 7, room_id: 'R1', due: '2026-10-01', kind: 'ACTION', text: 'Fix fan', status: 'done' }, { id: 8, room_id: 'R1', due: '2026-11-25', text: 'Open', status: 'open' }];
    const H = CM.taskHistory(room, C, done, one, '2026-12-03');
    assert.deepEqual(H.map(t => [t.date, t.text, t.status]), [['2026-09-24', 'Cal 58', 'done'], ['2026-09-28', 'OLD TASK', 'skipped'], ['2026-10-01', 'Fix fan', 'done']],
      "earlier cycles' marks on their days (named from the calendar, else the key), and closed one-offs from before the cycle"); n++;
    const retired = { ...room, tasks: room.tasks.slice(1) };
    const marks = [...done, { ...done[0], task_key: '6|REMOVED', status: 'skipped', moved_to: '2026-12-07', note: 'Skipped by crew' },
      { ...done[0], task_key: '7|RETIRED', status: 'open' }, { ...done[0], task_key: '36|FINAL LEAF PULL' }];
    const history = CM.taskHistory(retired, C, marks, [], '2026-12-09').filter(t => t.date >= C.flip);
    assert.deepEqual(history.map(t => [t.date,t.text,t.status,t.old,t.note]),
      [['2026-12-05','CAL 58','done',true,null],['2026-12-07','REMOVED','skipped',true,'Skipped by crew']],
      'removed recurring tasks retain closed entries in Overview All without duplicating current tasks or reopening work'); n++;
    assert.deepEqual(CM.tasks(retired, C, marks, '2026-12-09').map(t => t.text), ['Final leaf pull'],
      'removed tasks stay out of the room calendar and its reminders'); n++;
  }
  // Still open | All (2026-12-03, Gianni: "two sub buttons (still open, all) with still open as the default")
  ok(/S\.taskShow = 'open'; S\.tsKeep = null;/.test(html) && /const taskOpen = t => !\['done', 'skipped', 'past'\]\.includes\(t\.status\);/.test(html)
    && /const shown = open \? list\.filter\(y => ovRowOpen\(y\.t, today\) \|\| \(carry && !y\.t\.old && carry\.has\(ovRowKey\(y\.t, y\.x\)\)\)\) : list;/.test(html)
    && /for \(const \{ t, x \} of shown\) \{/.test(html) && /<h3>Tasks\$\{list\.length \? tshowSeg\(\) : ''\}/.test(html)
    && /tshowSeg\(\) \+ seg \+ add \+ ed, b\);/.test(html) && /const G = \{ earlier: open \? \[\] : G0\.earlier, now: G0\.now\.filter\(keepT\), later: G0\.later\.filter\(keepT\) \};/.test(html)
    && /if \(S\.tsKeep && S\.tsKeep\.view !== pg\) S\.tsKeep = null;/.test(html) && /tshowWire\(el, render\);/.test(html) && /tshowWire\(\$\('view-room'\), \(\) => renderRoom\(room\)\);/.test(html) && !/localStorage[^\n]*taskShow/.test(html),
    "the Overview's tasks and a room's Tasks have Still open | All, Still open each visit; a row closed while the list is on screen stays until it is left");
  // runoff out of range (2026-12-03, Raul: "EC we want to keep between 3 - 7 and PH 5.8 to 6.0"; above 9 the meter reads OR)
  {
    const w = r => CM.runoffIssues(r).map(x => x.what);
    assert.deepEqual([w({ runoff_ec: 8.2, runoff_ph: 6.4 }), w({ runoff_ec_over: true, runoff_ph: 5.9 }), w({ runoff_ec: 5, runoff_ph: 6.0 }), w({ runoff_ec: 2.5, runoff_ph: 5.5 }), w({ runoff_ec: 7, runoff_ph: 5.8 }), w({})],
      [['ec_high', 'ph_high'], ['ec_over'], [], ['ec_low', 'ph_low'], [], []], 'runoff EC over 7 or OR, or under 3, and runoff pH outside 5.8 to 6.0, are out of range; the ends are in'); n++;
    assert.equal(CM.runoffIssues({ runoff_ec: 8.2 })[0].text, 'Runoff EC 8.2 is too high: needs flushing (keep 3 to 7)'); n++;
    assert.equal(CM.runoffIssues({ runoff_ec_over: true })[0].text, 'Runoff EC is over range (OR): needs flushing (keep 3 to 7)'); n++;
    assert.equal(CM.runoffIssues({ runoff_ph: 6.4 })[0].text, 'Runoff pH 6.4 is high (keep 5.8 to 6.0)'); n++;
    assert.deepEqual(CM.runoffIssues({ runoff_ec: 7.5 }, { ec_max: 8 }), [], 'the range is the one given'); n++;
    const T = [{ key: 'one:1', createdBy: CM.RO_BY, status: 'today', date: '2026-12-05', text: 'Flush zone 1: runoff EC 8.2 is too high (keep 3 to 7)' },
      { key: 'one:2', createdBy: CM.RO_BY, status: 'done', date: '2026-12-05', text: 'x' }, { key: 'one:3', createdBy: CM.RO_BY, status: 'progress', date: '2026-12-04', text: 'y' }];
    assert.deepEqual(CM.attention({ flip: '2026-12-01' }, T, '2026-12-05', [], []).map(a => [a.k, !!a.flush, a.key]), [['missed', true, 'one:1']],
      "the runoff check's task is an alert from the day it was logged until it is marked complete or started"); n++;
    const fl = [{ id: 9, room_id: 'R1', due: '2026-12-04', text: 'Flush zone 1', status: 'open', created_by: CM.RO_BY }];
    assert.deepEqual(CM.tasks({ id: 'R1', tasks: [] }, { flip: '2026-12-01' }, [], '2026-12-05', fl, '2026-12-06').map(t => [t.status, 'pre' in t]), [['late', false]],
      "the runoff check's task is never from before the facility's first day of use"); n++;
    const q1 = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), q2 = readFileSync(new URL('../supabase/cult-runoff-range.sql', import.meta.url), 'utf8');
    const nf = readFileSync(new URL('../supabase/functions/cult-notify/index.ts', import.meta.url), 'utf8');
    ok(/add column if not exists runoff_ec_over boolean not null default false;/.test(q1) && /'runoff_ph', 'runoff_ec', 'runoff_ec_over', 'note'\)\) then/.test(q1)
      && /create trigger cult_runoff_flag after insert or update of deleted_at, runoff_ec, runoff_ph, runoff_ec_over, day, zone on public\.cult_runoff/.test(q2) && /'runoff check'\)\s+returning id into tid;/.test(q2)
      && /revoke all on table public\.cult_runoff_flags from anon, authenticated;/.test(q2) && /if d0 is null then return 0; end if;/.test(q2)
      && /if not public\.cult_is_admin\(\) then raise exception 'Only an admin can change the runoff range'/.test(q2)
      && /if \(body\.job === "runoff"\) return json\(await runoff\(Number\(body\.id\), body\.dry === true, body\.preview === true\)\);/.test(nf),
      'a reading out of range makes a task and flags in the database (OR for the EC), emailed once by cult-notify when emails are on; only an admin changes the range');
    ok(/data-ror aria-pressed="\$\{roOR\(d\[k\]\)\}"/.test(html) && /if \(i\.dataset\.rf === 'runoff_ec' && roOR\(i\.value\)\) \{ row\.runoff_ec_over = true; continue; \}/.test(html)
      && /filter\(a => \(use \|\| a\.k === 'runoff' \|\| a\.flush\)/.test(html) && /await loadAll\(true, \['runoff', 'oneoffs'\]\);/.test(html)
      && /<div class="rg-w" data-rw aria-live="polite">/.test(html) && /runoff_ec,runoff_ec_over,runoff_pct/.test(html),
      'the runoff form has an OR button and says what is out of range as it is typed; the alert shows whatever the task use');
  }
  // runoff edits (2026-12-09, Gianni: "we need to be able to edit stuff after it's been submitted", then "we also need to be able to
  // see when it was edited and by who")
  {
    const roForm = (html.match(/function roFormHTML\(V, canEdit\) \{[\s\S]*?\n\}/) || [''])[0], wire = (html.match(/function wireRunoff\(V\) \{[\s\S]*?\n\}/) || [''])[0];
    const q1 = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), q2 = readFileSync(new URL('../supabase/cult-runoff-range.sql', import.meta.url), 'utf8');
    const rset = (q1.match(/create or replace function public\.cult_runoff_set\(p_id bigint, p_row jsonb\)[\s\S]*?end \$\$;/) || [''])[0];
    ok(/data-roed="\$\{r\.id\}"/.test(roForm) && /data-rid="\$\{r\.id\}"/.test(roForm) && /if \(E\[r\.id\]\) \{ open\+\+; return typeLine\(z, E\[r\.id\], r\); \}/.test(roForm)
      && /data-roedx="\$\{r\.id\}">Cancel edit<\/button>/.test(roForm) && /<span class="rg-ed">\$\{esc\(roEdWho\(r\)\)\}<\/span>/.test(roForm)
      && /<span class="ro-ed">\$\{esc\(roEdWho\(r\)\)\}<\/span>/.test(html) && /data-roed="\$\{r\.id\}" aria-label="Edit this row">Edit<\/button>/.test(html)
      && /const roEdWho = r => \(r\.edited_at \? `Edited by \$\{whoName\(r\.edited_by\)\} · \$\{whenSaid\(r\.edited_at\)\}` : ''\);/.test(html)
      && /note,created_by,created_at,edited_by,edited_at'\)/.test(html) && /function roEdit\(V, id\) \{/.test(html),
      'a logged runoff line has Edit, in the form and in the log, and says who edited it last and when');
    ok(/await sb\.rpc\('cult_runoff_set', \{ p_id: x\.id, p_row: x\.set \}\)/.test(wire) && /if \(was && roSame\(was, set\) && !\('day' in set\) && !\('zone' in set\)\) \{ delete F\.edits\[rid\]; same\+\+; continue; \}/.test(wire)
      && /d = r\.dataset\.rid \? \(F\.edits \|\| \{\}\)\[r\.dataset\.rid\] : \(F\.draft\[z\] = F\.draft\[z\] \|\| \{\}\);/.test(wire)
      && /Object\.keys\(S\.runoffForm\.edits \|\| \{\}\)\.length/.test(html),
      'an edit is saved only when something changed, and an open edit holds the redraws like typed numbers');
    ok(/create or replace function public\.cult_runoff_set\(p_id bigint, p_row jsonb\)/.test(q1) && /if not public\.cult_can_work\(\) then raise exception 'not allowed'; end if;\n  select \* into r from public\.cult_runoff where id = p_id and deleted_at is null for update;/.test(q1)
      && /edited_at = now\(\), edited_by = who/.test(q1) && /insert into public\.cult_runoff_edits \(runoff_id, before, after, edited_by\)/.test(q1)
      && /revoke all on table public\.cult_runoff_edits from anon, authenticated;/.test(q1) && /x not in \('day', 'zone', 'cup_ml', 'feed_ph', 'feed_ec', 'tray_ml', 'runoff_ph', 'runoff_ec', 'runoff_ec_over', 'note'\)/.test(rset)
      && /'zone', case when p_row \? 'zone' then \(p_row->>'zone'\)::int else r\.zone end/.test(rset) && /set day = \(a->>'day'\)::date, zone = \(a->>'zone'\)::int,/.test(rset)
      && /if \(p_row->>'day'\)::date > la then raise exception 'no future days'; end if;/.test(rset)
      && /update public\.cult_runoff_flags set note = 'reading edited' where runoff_id = new\.id and note is null;/.test(q2) && /if was = whats then/.test(q2)
      && /if \(new\.day, new\.zone\) is distinct from \(old\.day, old\.zone\) then/.test(q2) && /update public\.cult_runoff_flags set day = new\.day, zone = new\.zone where runoff_id = new\.id and note is null;/.test(q2),
      'the database: whoever may log runoff edits a line (numbers, OR, note, and its day and zone when it was logged under the wrong one), each edit kept with the line before it; the flags follow the new numbers, and a moved line takes its task and flags along');
    ok(/<input type="date" data-rm="day" value="\$\{esc\(d\.mv_day \|\| r\.day\)\}" max="\$\{today\}">/.test(html) && /data-rm="zone" list="ro-zl" autocomplete="off"/.test(html)
      && /<datalist id="ro-zl">\$\{roZoneList\(V, null\)/.test(roForm) && /const p = pickFrom\(roZoneList\(V, was\), i\.value\);/.test(wire)
      && /else \{ msg\.textContent = `"\$\{i\.value\.trim\(\)\}" isn't a zone of this room\. Kept \$\{i\.dataset\.ok\}\.`; i\.value = i\.dataset\.ok; \}/.test(wire)
      && /set\.day = md\.value;/.test(wire) && /if \(nz !== \(was\.zone == null \? null : \+was\.zone\)\) set\.zone = nz;/.test(wire),
      "an edit can move a line to its right day and zone; the zone box is typable and only keeps one of the room's zones");
  }
  // reminders start with use (2026-12-03, Gianni: "They've just started using the app today so lets not give them alerts for older stuff")
  {
    const room = { id: 'R1', tasks: [{ day: 2, kind: 'SPRAY', text: 'A' }, { day: 4, kind: 'SPRAY', text: 'B' }] }, C = { flip: '2026-12-01' };
    const T = CM.tasks(room, C, [], '2026-12-05', [], '2026-12-03');   // A was due 12/2, before the facility's first day; B 12/4
    assert.deepEqual(T.map(t => [t.text, t.status, !!t.pre]), [['A', 'past', true], ['B', 'late', false]], 'a task due before the first day of use is past, never late'); n++;
    assert.deepEqual(CM.attention(C, T, '2026-12-05', [], []).filter(a => a.k === 'missed').map(a => a.task), ['B'], 'and never "not marked complete"'); n++;
    assert.deepEqual(CM.tasks(room, C, [], '2026-12-05', []).map(t => [t.status, 'pre' in t]), [['late', false], ['late', false]], 'no first day given: as before'); n++;
    const one = [{ id: 3, room_id: 'R1', due: '2026-12-02', text: 'Old one-off', status: 'open' }];
    assert.deepEqual(CM.tasks({ id: 'R1', tasks: [] }, C, [], '2026-12-04', one, '2026-12-03').map(t => [t.status, !!t.pre]), [['past', true]], 'one-off tasks too'); n++;
    const vr = { id: 'R1', veg_tasks: [{ day: 1, kind: 'ACTION', text: 'X' }, { day: 3, kind: 'ACTION', text: 'Y' }] }, run = { tr: { d: '2026-12-02' }, flip: { d: '2026-12-16' } };
    assert.deepEqual(CM.vegSchedule(vr, run, [], '2026-12-05', '2026-12-03').rows.map(t => [t.text, t.late]), [['X', false], ['Y', true]], 'veg tasks: late only from the first day of use'); n++;
    assert.deepEqual(CM.vegSchedule(vr, run, [], '2026-12-05').rows.map(t => t.late), [true, true], 'veg tasks with no first day: as before'); n++;
    ok(/const TASKS_FROM = '2026-12-03';/.test(html) && /return first && first > TASKS_FROM \? first : TASKS_FROM;/.test(html)
      && /const T = CM\.roReplace\(CM\.tasks\(room, C, S\.done, today, S\.oneoffs, tasksFrom\(room\.site\)\), runoff, S\.roRange\);/.test(html)
      && /CM\.vegSchedule\(x\.room, x\.RN\.next\[0\] \|\| null, S\.done, today, tasksFrom\(x\.room\.site\)\)/.test(html)
      && /cutD < today && !cutTask\.pre\)/.test(html) && /CM\.diff\(t\.date, today\) <= 7 && !t\.pre\)\.length/.test(html),
      "task reminders start on the facility's first day of use (never before 12/3): Alerts, Needs attention, Tasks, the Overview and the clone cut");
  }
  ok(/function ovTaskRow\(t, room, canWork, today, band\) \{[\s\S]{0,400}const act = canWork && !t\.old && !t\.replaced \? taskBtns\(t, room\) : '';/.test(html) && /function taskBtns\(t, room\) \{[\s\S]{0,700}>Mark complete<\/button>/.test(html) && /markTask\(roomView\(room, CM\.todayLA\(\)\), cb\)/.test(html), "the Overview's tasks have Mark complete, saved against their own room");
  ok(/<span class="seg topnav" id="topnav" role="group" aria-label="Pages" hidden><button type="button" data-pg="overview">Overview<\/button><button type="button" data-pg="schedule">Cult Schedule<\/button><button type="button" data-pg="vegschedule">Veg Schedule<\/button><button type="button" data-pg="notes">Notes<\/button><button type="button" data-pg="photos">Photos<\/button><button type="button" data-pg="strains">Strains<\/button><button type="button" data-pg="trims">Trim Yields<\/button><button type="button" data-pg="alerts">/.test(html) && /function topNav\(\)/.test(html) && !/id="pagesel"/.test(html) && !/id="crumb-ov"/.test(html)
    && !/data-pg="check"/.test(html) && /location\.hash = `check&site=\$\{site\}&kind=\$\{kind\}&day=\$\{day\}`;/.test(html),
    'the top bar has buttons for Overview, Cult Schedule, Veg Schedule, Notes, Photos, Strains, Trim Yields and Alerts (they replaced the page selector); the checklists have no button there and open from the Overview rows');
  ok(/const nowBig = \(C, RN\) =>/.test(html), 'a room harvested lately has its words (nowBig) again');
  ok(/id="tm-rm">Remove from calendar<\/button>/.test(html) && /const CAL_KEEP = \/\^\(FLIP\|HARVEST\)\\b\/i/.test(html) && /const opts = \[\['once', 'Once'\], [\s\S]{0,60}\['week', 'Weekly'\], [\s\S]{0,50}\['every', 'Every cycle'\]/.test(html) && /data-atrep="\$\{k\}"/.test(html) && /async function calSave\(room, fn, msgEl, list = 'tasks'\)/.test(html),
    'tasks from the Overview: a calendar task removed for good (never the flip or harvest), one added for every cycle');
  ok(/<div id="ov-gl" class="ovx-all">\$\{ovRoomsHTML\(groups, today\)\}/.test(html) && /<i class="dot"><\/i>Air<\/th>/.test(html) && /<i class="dot"><\/i>Root zone<\/th>/.test(html) && /from\('cult_growlink_now'\)\.select\('room_id,growlink,reading_at,lights,setpoints,sensors,alerts,note'\)\.in\('room_id', ids\)/.test(html)
    && /from\('cult_substrate_now'\)\.select\('room_id,source,reading_at,sensors,note,lights'\)\.in\('room_id', ids\)/.test(html) && /function ovGlMerge\(\)/.test(html)
    && /CM\.glView\(row, \[\], CM\.envRows\(x\.room, x\.V\.C\), now, x\.V\.C\.state\)/.test(html) && /if \(!S\.room\) \{ ovGlLoad\(true\); return; \}/.test(html), "the Overview: Air and Root zone, Growlink's live readings and each room's AROYA or Grodan probes for every room switched on, judged like the room page, read every 5 minutes");
  ok(/rowspan="\$\{g\.rooms\.length\}"/.test(html) && !/--ov-/.test(html) && !/#view-rooms \./.test(html) && /\.ovk td\.ov-k\.act\{color:var\(--gx-neg-t\)\}/.test(html)
    && /table\.t thead th\{[^}]*border-top:3px solid var\(--gx-cyc\)/.test(html) && /\.vgt tr\.vg-h th\{background:color-mix\(in srgb,var\(--text\) 5%,var\(--panel\)\)/.test(html),
    "every page's tables in the tracker's look (no sheet colours left), each site beside its rooms");
  ok(/S\.rooms = all\.filter\(r => r\.active !== false\); S\.ovAll = all\.filter\(r => S\.rooms\.some\(x => x\.site === r\.site\)\)/.test(html) && /S\.rooms\.some\(r => r\.id === room\.id\) \? `<button/.test(html),
    "the Overview lists every room of a site with a room switched on; only rooms switched on open a page");
  ok(/\.ovt \.lnk,\.ov-c \.lnk\{all:unset;box-sizing:border-box;cursor:pointer;display:inline-flex[^}]*border:1px solid var\(--line2\)/.test(html)
    && /\.ovt td\.ov-room \.lnk,\.ov-c \.lnk,\.vgt tr\.vg-h \.lnk\{border:0;background:none;box-shadow:none;padding:2px 0;color:var\(--gx-cyc-t\);font-weight:700\}/.test(html)
    && /\.ty \.lnk\{all:unset;box-sizing:border-box;cursor:pointer;font-weight:700;font-size:13\.5px;color:var\(--gx-cyc-t\)\}/.test(html)
    && /\.ovx \.nm\{all:unset;cursor:pointer;font-weight:700;font-size:13\.5px;color:var\(--gx-cyc-t\)\}/.test(html), "room names are green links in every page's tables; other links in them stay buttons");
  // (2026-12-09, Gianni: "I kind of like the UI look of this, could we do something similar for the overview", "Yes, build it"
  // to the mockup, then "what about this section?" of the Tasks) the Overview in the Olympic tracker's look
  ok(/<div class="ovx-f\$\{shut \? ' shut' : ''\}"><div class="ovx-h" role="button" tabindex="0" data-ovxf="\$\{esc\(g\.site\.id\)\}" aria-expanded="\$\{!shut\}">/.test(html)
    && /localStorage\.setItem\('cult\.ovShut', JSON\.stringify\(\[\.\.\.S\.ovxShut\]\)\)/.test(html) && /<table class="ovx">\$\{col\}\$\{head\}<tbody>\$\{body\}<\/tbody><\/table>/.test(html)
    && !/<tfoot>|\.ovx tfoot/.test(html) && /const OVX_ROOT = \['vwc', 'ec', 'sub_temp'\];/.test(html) && /const AIR = GL\.ORDER\.filter\(m => !OVX_ROOT\.includes\(m\)\);/.test(html)
    && !/\.panel\.ov>h3\{background/.test(html) && /\.ovt thead th\{[^}]*border-top:3px solid var\(--gx-cyc\)/.test(html)
    && /\.ovk tr\.ovnt td\.ovnt-loc\{text-align:left;padding-left:30px/.test(html) && /\.ovk tr\.facgap td\{border-top:1px solid var\(--line2\)\}/.test(html),
    "the Overview in the tracker's look: a block per facility that folds (kept on the device), its column groups in colour, no Facility row (Gianni, 2026-12-09), and its Tasks, Veg Only and Next trims to match");
  // Schedule is its own page, separate from the readings.
  ok(/S\.schedule = S\.vegSched \|\| location\.hash === '#schedule';/.test(html) && /if \(S\.schedule\) return renderSchedule\(\);/.test(html)
    && /<div id="ov-tl" class="ovtl-all">\$\{ovTlHTML\(groups, today, ready \? after : new Map\(\), ready, finish\)\}/.test(html)
    && /<div id="ov-gl" class="ovx-all">/.test(html) && /const OT_DW = 24, OT_BACK = 52;/.test(html)
    && /--gx-tl:#0891b2;--gx-tl-t:#155e75;/.test(html) && /--gx-tl:#22d3ee;--gx-tl-t:#22d3ee;/.test(html)
    && /CM\.ovLane\(\{ runs: RN\.runs, cur: RN\.cur, C: V\.C, trim, today, W0, W1, schedule: true \}\)/.test(html)
    && !/id="ov-next"|data-next-toggle|overviewDates\.html/.test(html),
    "Schedule owns the cyan timeline, a lane per room under its facility, separate from Overview readings");
  // Veg Schedule (Liz, 2026-12-23: "make us a "veg schedule" tab next to the schedule tab ... in the same format as the flower so we
  // can see overlapping veg's in the same location"; Gianni: "we can have two schedule pages cult schedule and veg schedule")
  {
    const vegUI = html.slice(html.indexOf('const VG_ICON = {'), html.indexOf('/* ----- one room ----- */'));
    ok(vegUI.length > 5000 && /if \(S\.vegSched\) return renderVegSchedule\(\);/.test(html) && /S\.vegSched = location\.hash === '#vegschedule';/.test(html)
      && /S\.vegSched \? 'vegschedule' : S\.schedule \? 'schedule' : 'overview'/.test(html) && /<h1>Veg Schedule<\/h1>/.test(vegUI) && /<h1>Cult Schedule<\/h1>/.test(html)
      && !/<h1>Schedule<\/h1>|>Schedule<\/button>/.test(html), 'two schedule pages, Cult Schedule and Veg Schedule, each with its own tab and address');
    ok(/if \(!S\.vegSched\) scheduleTimeLoad\(force\);/.test(html) && !/sched\.manual|sched\.delays|scheduleRows\(/.test(vegUI),
      "Veg Schedule is drawn from the saved dates, never Cult Schedule's unsaved preview");
    ok(/CM\.vegRounds\(row, today\)\.filter\(v => !held \|\| v\.flip <= today \|\| v\.cut\.d <= today \|\| v\.planned \|\| v\.early\.some\(e => e\.done\)\)/.test(vegUI) && /held = sched\.skip23rd && x\.room\.site === 'S'/.test(vegUI),
      'Skip 23rd is one choice for both pages: 23rd keeps the rounds already cut or planned');
    ok(/\n  \.pg-schedule\{--clones:#007a9c;[^}]*--veg:#467a10;[^}]*\}/.test(html) && /\n  :root\[data-look="dark"\] \.pg-schedule\{--clones:#0b7b9f;[^}]*--veg:#4b8218;[^}]*\}/.test(html), 'clones and veg have their own colours in light and dark');
    ok(/<input type="text" id="sc-match" list="sc-match-days"/.test(vegUI) && !/<select/.test(vegUI), 'the overlap picker is typed into, not a plain dropdown');

    const me = { edit: true }, sites = { F: { id: 'F', short: '25th St' } }, S = { otCtx: new Map() }, today = '2026-12-23';
    const vg = new Function('CM','S','esc','otWhen','runName','ovxShort','ovxDays','scheduleDay','otTw','OT_DW','scheduleEditor','SC_LABEL','sched',
      html.match(/\nconst scName = .*/)[0] + '\n' + vegUI + '\nreturn { vgRoomDates, vgLane, vgLaneHTML, vgField, vgStops, vgOn, vgWho, scName };')(CM, S, String, (d, t) => `in ${CM.diff(t, d)} days`, r => 'Run ' + r.n,
      r => r.name.replace(/^25th /, ''), n => `${n} day${n === 1 ? '' : 's'}`, d => d, t => t.length * 6, 24, () => me.edit, { cut: 'Clone cut', transplant: 'Transplant' }, { skip23rd: true });
    const V = (cut, tr, flip, o = {}) => ({ ri: 0, n: 9, key: 'f' + flip.replace(/-/g, ''), cut: { d: cut, src: 'est' }, early: [], tr: { d: tr, src: 'est' }, flip, forecast: false, planned: false,
      stage: today >= flip ? 'done' : today >= tr ? 'veg' : today >= cut ? 'clones' : 'planned', run: { kind: 'next', n: 9, key: 'f' + flip.replace(/-/g, '') }, ...o });
    const words = v => vg.vgRoomDates({ rounds: [].concat(v) }, today).replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');
    assert.deepEqual([words(V('2027-01-03','2027-01-21','2027-02-13')), words(V('2026-12-13','2026-12-31','2027-01-23')), words(V('2026-11-21','2026-12-09','2027-01-01')), words([])],
      ['|01/03|01/21|02/13|Cut in 11 days|', '|12/13|12/31|01/23|Clones · day 11 of 18|', '|11/21|12/09|01/01|Veg · day 15 of 23|', '|No round planned|'],
      'a room shows its next round: the three dates and where it is'); n++;
    assert.deepEqual([words(V('2026-11-12','2026-11-29','2026-12-22')), words(V('2026-11-13','2026-11-30','2026-12-23')),
      words([V('2026-11-12','2026-11-29','2026-12-22', { run: { kind: 'cur', n: 9 } }), V('2027-01-03','2027-01-21','2027-02-13')])],
      ['|11/12|11/29|12/22|Flower start due 12/22|', '|11/13|11/30|12/23|Flower start today|', '|01/03|01/21|02/13|Cut in 11 days|'],
      'a planned flower start stays on its room until Metrc has it in flower, then the next round shows'); n++;
    ok(/class="vd next"[^>]*>12\/31</.test(vg.vgRoomDates({ rounds: [V('2026-12-13','2026-12-31','2027-01-23')] }, today)), 'the next date to come is in bold');

    // the lane: clones, then veg, each under its own symbol; the overlaps below, named when they fit
    const room = (id, name, ...rounds) => ({ id, room: { id, name: '25th ' + name }, rounds });
    const F1 = room('F1', 'Room 1', V('2026-11-21','2026-12-09','2027-01-01')), F3 = room('F3', 'Room 3', V('2026-12-13','2026-12-31','2027-01-23')), F2 = room('F2', 'Room 2', V('2027-01-03','2027-01-10','2027-02-13'));
    for (const x of [F1, F2, F3]) S.otCtx.set(x.id, x);
    const over = CM.vegOverlaps([F1, F2, F3], '2026-12-01', '2027-03-01'), lane = x => vg.vgLaneHTML(x.id, vg.vgLane(x, over), '2026-12-01', 90, today);
    const l1 = lane(F1), l3 = lane(F3);
    ok((l3.match(/class="ot-b vg-b clones on"/g) || []).length === 1 && (l3.match(/class="ot-b vg-b veg"/g) || []).length === 1 && /Run 9 · Clones · day 11 of 18/.test(l3) && /Run 9 · Veg · 23 days/.test(l3)
      && ['cut', 'transplant', 'flower'].every(k => new RegExp(`class="vg-m ${k}`).test(l3)), 'a round is drawn as clones then veg, with its cut, transplant and flower start');
    ok(/class="ot-b vg-b veg on"/.test(l1) && /style="left:1px;width:190px"[^>]*Clones/.test(l1), 'a round under way is solid; one cut before the window starts at its edge');
    ok(/class="vg-over r" data-over="2026-12-31" style="left:721px;width:22px"[^>]*title="In veg with Room 1 · Thu 12\/31 · 1 day"[^>]*><span>with Room 1<\/span>/.test(l3) && /class="vg-over l" data-over="2026-12-31"[^>]*><span>with Room 3<\/span>/.test(l1) && /data-over="2027-01-10"[^>]*><span>with Room 2 · 13 days<\/span>/.test(l3) && !/data-over="2027-01-10"/.test(l1),
      "red under the veg on the days another room is in veg too, naming that room inside, or beside it when it is only a day or two");
    ok(/class="vg-m transplant b"/.test(l3) || /class="vg-m transplant l"/.test(l3), "a date steps aside for an overlap that starts under it");
    ok(!vg.vgLane(F1, []).over.length && vg.vgLane(F1, over).over.length === 1, "a lane has only its own room's overlaps");
    {
      const G = [['2026-12-09', '2027-01-02'], ['2026-12-20', '2027-01-02'], ['2027-01-01', '2027-01-24']].map(([tr, flip], i) => room('G' + (i + 1), 'Room ' + (i + 1), V(CM.addDays(tr, -18), tr, flip))), all3 = (G.forEach(x => S.otCtx.set(x.id, x)), CM.vegOverlaps(G, '2026-12-01', '2027-03-01'));
      ok(/class="vg-over r" data-over="2027-01-01" style="left:745px;width:22px"[^>]*><span>with Room 1 \+ Room 2<\/span>/.test(vg.vgLaneHTML('G3', vg.vgLane(G[2], all3), '2026-12-01', 90, today)), 'three rooms on one day: both others are named');
      const Z = (d, o = {}) => V('2027-01-03', '2027-01-21', '2027-02-13', { early: [{ key: '11|CUT ZANGBANGER', name: 'Zangbanger', d, src: 'task', done: false }], ...o });
      const lz = d => { const x = room('F2', 'Room 2', Z(d)); return vg.vgLaneHTML('F2', vg.vgLane(x, []), '2026-12-01', 90, today); };
      ok(/class="ot-b vg-b clones side" style="left:625px;width:166px"[^>]*title="Run 9 · Zangbanger · [^"]*7 days"[^>]*><span>Zangbanger · 7 days<\/span>/.test(lz('2026-12-27')) && /class="vg-m cut r"[^>]*title="Run 9 · Zangbanger cut · Sun 12\/27"[^>]*>.*?<span>Cut 12\/27<\/span>/.test(lz('2026-12-27'))
        && /class="vg-m cut l"[^>]*title="Run 9 · Zangbanger cut · Fri 1\/1"[^>]*>.*?<span>Zangbanger 1\/1<\/span>/.test(lz('2027-01-01')) && /title="Run 9 · Clone cut · Sun 1\/3"[^>]*>.*?<span>Cut 1\/3<\/span>/.test(lz('2027-01-01')) && !/Zangbanger/.test(lz('2027-01-03')),
        "an early cut has its own symbol and a bar to the clone cut, named on the bar or by its date; on the clone cut's day it is that cut");
      assert.deepEqual([words(Z('2026-12-27')), words(Z('2026-12-20'))].map(t => t.split('|').filter(Boolean).pop()), ['Zangbanger cut in 4 days', 'Cut in 11 days'], "the room's line says the early cut while it is next"); n++;
      const X = { id: 'IA', V: { C: { flip: '2026-12-09' } } }, field = (e, on = true) => { me.edit = on; const r = vg.vgField(X, Z('2026-12-27'), 'side', e); me.edit = true; return r && [r.label, r.from, r.min, r.max, r.change]; };
      const e = { key: '11|CUT ZANGBANGER', name: 'Zangbanger', d: '2026-12-19', src: 'task', done: false };
      assert.deepEqual([field(e), field(e, false), field({ ...e, src: 'est' }), field({ ...e, src: 'tick', done: true })],
        [['Zangbanger cut', '2026-12-19', '2026-12-09', '2027-02-12', { room: 'IA', kind: 'cut', key: '11|CUT ZANGBANGER', from: '2026-12-19', cycle: '2026-12-09' }], null, null, null], 'the next early cut is changed on the room calendar, by a room editor; later ones follow their clone cut'); n++;
      assert.deepEqual([vg.vgOn(room('F2', 'Room 2', Z('2026-12-27')), '2026-12-27').w, vg.vgOn(room('F2', 'Room 2', Z('2026-12-27')), '2026-12-29').w], ['Zangbanger cut', 'Zangbanger clones · day 3'], 'and it is named on its days'); n++;
      assert.deepEqual([vg.scName({ kind: 'cut', key: '11|CUT ZANGBANGER', cycle: '2026-12-09' }), vg.scName({ kind: 'cut', key: '18|CUT CLONES', cycle: '2026-12-09' }), vg.scName({ kind: 'cut', key: 'f20270206' }), vg.scName({ kind: 'transplant', key: '35|TRANSPLANT CLONES', cycle: '2026-12-09' })],
        ['Zangbanger cut', 'Clone cut', 'Clone cut', 'Transplant'], 'History & restore says which cut was moved'); n++;
    }
    const g = [{ site: sites.F, rooms: [F1, F2, F3], over }], stops = vg.vgStops(g, today);
    assert.deepEqual([stops.days.size, stops.stops.map(s => [s.a, s.z, s.on.map(vg.vgWho).join()]), vg.vgStops(g, '2027-01-12').stops.map(s => [s.a, s.z]), vg.vgStops(g, today, 'O').stops.length],
      [14, [['2026-12-31', '2026-12-31', '25th St Room 1 + Room 3'], ['2027-01-10', '2027-01-22', '25th St Room 2 + Room 3']], [['2027-01-12', '2027-01-22']], 0],
      'the red dots: overlap days still to come, a stop for each stretch, all or one location'); n++;
    assert.deepEqual(['2026-12-12', '2026-12-13', '2026-12-20', '2026-12-31', '2027-01-02', '2027-01-23', '2027-01-24'].map(d => vg.vgOn(F3, d)?.w ?? null),
      [null, 'Clone cut', 'Clones · day 8', 'Transplant', 'Veg · day 3', 'Flower start', null], 'where a room is on a day'); n++;

    // changing a date: the next round's, by a room editor; on the run's plan when it is there, else the calendar's own task
    const X = { id: 'F3', V: { C: { flip: '2026-11-20' } } }, f = (v, k) => { const r = vg.vgField(X, v, k); return r && [r.change.kind, r.change.key, r.change.cycle || null, r.min, r.max]; };
    const own = (o, r) => V('2026-12-28','2027-01-14','2027-02-06', { ...o, run: { kind: 'next', n: 9, key: 'f20270206', ...r } });
    assert.deepEqual([f(own(), 'clones'), f(own(), 'veg'), f(own({}, { cut: { task: '18|CUT CLONES' }, tr: { task: '35|TRANSPLANT CLONES' } }), 'clones'), f(own({}, { cut: { task: '18|CUT CLONES' }, tr: { task: '35|TRANSPLANT CLONES' } }), 'veg'),
      f(own({ tr: { d: '2027-01-14', src: 'plan' } }, { cut: { task: '18|CUT CLONES' }, plan: { cut_by: '2026-12-28' } }), 'clones')],
      [['cut', 'f20270206', null, '2026-10-09', '2027-02-05'], ['transplant', 'f20270206', null, '2026-12-29', '2027-02-05'], ['cut', '18|CUT CLONES', '2026-11-20', '2026-11-20', '2027-02-05'], ['transplant', '35|TRANSPLANT CLONES', '2026-11-20', '2026-12-29', '2027-02-05'],
        ['cut', 'f20270206', null, '2026-10-09', '2027-01-13']],
      "a date is kept where the app already keeps it: the run's plan, else the room calendar's task; before the date after it"); n++;
    const from = (v, k) => vg.vgField(X, v, k).change.from;
    assert.deepEqual([from(own(), 'veg'), from(own({ tr: { d: '2027-02-06', src: 'plan' } }, { plan: { transplant_on: '2027-02-09' } }), 'veg'), from(own({ tr: { d: '2027-02-06', src: 'task' } }, { tr: { d: '2027-02-06', on: '2027-02-09', task: '35|TRANSPLANT CLONES' } }), 'veg'),
      from(own({ cut: { d: '2026-12-28', src: 'est' } }, { cut: { d: '2027-02-08', task: '18|CUT CLONES' } }), 'clones')], ['2027-01-14', '2027-02-09', '2027-02-09', '2027-02-08'],
      'a date left behind by an earlier flower start can still be changed: the save names the day as it is kept'); n++;
    me.edit = false; const viewer = f(own(), 'clones'); me.edit = true;
    assert.deepEqual([viewer, f(own(), 'flower'), f(own(), 'over'), f(own({ forecast: true }), 'clones'), f(own({}, { kind: 'cur' }), 'clones'), f(own({}, { key: null }), 'clones'), f(own({ cut: { d: '2026-12-01', src: 'tick', done: true } }), 'clones')],
      Array(7).fill(null), "no date to change for viewers, flower starts, overlaps, forecast rounds, runs in flower or clones marked cut"); n++;
    ok(/sb\.rpc\('cult_schedule_revision'\)/.test(vegUI) && /sb\.rpc\('cult_schedule_apply', \{ p_revision: r\.data, p_changes: \[\{ \.\.\.f\.change, to \}\] \}\)/.test(vegUI) && !/sb\.from\(/.test(vegUI)
      && /id="sc-history"/.test(vegUI) && /scheduleEditor\(\) \|\| canAdd\(\) \? '<button class="btn" id="sc-history"/.test(vegUI), 'a changed date goes through the schedule save, so History & restore has it');
    const sql = readFileSync(new URL('../supabase/cult-schedule.sql', import.meta.url), 'utf8');
    ok(/if stage in \('cut','transplant'\) then[\s\S]{0,400}jsonb_array_length\(p_changes\) <> 1\s+or b not between today - 120 and today \+ 400/.test(sql)
      && /case stage when 'cut' then '\^\\s\*cut\\M' else '\^\\s\*transplant\\M' end/.test(sql) && /prior\.status = 'done' or prior\.moved_to <> a or exists/.test(sql)
      && /\(not is_plan and k !~ '\^f\[0-9\]\{8\}\$'\) or was <> a/.test(sql), 'the server takes one clone cut or transplant a save, refuses a stale or done one, and allows a past day to be corrected');
    ok(/is distinct from b then\s+raise exception 'The date has changed since\. Nothing restored\.'/.test(sql) && /moved_to=b and status<>'done'/.test(sql)
      && /plan\.zones = '\[\]' then\s+perform public\.cult_run_delete\(rid,k\);/.test(sql), 'a restore puts back only the date saved, keeps what else the plan has, and removes a plan left empty');
  }
  // (2026-12-09, Gianni: "can we try having more colors to distinguish flower, clone cut, harvest, drying, trim, ect",
  // "everything should be clickable to get more info", "let's make collapsed the default for the next dates section but make
  // the expandableness more obvious")
  ok(/--gx-hv:#db2777;--gx-hv-t:#9d174d\}/.test(html) && /--gx-hv:#f472b6;--gx-hv-t:#f472b6\}/.test(html)
    && /\.ot-harvest\{[^}]*background:var\(--gx-hv\)/.test(html) && /\.ot-dry\{[^}]*border:1\.5px solid var\(--gx-root\)/.test(html)
    && /\.ot-m\{[^}]*background:var\(--gx-lit\)/.test(html) && /\.ot-leaf\{[^}]*background:var\(--leaf\)/.test(html),
    'the timeline uses pink harvests, amber drying, purple trim and green leaf pulls');
  const scheduleUI = html.slice(html.indexOf('const OT_DW ='), html.indexOf('function roomCard(V, today)'));
  {
    const summary = new Function('CM','RUN_STATE','esc','scheduleDay','ovxDays',
      scheduleUI.slice(scheduleUI.indexOf('function otRoomDates('),scheduleUI.indexOf('function otLaneHTML(')) +
      'return otRoomDates;')(CM, {drying:'Drying'}, String, String, n => n+' days');
    const C = {state:'flower',day:5,harvestDate:'2027-02-04',daysLeft:51};
    const cur = {kind:'cur',flip:{d:'2026-12-11'},harvest:{d:C.harvestDate},trim:{a:'2027-02-14',z:'2027-02-16'}};
    const next = {kind:'next',flip:{d:'2027-02-06'},harvest:{d:'2027-04-02'},trim:null};
    const row = summary(C,{cur,next:[next]});
    const visible = s => s.replace(/<[^>]*>/g,' ').trim().replace(/\s+/g,' ');
    ok(visible(row) === '5 02/04 02/14', 'one current day and two MM/DD dates, without the flip or the end of trim');
    ok(row.includes('Trim start') && !row.includes('2027-02-16'), 'the trim cell describes only the start of a multi-day trim');
    const soon = summary({...C,day:55,daysLeft:1,harvestDate:'2027-12-21'},{cur:{...cur,trim:{a:'2027-12-31',z:'2028-01-02'}}});
    ok(soon.includes('hv due') && soon.includes('Harvest in 1 day') && visible(soon) === '55 12/21 12/31',
      'an imminent harvest stands out without an extra countdown line, even when trim spans New Year');
    const late = summary({...C,day:57,daysLeft:-1},{cur:{...cur,harvest:{d:'2027-02-05'}}},{label:'Check Metrc'});
    ok(late.includes('Check Metrc') && late.includes('>02/04<') && !late.includes('>02/05<'),
      'checked harvest retains its target instead of the booking date');
    const past = summary({state:'harvested'},{cur:{...cur,state:'drying',harvest:{d:'2027-02-01',last:'2027-02-02',src:'metrc'},
      trim:{a:'2027-02-12',z:'2027-02-12',src:'sheet'}}});
    ok(visible(past) === '— 02/02 02/12 Drying', 'harvested rooms use recorded dates and one-day trims');
    const planned = summary({state:'empty'},{next:[next]});
    ok(visible(planned) === '— 04/02 — Planned', 'a planned run has no current day and a missing trim stays blank');
    ok(visible(summary({state:'empty'},{next:[]})) === 'Empty', 'no run shows only the empty status');
    const headings = scheduleUI.match(/<div class="ot-labels">([\s\S]*?)<\/div>/);
    ok(headings && visible(headings[1]) === 'Facility Room Day Harvest Trim', 'pinned headings identify the current day, harvest and trim start');
  }
  ok(scheduleUI.includes('data-collision=') && scheduleUI.includes("byType.set('Fixed',fixed)") &&
    scheduleUI.includes('data-step="-1"') && scheduleUI.includes('data-step="1"') && scheduleUI.includes('phCombo(picker, options.id)') &&
    scheduleUI.includes('All on this day'), 'conflict types, fixed dates, day navigation and room search are available together');
  {
    const filters = new Function(scheduleUI.slice(scheduleUI.indexOf('function scheduleFilters('),
      scheduleUI.indexOf('function scheduleWire(')) + 'return scheduleFilters;')();
    const keys = [...scheduleUI.matchAll(/<button type="button" data-stage="(\w+)"/g)].map(m => m[1]);
    ok(keys.join() === 'all,flower,future,leaf,harvest,clean,dry,trim,tasks', 'Schedule has a button for each stage, one for added tasks, and All');
    ok(/data-stage="tasks"[^<]*<\/button>\s*<\/div>\s*<div id="ov-tl"/.test(scheduleUI),
      'the task filters sit directly above the timeline');
    const buttons = keys.map(stage => ({ dataset: { stage }, setAttribute(k, v) { this[k] = v; } }));
    const stages = [], hidden = {};
    const redraw = () => filters({ classList: { toggle(k, v) { hidden[k] = v; } } }, buttons, stages);
    const click = key => buttons[keys.indexOf(key)].onclick();
    const shows = (...selected) => keys.every((k, i) => {
      const on = k === 'all' ? !selected.length : selected.includes(k);
      return buttons[i]['aria-pressed'] === String(on) && (k === 'all' || hidden['hide-' + k] === (!!selected.length && !on));
    });
    redraw();
    ok(shows(), 'Schedule opens with all stages visible');
    click('trim');
    ok(shows('trim'), 'one click isolates trim');
    click('harvest'); redraw();
    ok(shows('trim', 'harvest'), 'combined filters survive a preview redraw');
    click('trim'); click('harvest');
    ok(shows(), 'removing the last filter restores All');
    click('leaf'); click('all');
    ok(shows(), 'All clears the selection in one click');
    keys.slice(1).forEach(click);
    ok(shows(), 'choosing every task returns to All');
    ok(['leaf','harvest','clean','dry'].every(k => html.includes(`.hide-${k} .ot-${k}:not(.ot-hit)`))
      && html.includes('.hide-trim .ot-m.trim:not(.ot-hit)'), 'selected conflicts reveal hidden jobs and trim captions');
  }
  const timeRead = readFileSync(new URL('../supabase/cult-schedule-timesheets.sql', import.meta.url), 'utf8');
  ok(timeRead.includes('stable security invoker') && timeRead.includes('public.cult_can_view() is not true') &&
    timeRead.includes('public.cult_preview_site() is not null') && timeRead.includes("public.ts_me()->>'active'") &&
    timeRead.includes('code = any(public.cult_my_sites())') && timeRead.includes('from public, anon, authenticated;') &&
    !/security definer|insert into|update public|delete from|employee_name|employee_uuid|distro_shifts/i.test(timeRead),
    'the time comparison respects both apps, row policies, facility scope and Grower view without writing');
  ok(timeRead.includes('jsonb_array_elements(d.shifts)') && timeRead.includes("s#>>'{job,title}'") &&
    timeRead.includes("d.region = 'CA'") && timeRead.includes("s->>'worked_min'") && timeRead.includes('public.crew_board(') &&
    timeRead.includes('public.crew_board_missed(') && timeRead.includes("'site',code,'day',day,'sources',sources") &&
    scheduleUI.includes('scheduleTimeList(baseline)') && scheduleUI.includes('scheduleTimeCard(X,k,i,today)') &&
    scheduleUI.includes('S.tsOk && !S.me?.preview') && !scheduleUI.includes(".from('ts_days')"),
    'Schedule shows only grouped site activity in the saved-date review and the relevant task cards');
  ok(scheduleUI.includes("scheduleLimit('Max run start delay','cap'") &&
    scheduleUI.includes("scheduleLimit('Leaf pull window','flex'") && scheduleUI.includes('Fixed to the flower cycle') &&
    !scheduleUI.includes('Max harvest delay') && !scheduleUI.includes('sched.harvest') && !html.includes('harvestFlex') &&
    scheduleUI.includes('flex: CM.PULL_LIMIT, protect: true') && scheduleUI.includes('CM.crewPlan('),
    'suggestions use future room loads and flexible leaf pulls, with fixed harvest timing');
  ok(scheduleUI.includes("existingOnly: sched.skip23rd && x.room.site === 'S'") &&
    scheduleUI.includes('let sched = scheduleScenario(true), otherSchedule = scheduleScenario(false)') &&
    scheduleUI.includes('[sched,otherSchedule] = [otherSchedule,sched]') && scheduleUI.includes('if (x.existingOnly) continue;') &&
    scheduleUI.includes('data-scope="skip"') && scheduleUI.includes('data-scope="all"') && scheduleUI.includes('!x.existingOnly && !x.RN.next.some'),
    'Schedule defaults to skipping 23rd with separate drafts, no hidden edits and no missing-start prompts for held rooms');
  ok(scheduleUI.includes('!scheduleEditor() || scheduleTrial(rows)') && scheduleUI.includes('!!sched.limits || sched.manual.some(e => e.trial || e.suggested)') &&
    scheduleUI.includes('Math.abs(l.offset) > CM.PULL_LIMIT') && scheduleUI.includes('limits: sched.limits, ...sched.limits'),
    'all optimizer suggestions stay in preview even after other edits and undo restores the prior limits');
  ok(scheduleUI.includes('CM.crewCapacity(options)') && scheduleUI.includes('proof.extra === extra') &&
    scheduleUI.includes('id="sc-short"') && scheduleUI.includes('id="sc-coverage"') &&
    scheduleUI.includes('sched.search !== limits') && scheduleUI.includes('fresh.signature !== signature'),
    'show the short harvest and capacity evidence separately and discard stale search results');
  const approval = readFileSync(new URL('../supabase/cult-schedule.sql', import.meta.url), 'utf8');
  ok(scheduleUI.includes('through = CM.forecastThrough(today)') && scheduleUI.includes('scheduleMonths(today,finish,ready ? after : null)') &&
    scheduleUI.includes('grid.dataset.today !== CM.todayLA()') && scheduleUI.includes('delays:sched.delays'),
    'month jumps, the rolling cutoff and the optimizer use the same schedule window');
  ok(scheduleUI.includes('real = own.filter(e => !e.forecast)') && scheduleUI.includes('forecast:true, trial:true') &&
    scheduleUI.includes('r.forecast && r.delay'), 'manual edits and drag previews of extrapolated runs stay separate from real plans');
  ok(scheduleUI.includes('Apply suggested schedule') && scheduleUI.includes("scheduleConfirm(view, 'Confirm and save', 'cult_schedule_apply'")
    && scheduleUI.includes("scheduleConfirm(view, 'Confirm restore', 'cult_schedule_restore'") && scheduleUI.includes('!S.me.preview'),
    'only the review confirmation writes schedule dates and history includes a separate restore confirmation');
  ok(scheduleUI.includes('function scheduleDateForm(') && scheduleUI.includes('X.moveDate(field,input.value)') &&
    scheduleUI.includes('CM.crewCheck(x, next') && scheduleUI.includes('scheduleMark(el.querySelector') && scheduleUI.includes('What changed'),
    'card date changes go through the preview, validation and the change list');
  {
    const { dates, form, edits, flag } = new Function('CM','SC_LABEL','sched','OT_ICON','esc','ovxDays','S','otPl','whenSaid',
      scheduleUI.slice(scheduleUI.indexOf('function scheduleEdits('), scheduleUI.indexOf('function scheduleDates(')) +
      scheduleUI.slice(scheduleUI.indexOf('function scheduleField('), scheduleUI.indexOf('function scheduleRunWire(')) +
      'return {dates:scheduleRunDates,form:scheduleRunForm,edits:scheduleEdits,flag:scheduleHarvestFlag};'
    )(CM, {}, {manual:[]}, {trim:'scissors'}, String, n => n + ' days',
      {meta:[{license:'sample',synced_at:'2026-12-14T01:00:00Z'}]}, n => n+' plants', String);
    const today = '2026-12-14', a = '2026-12-11', z = '2027-02-04';
    const r = { kind:'cur', flip:{d:a,src:'metrc'}, harvest:{d:z,last:z,src:'plan'}, dryStart:'2027-02-05',
      trim:{a:'2027-02-14',z:'2027-02-16'}, calendar:{harvest:{key:'56|HARVEST'},trim:{key:'66|TRIM'}} };
    const x = { id:'test', V:{C:{}}, RN:{runs:[r],next:[],usual:{trimDays:3}}, leaves:[],
      L:{bars:[{ri:0,k:'fl'}],marks:[{ri:0,k:'trim'}]}, moveDate(){} };
    const active = dates(x,0,today), card = form(active);
    ok(!active.start && active.end.kind === 'harvest' && active.trim.kind === 'trim' && active.span === 2 &&
      !card.includes('id="sc-start"') && card.includes('Metrc · Locked') && card.includes('value="2027-02-16"'),
      'an active run locks its recorded start and shows the last day of a three-day trim');
    ok(!form(dates({...x,moveDate:null},0,today)).includes('<input'), 'read-only users see dates without editors');
    r.trim.src = 'sheet';
    ok(!dates(x,0,today).trim, 'trim sheet dates cannot be edited from the run card');
    r.trim.src = 'est';
    r.kind = 'next'; r.key = 'f20261211'; x.RN.next = [r]; x.L.bars[0].k = 'pl';
    ok(!dates(x,0,a).start && !dates(x,0,today).start, 'today and earlier starts stay locked on the paired card');
    const future = dates(x,0,'2026-12-01'), newStart = '2026-12-13';
    const batch = edits(x,future.start,newStart,[{...future.end,to:'2027-02-07'},{...future.trim,to:'2027-02-18'}]);
    assert.deepEqual(batch.map(e => [e.kind,e.cycle,e.to]), [
      ['plan',a,newStart],['harvest',newStart,'2027-02-07'],['trim',newStart,'2027-02-18']
    ], 'one date preview uses the moved cycle for both explicit corrections'); n++;
    ok(edits(x,future.start,newStart).length === 1, 'changing just the start keeps downstream tasks linked');
    r.kind = 'past'; r.harvest.src = 'metrc'; x.L.bars[0].k = 'hd';
    ok(!form(dates(x,0,today)).includes('<input'), 'recorded runs keep all three dates read-only');
    const task = {status:'done',doneAt:'2026-12-14T03:00:00Z'};
    const cur = {kind:'cur',flip:{d:'2026-10-12'},harvest:{planned:'2026-12-13',d:today,last:today},calendar:{harvest:task}};
    const row = {room:{license:'sample'},V:{C:{state:'flower',harvestDate:'2026-12-13'},P:{total:54}},
      RN:{cur,runs:[cur]},L:{bars:[{ri:0,k:'late'}],marks:[]}};
    row.L.harvestFlag = flag(row,today);
    const late = form(dates(row,0,today));
    ok(row.L.harvestFlag.label === 'Check Metrc' && late.includes('Due Sun 12/13 · Day 63') && late.includes('Checked off 12/13') &&
      late.includes('54 plants in flower') && late.includes('Before checkoff') && late.includes('uses 12/14 only to project'),
      'a checked harvest separates the LA target and task log from Metrc and the rolled-forward projection');
    ok(!flag(row,'2026-12-13'), 'a harvest due today is not past target');
    row.V.C.harvestDate = '2026-12-12';
    task.status = 'open';
    ok(flag(row,today).due.includes('12/12 · Day 62') && flag(row,today).label === 'Harvest overdue' &&
      flag(row,today).status === 'No checkoff', 'an open harvest follows a manual target and ignores an old checkoff timestamp');
    row.V.P.total = 0; task.status = 'progress';
    ok(flag(row,today).status === 'In progress' && !flag(row,today).reason.includes('plants in flower'),
      'missing flowering counts do not imply plants remain in the room');
    row.V.C.state = 'harvested';
    ok(!flag(row,today), 'a confirmed harvest clears the target warning');
  }
  ok(scheduleUI.includes('sched.undo.push({ delays: sched.delays, pulls: sched.pulls, manual: sched.manual,') &&
    scheduleUI.includes('Object.assign(sched, sched.undo.pop())') && scheduleUI.includes('Preview cleared. Showing saved dates.') &&
    scheduleUI.includes('History &amp; restore'), 'undo and reset include manual dates and saved changes have a separate restore');
  ok(approval.includes("stage in ('start','plan','flip') and least(a,b) <= today") &&
    approval.includes("item->>'kind' in ('start','plan','flip') and least(b,(item->>'from')::date) <= today") &&
    approval.includes("'previous',prior.moved_to") && approval.includes("'previous',plan.flip_on") &&
    approval.includes("jsonb_build_object('moved_to',item->'previous')"), 'saving and restoring protect future starts and preserve previous overrides');
  ok(approval.includes('p_revision is distinct from public.cult_schedule_revision()') && approval.includes('public.cult_can_edit() is not true')
    && approval.includes('id = any(ids) and active') && approval.includes('enable row level security') && approval.includes('rooms <@ public.cult_my_rooms()')
    && approval.includes('revoke all on function public.cult_schedule_apply(text,jsonb) from public, anon'),
    'schedule approvals require a fresh revision, room setup rights and access to the affected rooms');
  ok(approval.includes('b - a not between 1 and 3') && approval.includes('abs(b-a) > 2') && approval.includes('perform public.cult_run_save')
    && approval.includes('perform public.cult_task_set') && approval.includes('updated_at=batch.applied_at') && approval.includes('done_at=batch.applied_at'),
    'the server enforces both limits, uses the regular writers and protects later edits on restore');
  ok(!/clone cut|clones cut|ot-m cut/i.test(scheduleUI) && ['leaf','harvest','clean','trim'].every(k =>
    scheduleUI.split('${OT_ICON.' + k + '}').length === (k === 'trim' ? 4 : 3)), 'the timeline, legend and run end share task symbols and leave clone cuts off Schedule');
  ok(/trim: '<svg[^\n]+<circle[^\n]+<circle/.test(scheduleUI) && /class="ot-leaf[^\n]+OT_ICON\.leaf/.test(scheduleUI)
    && /class="ot-harvest[^\n]+OT_ICON\.harvest/.test(scheduleUI) && /class="ot-m trim[^\n]+OT_ICON\.trim/.test(scheduleUI),
    'scissors identify trim, with separate leaf and harvest icons on the corresponding tasks');
  ok(!/data-ovtl|cult\.ovTlOpen|ot-hc/.test(html) && /data-otk="h\$\{i\}"/.test(html) && /\.ovtl \.ot-band span\{position:static\}/.test(html)
    && /class="ot-guide" hidden/.test(html) && /class="ot-leaf/.test(html) && /grid\.onpointermove/.test(html),
    'Schedule has fixed date labels, one harvest per run, a daily guide and leaf pulls');
  ok(html.includes('--ot-dw:${OT_DW}px') && html.includes('width:calc(var(--ot-dw) - 2px)') && html.includes('width:var(--ot-dw,20px)')
    && html.includes('CM.ovTaskSpan(S.otCtx.get(line.dataset.otr).L, task.dataset.otk)') && html.includes('.ot-guide.task-span{'),
    'Schedule draws task guides and all day-based markers at the same zoom');
  ok(/<button type="button" class="ot-harvest/.test(html) && /w = x\(b\.harvest \|\| b\.z\) - a - 2/.test(html)
    && /h: x\.L\.bars/.test(html) && !/\.ot-b b\[data-otk\]/.test(html), 'harvest is a separate one-day button and travels with the preview');
  ok(/<button type="button" data-overlap="\$\{d\}" aria-label=/.test(html) && /width:11px;height:11px;background:var\(--conflict\)/.test(html)
    && /highlight\(sched\.overlap === dot\.dataset\.overlap \? null : dot\.dataset\.overlap\)/.test(html)
    && /data-work="Trim /.test(html) && /data-work="Leaf pull /.test(html) && /data-work="Harvest /.test(html)
    && /node\.dataset\.work === `\$\{j\.k\} \$\{j\.start\}`/.test(html),
    'conflict dots are buttons distinct from the day, highlighting the specific jobs through the end of each task');
  ok(/const t = e\.target\.closest\('\[data-otk\],\[data-otday\],\[data-otfac\]'\); if \(t && og\.contains\(t\)\) \{ e\.stopPropagation\(\); otOpen\(t\); return; \}\n      otAddAt\(e, og\);/.test(html)
    && ['otFlowerHTML', 'otHvHTML', 'otDoneHTML', 'otPlanHTML', 'otDryHTML', 'otMarkHTML', 'otDayPop', 'otFacPop'].every(f => html.includes(`function ${f}(`))
    && /data-otday="\$\{d\}"/.test(html) && /data-otfac="\$\{esc\(g\.site\.id\)\}"/.test(html) && /data-otr="\$\{esc\(room\.id\)\}"/.test(html),
    "every bar, harvest, dry line and mark on the timeline, each day and each facility opens a card about only that");
  // (2026-12-10, Gianni: "I want the on click trim popup to look more like these. Trim, drying, clone cuts need to stand out
  // more", "there should be more historical data as well")
  ok(/\.ot-dry\{[^}]*border:1\.5px solid var\(--gx-root\)/.test(html) && /\.ot-m\{position:absolute;top:31px;height:18px;[^}]*background:var\(--gx-lit\)/.test(html)
    && /\.ot-m\{[^}]*display:flex;[^}]*justify-content:center/.test(html) && !html.includes('ot-ml')
    && /grid-auto-rows:54px/.test(html), 'the trim icon and date share a centered row inside the booked span');
  {
    const drawLane = new Function('CM','OT_DW','OT_ICON','otTw','esc',
      scheduleUI.slice(scheduleUI.indexOf('function otLaneHTML('), scheduleUI.indexOf('function ovTlHTML(')) + 'return otLaneHTML;'
    )(CM, 24, { trim: '<svg></svg>' }, text => text.length * 6, String);
    const renderTrim = (d, z, days = 14) => drawLane({
      bars: [], cleanings: [], leaves: [], dry: [], marks: [{ k: 'trim', d, z, txt: ['trim ' + CM.wday(d)] }]
    }, d, days, d);
    const three = renderTrim('2027-01-08','2027-01-10');
    ok(three.includes('width:70px') && three.endsWith('<svg></svg>Fri 1/8</div>')
      && three.includes('aria-label="Trim · Fri 1/8 to Sun 1/10"')
      && (three.match(/data-otk=/g) || []).length === 1, 'Jan 8 trim has one control, a date inside it and the whole booked range on hover');
    const two = renderTrim('2026-12-31','2027-01-01'), one = renderTrim('2027-01-08','2027-01-08');
    ok(two.includes('width:46px') && two.endsWith('<svg></svg>12/31</div>') && two.includes('to Fri 1/1')
      && one.includes('width:22px') && one.endsWith('<svg></svg></div>') && one.includes('title="Trim · Fri 1/8"')
      && renderTrim('2027-01-08','2027-01-10',1).endsWith('<svg></svg></div>'),
      'two days fit the numeric start date, one visible day keeps just the scissors with the date in the title');
  }
  ok(/function otCard\(o\)/.test(html) && /<button class="nm" type="button" data-otgo="\$\{esc\(o\.room\.id\)\}"/.test(html) && /showPop\(h, t, \{ card: true \}\);/.test(html)
    && /p\.classList\.toggle\('otp', !!\(o && o\.card\)\);/.test(html) && /const tr = ovTrim\(V, RN\), rows = ovNowRows\(V\);/.test(html)
    && /const otNow = \(V, sw\) => ovNowRows\(V\)\.map\(z => \(\{ name: z\.name, sw: sw\(z\.name\), right: ovPlantsWords\(z\) \}\)\);/.test(html)
    && /total: full \? otCropTotal\(c\) : P && P\.total != null \? \['Expected', `\u2248 \$\{lbFmt\(P\.total, 1\)\} lb`\] : null,/.test(html),
    "the timeline's cards in the Next trims cards' look: the room's name (it opens the room), the day in bold, a row a strain with its plants and lights, or its pounds once trimmed; a trim to come, its expected pounds");
  ok(/const W0 = otFirst\(groups, today\), W1 = CM\.addDays\(finish, 1\)/.test(html) && /<div class="ot-g\$\{canAdd\(\) \? ' can-add' : ''\}" data-w0="\$\{W0\}"/.test(html)
    && /otKeep\(\);\n  el\.innerHTML = h;\n  otPlace\(\);/.test(html)
    && /loadHistory\(room\.id, force\);/.test(html) && /loadRuns\(room, force\)\.then/.test(html) && /if \(S\.schedule\) scheduleSoon\(\);/.test(html),
    "the timeline reaches back to the rooms' earliest run on record (up to a year), opens on last week, keeps its place by its days, and reads each room's history while open");
  ok(!/\.ovtl\s+\.ovx-w\s*\{[^}]*max-height/.test(html) && html.includes('grid-auto-rows:var(--ot-row)')
    && scheduleUI.includes('--ot-rows:${Math.max(1,S.otCtx.size)}') && !scheduleUI.includes('w.scrollTop'),
    'Schedule fits the visible rooms and leaves vertical scrolling to the page on desktop and mobile');
  ok(/<div class="ot-site" data-otsite="\$\{esc\(g.site.id\)\}"\$\{fit\.style\}>/.test(scheduleUI)
    && scheduleUI.includes('Math.max(0,groups.length - 1)') && html.includes('var(--ot-gaps) * var(--ot-gap)')
    && html.includes('.ot-site+.ot-site{border-top:var(--ot-gap)') && html.includes('otFacilityFocus(anchor);')
    && html.includes('otFacilityFocus();') && html.includes('.ot-ln:not(:has(.ot-hit))'),
    'Schedule budgets space between facilities, highlights the open site and keeps conflicting work visible');
  // (2026-12-10, Gianni: "a today button right here to center things")
  ok(/<div class="ot-c ot-rh"><div class="ot-actions"><button class="ot-today" type="button" data-ottoday title="Center the timeline on today">Today<\/button><button type="button" class="ot-clear"/.test(html)
    && /const view = w\.clientWidth - \(c \? c\.getBoundingClientRect\(\)\.width : 0\), mid = CM\.diff\(g\.dataset\.w0, day\) \* OT_DW \+ OT_DW \/ 2;/.test(html)
    && /w\.scrollTo\(\{ left: Math\.max\(0, Math\.round\(mid - view \/ 2\)\), behavior: calm \? 'auto' : 'smooth' \}\);/.test(html)
    && /if \(e\.target\.closest\('\[data-ottoday\]'\)\) \{ otToday\(\); return; \}/.test(html) && /\.ot-today\{all:unset;cursor:pointer;/.test(html),
    "the timeline's corner has a Today button that scrolls today to the middle of the lanes");
  // (2026-12-09, Gianni: "Yes, restyle them" to the room pages, Veg, Alerts and Trim Yields matching the Overview)
  ok(/<table class="ovx ovx-v">\$\{col\}\$\{head\}<tbody>\$\{body\}<\/tbody><\/table>/.test(html) && /\.panel \.ovx\{--bg:var\(--panel\)\}/.test(html)
    && /<th class="gx1 gs" colspan="\$\{maxPast\}"><i class="dot"><\/i>Trims<\/th>/.test(html) && /<th class="gx4 gs" colspan="2"><i class="dot"><\/i>To come<\/th>/.test(html)
    && /class="gl-t \$\{OVX_ROOT\.includes\(t\.m\) \? 'gx3' : 'gx2'\}/.test(html) && /\.gl-t\.off b,\.gl-t\.off em,\.gl-t\.off svg\{color:var\(--gx-neg-t\)\}/.test(html)
    && /\/SPRAY\/\.test\(t\.kind\) \? 'spray' : \/ACTION\/i\.test\(t\.kind\) \? 'act' : ''/.test(html) && /\.tasks li\.late \.d b,\.tasks li\.today \.d b\{color:var\(--gx-neg-t\)\}/.test(html),
    "the other pages in the tracker's look: the Veg page's sensors and Trim Yields in banded groups, the room's readings in their group's colour (red off plan), Action and late days in red");
  // (2026-12-09, Gianni: "why is 23rd showing overdue trim I can see it in the google drive and the distro pipeline app?")
  ok(/if \(r && r\.trim && r\.trim\.src === 'sheet'\) return \{ d: r\.trim\.a, st: r\.trim\.z < CM\.todayLA\(\) \? 'done' : '', src: 'sheet', z: r\.trim\.z \};\n  const t = V\.T\.find\(x => x\.src === 'cal' && \/\^TRIM/.test(html),
    "a room's trim on the Overview follows the trim sheets once the run is on them, before the calendar's TRIM");
  // (2026-12-09, Gianni: "it's still marked overdue?") the Overview reads a harvested room's history itself, not only its page
  ok(/for \(const x of views\) if \(x\.V\.C\.state === 'harvested' && !\(S\.hist\[x\.room\.id\] && S\.hist\[x\.room\.id\]\.data\)\) loadHistory\(x\.room\.id\);/.test(html)
    && /if \(S\.alerts && !S\.room\) alertsSoon\(\);\n  if \(ovOn\(\)\) ovSoon\(\);\n\}/.test(html) && /const ovSoon = \(\) => \{ clearTimeout\(ovTimer\); ovTimer = setTimeout\(\(\) => \{ if \(ovOn\(\) && S\.ovf !== 'veg' && !formOpen\(\)\) render\(\); \}, 150\); \};/.test(html),
    "the Overview reads each harvested room's history (its trim sheets) and draws again with each answer, so a fresh visit shows the sheets' trim");
  { // its text colours keep 4.5:1 in the light look, on the page, the panels and the tinted group heads
    const root = (html.match(/:root\{(--gx-cyc:[^}]*)\}/) || [])[1] || '', V = Object.fromEntries(root.split(';').map(x => x.split(':')));
    const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const L = h => { const [r, g, b] = hex(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }, cr = (a, b) => (Math.max(L(a), L(b)) + 0.05) / (Math.min(L(a), L(b)) + 0.05);
    const mix = (a, b, p) => '#' + hex(a).map((x, i) => Math.round(x * p + hex(b)[i] * (1 - p)).toString(16).padStart(2, '0')).join('');
    ok(['cyc', 'air', 'root', 'lit', 'neg', 'tl', 'hv'].every(k => /^#[0-9a-f]{6}$/.test(V[`--gx-${k}-t`] || '') && ['#ffffff', '#f6f7f4', mix(V[`--gx-${k}`], '#f6f7f4', 0.17)].every(bg => cr(V[`--gx-${k}-t`], bg) >= 4.5)),
      "the tracker look's text colours read 4.5:1 or better in the light look");
    const rails = [...html.matchAll(/\.ot-site\[data-otsite="(\w+)"\]\{--ot-light:(#\w+);--ot-dark:(#\w+)\}/g)];
    ok(['S','F','I','O'].every(id => rails.some(r => r[1] === id)) &&
      [[2,'#f6f7f4'],[3,'#121614']].every(([i,bg]) => new Set(rails.map(r => r[i])).size === rails.length &&
        rails.every(r => cr(r[i], mix(r[i], bg, .14)) >= 4.5)),
      'each facility has its own readable Schedule rail color in both themes');
  }
  {   // the Overview's 24-hour graph: values, the plan each was held to (CO2 none in the dark), the dark hours
    const now = Date.parse('2026-11-25T23:00:00Z'), lights = { on: '13:00', off: '01:00', tz: 'America/Los_Angeles' };
    const E = [{ from: '2026-11-18', to: '2026-12-02', temp: '78f - 76f', hum: '62% - 60%', vpd: 1.2, co2: 1500 }];
    const rows = [{ at: '2026-11-25T10:00:00Z', temp: 75, co2: 900 }, { at: '2026-11-25T22:00:00Z', temp: 79, co2: 1400 }, { at: '2026-11-24T10:00:00Z', temp: 70 }];
    const D = CM.glDay(rows, 'temp', lights, E, now);
    assert.deepEqual(D.pts, [[Date.parse('2026-11-25T10:00:00Z'), 75], [Date.parse('2026-11-25T22:00:00Z'), 79]], 'only the last 24 hours, oldest first'); n++;
    assert.deepEqual(D.plan.map(p => p[1]), [76, 78], 'the night plan at 2 AM, the day plan at 2 PM'); n++;
    assert.deepEqual(CM.glDay(rows, 'co2', lights, E, now).plan.map(p => p[1]), [null, 1500], 'CO2 has no plan with the lights off'); n++;
    assert.deepEqual([D.dark.length, new Date(D.dark[0][0]).toISOString(), D.min, D.max], [1, '2026-11-25T09:00:00.000Z', 75, 79], 'one dark stretch (1 AM to 1 PM), low and high'); n++;
    assert.deepEqual([D.judged, D.offPct, D.avgGap], [2, 0, 0], 'both readings within 2°F of their plan: never off, no gap'); n++;
    const D2 = CM.glDay([{ at: '2026-11-25T10:00:00Z', temp: 80 }, { at: '2026-11-25T22:00:00Z', temp: 79 }], 'temp', lights, E, now);
    {   // the range: a reading from 2 days ago is in 3 days, not in 24 hours
      const old = [{ at: new Date(now - 2 * 864e5).toISOString(), temp: 70 }, { at: new Date(now - 3600e3).toISOString(), temp: 75 }];
      assert.deepEqual([CM.glDay(old, 'temp', lights, E, now).pts.length, CM.glDay(old, 'temp', lights, E, now, 3).pts.length, CM.glDay(old, 'temp', lights, E, now, 3).t0], [1, 2, now - 3 * 864e5], '24 hours, 3 days'); n++;
      assert.equal(CM.glDay(old, 'temp', lights, E, now, 7).t0, now - 7 * 864e5); n++;
    }
    assert.deepEqual([D2.offPct, D2.avgGap], [50, 2.5], 'one of two off (80 against 76), 2.5°F above the plan on average'); n++;
  }
  { // (2026-12-09, Gianni: "even if 25th room 2 substrt ec sensor is offline, I should be able to click it for historical data
    // and see when it went off") a reading's last good value in its log: a substrate 0 is a dead probe, VWC under 2% out of
    // the media, a blank no reading; a temperature or light at 0 is a reading
    const L = [{ at: '2026-12-08T19:44:00Z', ec: 0.6, vwc: 12.4 }, { at: '2026-12-08T19:49:00Z', ec: 0.42, vwc: 7.8 }, { at: '2026-12-08T19:54:00Z', ec: null, vwc: 1.3 },
      { at: '2026-12-08T19:59:00Z', ec: 0, vwc: 0 }];
    assert.deepEqual([CM.glLast(L, 'ec'), CM.glLast(L, 'vwc'), CM.glLast(L, 'sub_temp'), CM.glLast([], 'ec'), CM.glLast([{ at: '2026-12-08T19:00:00Z', light: 0 }], 'light')],
      [{ t: Date.parse('2026-12-08T19:49:00Z'), v: 0.42 }, { t: Date.parse('2026-12-08T19:49:00Z'), v: 7.8 }, null, null, { t: Date.parse('2026-12-08T19:00:00Z'), v: 0 }],
      'a reading stopped at its last good value'); n++;
  }
  ok(/if \(!t && !gv\.gl && !\(gv\.sub && CM\.GL\.DEAD0\.includes\(m\)\)\) return `<td class="\$\{cls\} dash">–<\/td>`;/.test(html)
    && /<td class="\$\{cls\} dash ovc\$\{open \? ' on' : ''\}" data-ovr="\$\{esc\(id\)\}" data-ovm="\$\{m\}" role="button" tabindex="0"[^>]*title="No reading now">–<\/td>/.test(html)
    && /q = m === 'vwc' \? q\.gte\(m, CM\.GL\.VWC_MIN\) : CM\.GL\.DEAD0\.includes\(m\) \? q\.gt\(m, 0\) : q\.not\(m, 'is', null\);/.test(html)
    && /r = await q\.order\('at', \{ ascending: false \}\)\.limit\(1\)/.test(html)
    && /const last = t && t\.v != null && !t\.stale \? undefined : lastOf\(room\.id, m, own, L\.rows, ovGlPaint\);/.test(html)
    && /stop: last && now - last\.t > CM\.GL\.STALE \* 6e4 \? last : null/.test(html) && /<b class="w">No reading since \$\{esc\(CM\.glClock\(o\.stop\.t, D\.t1\)\)\}<\/b>/.test(html)
    && /Last reading \$\{esc\(CM\.glClock\(last\.t, now\)\)\} \(\$\{esc\(CM\.glVal\(m, last\.v, unit\)\)\}\)\./.test(html)
    && /return !!\(row && row\.sub && \(CM\.GL\.DEAD0\.includes\(m\) \|\|/.test(html),
    "a reading with no value now still opens its history (its own system's log for a substrate one), which says when it stopped: a red line and since when, or its last reading before the range");
  ok(/m === 'co2' && gv\.lights && !gv\.lights\.on \? 'lights off'/.test(html) && /data-ovm="\$\{m\}" role="button" tabindex="0"/.test(html), "the Overview's Growlink readings open their 24-hour graph; CO2 says lights off in the dark");
  ok(/V\.placed\.slots\.filter\(z => z\.name && z\.plants > 0\)[\s\S]{0,200}V\.placed\.unplaced\.filter\(x => x\.plants > 0\)/.test(html), "the Overview's next trims list the strains Metrc has in flower in the room, with their plants");
  ok(/data-tmenu="\$\{esc\(t\.key\)\}" data-room-id="\$\{esc\(room\.id\)\}"/.test(html) && /taskMenu\(roomView\(room, CM\.todayLA\(\)\), b\.dataset\.tmenu, b\)/.test(html)
    && /addTaskPop\(null, ta, \{ sites: ntSites\(\), site: S\.ovf \}\)/.test(html) && /id="at-room" list="room-list"/.test(html), "the Overview's tasks can be edited (note, move, skip) and added, the room picked in a typable box");
  // Add a task from the Overview (Gianni, 2026-12-03): a typable Facility box (fixed when the person has one facility), then
  // Room from the Notes page's choices; the whole facility, its veg or its dry room adds a task to the facility's Notes list
  ok(/fixed = sites\.length === 1/.test(html) && /id="at-site" class="fixed" value="\$\{esc\(sName\(site\)\)\}" readonly/.test(html)
    && /id="at-site" list="site-list"/.test(html) && /ntPlaces\(site\)\.map\(n => `<option value=/.test(html) && /const w = ntWhereVal\(site, rb\.value\)/.test(html)
    && /sb\.rpc\('cult_note_add', \{ p_site: site, p_day: due, p_section: NT_SECT\.find/.test(html) && /p_daily: repeat === 'day'/.test(html)
    && /sb\.rpc\('cult_room_task_add', \{ p_room: room\.id/.test(html),
    "Add a task on the Overview picks the facility (fixed for one facility) and then the whole facility or a room; a facility task goes on its Notes list");
  ok(/sb\.rpc\('cult_room_set', \{ p_room: room\.id, p_set: \{ env: out \} \}\)/.test(html) && /\(k === 'env' && !!S\.editEnv\)/.test(html) && /if \(pb && !S\.editEnv\) pb\.innerHTML = envBody/.test(html),
    'Environment targets can be edited, the form kept through redraws');
  { const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
    ok(/'turnover_days', 'env', 'tasks', 'veg_tasks', 'lights', 'usual'\)\) then/.test(sql) && /env = case when p_set \? 'env' then p_set->'env' else env end/.test(sql), 'cult_room_set saves the weekly targets (env)'); }
  { const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
    ok(/tasks = case when p_set \? 'tasks' then p_set->'tasks' else tasks end/.test(sql) && /two tasks share a key/.test(sql), 'cult_room_set saves the task calendar, keys unique'); }
  ok(/sb\.rpc\('cult_room_set', \{ p_room: room\.id, p_set: set \}\)/.test(html) && /\(k === 'tasks' && !!S\.editCal\)/.test(html) && /list="cal-kinds"/.test(html) && /pickFrom\(KINDS, inp\.value\)/.test(html),
    'the task calendar can be edited, kinds picked in a typable box');
  {   // the Overview's veg: clones and tagged plants by location and strain, the moms from the plant rows
    const L = 'CCL22-0001216';
    const rows = [{ license: L, location: 'Veg', kind: 'clones', strain: 'Riptide', planted: '2026-11-12', count: 60 },
      { license: L, location: 'Veg', kind: 'clones', strain: 'Riptide', planted: '2026-11-02', count: 10 },
      { license: L, location: 'Veg', kind: 'plants', strain: 'Pool Party', planted: '1900-01-01', count: 3 },
      { license: 'X', location: 'Veg', kind: 'clones', strain: 'Other', planted: '2026-11-12', count: 5 }];
    const plants = [{ license: L, location: 'Veg Mom', strain: 'Riptide', state: 'flowering', day: '2026-01-01', plants: 4 },
      { license: L, location: 'Flower 1', strain: 'Riptide', state: 'flowering', day: '2026-11-01', plants: 40 }];
    const V = CM.vegView(rows, plants, L, '2026-11-25');
    assert.deepEqual(V.map(x => [x.location, x.clones, x.tagged, x.moms]), [['Veg', 70, 3, 0], ['Veg Mom', 0, 0, 4]], 'veg rooms, most plants first; moms from their own location'); n++;
    assert.deepEqual([V[0].strains[0].strain, V[0].strains[0].cuts, V[0].strains[0].age, V[0].strains[1].cuts], ['Riptide', [{ day: '2026-11-02', n: 10 }, { day: '2026-11-12', n: 60 }], 23, []], 'cut days oldest first, the age from the oldest; no planted day: none'); n++;
  }
  ok(/S\.veg = !S\.room && vg && S\.rooms\.some\(r => r\.site === vg\[1\]\) \? vg\[1\] : null/.test(html) && /else if \(vsite\) renderVeg\(vsite\)/.test(html), 'a site\'s Veg room has its own address (#veg=<site>) and page');
  ok(['ovGlPaint', 'ovChartHTML', 'ovLogLoad', 'ovVegLoad', 'renderVeg', 'vegSum'].every(f => new RegExp(`function ${f}\\(`).test(html)), 'the Overview\'s helpers are all defined');
  ok(!/ov-lon|ov-loff/.test(html) && /<th class="gx4 gs" colspan="2"><i class="dot"><\/i>Lights<\/th><\/tr><tr class="sh">/.test(html), "the Veg page's lights: in the Lights group, as on the Overview");
  ok(/id="tm-kind" list="tm-kinds"/.test(html) && /id="tm-text" maxlength="200"/.test(html) && /pickFrom\(KINDS, kd\.value\)/.test(html) && /cal\[i\] = \{ \.\.\.cal\[i\], kind, text, key: t\.key \}/.test(html),
    "a task's editor changes its kind (typable) and words too; a calendar task keeps its key");
  ok(/<div class="gl-graph"><div class="gl-gh">/.test(html) && /dayGraphHTML\(room, rows, M\.lights, o\.m, o\.unit, now, days, src, o\.v != null && !o\.stale \? undefined : lastOf\(room\.id, o\.m, own, rows, glRefresh\)\)/.test(html) && /return head \+ dayGraphHTML\(room, L\.rows, row \? row\.lights : null, m, unit, now, days, src, last\)/.test(html), "the room page's tiles open the same graph as the Overview, over the range chosen, naming the system that logged it");
  // the graph's range (Gianni, 2026-12-02: "24hr, 3days (default), 7days"): one choice for both graphs, 3 days at first,
  // 7 days read in pages past the server's 1,000 rows
  ok(/const GL_SPANS = \[\[1, '24 h'\], \[3, '3 days'\], \[7, '7 days'\]\];/.test(html) && /S\.glSpanDays = 3;/.test(html), 'the graph offers 24 h, 3 days (the default) and 7 days');
  ok(/async function spanLoad\(store, table, cols, roomId, days\)[\s\S]{0,1600}if \(rows\.length < 1000\) break;/.test(html)
    && /function glSpanLoad\(roomId, days\) \{ return spanLoad\(S\.glSpan, 'cult_growlink_log'/.test(html) && /function subSpanLoad\(roomId, days\) \{ return spanLoad\(S\.subSpan, 'cult_substrate_log', 'at,vwc,ec,sub_temp,temp,hum,vpd,co2,light'/.test(html)
    && /from\('cult_substrate_log'\)\.select\('at,vwc,ec,sub_temp,temp,hum,vpd,co2,light'\)\.eq\('room_id', roomId\)/.test(html),
    "a range's log is read in pages of 1,000 rows, Growlink's and the AROYA or Grodan probes' each apart");
  ok((html.match(/\$\{glSpanSel\(\)\}/g) || []).length === 2, 'both graphs carry the range buttons');
  ok(/!H\.errAt && !\(W && Object\.values\(W\)\.some\(w => w && w\.hours\)\)\) h \+= '<p class="note">Growlink has no history for this crop yet\.<\/p>'/.test(html), '"no history yet" only when no week has any');
  ok(/function offCell\(a, wk, m\)/.test(html) && (html.match(/<th class="n off-c">Off plan<\/th>/g) || []).length === 4 && /\$\{O\(e\.week, 'co2'\)\}<\/tr>/.test(html), 'Environment targets: each reading has its own Off plan column');
  {   // a week's hours against the plan (Growlink's hourly history)
    const E = [{ week: 4, from: '2026-11-19', to: '2026-11-25', temp: '78f - 76f' }];
    const hrs = [{ hour: '2026-11-20T20:00:00Z', lit: 1, temp: 81 }, { hour: '2026-11-20T21:00:00Z', lit: 1, temp: 78 }, { hour: '2026-11-21T10:00:00Z', lit: 0, temp: 72 }, { hour: '2026-11-21T11:00:00Z', lit: 0, temp: 74 }, { hour: '2026-11-27T10:00:00Z', lit: 0, temp: 70 }];
    const D = CM.glWeekDay(hrs, E, 4, 'temp');
    assert.deepEqual([D.pts.length, D.judged, D.above, D.below, D.offPct, D.dark.length], [4, 4, 1, 1, 50, 1], 'a week: four hours held to the plan, one above, one below, one dark stretch'); n++;
    assert.deepEqual(D.plan.map(p => p[1]), [78, 78, 76, 76], 'the day plan with the lights on, the night plan off'); n++;
  }
  ok(/data-envoff="\$\{wk\}\|\$\{m\}"/.test(html) && /envOffHTML\(e, S\.envOff\.m\)/.test(html), "a week's Off plan number opens its graph");
  {   // Trim Yields (2026-11-26): yield per plant by strain, a room's usual, trims to come, and the plan's split
    const st = (name, flower, plants, bigs, o) => ({ name, flower, plants, bigs, littles: flower - bigs, room: false, shared: false, doubt: false, gPerPlant: plants ? flower / plants : null, ...o });
    const crop = (strains, o) => ({ full: true, flower: strains.reduce((a, s) => a + s.flower, 0), bigs: strains.reduce((a, s) => a + s.bigs, 0), littles: 0, plants: strains.reduce((a, s) => a + (s.plants || 0), 0), lights: 20, strains, ...o });
    const F = [crop([st('Tidebanger', 16000, 100, 13000), st('Zang Banger', 12000, 100, 10000)]), crop([st('Tidebanger', 17000, 100, 14000), st('Zangbanger', 11000, 100, 9000), st('Phenos', 2000, null, 1000, { room: true })]),
      crop([st('Tidebanger', 18000, 100, 15000), st('Pool Party', 9000, 60, 7000, { shared: true })])];
    const Y = CM.strainYields([{ site: 'F', crops: F }, { site: 'S', crops: [crop([st('Tidebanger', 10000, 100, 8000), st('Wizzy', 8000, 100, 6000)])] }]);
    const tb = CM.yieldFor(Y, 'TIDEBANGER', 'F'), zb = CM.yieldFor(Y, 'Zangbanger', 'F'), tbS = CM.yieldFor(Y, 'Tidebanger', 'S');
    assert.deepEqual([tb.gpp, tb.scope, tb.crops, tb.low, zb.gpp, zb.scope, zb.low, zb.crops], [170, 'site', 3, false, 115, 'site', true, 2], "a strain's average per plant at the site, low under 3 crops; spellings meet"); n++;
    assert.deepEqual([tbS.scope, Math.round(tbS.gpp), tbS.crops, tbS.low, CM.yieldFor(Y, 'Wizzy', 'F'), CM.yieldFor(Y, 'Pool Party', 'F'), CM.yieldFor(Y, 'Phenos', 'F')], ['site', 100, 1, true, null, null, null],
      "only the facility's own crops, never another site's (Wizzy is grown only at 23rd); a shared or room line gives no yield"); n++;
    // pheno cuts keep their own yields (2026-11-30: "Separate them"); a space after # or a room in brackets doesn't make another
    const Yp = CM.strainYields([{ site: 'S', crops: [crop([st('Black Light', 10000, 100, 8000), st('Black Light #27', 15000, 100, 12000)]), crop([st('Black Light # 27 (Room C)', 13000, 100, 10000)])] }]);
    assert.deepEqual([CM.yieldFor(Yp, 'Black Light', 'S').gpp, CM.yieldFor(Yp, 'Black Light #27', 'S').gpp, CM.yieldFor(Yp, 'Black Light #27', 'S').crops, CM.yieldFor(Yp, 'Black Light #6', 'S'), CM.ykey('Black Light #27'), CM.ykey('Zang Banger')],
      [100, 140, 2, null, 'BLACKLIGHT#27', 'ZANGBANGER'], "a pheno cut's yield is its own, never the plain strain's"); n++;
    assert.deepEqual([CM.ykey('Black Light 27'), CM.ykey('King Tide 23'), CM.ykey('Gelato33'), CM.ykey('Riptide X TB #2'), CM.ykey('Phenos (Room C)')],
      ['BLACKLIGHT#27', 'KINGTIDE#23', 'GELATO33', 'RIPTIDEXTB#2', CM.skey('Phenos (Room C)')], 'a number after the name is the same pheno written without its #'); n++;
    const U = CM.roomUsual(F);
    assert.deepEqual([Math.round(U.gpp), U.plants, Math.round(U.g), Math.round(U.pAvg * 3)], [Math.round(85000 / 560), 200, Math.round(85000 / 3), 560], "a room's usual: its last 3 trimmed crops (room lines count in its pounds), and its mean plants a crop"); n++;
    const pr = CM.projectTrim([{ name: 'Tidebanger', plants: 100 }, { name: 'Trichew', plants: 50 }], 'F', Y, U), f150 = Math.sqrt(560 / 3 / 150);
    assert.deepEqual([pr.basis, Math.round(pr.capped.from), pr.rows.map(r => r.scope), +pr.f.toFixed(4), Math.round(pr.rows[0].base), Math.round(pr.rows[0].gpp)],
      ['strains', Math.round((17000 + 50 * 85000 / 560) * f150), ['site', 'room'], +f150.toFixed(4), 170, Math.round(170 * f150)],
      'a trim to come: each strain at its yield (an unknown one at the room’s usual per plant), raised since the room has fewer plants than usual'); n++;
    assert.deepEqual([U.last, pr.total, pr.capped.by, Math.round(pr.rows.reduce((a, r) => a + r.total, 0))], [27000, 27000, 'last', 27000],
      "never above the room's average of its last 3 trims nor its last trim: the strains' parts scaled down alike"); n++;
    const low = CM.projectTrim([{ name: 'Tidebanger', plants: 100 }], 'F', Y, { ...U, pAvg: 100 });
    assert.deepEqual([Math.round(low.total), low.capped], [17000, null], 'an estimate under both stays as it is'); n++;
    // fewer plants grow bigger: 25th Room 1, 2026-11-27, 266 plants against its usual 375 (pounds move half as fast as plants)
    assert.deepEqual([+CM.density({ pAvg: 375 }, 266).toFixed(3), CM.density({ pAvg: 375 }, 375), CM.density({ pAvg: 400 }, 100), CM.density({ pAvg: 100 }, 400), CM.density(null, 266), CM.density({ pAvg: null }, 266)],
      [1.187, 1, Math.SQRT2, Math.SQRT1_2, 1, 1], 'the density rule: the square root of the usual plants over the plants, held to half to double, none without a usual'); n++;
    const few = CM.projectTrim([{ name: 'Tidebanger', plants: 39 }], 'F', Y, U);
    assert.deepEqual([few.basis, Math.round(few.total)], ['room', 27000], "Metrc has under half the room's usual plants: the room's own, its last trim here (under its average)"); n++;
    const even = CM.planSplit([{ name: 'A', gpp: 100 }, { name: 'B', gpp: 200 }, { name: 'C', gpp: null }], { n: 90 });
    assert.deepEqual(even.map(r => [r.plants, r.g]), [[60, 6000], [30, 6000], [null, null]], 'even pounds: plants in inverse to yield per plant, adding up to the plants'); n++;
    assert.deepEqual(CM.planSplit([{ name: 'A', gpp: 100 }, { name: 'B', gpp: 300 }, { name: 'C', gpp: 150 }], { n: 100 }).map(r => r.plants).reduce((a, x) => a + x, 0), 100, 'whole plants that add up'); n++;
    assert.deepEqual(CM.planSplit([{ name: 'A', gpp: 120 }], { target: 4536 }).map(r => r.plants), [38], 'a target each: enough plants to reach it'); n++;
    assert.deepEqual(CM.planSplit([{ name: 'A', gpp: 100 }, { name: 'B', gpp: 200 }], { n: 90, U: { pAvg: 120 } }).map(r => [r.plants, Math.round(r.g)]), [[60, 6928], [30, 6928]],
      "even pounds in a room: the same split, each plant at the density rule's yield"); n++;
    {
      const tg = CM.planSplit([{ name: 'A', gpp: 120 }, { name: 'B', gpp: 150 }], { target: 4536, U: { pAvg: 80 } }), fN = CM.density({ pAvg: 80 }, 59);
      assert.deepEqual([tg.map(r => r.plants), tg.every(r => r.g >= 4536 - 1e-6), Math.round(tg[0].g), Math.round(33 * 120 * fN)], [[33, 26], true, Math.round(33 * 120 * fN), Math.round(33 * 120 * fN)],
        'a target each in a room: the fewest whole plants that reach it, each plant at the yield its total plants give'); n++;
    }
    const RN = { past: [{ kind: 'past', state: 'trimmed', trim: { a: '2026-11-06', z: '2026-11-07' }, harvest: { d: '2026-10-29', last: '2026-10-29' }, crop: F[2] },
      { kind: 'past', state: 'drying', trim: { a: '2026-11-27', z: '2026-11-28' }, harvest: { d: '2026-11-17', last: '2026-11-17' }, crop: { harvests: [{ label: 'Tidebanger', plants: 100 }, { label: 'Zangbanger', plants: 100 }] } }],
      cur: { kind: 'cur', state: 'flowering', trim: { a: '2027-01-09', z: '2027-01-10' }, harvest: { d: '2026-12-30' }, crop: null }, next: [{ kind: 'next', trim: { a: '2027-03-14', z: '2027-03-15' }, harvest: { d: '2027-03-04' }, plan: null }] };
    const TR = CM.roomTrims(RN, { site: 'F', Y, U, nowRows: [{ name: 'Tidebanger', plants: 150 }] });
    assert.deepEqual([TR.past.length, TR.past[0].total, TR.next.map(x => [x.from, x.a, x.basis])], [1, 27000, [['harvested', '2026-11-27', 'strains'], ['flower', '2027-01-09', 'strains']]],
      'a room: its trims on the sheets, then the two to come (a harvest waiting, the crop in flower)'); n++;
  }
  {   // the veg schedule (2026-11-27): a room's veg tasks dated from the transplant of the run going into it, ticks under its flip
    const room = { id: 'F9', veg_tasks: [{ day: 1, kind: 'ACTION', text: 'TRANSPLANT' }, { day: 2, kind: 'SPRAY', text: 'CAL 58 - ( @8GR PER GALLON )' }, { day: 21, kind: 'ACTION', text: 'READY FOR FLOWER' }] };
    const run = { kind: 'next', n: 9, tr: { d: '2026-12-05', src: 'est' }, flip: { d: '2027-01-01', src: 'lined' } };
    const done = [{ room_id: 'F9', cycle: '2026-12-30', task_key: 'VEG|1|TRANSPLANT', status: 'done', done_by: 'a@b', done_at: '2026-12-05T18:00:00Z' },
      { room_id: 'F9', cycle: '2026-10-01', task_key: 'VEG|2|CAL 58 - ( @8GR PER GALLON )', status: 'done' },
      { room_id: 'F8', cycle: '2027-01-01', task_key: 'VEG|21|READY FOR FLOWER', status: 'done' }];
    const V = CM.vegSchedule(room, run, done, '2026-12-08');
    assert.deepEqual(V.rows.map(r => [r.day, r.date, r.status, r.late]), [[1, '2026-12-05', 'done', false], [2, '2026-12-06', 'open', true], [21, '2026-12-25', 'open', false]],
      "day 1 is the transplant; a tick counts under a flip within 3 weeks of the run's, never an earlier run's or another room's"); n++;
    assert.deepEqual([V.t0, V.anchor, V.est, V.end, V.pastFlip, V.rows[0].cycles], ['2026-12-05', '2027-01-01', true, '2026-12-25', false, ['2026-12-30']], "the run's transplant, its flip as the ticks' day, the last day"); n++;
    assert.equal(CM.vegSchedule(room, { ...run, flip: { d: '2026-12-20', src: 'plan' } }, [], '2026-12-08').pastFlip, true, 'a schedule that runs past the flip says so'); n++;
    assert.deepEqual([CM.vegSchedule(room, null, [], '2026-12-08').rows.length, CM.vegSchedule({ id: 'O1' }, run, [], '2026-12-08').n], [0, 0], 'no run: no dates; no schedule: none'); n++;
    assert.deepEqual([CM.vegKey({ day: 2, text: ' cal  58 ' }), CM.vegKey({ day: 2, text: 'x', key: 'VEG|3|Y' })], ['VEG|2|CAL 58', 'VEG|3|Y'], "a veg task's key: its own, else its day and words"); n++;
    const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
    ok(/add column if not exists veg_tasks jsonb/.test(sql) && /veg_tasks = case when p_set \? 'veg_tasks' then p_set->'veg_tasks' else veg_tasks end/.test(sql), 'veg schedules are kept on the room, set through cult_room_set');
  }
  ok(/const OVF = \[\['all', 'All'\], \['F', '25th'\], \['S', '23rd'\], \['I', '15th'\], \['O', 'Olympic'\], \['veg', 'Veg Only'\]\];/.test(html) && /data-ovf="\$\{k\}"/.test(html) && /box\.innerHTML = ovRoomsHTML\(ovShown\(today\), today\)/.test(html)
    && /if \(veg\) \{ el\.innerHTML = h \+ allVegHTML\(today, groups\);/.test(html) && /allveg\\b\/\.test\(location\.hash\)\) \{ setOvf\('veg'\);/.test(html),
    "the Overview's filter: All, each facility, or Veg Only (it was the All Veg page; #allveg opens it)");
  ok(/function renderVeg\(site\) \{ renderVeg0\(site\); vegWire\(\$\('view-room'\)\); \}/.test(html) && /vegSchedPanel\(groups,/.test(html) && /<h3>Clone cuts<\/h3>/.test(html) && /p_set: \{ veg_tasks: out \}/.test(html) && /'Both'/.test(html),
    "a facility's Veg page has its rooms' clone cuts and veg schedules, each editable; Both is a kind");
  {   // Alerts (2026-11-27): questions for the crew, every room's Needs attention, and the light hours typed there
    const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
    ok(/create table if not exists public\.cult_questions/.test(sql) && /revoke insert, update, delete on table public\.cult_questions from anon, authenticated/.test(sql)
      && /function public\.cult_question_answer\(p_id bigint, p_answer text\)[\s\S]*?if not public\.cult_can_work\(\) then raise exception 'not allowed'/.test(sql)
      && /add column if not exists lights jsonb/.test(sql) && /raise exception 'lights must be two different times, on and off, as HH:MM'/.test(sql),
      'questions are read by whoever can open the page and answered only through cult_question_answer; light hours are two times');
    ok(/S\.alerts = !S\.room && !S\.veg && !S\.trims && \/\(\?:\^#\|&\)alerts\\b\/\.test\(location\.hash\)/.test(html) && /else if \(alerts\) renderAlerts\(\)/.test(html) && /data-pg="alerts">Alerts<b class="anum" id="anum" hidden><\/b><\/button>/.test(html),
      'Alerts has its own address (#alerts) and a button with a count in the top bar');
    ok(/const cap = CM\.capacity\(CM\.fixtureLayout\(room\), placed\);\n  const att = roomAttList\(V, RN, today\);/.test(html) && /function roomAttList\(V, RN, today\) \{\n  const warns = roomWarns\(V, RN\), canEdit = !!\(S\.me && S\.me\.edit\), use = tasksInUse\(V\.room\.site\);[\s\S]{0,120}const att = roomAttn\(V, RN, today, warns\)\.filter\(a => \(use \|\| a\.k !== 'missed' \|\| a\.flush\) && appliesTo\(a, canEdit\)\);/.test(html) && /const out = roomAttn\(x\.V, x\.RN, today\)\.filter\(a => \(use \|\| a\.k === 'runoff' \|\| a\.flush\) && !\(nr && a\.k === 'empty'\) && appliesTo\(a, setup\)\);/.test(html),
      "the room page and the Alerts page list a room's Needs attention from the same code");
    ok(/now: glRow\(S\.rooms\.find\(r => r\.id === roomId\), \(res\[0\]\.data \|\| \[\]\)\[0\] \|\| null\)/.test(html) && /if \(row\) out\[id\] = glRow\(all\.find\(x => x\.id === id\), row\);/.test(html) && /return U \? glRow\(room, CM\.subMerge\(S\.gl\.now, U\)\) : S\.gl\.now;/.test(html) && /const rows = histLit\(H\)\.filter/.test(html),
      "a room's typed light hours stand in for Growlink's schedule, live and in the hourly history");
    const L = { on: '06:00', off: '18:00' }, at = h => Date.parse(`2026-11-27T${h}:00-08:00`);
    assert.deepEqual([CM.glLights(L, at('05:30')).on, CM.glLights(L, at('06:30')).on, CM.glLights(L, at('17:59')).on, CM.glLights(L, at('18:00')).on, CM.glLights({ on: '20:00', off: '08:00' }, at('02:00')).on],
      [false, true, true, false, true], 'light hours as typed: on from the on time to the off time, across midnight too'); n++;
  }
  {   // the daily checklists (2026-12-01): one opening and one closing list a facility a day, worked on together, submitted and emailed
    const sql = readFileSync(new URL('../supabase/cult-checklists.sql', import.meta.url), 'utf8');
    const fn = readFileSync(new URL('../supabase/functions/cult-notify/index.ts', import.meta.url), 'utf8');
    ok(/revoke insert, update, delete on table public\.cult_checklist_templates, public\.cult_checklists, public\.cult_checklist_ticks from anon, authenticated/.test(sql)
      && /revoke all on table public\.cult_checklist_recipients, public\.cult_checklist_mail_log from anon, authenticated/.test(sql)
      && ['cult_checklist_open', 'cult_checklist_tick', 'cult_checklist_submit'].every(f => new RegExp(`function public\\.${f}\\([\\s\\S]*?if not public\\.cult_can_work\\(\\) then raise exception 'not allowed'`).test(sql))
      && ['cult_checklist_template_set', 'cult_checklist_restore'].every(f => new RegExp(`function public\\.${f}\\([\\s\\S]*?if not public\\.cult_can_lists\\(\\) then raise exception 'not allowed'`).test(sql))
      && /function public\.cult_checklist_reopen\([\s\S]*?if not \(public\.cult_can_work\(\) or public\.cult_can_lists\(\)\) then raise exception 'not allowed'/.test(sql),
      'checklists are written only through their functions (checking, submitting and reopening: whoever may check off; restoring and the templates: Edit checklists); who gets the email is the server\'s only');
    // reopen by growers, every change kept, restore (2026-12-09, Gianni: "Yes, let them", then "but we should keep a history of
    // changes so we can always restore to a previous point")
    {
      const ckr = (html.match(/function renderChecklist\(\) \{[\s\S]*?\n\}/) || [''])[0], ckh = (html.match(/function ckHistHTML\(L, canEdit\) \{[\s\S]*?\n\}/) || [''])[0];
      ok(/create table if not exists public\.cult_checklist_changes \(/.test(sql) && /revoke all on table public\.cult_checklist_changes from anon, authenticated;/.test(sql)
        && /create or replace trigger cult_checklist_log after insert or update or delete on public\.cult_checklist_ticks/.test(sql)
        && /create or replace trigger cult_checklist_log after update on public\.cult_checklists/.test(sql)
        && /if not \(l\.site = any\(public\.cult_my_sites\(\)\)\) then raise exception 'That room or facility isn''t one of yours'; end if;/.test(sql)
        && /if l\.status = 'open' then delete from public\.cult_checklist_mail_log where list_id = p_list; end if;/.test(sql),
        'every check, note, submit, reopen and restore is kept by triggers; a restore stays in the editor\'s facilities, and a list put back open emails again on its next submit');
      ok(/\$\{canWork \|\| canEdit \? ' <button class="btn ghost" type="button" id="ck-reopen">Reopen<\/button>' : ''\}/.test(ckr) && /if \(L && C\.histOpen\) h \+= ckHistHTML\(L, canEdit\);/.test(ckr)
        && /const rb = \(id, when\) => \(canEdit \? ` <button class="btn ghost" type="button" data-ckrest="\$\{id\}"/.test(ckh) && /c\.id !== last \? rb\(c\.id, whenSaid\(c\.at\)\) : ''/.test(ckh)
        && /await sb\.rpc\('cult_checklist_restore', \{ p_list: C\.list\.id, p_change: \+b\.dataset\.ckrest \}\)/.test(html)
        && /\(all \? hq : hq\.is\('item_key', null\)\)\.order\('id'\)/.test(html),
        'whoever may check off sees Reopen on a submitted list; History lists every change; Restore is an editor\'s, on every point but the latest');
    }
    ok(/perform public\.cult_notify\('checklist', l\.id\);/.test(sql) && /if l\.status <> 'open' then raise exception 'this checklist was already submitted'/.test(sql) && /add table public\.cult_checklist_ticks/.test(sql)
      && (sql.match(/"key": "o\d+"/g) || []).length === 14 && (sql.match(/"key": "c\d+"/g) || []).length === 16,
      'a submit locks the list and asks for the email; checks follow live; the SOPs make 14 opening and 16 closing items');
    ok(/db\.rpc\("cult_notify_authorized", \{ candidate: secret \}\)/.test(fn) && /from\("cult_checklist_recipients"\)/.test(fn) && /from\("cult_checklist_mail_log"\)/.test(fn) && !/@wizardtrees\.com/i.test(fn),
      'the email function needs the secret, mails the recipients the server keeps, once a submit, and names no address');
    // checklist reminders from the clock (2026-12-03): the hourly growers who clocked in on Gusto
    const rs = readFileSync(new URL('../supabase/cult-reminders.sql', import.meta.url), 'utf8');
    ok(/where a\.can_work and not a\.can_setup/.test(rs) && /join public\.ts_days d on d\.work_date = /.test(rs) && /unique \(day, email, kind\)/.test(rs)
      && /k\.kind = 'open' and c\.first_in <= now\(\) - make_interval\(mins => st\.open_after_min\)/.test(rs) && /k\.kind = 'close' and c\.on_clock/.test(rs)
      && /revoke all on table public\.cult_ck_remind_settings, public\.cult_ck_remind_cc, public\.cult_ck_reminders from anon, authenticated;/.test(rs)
      && /if \(body\.job === "remind"\) return json\(await remind\(Number\(body\.id\), body\.dry === true\)\);/.test(fn) && /if \(l && l\.status === "submitted"\)/.test(fn),
      "checklist reminders go to hourly growers who clocked in (no room setup), once per person, kind and day, the list checked again before sending");
    ok(/add column if not exists cc boolean not null default false;/.test(sql) && /select\("email,active,cc"\)/.test(fn)
      && /async function checklist\(id: number, dry: boolean\) \{[\s\S]*?const \{ to, cc \} = await recipients\(\);[\s\S]*?await sendMail\(to, subject, html, plain, cc\);[\s\S]*?sent_to: \[\.\.\.to, \.\.\.cc\]/.test(fn)
      && /filter\(\(e\) => e\.includes\("@"\) && !to\.includes\(e\)\)/.test(fn), 'checklist emails copy the recipients marked cc (Raul: Gianni, 2026-12-02), never someone already on To');
    ok(/const plan = \/\(\?:\^#\|&\)plan\\b\/\.test\(location\.hash\);/.test(html) && /data-typg="plan" aria-pressed="\$\{plan\}">Plan a room<\/button>/.test(html)
      && /h \+= plan \? `<div class="panel ov"><h3>Plan a room<\/h3>/.test(html), 'Trim Yields: two pages, Trims (the default) and Plan a room');
    // alerts follow use (2026-12-02): a facility's task reminders and setup items once it marks tasks; Growlink and questions always
    ok(/function tasksInUse\(site\) \{[\s\S]{0,260}S\.done\.some\(d => rooms\.has\(d\.room_id\) && d\.done_at && Date\.parse\(d\.done_at\) > cut\)/.test(html)
      && /const setup = setupMine\(\), nr = setup \? nextRunItem\(x\) : null, mc = setup \? metrcItems\(x, today\) : \[\], use = tasksInUse\(x\.room\.site\);\n  const out = roomAttn\(x\.V, x\.RN, today\)\.filter\(a => \(use \|\| a\.k === 'runoff' \|\| a\.flush\)/.test(html)
      && /const late = use \? vegOf\(x, today\)/.test(html) && /roomAttn\(V, RN, today, warns\)\.filter\(a => \(use \|\| a\.k !== 'missed' \|\| a\.flush\) && appliesTo\(a, canEdit\)\)/.test(html),
      'Alerts follow use: task reminders and setup items show once a facility marks tasks; Growlink always');
    // the harvest on the room timeline and the line above it (2026-12-02: "where is harvest on here?")
    ok(/<em class="tl-hv\$\{got \? '' : ' plan'\}" style="left:\$\{x\(hd\)\}px"/.test(html) && /\.tl-hv\{position:absolute;top:8px;height:22px;line-height:18px;transform:translateX\(-100%\)/.test(html) && !/tl-b\.hvl|' hvl'/.test(html)
      && /const hv = got \? \(CM\.runCut\(RN\) \? ` · Metrc has \$\{esc\(CM\.wday\(got\)\)\}` : ` · harvested \$\{esc\(CM\.wday\(got\)\)\} \(Metrc\)`\)/.test(html), 'the timeline names each harvest; the line above says when Metrc had it');
    // Notes (2026-12-02): the morning meeting's tasks per facility per day; what isn't done carries over; no notifications
    { const nt = readFileSync(new URL('../supabase/cult-notes.sql', import.meta.url), 'utf8');
      ok(['cult_notes_meetings', 'cult_notes_people', 'cult_notes_tasks', 'cult_notes_daily'].every(x => nt.includes(`alter table public.${x} enable row level security;`))
        && /create policy cult_notes_tasks_select on public\.cult_notes_tasks for select to authenticated using \(public\.cult_can_view\(\) and deleted_at is null and site = any\(\(select public\.cult_my_sites\(\)\)::text\[\]\)\);/.test(nt)
        && /create policy cult_notes_daily_select on public\.cult_notes_daily for select to authenticated using \(public\.cult_can_view\(\) and site = any/.test(nt)
        && /revoke insert, update, delete on table public\.cult_notes_meetings, public\.cult_notes_people, public\.cult_notes_tasks, public\.cult_notes_daily from anon, authenticated;/.test(nt)
        && /foreach t in array array\['cult_notes_tasks', 'cult_notes_daily'\]/.test(nt), 'Notes: read in your own facilities, written only through the functions, saves kept to your facilities');
      for (const f of ['cult_note_add(text, date, text, text, text, text[], boolean, text, text, double precision, boolean, int, date)', 'cult_notes_send(date, text[], boolean)', 'cult_note_set(bigint, jsonb)', 'cult_note_daily(bigint, date, text)', 'cult_notes_meeting_set(date, text, text)', 'cult_notes_person_add(text)', 'cult_notes_person_set(text, boolean)'])
        ok(nt.includes(`revoke all on function public.${f} from public, anon;`) && nt.includes(`grant execute on function public.${f} to authenticated;`), `${f}: signed-in callers only`);
      ok((nt.match(/if not public\.cult_can_work\(\) then raise exception 'not allowed'/g) || []).length === 6 && (nt.match(/cult_notify\(/g) || []).length === 1 && !/net\.http_post/.test(nt)
        && /function public\.cult_notes_send\(p_day date, p_sites text\[\], p_dry boolean default false\)[\s\S]{0,500}if not public\.cult_can_edit\(\) then raise exception 'not allowed';[\s\S]*?perform public\.cult_notify\('notes', nid\);/.test(nt)
        && nt.includes('revoke all on function public.cult_notes_growers(text[]) from public, anon, authenticated;') && nt.includes('grant execute on function public.cult_notes_growers(text[]) to service_role;')
        && /where a\.can_work and not coalesce\(a\.can_setup, false\)[\s\S]{0,120}public\.cult_admin_of\(u\.id\)/.test(nt)
        && /create policy cult_notes_sends_select on public\.cult_notes_sends for select to authenticated\s+using \(public\.cult_can_view\(\) and sites && \(select public\.cult_my_sites\(\)\)::text\[\]\);/.test(nt)
        && /sent_names text\[\],/.test(nt) && !/sent_to /.test(nt),
        "every Notes save needs the check-off permission; only Send to team emails, from who sets up rooms, to the facility's growers (never an admin), and the page reads names, never addresses");
      ok(/data-pg="notes">Notes<\/button>/.test(html) && /S\.notes = !S\.room && !S\.veg && !S\.trims && !S\.alerts && !S\.check && !S\.people && \/\(\?:\^#\|&\)notes\\b\/\.test\(location\.hash\);/.test(html)
        && /else if \(notes\) renderNotes\(\)/.test(html) && /\.lte\('day', day\)\.or\(`done_day\.is\.null,done_day\.gte\.\$\{day\}`\)/.test(html)
        && /const NT_NEXT = \{ todo: 'progress', progress: 'done', done: 'todo' \};/.test(html)
        && /const NT_ACT = \{ begin: \['progress', 'Begin', 'nt-go'\], finish: \['done', 'Mark done', 'nt-fin'\] \};/.test(html) && /const NT_BACK = \{ progress: 'todo', done: 'progress', skipped: 'todo' \};/.test(html)
        && /const next = \['todo', 'progress', 'done', 'skipped'\]\.includes\(want\) \? want : NT_NEXT\[was\];/.test(html) && /p_done: next === 'done' \}\);/.test(html)
        && /const btn = canWork \? ntActs\(t, st\.s, day\) : /.test(html) && /const NT_WORD = \{ todo: 'Not started',/.test(html)
        && /<span class="ov-ta">\$\{btn\}\$\{canWork \? ntNoteBtn\(t\) : ''\}<\/span>/.test(html) && /<span>\$\{can \? ntNoteBtn\(t\) : ''\}<\/span><\/div>`;/.test(html)
        && /const err = await ntCall\('cult_note_set', \{ p_id: t\.id, p_set: \{ note \} \}\);/.test(html) && /h \+= ntRoomHTML\(room\) \+ tasksPanel\(V, canWork, today\);/.test(html),
        'Notes: its own page and address, carry-over, To do / In progress / Done, and the room page shows its room\'s notes');
      ok(/sites\.length > 1 \? `<button type="button" data-ntsite="all" aria-pressed="\$\{all\}">All<\/button>` : ''/.test(html)
        && /if \(site !== 'all'\) \{ tq = tq\.eq\('site', site\); dq = dq\.eq\('site', site\); \}/.test(html) && /for \(const id of shown\) h \+= ntSiteHTML\(id, can, today\);/.test(html),
        'Notes: All shows every facility the person sees, one panel each');
      ok(/id="nt-cal" aria-haspopup="dialog"/.test(html) && /else ntCalOpen\(cb\)/.test(html) && /data-ntcalday="\$\{d\}"\$\{d > last \? ' disabled' : ''\}/.test(html)
        && /if \(!e\.target\.closest\('\[data-ntcal\]'\)\) return;\s+e\.stopPropagation\(\);/.test(html), 'Notes: the date opens a calendar, up to 2 weeks ahead');
      const blk = html.slice(html.indexOf('/* ----- Notes (#notes'), html.indexOf('/* ----- People (#people'));
      ok(blk.length > 1000 && !/functions\.invoke|cult-notify/.test(blk) && (blk.match(/sb\.rpc\('cult_notes_send'/g) || []).length === 2
        && /const ntCanSend = \(\) => !!\(S\.me && S\.me\.edit\)/.test(blk) && /p_dry: true \}\);[\s\S]*?N\.send = \{ info: r\.data\.sites \|\| \[\] \};/.test(blk),
        'the Notes page emails only through Send to team: who sets up rooms, after it says who gets each list');
      // the doc (2026-12-02: "like a google doc that Raul, Nick, and Liz can seemlessly put together during their morning 7am meetings")
      ok(/if \(doc && doc\.dataset\.shape === shape\) \{ ntPatch\(doc\); return; \}/.test(blk) && /if \(!want\.has\(el\.dataset\.ntid\) && !el\.contains\(act\)\) el\.remove\(\);/.test(blk)
        && /if \(ti !== act && ti\.value !== text\) \{ ti\.value = text; ntGrowT\(ti\); \}/.test(blk) && /if \(ri !== act && ri\.value !== where\) ri\.value = where;/.test(blk)
        && /if \(a && a !== act && !N\.mdirty && a\.value !== \(M\.attendees \|\| ''\)\) a\.value = M\.attendees \|\| '';/.test(blk)
        && /if \(S\.notes && !S\.room\) renderNotes\(\);   \/\/ the doc is patched in place/.test(blk),
        "Notes is drawn once and patched: a read never replaces the box someone is typing in");
      ok(/if \(e\.key === 'Enter'\) \{\s+e\.preventDefault\(\);\s+if \(!t\.value\.trim\(\)\) return;\s+const k = ntNewLine\(el\.dataset\.site, ntSecOf\(el\), el\.dataset\.ntid\);/.test(blk)
        && /else if \(e\.key === 'Backspace' && !t\.value && !e\.repeat\) \{ e\.preventDefault\(\); ntDeleteLine\(el, true\); \}/.test(blk)
        && /data-ntplus="\$\{site\}\|\$\{sec\}"/.test(blk) && />\+ Task<\/button>/.test(blk) && /ntSay\(`Deleted "\$\{[^`]*`, site, id\);/.test(blk) && /p_set: \{ restore: true \}/.test(blk)
        && /doc\.addEventListener\('paste', e =>/.test(blk) && /const parts = CM\.notePaste\(txt\)/.test(blk),
        'Notes: Enter makes the next line, Backspace on an empty line deletes it (with Undo), + Task adds one, a paste of several lines makes several tasks');
      ok(/const ntPlaces = site => \[NT_WHOLE, \.\.\.ntRooms\(site\)\.map\(ntShort\), NT_PLACE\.veg, NT_PLACE\.dry\];/.test(blk) && /<input class="ntl-r" type="text" list="nt-rooms-\$\{site\}"/.test(blk)
        && /const pick = pickFrom\(ntPlaces\(site\), words\);/.test(blk) && /if \(!v\) \{ ri\.value = was; ntSay\(/.test(blk) && !/<select/.test(blk),
        "Notes: each task's room is a typable box (Whole facility, its rooms, Veg, Dry room) that only takes one of them");
      const P = CM.notePaste('Cultivation Meeting Notes DATE 12/2/2026\nAttendees: Raul, Nick\nUpdates:\nIMPERIAL\nFLOWER TAKS\nTASK 1-  SPRAY ZEROTOL WHOLE FACILITY\nTASK 2 - TURN OFF LIGHTS IN ROOM A\nTASK 5 - \n VEG TASKS\nTASK 1- DAILY CHECKS- TEAM\n• Mom inventory\n2. Clean veg filters -\nTO FIX/ BUILD\nNew clone racks\n23RD\n');
      assert.deepEqual(P, [{ section: 'flower' }, { text: 'SPRAY ZEROTOL WHOLE FACILITY' }, { text: 'TURN OFF LIGHTS IN ROOM A' }, { section: 'veg' }, { text: 'DAILY CHECKS- TEAM' },
        { text: 'Mom inventory' }, { text: 'Clean veg filters' }, { section: 'fix' }, { text: 'New clone racks' }], 'a pasted doc: a task a line, headings set the section, numbers and bullets go'); n++;
      assert.equal(CM.mergeLines('a\nb', 'a\nb\nc', 'a\nb\nd'), 'a\nb\nc\nd', 'two people adding a line each keep both'); n++;
      assert.equal(CM.mergeLines('a\nb', 'b', 'a\nb\nd'), 'b\nd', 'a line taken out stays out, a line added by the other stays'); n++;
      assert.equal(CM.mergeLines('a', 'a2', 'a\nx'), 'a2\nx', 'a line changed is the change'); n++;
      assert.equal(CM.mergeLines('a', 'a\nm', 'a'), 'a\nm', 'nobody else typed: mine'); n++;
      assert.equal(CM.mergeLines('a', 'a', 'a\nt'), 'a\nt', 'I typed nothing: theirs'); n++;
      // the Overview (2026-12-02: "I want these Notes tasks to be visible hear on the overview ... (maybe the daily tasks are indentented)")
      ok(/for \(const n of ovNtList\(today\)\) if \(on\.has\(n\.site\)\) list\.push\(\{ t: \{ date: n\.ovDay, nt: n \}, x: null \}\);/.test(html)
        && /: t\.nt \? ovNtRow\(t\.nt, canWork, today, band, first\)/.test(html) && /<td class="ov-k ovnt-k">\$\{t\.dated \? 'TASK' : 'DAILY'\}<\/td>/.test(html) && /\.ovk tr\.ovnt td\.ovnt-loc\{text-align:left;padding-left:30px/.test(html)
        && /localStorage\.setItem\('cult\.ovNotes', ns\.checked \? '1' : '0'\)/.test(html) && /data-ntst="\$\{t\.id\}" data-ntday="\$\{esc\(day\)\}" data-ntdo="\$\{to\}"/.test(html),
        "the Overview: each day's Notes tasks indented under its room tasks, tagged DAILY (one with a day of its own, TASK), with their own status; the Daily tasks box hides them");
      // rollover (2026-12-03): a task not done rolls over to the next day when its facility's closing checklist for the day was
      // submitted (closed: 'site|day'), and on while each day's closing is in; never a task from before 12/3
      const C = new Set(['S|2026-12-03', 'S|2026-12-04']), tk = o => ({ id: 1, site: 'S', day: '2026-12-03', status: 'todo', daily: false, ...o }), T9 = '2026-12-09';
      assert.ok(CM.NOTES_CARRY === true && CM.ROLL_FROM === '2026-12-03', 'rollover is on, from 12/3'); n++;
      assert.ok(CM.noteShows(tk({}), '2026-12-03', new Set(), T9) && !CM.noteShows(tk({ day: '2026-12-05' }), '2026-12-04', C, T9), 'a task shows from its own day, never before'); n++;
      assert.ok(!CM.noteShows(tk({ site: 'F' }), '2026-12-04', C, T9), 'no closing checklist submitted at its facility that day: it does not roll over'); n++;
      assert.ok(CM.noteShows(tk({}), '2026-12-04', C, T9) && CM.noteShows(tk({}), '2026-12-05', C, T9) && !CM.noteShows(tk({}), '2026-12-06', C, T9),
        "it rolls on while each day ended with the closing checklist submitted, and stops after a day without"); n++;
      assert.ok(CM.noteRolled(tk({}), '2026-12-05', C) && !CM.noteRolled(tk({}), '2026-12-03', C) && !CM.noteRolled(tk({ daily: true }), '2026-12-04', C)
        && !CM.noteRolled(tk({ site: 'F' }), '2026-12-04', C), 'noteRolled names what rolled over'); n++;
      assert.ok(!CM.noteShows(tk({ day: '2026-12-02' }), '2026-12-03', new Set(['S|2026-12-02']), T9)
        && !CM.noteShows(tk({ day: '2026-12-02', status: 'progress', status_at: '2026-12-02T18:00:00Z' }), '2026-12-03', new Set(['S|2026-12-02']), T9), 'nothing from before 12/3 rolls over'); n++;
      assert.ok(CM.noteShows(tk({ daily: true }), '2026-12-09', new Set(), '2026-12-03'), 'an every-day task shows every day, days to come too'); n++;
      assert.ok(CM.noteShows(tk({ status: 'progress', status_at: '2026-12-03T18:00:00Z' }), '2026-12-09', new Set(), T9)
        && !CM.noteShows(tk({ status: 'progress', status_at: '2026-12-05T18:00:00Z' }), '2026-12-04', new Set(), T9), 'in progress stays until it is done; before it was started it is to do'); n++;
      assert.ok(CM.noteShows(tk({ status: 'done', done_day: '2026-12-04' }), '2026-12-04', C, T9) && !CM.noteShows(tk({ status: 'done', done_day: '2026-12-04' }), '2026-12-05', C, T9)
        && CM.noteShows(tk({ status: 'done', done_day: '2026-12-05' }), '2026-12-04', C, T9), 'a done task shows on the day it was done, not after; before it, where it rolled'); n++;
      // the closing checklist ends the day: tomorrow's list has today's undone tasks as soon as today's closing is in
      assert.ok(CM.noteShows(tk({}), '2026-12-04', C, '2026-12-03') && !CM.noteShows(tk({}), '2026-12-04', new Set(), '2026-12-03'),
        "a task rolls into tomorrow once today's closing checklist is submitted, not before"); n++;
      assert.ok(!CM.noteShows(tk({ status: 'progress', status_at: '2026-12-03T18:00:00Z' }), '2026-12-04', new Set(), '2026-12-03')
        && CM.noteShows(tk({ status: 'progress', status_at: '2026-12-03T18:00:00Z' }), '2026-12-04', C, '2026-12-03')
        && CM.noteShows(tk({ day: '2026-12-04' }), '2026-12-04', new Set(), '2026-12-03'), 'a day to come shows its own tasks, and from before it only what rolled over'); n++;
      assert.ok(!CM.noteShows(tk({}), '2026-12-04', C, T9, false) && CM.noteShows(tk({}), '2026-12-03', C, T9, false), 'carry false: a day shows only its own tasks'); n++;
      ok(/let cq = sb\.from\('cult_checklists'\)\.select\('site,day'\)\.eq\('kind', 'close'\)\.eq\('status', 'submitted'\)\.gte\('day', lo\)\.lt\('day', day\);/.test(html)
        && /return \{ rows: rows\.filter\(x => CM\.noteShows\(x, day, closed, today\)\), daily: d\.data \|\| \[\] \};/.test(html)
        && /const ntRollWord = \(t, day\) => \(t && !t\.daily && CM\.isDay\(t\.day\) && CM\.isDay\(day\) && t\.day < day \? `Rolled over from \$\{CM\.wday\(t\.day\)\}` : ''\);/.test(html)
        && (html.match(/ntRollWord\(t, (?:day|N\.day)\)/g) || []).length >= 4,
        "Notes: the days each facility's closing checklist was submitted are read, the lists follow them, and a task rolled over says from when (Notes, a room's Notes, the Overview)");
    }
    // the date opens a month calendar (2026-12-02): no days to come; the month's lists of the facility mark submitted and started days
    ok(/id="ck-cal" aria-haspopup="dialog"/.test(html) && /else ckCalOpen\(cb\)/.test(html) && /\.eq\('site', site\)\.gte\('day', `\$\{month\}-01`\)\.lt\('day', `\$\{ckNextMonth\(month\)\}-01`\)/.test(html)
      && /data-calday="\$\{d\}"\$\{d > today \? ' disabled' : ''\}/.test(html) && /if \(!e\.target\.closest\('\[data-ckcal\]'\)\) return;\s+e\.stopPropagation\(\);/.test(html), 'Checklists: the date opens a calendar of the month');
    // phones (2026-12-02): the top bar scrolls away on this page, a bar at the bottom keeps the count and Submit in view
    ok(/document\.body\.classList\.toggle\('pg-check', on === 'check'\);/.test(html) && /body\.pg-check #top\{position:static\}/.test(html) && /\.ck-pbar\{display:flex;position:fixed;/.test(html)
      && /<div class="ck-pbar" role="status">/.test(html) && /\.ck-nf input,\.ck-foot input\{font-size:16px\}/.test(html), 'Checklists on phones: the count and Submit stay in view, inputs never zoom');
    ok(/S\.check = !S\.room && !S\.veg && !S\.trims && !S\.alerts && \/\(\?:\^#\|&\)check\\b\/\.test\(location\.hash\)/.test(html) && /else if \(check\) renderChecklist\(\)/.test(html)
      && /table: 'cult_checklist_ticks', filter: `list_id=eq\.\$\{C\.list\.id\}`/.test(html) && /sb\.rpc\('cult_checklist_tick', \{ p_list: id, p_item: key, p_set: set \}\)/.test(html) && /sb\.rpc\('cult_checklist_submit'/.test(html),
      'the Checklists page (#check): each check saved as its own, the list followed live, Submit');
  }
  ok(/S\.trims = !S\.room && !S\.veg && \/\(\?:\^#\|&\)trims\\b\/\.test\(location\.hash\)/.test(html) && /else if \(trims\) renderTrims\(\)/.test(html) && /data-pg="trims">Trim Yields<\/button>/.test(html), 'Trim Yields has its own address (#trims), led to from the top bar');
  ok(/id="tp-room" list="tp-rooms"/.test(html) && /id="tp-add" list="tp-names"/.test(html) && /pickFrom\(names, add\.value\)/.test(html), "Plan a room's pickers are typable");
  ok(/showPop\(trimDetailHTML\(M\), c, \{ wide: true \}\)/.test(html) && /p\.classList\.toggle\('wide', !!\(o && o\.wide\)\)/.test(html) && !/id="ty-detail"/.test(html), "a trim's strains open in a bubble beside it");
  { const sql = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
    ok(/k not in \('status', 'note', 'due', 'delete', 'kind', 'text', 'veg', 'later'\)/.test(sql), "a one-off task's kind and words can be saved"); }
  ok(/data-veg="\$\{esc\(g\.site\.id\)\}">Veg<\/button>/.test(html) && /for \(const x of dry\) body \+= `<tr><td class="rm"><span class="nm plain">\$\{esc\(x\.p\.name\)\}<\/span><\/td>\$\{dashes\}` \+ sensors\(x\.p\.id, placeName\(x\.p\), x\.gv, noRead\)/.test(html), "the Overview's Rooms list each site's Veg room under its rooms, then its dry rooms");
  // (2026-12-04, Gianni: "yes" to the veg rooms' Growlink readings on the Veg rows and pages, "yes" to Olympic's two dry rooms
  // on the Overview) places: Growlink's veg and dry rooms, read with the rooms' readings, shown in the same cells and graph
  { const gsql = readFileSync(new URL('../supabase/cult-growlink.sql', import.meta.url), 'utf8');
    ok(/create table if not exists public\.cult_places \(/.test(gsql) && /create policy cult_places_select on public\.cult_places for select to authenticated using \(public\.cult_can_view\(\) and site = any\(\(select public\.cult_my_sites\(\)\)::text\[\]\)\)/.test(gsql)
      && /rid := public\.cult_gl_room\(r->>'growlink'\);\s+isp := rid is null;\s+if isp then rid := public\.cult_gl_place\(r->>'growlink'\); end if;/.test(gsql) && /'places', to_jsonb\(pl\)\)/.test(gsql)
      && /alter table public\.cult_growlink_now drop constraint if exists cult_growlink_now_room_id_fkey;/.test(gsql) && /create trigger cult_growlink_log_target before insert or update of room_id on public\.cult_growlink_log/.test(gsql)
      && /function public\.cult_gl_target_check\(\)[\s\S]{0,300}not exists \(select 1 from public\.cult_places p where p\.id = new\.room_id\)/.test(gsql),
      "places: a table read only for one's own facilities, filed by the save after the rooms (and named in its answer), and a live or log row must be a room's or a place's"); }
  ok(/if \(S\.places == null \|\| force\) await placesLoad\(\);/.test(html) && /const ids = \(S\.ovAll \|\| S\.rooms\)\.map\(r => r\.id\)\.concat\(\(S\.places \|\| \[\]\)\.map\(p => p\.id\)\);/.test(html)
    && /places: sitePlaces\(g\.site\.id\)\.map\(p => \(\{ p, gv: placeGv\(p, now\) \}\)\)/.test(html) && /veg \? noRead : S\.places == null \? '' : 'No veg sensors connected'/.test(html)
    && /const noRead = G\.err \? "Couldn't read the sensors just now" : 'No sensor readings for this room';/.test(html)
    && /if \(G\.err && !ps\.some\(x => x\.gv\)\) return say\("Couldn't read the sensors\./.test(html) && /const placesDue = S\.places == null && Date\.now\(\) - \(S\.placesTry \|\| 0\) > 60e3;/.test(html)
    && /CM\.glView\(row, \[\], \[\], now, p\.kind\)/.test(html) && /room\.place \? \[\] : CM\.envRows\(room, roomView\(room, CM\.todayLA\(\)\)\.C\)/.test(html)
    && /if \(sitePlaces\(site\.id, 'veg'\)\.length\) h \+= `<div class="panel ov"><h3>Sensors now<\/h3><div id="veg-gl">\$\{vegGlHTML\(sitePlaces\(site\.id, 'veg'\)\)\}<\/div><\/div>`;/.test(html)
    && /: gv \? ovxCells\(id, name, gv, air, root, now\) : /.test(html) && !/glCellsHTML\(/.test(html) && !/No Growlink in veg/.test(html),
    "the Overview's Veg rows and Olympic's dry rows show their Growlink readings in the rooms' cells (never judged, no plan), and each Veg page has them under its title");
  ok(/from\('cult_metrc_veg'\)/.test(html) && /from\('cult_metrc_veg'\)\.select\('license,location,kind,strain,planted,count'\)/.test(html), "the Overview's Veg panel, from Metrc's veg");
  {   // a stored key wins, so a task moved or reworded keeps its ticks
    const room = { id: 'K1', harvest_day: 63, tasks: [{ day: 26, kind: 'ACTION', text: 'CUT CLONES NOW', key: '24|CUT CLONES' }] };
    const T = CM.tasks(room, { flip: '2026-10-29', H: 63 }, [{ room_id: 'K1', cycle: '2026-10-29', task_key: '24|CUT CLONES', status: 'done', done_at: '2026-11-22T17:00:00Z' }], '2026-11-25', []);
    assert.deepEqual([T[0].key, T[0].status, T[0].date], ['24|CUT CLONES', 'done', '2026-11-23'], 'a task moved to day 26 and reworded keeps its tick'); n++;
    assert.equal(CM.taskKey({ day: 3, text: ' cal 58  x ' }), '3|CAL 58 X', 'a task with no stored key: its day and words'); n++;
  }
  ok(/isOpen\('env'\) \|\| isOpen\('chart'\)/.test(html) && /if \(pc\) pc\.innerHTML = glChartsHTML\(D\);/.test(html) && !/h \+= glChartsHTML\(D\);/.test(html), "this crop's charts fold under Growlink; the weekly table keeps the actuals");
  ok(/const formOpen = \(\) => !!\(S\.editZones \|\| S\.arrange \|\| roTyped\(\) \|\| S\.editNotes \|\| S\.planEdit \|\|/.test(html), 'an open plan form holds the poll and the resize redraw');
  ok(/S\.planEdit = null; S\.planSeed = null; S\.mapRun = 'now';/.test(html), 'a plan form and the map\'s planned view are per visit');
  ok(!/READS = \{[\s\S]*?cult_runs[\s\S]*?\};/.test(html.match(/const READS = \{[\s\S]*?\n\};/)[0]) && /async function loadRuns\(room, force\)/.test(html), "the runs are read apart from loadAll: the page works while they can't be read");
  ok(/sb\.from\('cult_runs'\)\.select\('room_id,run_key,flip_on,flip_at,cut_by,transplant_on,plants_per_light,zones,note,updated_at,updated_by'\)\.eq\('room_id', room\.id\)/.test(html)
    && /sb\.from\('cult_metrc_batches'\)\.select\('license,location,flowering_day,batch,planted,flowering,harvested,destroyed'\)\.eq\('license', room\.license\)\.eq\('location', room\.metrc_location\)/.test(html), "one room's runs and batches, named columns only");
  ok(/harvest_day,turnover_days,usual,flip_date/.test(html), 'the rooms read their turnover days and their own usual days');
  ok(/list="plan-strains"/.test(html) && /pickFrom\(list, t\)/.test((html.match(/function wirePlanForm[\s\S]*?\n\}/) || [''])[0]), "the plan's strain boxes are typable and take only a strain on the list");
  ok(/data-runact="cut" data-task=/.test(html) && !/class="tick"[^>]*data-runact/.test(html), "the run card's clone tick is a button of its own (Needs attention's task routing finds only the Tasks list's boxes)");
  ok(/if \(map\.dataset\.plan\) return;/.test(html), "the map's planned view opens no zone card (that would be this run's)");
  ok(/paintRuns\(room\);/.test((html.match(/function paintHv[\s\S]*?\n\}/) || [''])[0]), 'the history landing fills in the run numbers and the past runs');
  ok(/cult_runs: D\.runs \|\| \[\], cult_metrc_batches: D\.batches \|\| \[\]/.test(html) && /cult_run_save: a =>/.test(html) && /cult_run_delete: a =>/.test(html), 'the local preview has the runs');
}

ok(/data-pts="\$\{esc\(JSON\.stringify\(pts\)\)\}"/.test(html) && /<i class="hv-l" hidden><\/i><span class="hv-t" hidden><\/span>/.test(html) && /document\.addEventListener\('pointermove'/.test(html),
  "hovering this crop's charts shows a line on the day, with its date and values, in both charts");
// Photos (2026-12-04): a room page's panel and the Photos page; shrunk on the device, kept in the private bucket under the facility,
// tagged with the room (or veg or dry room), run, what it is of, zone, strain, day and note; typable pick-lists only
{ const ph = readFileSync(new URL('../supabase/cult-photos.sql', import.meta.url), 'utf8');
  // the crew types it, so it can change (2026-12-09, Gianni: "make sure other stuff that is input manually by the employees can also be edited")
  ok(/<input type="checkbox" id="ph-urgent"\$\{edit\.urgent \? ' checked' : ''\}>/.test(html) && /p: \{ \.\.\.tags, taken_on: \$d\.value, urgent: !!\$\('ph-urgent'\)\.checked \}/.test(html)
    && /urgent = coalesce\(\(p->>'urgent'\)::boolean, x\.urgent\),/.test(ph)
    && /if saved\.urgent and not x\.urgent and not exists \(select 1 from public\.cult_photo_alerts a where a\.photo_ids && array\[p_id\]\) then/.test(ph)
    && /create table if not exists public\.cult_photo_edits \(/.test(ph) && /revoke all on table public\.cult_photo_edits from anon, authenticated;/.test(ph)
    && (ph.match(/insert into public\.cult_photo_edits \(photo_id, before, after, edited_by\)/g) || []).length === 2,
    "photos: Urgent changes in Edit tags (ticked later, the admins are emailed it once; unticked, only its tag goes); every change to a photo is kept, before and after");
  { const nt = readFileSync(new URL('../supabase/cult-notes.sql', import.meta.url), 'utf8');
    ok(/id="nt-crew" aria-haspopup="dialog">Crew list<\/button>/.test(html) && /ntCall\('cult_notes_person_set', \{ p_name: b\.dataset\.name, p_active: b\.dataset\.ntcset === '1' \}\)/.test(html)
      && /data-ntcset="0" data-name="\$\{esc\(x\.name\)\}">Take off<\/button>/.test(html) && /data-ntcset="1" data-name="\$\{esc\(x\.name\)\}">Put back<\/button>/.test(html)
      && /update public\.cult_notes_people set active = p_active, changed_by = public\.cult_jwt_email\(\), changed_at = now\(\)/.test(nt)
      && /changed_by = case when p\.active then p\.changed_by else excluded\.added_by end/.test(nt),
      'Notes: a name on the crew list can be taken off and put back, saying who and when'); }
  ok(/values \('cult-photos', 'cult-photos', false,/.test(ph) && /on conflict \(id\) do update set public = false/.test(ph)
    && /create policy cult_photos_read on storage\.objects for select to authenticated\s+using \(bucket_id = 'cult-photos' and public\.cult_can_view\(\) and \(storage\.foldername\(name\)\)\[1\] = any\(\(select public\.cult_my_sites\(\)\)::text\[\]\)\);/.test(ph)
    && /create policy cult_photos_upload on storage\.objects for insert to authenticated\s+with check \(bucket_id = 'cult-photos' and public\.cult_can_view\(\) and public\.cult_preview_site\(\) is null and not public\.cult_eval_viewer\(\)\s+and \(storage\.foldername\(name\)\)\[1\] = any/.test(ph)
    && !/for (update|delete|all) to authenticated/.test(ph) && /using \(public\.cult_can_view\(\) and deleted_at is null and site = any/.test(ph)
    && /o\.owner = auth\.uid\(\) or o\.owner_id = auth\.uid\(\)::text\)\) <> 2 then raise exception/.test(ph)
    && /if k = 'plant' and st is null then raise exception/.test(ph) && /if k = 'zone' and z is null then raise exception/.test(ph),
    "photos: a private bucket read and written by the person's facilities only (no uploads in Grower view or for evaluation viewers), never overwritten or deleted; a row only for files the caller uploaded");
  ok(/create or replace function public\.cult_photo_alert\(p_ids bigint\[\]\)/.test(ph) && /and urgent and lower\(uploaded_by\) = lower\(coalesce\(who, ''\)\) and uploaded_at > now\(\) - interval '1 hour';/.test(ph)
    && /if exists \(select 1 from public\.cult_photo_alerts a where a\.photo_ids && p_ids\) then raise exception/.test(ph) && /perform public\.cult_notify\('photos', aid\);/.test(ph)
    && /revoke all on function public\.cult_photo_alert_to\(\) from public, anon, authenticated;/.test(ph)
    && /const ids = \[\.\.\.\(alertIds \|\| \[\]\), \.\.\.\(urgent \? added : \[\]\)\];/.test(html) && /const a = await sb\.rpc\('cult_photo_alert', \{ p_ids: ids \}\);/.test(html)
    && /if \(a\.error\) \{ mailWhy = a\.error\.message; alertIds = ids; \} else alertIds = null;/.test(html) && /if \(!todo\.length && !alertIds\)/.test(html)
    && /const phCanAdd = \(\) => !!\(S\.me && S\.me\.view && !S\.me\.eval_viewer\);/.test(html),
    "photos: evaluation viewers cannot add photos; Urgent emails the admins the photos just added, once, and only the uploader's own; an email that didn't go is sent again by Upload");
  { const cn = readFileSync(new URL('../supabase/functions/cult-notify/index.ts', import.meta.url), 'utf8');
    ok(/create or replace function public\.cult_photo_alert_check\(\) returns int/.test(ph) && /where a\.emailed_at is null and a\.tries < 4 and a\.created_at > now\(\) - interval '6 hours'\s+and coalesce\(a\.tried_at, a\.created_at\) < now\(\) - interval '4 minutes' loop/.test(ph)
      && /select cron\.schedule\('cult-photo-alerts', '\*\/5 \* \* \* \*', \$cron\$select public\.cult_photo_alert_check\(\)\$cron\$\);/.test(ph)
      && /if \(mark\) await db\.from\("cult_photo_alerts"\)\.update\(\{ tries: \(a\.tries \|\| 0\) \+ 1, tried_at: new Date\(\)\.toISOString\(\) \}\)\.eq\("id", id\);/.test(cn)
      && /if \(!dry && !preview && rt\?\.waitUntil\) \{\s+rt\.waitUntil\(work\.catch\(/.test(cn) && /return json\(\{ started: true \}, 202\);/.test(cn),
      'photos: the urgent email answers pg_net at once and sends in the background; one that fails is tried again every 5 minutes, 4 tries in all'); }
  ok(/if \(!P\.rows\.all \|\| Date\.now\(\) - \(P\.at\.all \|\| 0\) > 120e3 \|\| P\.go\) setTimeout\(\(\) => phLoad\('all'\), 0\);/.test(html)
    && /if \(key === 'all' && P\.go && S\.photos\) force = true;/.test(html),
    "photos: the urgent email's link opens its photo, even with the Photos page already open");
  ok(/<button type="button" data-pg="photos">Photos<\/button>/.test(html) && /S\.photos = !S\.room && !S\.veg && !S\.trims && !S\.alerts && !S\.check && !S\.people && !S\.notes && \/\(\?:\^#\|&\)photos\\b\//.test(html)
    && /else if \(photos\) renderPhotos\(\);/.test(html) && /h \+= photosPanel\(V, canWork\);/.test(html) && /'runs', 'photos'\];/.test(html),
    'photos: a Photos button in the top bar opens #photos; each room page has a Photos panel after Tasks, folded at first');
  ok(/const big = await phShrink\(x\.f, 2048, 0\.82\), small = big && await phShrink\(x\.f, 480, 0\.72\);/.test(html)
    && /path = `\$\{site\}\/\$\{folder\}\/\$\{id\}\.jpg`, thumb = `\$\{site\}\/\$\{folder\}\/\$\{id\}_t\.jpg`/.test(html)
    && /upsert: false/.test(html) && /createSignedUrls\(want\.slice\(i, i \+ 100\), 3600\)/.test(html)
    && /if \(S\.me && S\.me\.preview\) \{ say\('Grower view: nothing is saved/.test(html),
    'photos: each is shrunk to 2048 px with a 480 px thumbnail, uploaded under its facility without overwriting, shown through hour-long signed links; nothing in Grower view');
  ok(/id="ph-spot" list="ph-spot-l"/.test(html) && /id="ph-kind" list="ph-kind-l"/.test(html) && /id="ph-run" list="ph-run-l"/.test(html) && /id="ph-zone" list="ph-zone-l"/.test(html)
    && /id="ph-strain" list="ph-strain-l"/.test(html) && /const w = pickFrom\(list\.map\(x => x\.w\), typed\)/.test(html) && /data-phf="\$\{k\}"/.test(html),
    "photos: the room, what it is, run, zone and strain, and the filters, are typable boxes resolved with pickFrom");
  ok(/<input type="file" id="ph-cam" class="ph-hid" accept="image\/\*" capture="environment"/.test(html) && /<label class="btn" id="ph-take" for="ph-cam"/.test(html)
    && /navigator\.mediaDevices\.getUserMedia\(\{ video: \{ facingMode: 'environment'/.test(html) && /if \(S\.phCamStop\) \{ S\.phCamStop\(\); S\.phCamStop = null; \}/.test(html),
    'photos: Take photo opens the phone camera (capture) or, on a computer, its camera in the form; closing the form stops it');
  ok(/for \(const \[id, l\] of \[\['ph-spot', 'ph-spot-l'\], \['ph-kind', 'ph-kind-l'\], \['ph-run', 'ph-run-l'\], \['ph-zone', 'ph-zone-l'\], \['ph-strain', 'ph-strain-l'\]\]\) phCombo\(\$\(id\), l\);/.test(html)
    && /const lab = r => `Run \$\{r\.n\}\$\{span\(r\) \? ` · \$\{span\(r\)\}` : ''\}/.test(html) && /\$r\.placeholder = inRoom \? 'No run' : there \? `No runs in \$\{there\}` : 'Pick a room first';/.test(html),
    "photos: the room, what it is, run, zone and strain are dropdowns that show their whole list and narrow as you type; a run shows when it began and ended");
}
// ---- one runoff alert a zone (Gianni, 2026-12-09: "63 alerts is too many ... so they don't build up")
{
  const RB = CM.RO_BY, tk = (id, date, text, status = 'late') => ({ src: 'one', id, key: 'one:' + id, date, text, status, createdBy: RB });
  ok(CM.roZone('Flush zone 3: runoff EC 8.2 is too high') === 3 && CM.roZone('Zone 12: runoff pH 6.3 is high') === 12 && CM.roZone('Flush the room: x') === 0
    && CM.roZone('Room: runoff pH 5.5 is low') === 0 && CM.roZone('CUT CLONES') === null, 'a runoff task names its zone (the room: zone 0)');
  const bad = (zone, day) => ({ zone, day, runoff_ec: 8.2, runoff_ph: 5.9 }), good = (zone, day) => ({ zone, day, runoff_ec: 5, runoff_ph: 5.9 });
  const T = [tk(1, '2026-12-05', 'Flush zone 3: runoff EC 8.2 is too high (keep 3 to 7)'), tk(2, '2026-12-06', 'Flush zone 3: runoff EC 8.2 is too high (keep 3 to 7)'),
    tk(3, '2026-12-07', 'Flush zone 3: runoff EC 8.2 is too high (keep 3 to 7)'), tk(4, '2026-12-06', 'Flush zone 5: runoff EC 8.2 is too high (keep 3 to 7)'),
    { key: 'cal', date: '2026-12-06', text: 'IPM', status: 'late' }];
  const R = [bad(3, '2026-12-05'), bad(3, '2026-12-06'), bad(3, '2026-12-07'), bad(5, '2026-12-06'), good(5, '2026-12-07')];
  const X = CM.roReplace(T, R, null), by = id => X.find(t => t.id === id);
  ok(by(1).replaced === '2026-12-06' && by(2).replaced === '2026-12-07' && by(1).status === 'past' && !by(3).replaced && by(3).roSince === '2026-12-05' && by(3).roN === 3,
    "a zone's older runoff tasks are replaced by its next reading; the newest says since when and how many readings in a row");
  ok(by(4).replaced === '2026-12-07' && X.find(t => t.key === 'cal') === T[4], 'a reading back in range replaces the open task (it closes itself); other tasks are untouched');
  const A = CM.attention({ state: 'flower' }, X, '2026-12-08', [], []).filter(a => a.flush);
  ok(A.length === 1 && A[0].key === 'one:3' && A[0].since === '2026-12-05' && / \(3 readings in a row\)$/.test(A[0].text), 'Alerts list one line for the zone, dated from the first reading out of range');
  const D = CM.roReplace([{ ...T[0], status: 'done' }, ...T.slice(1)], R, null);
  ok(D[0].status === 'done' && !D[0].replaced && D.find(t => t.id === 3).roSince === '2026-12-06' && D.find(t => t.id === 3).roN === 2, 'a task marked complete keeps its state and starts the count again after it');
  { const L = [T[4]]; ok(CM.roReplace(L, R, null) === L, 'no runoff task: the list as it was'); }
}
// ---- open alerts where the growers work, and the end-of-day email (supabase/cult-alert-digest.sql)
{
  ok(/const CREW_K = k => k === 'missed' \|\| k === 'runoff' \|\| k === 'veg' \|\| \(\/\^gl\/\.test\(String\(k\)\) && k !== 'glsys'\);/.test(html)
    && /return L\.filter\(a => CREW_K\(a\.k\) && !arAside\(room, a\)\)/.test(html),
    "the growers' alerts: tasks, runoff, Growlink and veg; never room setup, an app job that stopped, or what was set aside");
  ok(/if \(!sb \|\| S\.demo \|\| !S\.me \|\| S\.me\.preview \|\| vegAlerts\(\) \|\| !\(S\.me\.work \|\| S\.me\.edit\) \|\| !S\.ovGl\.at \|\| !S\.seen\.at \|\| !rows\.length\) return;/.test(html)
    && /if \(sig === L\.sig && Date\.now\(\) - L\.at < 30 \* 60e3\) return;/.test(html) && /sb\.rpc\('cult_alert_live_set', \{ p_rows: rows \}\)/.test(html) && /liveKeep\(live\);/.test(html),
    'the page keeps each room\'s list (cult_alert_live_set) when it changes and every 30 minutes, never from Grower view, a veg-only login or before Growlink is read');
  ok(/if \(N\.day === today\) h \+= `<div class="ntd-sec ntd-al" data-ntal="\$\{site\}"><\/div>`;/.test(html)
    && /for \(const b of doc\.querySelectorAll\('\[data-ntal\]'\)\) \{ const html = ntAlertsHTML\(b\.dataset\.ntal\); if \(b\._h !== html\) \{ b\.innerHTML = html; b\._h = html; ovWire\(b\); \} \}/.test(html)
    && /\$\{alActs\(x, a, canWork\)\}<\/li>`;/.test(html),
    "Notes: today's list of each facility starts with its open alerts, oldest first, each with its own buttons");
  const dsql = readFileSync(new URL('../supabase/cult-alert-digest.sql', import.meta.url), 'utf8');
  ok(/grant execute on function public\.cult_alert_live_set\(jsonb\) to authenticated;/.test(dsql) && /if not \(r->>'room' = any\(mine\)\) then continue; end if;/.test(dsql)
    && /select cron\.schedule\('cult-alert-digest', '\*\/15 \* \* \* \*'/.test(dsql) && /revoke all on table public\.cult_alert_digest_recipients from anon, authenticated;/.test(dsql)
    && !/@wizardtrees\.com'\)/.test(dsql),
    'the digest: the list written only for the caller\'s rooms, the 15-minute check, recipients set from the Mac (no address in the repo)');
  const fn = readFileSync(new URL('../supabase/functions/cult-notify/index.ts', import.meta.url), 'utf8');
  ok(/if \(body\.job === "digest"\) return json\(await digest\(/.test(fn) && /cc = \[\.\.\.new Set\(\(rs \|\| \[\]\)\.filter\(\(r: any\) => !r\.late \|\| late\.length\)/.test(fn),
    'cult-notify sends the digest to the growers, copying the late recipients only when something is open past the limit');
}
// Strains and Pheno hunts (Gianni, 2026-12-10: "add a page called strains (it should show all strains currently growing whether
// that's in flower or veg). But we also need to do something to track pheno hunts"): every strain growing now from Metrc, named
// by the catalog; each hunt with its numbered phenos and what Metrc has under its names
{
  const rooms = [{ id: 'F1', site: 'F', name: '25th Room 1', license: 'L1', metrc_location: 'FLOWER 1' }, { id: 'IA', site: 'I', name: '15th Room A', license: 'L2', metrc_location: 'ROOM A' }];
  const codes = { 'L2|2565': { name: 'Trichew 8', source: 'confirmed' } };
  const plants = [
    { license: 'L1', location: 'FLOWER 1', strain: 'Tidebanger', state: 'flowering', day: '2026-11-03', plants: 24 },
    { license: 'L1', location: 'FLOWER 1', strain: 'Riptide X TB', state: 'flowering', day: '2026-11-03', plants: 6 },
    { license: 'L1', location: 'MOMS', strain: 'Tidebanger', state: 'flowering', day: '2026-01-05', plants: 3 },
    { license: 'L2', location: 'ROOM A', strain: '5324', state: 'flowering', day: '2026-11-20', plants: 10 },
    { license: 'L2', location: 'ROOM A', strain: '2565', state: 'flowering', day: '2026-11-20', plants: 5 },
    { license: 'L1', location: 'FLOWER 1', strain: 'RIPTIDE X TB', state: 'harvested', day: '2026-10-01', plants: 20 },
    { license: 'L1', location: 'FLOWER 1', strain: 'Riptide X TB', state: 'destroyed', day: '2026-09-12', plants: 2 },
    { license: 'L1', location: 'FLOWER 1', strain: 'Gone Strain', state: 'harvested', day: '2026-10-01', plants: 40 }];
  const veg = [{ license: 'L1', location: 'Veg', kind: 'clone', strain: 'Tidebanger', planted: '2026-11-12', count: 36 },
    { license: 'L1', location: 'Veg', kind: 'clone', strain: 'ZB X BB', planted: '2026-11-20', count: 93 },
    { license: 'L1', location: 'Veg', kind: 'clone', strain: 'Larry David', planted: '2026-11-02', count: 9 }];
  const strains = [{ id: 1, name: 'Tidebanger', code: '5324', cross_of: 'Zangbanger x Tide #4', status: 'heavy', aliases: [] },
    { id: 2, name: 'Trichew 8', code: '2565', aliases: ['Trichew'] }, { id: 3, name: 'Old Gone', code: '1111', aliases: [], deleted_at: '2026-12-01T00:00:00Z' },
    { id: 4, name: 'Brain Freeze', code: '3000', status: 'heavy', aliases: [] }];
  const hunts = [{ id: 10, site: 'F', name: 'Riptide x Tidebanger', metrc: ['Riptide X TB'], status: 'active' },
    { id: 11, site: 'F', name: 'Zangbanger x Bluebanger', metrc: ['ZB X BB'], status: 'active', deleted_at: '2026-12-01T00:00:00Z' }];
  const ctx = { plants, veg, rooms };
  const rows = CM.strainsNow({ ...ctx, codes, strains, hunts });
  assert.deepEqual(rows.map(R => [R.name, R.flower, R.veg, R.moms]), [['ZB x BB', 0, 93, 0], ['Tidebanger', 34, 36, 3], ['Larry David', 0, 9, 0], ['Riptide x Tidebanger', 6, 0, 0], ['Trichew 8', 5, 0, 0]],
    'Strains: one row per strain growing, flower, veg and moms, most plants first; harvested and destroyed plants are not growing'); n++;
  const tb = rows.find(R => R.name === 'Tidebanger');
  assert.deepEqual([tb.key, tb.code, tb.metrc, tb.places.map(P => [P.site, P.kind, P.where, P.n, P.days.map(d => d.day).join()])],
    ['c1', '5324', ['5324', 'Tidebanger'], [['F', 'flower', '25th Room 1', 24, '2026-11-03'], ['F', 'veg', 'Veg', 36, '2026-11-12'], ['F', 'moms', 'MOMS', 3, '2026-01-05'], ['I', 'flower', '15th Room A', 10, '2026-11-20']]],
    "a catalog strain gathers its Metrc name and its code across facilities, a room's plants in flower, a moms location's as moms"); n++;
  const rt = rows.find(R => R.key === 'h10'), zb = rows.find(R => R.key === 'kZBXBB'), ld = rows.find(R => R.name === 'Larry David');
  ok(rt.cross && rt.hunt && rt.hunt.id === 10 && !rt.cat && zb.cross && !zb.hunt && !ld.cross && !ld.cat && rows.find(R => R.name === 'Trichew 8').cat.id === 2,
    'a cross Metrc has is the hunt that lists its name, under the hunt\'s name (a removed hunt claims nothing); a name nobody has is not in the catalog');
  assert.deepEqual(CM.huntsUntracked(rows).map(R => R.key), ['kZBXBB'], 'Pheno hunts lists the crosses in Metrc no hunt goes by'); n++;
  const two = CM.strainsNow({ plants: [], rooms, codes: {}, strains: [], hunts: [{ id: 20, site: 'F', name: 'Wizzy x Tide', metrc: ['Wizzy X Tide', 'Wizzy X 2424'], status: 'active' }],
    veg: [{ license: 'L1', location: 'Veg', strain: 'Wizzy X Tide', planted: '2026-11-01', count: 12 }, { license: 'L1', location: 'Clone Rack', strain: 'wizzy x 2424', planted: '2026-11-02', count: 3 }] });
  assert.deepEqual(two.map(R => [R.key, R.name, R.veg, R.metrc.length, R.places.length]), [['h20', 'Wizzy x Tide', 15, 2, 2]], "a hunt's Metrc spellings are one row, under the hunt's name"); n++;
  assert.deepEqual(CM.genFilter(rows, 'I', '').map(R => [R.name, R.flower, R.veg, R.moms, R.places.length]), [['Tidebanger', 10, 0, 0, 1], ['Trichew 8', 5, 0, 0, 1]],
    "a facility's strains count only its own plants"); n++;
  ok(CM.genFilter(rows, '', 'zangbanger').map(R => R.name).join() === 'Tidebanger' && CM.genFilter(rows, '', 'trichew').map(R => R.name).join() === 'Trichew 8'
    && CM.genFilter(rows, '', '2565').map(R => R.name).join() === 'Trichew 8' && CM.genFilter(rows, '', 'tide').length === 2,
    'Find matches the name, code, cross, other names and Metrc names');
  const M = CM.huntMetrc(hunts[0], ctx);
  assert.deepEqual([M.flower, M.veg, M.moms, M.places.map(P => [P.where, P.n]), M.harvested, M.destroyed],
    [6, 0, 0, [['25th Room 1', 6]], { n: 20, last: '2026-10-01' }, { n: 2, last: '2026-09-12' }],
    "a hunt's plants in Metrc under its names (any case): now, and harvested and destroyed"); n++;
  assert.deepEqual(CM.huntMetrc({ metrc: [] }, ctx).places, [], 'a hunt with no Metrc name has nothing in Metrc'); n++;
  const phenos = [{ hunt_id: 10, stage: 'keeper' }, { hunt_id: 10, stage: 'growing' }, { hunt_id: 10, stage: 'kill' }, { hunt_id: 10, stage: 'kill', deleted_at: 'x' }, { hunt_id: 11, stage: 'rerun' }];
  assert.deepEqual(CM.phenoCounts(phenos, 10), [['growing', 1], ['keeper', 1], ['kill', 1]], "a hunt's phenos by stage, removed ones aside"); n++;
  ok(CM.isCross('Riptide X TB') && CM.isCross('Wizzy x Zoap') && CM.isCross('TP X 2424') && !CM.isCross('Xmas Tree') && !CM.isCross('Max X') && !CM.isCross('Larry David') && !CM.isCross(null),
    'a cross is a name with an x between two names');
  const idx = CM.genIndex(strains);
  ok(CM.genMatch(idx, 'TRICHEW', null).id === 2 && CM.genMatch(idx, '#3000', '3000').id === 4 && !CM.genMatch(idx, 'Old Gone', '1111'),
    'the catalog matches by code and by every name, removed strains aside');
  assert.deepEqual(CM.GEN_STAGE.map(x => x[0]), ['growing', 'rerun', 'fast', 'keeper', 'kill'], 'the stages, as the database keeps them'); n++;
  // the page
  ok(/<button type="button" data-pg="strains">Strains<\/button>/.test(html) && /S\.strainsPg = !S\.room && [^\n]*\/\^#strains\\b\/\.test\(location\.hash\);/.test(html)
    && /strains \? 'Strains · Cultivation'/.test(html) && /else if \(strains\) renderStrains\(\);/.test(html) && /S\.strainsPg \? 'strains' :/.test(html),
    "Strains is a page at the top (#strains; a room's own #room=..&strains link still opens the room's panel)");
  const pageAt = new Function('location', html.slice(html.indexOf('const genPg ='), html.indexOf('const genSites =')) + 'return genPg();');
  const strainsPage = hash => pageAt({ hash });
  ok(html.includes("b.dataset.pg === 'strains' ? (location.hash = 'strains&hunts')")
    && ['#strains', '#strains&hunts'].every(hash => {
      const pg = strainsPage(hash);
      return pg.hunts && !pg.hunt && !pg.calendar && !pg.vegTeam;
    }), 'Strains in the top bar and plain Strains links open All hunts');
  ok(html.includes(" : 'strains&catalog';") && !strainsPage('#strains&catalog').hunts
    && !strainsPage('#room=F1&strains').hunts && strainsPage('#strains&hunts&calendar').calendar
    && strainsPage('#strains&hunts&vegTeam').vegTeam && strainsPage('#strains&hunt=12').hunt === 12,
    'The catalog, room panel, hunt calendar, team tab and individual hunts keep their own destinations');
  const sql = readFileSync(new URL('../supabase/cult-strains.sql', import.meta.url), 'utf8');
  for (const f of ['cult_strain_save', 'cult_strain_delete', 'cult_hunt_save', 'cult_hunt_delete', 'cult_pheno_save', 'cult_pheno_number', 'cult_pheno_delete']) {
    ok(new RegExp(`'${f}'`).test(html) && new RegExp(`grant execute on function public\\.${f}\\(`).test(sql) && !new RegExp(`GV_READ = new Set\\([^\\n]*'${f}'`).test(html),
      `${f}: the page saves through it, the server lets signed-in people call it, Grower view refuses it`);
  }
  ok(/revoke all on table public\.cult_strains from anon, authenticated;/.test(sql) && /grant select on table public\.cult_strains to authenticated;/.test(sql)
    && /revoke all on table public\.cult_strain_edits from anon, authenticated;/.test(sql) && /insert into public\.cult_strain_edits \(kind, row_id, before, after, edited_by\)/.test(sql)
    && /site = any\(\(select public\.cult_my_sites\(\)\)::text\[\]\)/.test(sql),
    'the catalog, hunts and phenos are read-only tables (saves only through the functions), every change keeps before and after, a hunt shows only at its facility');
  ok(/list="gf-st-l"/.test(html) && /const p = pickFrom\(stL, t\);/.test(html) && /list="hf-site-l"/.test(html) && /list="gn-sites"/.test(html) && /list="gl-l"/.test(html),
    'the status, facility and strain picks are typable and save only a value on the list');
  ok(/const genCat = \(\) => !!\(S\.me && S\.me\.edit && !S\.me\.preview\);/.test(html) && /const genWork = \(\) => !!\(S\.me && S\.me\.work && !S\.me\.preview\);/.test(html),
    'those who set up rooms change the catalog; those who check off tasks record hunts; Grower view only looks');
  ok(/\|\| \(S\.strainsPg && !S\.room && document\.activeElement/.test(html) && /else if \(S\.strainsPg && !S\.room\) genSoon\(\);/.test(html) && /if \(S\.strainsPg\) \{ genLoad\(true\); genMtSoon\(\); genFactsSoon\(\); \}/.test(html),
    "a read landing never redraws the page under a box being typed in; Refresh reads the list, the open hunt's Metrc, its runs' trim sheets and the lab's results again");
  ok(html.indexOf("document.addEventListener('click', e => { const p = $('pop'); if (!p.hidden && !p.contains(e.target)) closePop(); });") < html.indexOf('function genStrainPop('),
    "the page's clicks are heard after the cards' outside-click closer, so a press that opens a card isn't closed by it");
}
// Read-only sheet lookup, explicit source confirmation and separate draft permissions.
{
  const refs = html.slice(html.indexOf('function genSourceRooms('), html.indexOf('function genHandoffSources('));
  const { rooms, records, entry, order } = new Function('CM', 'genTrimTiming', refs +
    ';return {rooms:genSourceRooms,records:genTrimReferences,entry:genTrimEntry,order:genTrimOrder};')(CM,
    (_, crop, crops, today) => CM.huntTrimTiming({ crop, crops, today }));
  const h = { site: 'F', notes: 'Room A. Rerun all.' }, f = { id: 'F1', site: 'F', name: 'First' }, a = { id: 'IA', site: 'I', name: 'Other' };
  const all = [f, a, { id: 'IB', site: 'I' }, { id: 'S1', site: 'S' }];
  ok(rooms(h, [f]).length === 1 && rooms(h, all).map(r => r.id).join() === 'F1,IA' &&
    rooms({ ...h, notes: 'Room 1' }, all).length === 1, 'source checks cannot read beyond the supplied rooms or expand across ambiguous room numbers');
  const crop = { last: '2026-11-02', harvests: [{ keys: ['CREAM'], plants: 5 }],
    tabs: [{ tab: 'Nov 10', lines: [{ counted: true, sk: 'PHENOS', bigs: 132, littles: 11, trim: 21 },
      { counted: false, sk: 'PHENOS', bigs: 10, littles: 4 }, { counted: true, sk: 'OTHER', bigs: 15, littles: 4 }] }] };
  const found = records(h, f, [crop, { ...crop, double: true }, { ...crop, last: '2026-02-24' },
    { ...crop, harvests: [{ keys: ['CREAM'], vkey: 'OTHER' }] }], '2026-12-11');
  ok(found.length === 1 && found[0].flower === 143 && found[0].plants === 5 && !records({ ...h, popped: '2026-11-08' }, f, [crop], '2026-12-11').length,
    'reference totals use recent counted Phenos lines with placeholder harvests, excluding other lines, byproducts and pre-start harvests');
  const tab = { ...crop.tabs[0], id: 'test', start: '2026-11-10', end: '2026-11-11', harvestDay: crop.last };
  tab.lines = tab.lines.map((x, line) => ({ ...x, strain: x.sk === 'PHENOS' ? 'Phenos' : 'Other', line }));
  const hunt = { ...h, name: 'A x B', metrc: ['ALPHA x BETA'] }, posted = { ...crop, tabs: [tab] };
  const today = '2026-12-11', pick = records(hunt, f, [posted], today)[0], best = records(hunt, a, [posted], today, true)[0];
  ok([pick, best].sort(order)[0] === best && pick.lines.length === 2 && pick.lines[0].eligible && !pick.lines[1].eligible &&
    !records(hunt, f, [{ ...posted, harvests: [{ ...crop.harvests[0], day: '2026-11-01' }] }], today).length,
    'the room in the notes sorts first. Only counted rows appear and a different harvest day cannot supply the placeholder');
  const named = strain => ({ ...posted, tabs: [{ ...tab, lines: [{ ...tab.lines[0], strain, sk: CM.skey(strain) }] }] });
  ok(!records(hunt, a, [named('B x A'), named('A'), named('B')], today).length &&
    records(hunt, a, [named('ALPHA x BETA #1')], today)[0].own, 'the reversed cross and two parents stay separate from the named cross or its alias');
  const unposted = { ...crop, last: '2026-12-01', state: 'drying', tabs: [], harvests: [{ keys: ['OTHER'] }] };
  const wait = records(hunt, a, [unposted], today, true)[0];
  ok(wait.pending && !wait.possible && !wait.lines && !wait.elapsed && !records(hunt, a, [unposted], today).length,
    'a different crop in a noted room shows its own timing without a selectable sheet');
  const line = entry(1, best, best.lines[0]), linked = { ...hunt, notes: hunt.notes + '\n' + line };
  ok(!entry(1, best, best.lines[1]) && !entry(1, wait, {}) && !/143|132|21 g/.test(line) &&
    CM.huntTrimSource(linked, 1, today)?.room === 'Other' && !CM.huntTrimSource(linked, 2, today) &&
    !CM.huntTrimSource({ notes: line + '\n' + line }, 1, today) && !CM.huntTrimSource(linked, 1, '2026-11-01') &&
    !CM.huntTrimSource({ notes: line.replace('11-02', '02-31') }, 1, today),
    'confirmed source is specific to the run and carries no grams. Reject duplicates, impossible dates and future records');
  const w = CM.huntRows({ h: linked, P: [], R: [], PM: {}, runs: [], group: 'wait', run: 2, today }, { rooms: all });
  ok(w[0].steps[2].say === 'Phenos' && w[0].fact.harvested.v === '11/2' && w[0].fact.where.v === 'Other' &&
    w.every(x => !x.trim && !x.harvested && !x.phenos.length) && !w[1].source,
    'a source appears on only the confirmed run and leaves all imported dates, numbered records and weight calculations alone');
  const save = html.slice(html.indexOf('async function genSaveTrim('), html.indexOf('async function genOpenTrims('));
  ok(save.includes("genRpc('cult_hunt_save', { p: { id: h.id, notes } }") && save.includes('now.updated_at !== h.updated_at') &&
    save.includes('!genWork()') && save.includes('!genTrimStillThere(') && save.includes('loadHistory(source.rid, true)') &&
    !/cult_pheno|dry_g|mailto:|sms:|fetch\(/.test(save), 'explicit save rechecks the hunt and sheet and only changes audited hunt notes');
  const pop = html.slice(html.indexOf('function genHandoffPop('), html.indexOf('function huntPageHTML('));
  ok(pop.includes('copyOut(area.value.trim())') && pop.includes('check.message !== next.message') && pop.includes('check.key !== next.key') &&
    pop.includes('S.me.email !== account') && pop.includes('!genWork()') && !/\.rpc\(|fetch\(|localStorage|sessionStorage|mailto:|sms:/i.test(pop),
    'editable drafts are temporary, recheck the viewer and current request before copy, and have no submit or delivery path');
  ok(html.includes('data-gact="drafts"') && html.includes('class="gn-prompt"') && html.includes('genHandoffSources(h, T, next)') &&
    html.includes('data-open-trim') && html.includes('data-trim-line') && html.includes('data-link-trim') &&
    html.includes('const edit = draft && !partial') && !pop.includes('genRpc'), 'opening a sheet, selecting a row, saving the link and copying a draft are distinct actions');
}
// Proposed labels have to agree with the database rules before any write.
{
  const numberPlan = new Function(html.slice(html.indexOf('function genNumberPlan('), html.indexOf('function genNumberPreview(')) + ';return genNumberPlan;')();
  const rows = [{num:2}, {num:4}, {num:6,deleted_at:'old'}, {num:2,deleted_at:'prior'}];
  const plan = numberPlan(rows,'1','5');
  ok(plan.ok && plan.from === 1 && plan.to === 5 && plan.text.includes('3 phenos · #1, #3, #5') &&
    plan.text.includes('Skip existing #2, #4'), 'the numbering preview lists only new labels and skips existing ones');
  ok(!numberPlan(rows,'2','2').ok && !numberPlan(rows,'4','6').ok &&
    numberPlan(rows,'4','6').text.includes('Put back') && numberPlan(rows,'7','8').text.includes('#7–#8'),
    'nothing to add and removed labels block new writes, with a path back to the original records');
  ok([['','1'],['1',''],['1.5','2'],['1','1.5'],['0','1'],['3','2'],['1','301'],['1000','1000']].every(pair=>!numberPlan([], ...pair).ok) &&
    numberPlan([],'700','999').ok, 'numbering rejects missing, fractional, reversed or oversized ranges and accepts 300 up to 999');
  ok(html.includes('genNumberPlan(P, String(next), String(next))') && !html.includes('data-gact="pnumgo" data-to=') &&
    html.includes('if (!plan?.ok) return;') && html.includes('p_from: plan.from, p_to: plan.to'),
    'both numbering shortcuts start with one label and save only the reviewed range');
}
// Editing the detail page must keep the selected number and actual run, even with gaps.
{
  const a = {id:10,num:3,stage:'keeper'}, b = {id:11,num:4,stage:'rerun'}, c = {id:12,num:9,stage:'kill'};
  const steps = CM.HUNT_STEPS.map(([k,title], i) => ({k,title,step:i+1,status:'done',say:title,sub:''}));
  const row = (n,phenos,calls) => ({n,phenos,calls,label:'',steps:steps.slice(5,10),keeper:steps[10]});
  const T = {steps,phenos:[a,b,c],reruns:[b],run:4,group:'wait',rows:[row(1,[],[a,b]),row(2,[c],[c]),row(4,[],[])]};
  ok(CM.huntRunSamples(T,1).length===3 && CM.huntRunSamples(T,2).map(p=>p.id).join()==='12' &&
    !CM.huntRunSamples(T,3).length && CM.huntRunSamples(T,4).map(p=>p.id).join()==='11',
    'seedlings, earlier records and the waiting rerun have distinct sets of editable numbers');
  const renderSteps = new Function('T','genWork','esc',html.slice(html.indexOf('const GEN_PEN ='),html.indexOf('function genNumberFocus('))+';return genStepsHTML(T)');
  const edit = renderSteps(T,()=>true,String), view = renderSteps(T,()=>false,String);
  ok((edit.match(/data-gact="editStep"/g)||[]).length===23 && edit.includes('data-step="8" data-run="4"') &&
    edit.includes('data-step="11" data-run="2"') && !edit.includes('data-run="3"') && edit.includes('Link strain'),
    'all 11 steps and each rerun from Flower through Keeper are native controls for their actual run');
  ok(!view.includes('<button') && view.includes('View only') && view.includes('Evaluation'),
    'read-only users can inspect progress without seeing edit controls');
  const show = new Function('CM','scoreCard','S',html.slice(html.indexOf('function genRunEvaluation('),html.indexOf('function scoreCard(h,'))+';return genRunEvaluation');
  let shown;
  const open = show(CM, (...args) => { shown=args; }, {gen:{sources:[]}});
  const score = {hunt_id:8,pheno_id:a.id,run:1,nose:4,grind:3,taste:3.5,smooth:3,uniq:3};
  const trace = {...T,typed:[{...score,hunt_id:9,pheno_id:b.id},{...score,run:4,pheno_id:b.id,deleted_at:'gone'},score]};
  ok(open({id:8},trace,1,null) && shown[1]===a && shown[2]===score && shown[5].length===3 &&
    !shown[5][1].r && !open({id:8},trace,4,null), 'Evaluation opens a saved scorecard from the requested run only, with the other phenos available');
  trace.typed.push({...score,run:4,pheno_id:b.id});
  ok(open({id:8},trace,4,null) && shown[1]===b && shown[5].length===1 && shown[2].run===4,
    'a rerun evaluation cannot fall back to the original score or include earlier samples');
  const cells = html.slice(html.indexOf('function genPhenoTable('),html.indexOf('function genPhenoNow('));
  ok(cells.includes('!w ? html') && cells.includes('data-focus="${GEN_STEP_FIELD[step]}"') &&
    cells.includes('data-p="${p.id}" data-run="${n}"') && cells.includes('sampleField(p, \'pf-tag\'') &&
    cells.includes('sampleField(p, \'pf-cloned\'') && cells.includes('data-focus="pf-called"'),
    'saved and inferred values route to their field with a sample, run and editor boundary');
  ok(html.includes("if (want && !nums.includes(want))") && html.includes('CM.huntRunSamples(T, run).find') &&
    html.includes('Source records · Read only') && html.includes('id="rf-g" min="0" step="0.1" value="${nv(v.dry_g)}"'),
    'evaluation never falls back to a different run, and only entered dry grams fill the run editor');
}
// The veg team's list follows the same permission and freshness decisions as the board.
{
  const model = new Function('CM', html.slice(html.indexOf('function genVegAction('),html.indexOf('function genVegButton('))
    + html.slice(html.indexOf('function genHuntMatches('),html.indexOf('function genHuntForm('))
    + html.slice(html.indexOf('function genTagIn('),html.indexOf("// a pheno's smoke test and its call"))
    + '; return {genVegAction,genHuntMatches,genTagIn}')(CM);
  const h = {name:'A x B', site:'F', status:'active', metrc:['AB1'], id:1};
  const task = {owner:'Nick & Liz',kind:'draft',code:'numbers'};
  ok(model.genVegAction(h, task).action==='Add numbers' && model.genVegAction({...h,notes:'Rerun.'}, task).rerun &&
    model.genVegAction(h,{...task,code:'mothers'}).action==='Add mom tags' && !model.genVegAction(h,{...task,kind:'hold'})
    && !model.genVegAction(h,{...task,owner:'Another team'}), 'Nick and Liz can go directly to current work and check reruns before adding labels');
  const matches = d => model.genHuntMatches([h], {site:'F',metrc:[],...d}).length;
  ok(matches({name:'a × b'}) && matches({name:'Other',metrc:['AB-1']}) && !matches({name:'B x A'}) &&
    !matches({name:'A x B',site:'I'}) && !matches(h),'same-site cross or alias warns before a duplicate without conflating reversed crosses and self edits');
  const field = {value:'321',dataset:{ok:'original'},setAttribute(){},removeAttribute(){}}, message={};
  const tags = [{tag:'1A4000000000000000000321'},{tag:'1A4000000000000000001321'}];
  ok(model.genTagIn(field,tags,message,'mom')===null && field.value==='321' && field.dataset.ok==='original' &&
     model.genTagIn(field,tags,message,'mom')===null,'ambiguous tag remains unresolved through blur and save');
  field.value='1321';
  ok(model.genTagIn(field,tags,message,'mom')===tags[1].tag && field.value===tags[1].tag,'more characters resolve the correct full tag');
  ok(html.includes('n.sampleIds.includes(p.id)') && html.includes("genRpc('cult_pheno_missing_tags',{p:update,expected},msg)") &&
    html.includes('if (!item || n.key !== t.dataset.request)') && html.includes("genFold('vegChecks'"),
    'tag requests are scoped to the missing numbers, rechecked and saved separately from evaluation fields');
}
// Board chronology is independent of both crop timing and the recent calls panel.
{
  const first = '2026-12-11T09:05:00Z', second = '2026-12-14T23:30:00Z', latest = '2026-12-15T07:05:00Z';
  const hunts = [{id:1, site:'F', name:'B', created_at:first, popped:'2026-12-20'},
    {id:2, site:'F', name:'A', created_at:second}, {id:3, site:'I', name:'C', created_at:'bad'},
    {id:4, site:'I', name:'D', created_at:first, updated_at:second}];
  const p = {id:5, hunt_id:1, site:'F', stage:'rerun', created_at:first, called:'2026-12-20'};
  const r = {pheno_id:5, hunt_id:1, site:'F', created_at:first};
  const dates = CM.huntActivity(hunts, [p,{...p,id:6,deleted_at:latest,updated_at:latest},{...p,id:7,site:'I',updated_at:latest}],
    [r,{...r,deleted_at:latest,scored_at:latest},{...r,pheno_id:6,updated_at:latest},
      {...r,site:'I',updated_at:latest},{...r,hunt_id:2,updated_at:latest}],
    [{id:5,stage:'keeper',at:latest}]);
  ok(dates.get(1).updated === Date.parse(first) && dates.get(2).updated === Date.parse(second) &&
    dates.get(4).updated === Date.parse(second) && !dates.get(3).updated,
    'fall back to creation, ignore invalid dates, deleted or mismatched children, stale calls and crop dates');
  const saved = (samples,runs,stamps) => CM.huntActivity(hunts,samples,runs,stamps).get(1).updated;
  ok([saved([{...p,updated_at:latest}]), saved([p],[{...r,created_at:latest}]),
    saved([p],[{...r,updated_at:latest}]), saved([p],[],[{id:5,stage:'rerun',at:latest}])].every(t=>t===Date.parse(latest)),
    'hunt activity reflects a sample change, new run, edited run or current call save');
  const scored = CM.huntActivity(hunts,[p],[{...r,scored_at:latest}]);
  const ids = (key,asc) => CM.huntDateOrder(hunts,scored,key,asc).map(h=>h.id).join();
  ok(ids('updated')==='1,2,4,3' && ids('added')==='2,1,4,3' && ids('updated',true)==='2,4,1,3' &&
    ids('added',true)==='1,4,2,3' && hunts.map(h=>h.id).join()==='1,2,3,4',
    'sort by exact save time or original addition across stages with stable ties, undated last, source order unchanged');
  ok(html.includes("for (const h of CM.huntDateOrder(L, dates, 'updated', false))") &&
    html.includes("CM.huntDateOrder(done, dates, 'updated', false).map(row)"),
    'stage and recipient groups and completed hunts always place the most recent save first');
  const recent = CM.huntDateInfo(scored.get(1),false,'2026-12-14');
  ok(recent.label==='Today' && recent.clock==='11:05 PM' && !recent.isNew && recent.what==='Updated' &&
    CM.huntDateInfo(scored.get(1),true,'2026-12-14').label==='Dec 11' &&
    CM.huntDateInfo(scored.get(2),false,'2026-12-14').isNew &&
    CM.huntDateInfo(scored.get(2),false,'2026-12-15').label==='Yesterday' &&
    CM.huntDateInfo(scored.get(3),false,'2026-12-15')===null,
    'only hunts created on the current Los Angeles day get a New badge and an edit never changes Date added');
  ok(html.includes('data-gact="huntOrder"') &&
    html.includes('aria-sort=') && html.includes('class="gn-recent"') && html.includes('CM.huntDateOrder(L, dates, order, asc)'),
    'visible hunt rows use the Pacific day with a new badge and accessible date sorting');
}
// Evaluation is the crew-facing name for step 10. Persisted stage keys stay compatible.
{
  assert.deepEqual(CM.HUNT_STEPS[9], ['call','Evaluation']); n++;
  ok(html.includes('Evaluations &amp; scores') && html.includes('>Pheno evaluations</button>') &&
    html.includes('>Confirm evaluation</button>') && html.includes('>Current evaluation</span>') &&
    html.includes("th(10, 'Evaluation')") && html.includes('Evaluated on<input') &&
    !/Calls &amp; scores|Pheno calls|Current call|Make call|Est\. call |No call date|Review calls|Smoke test and call/.test(html),
    'the calendar, scorecard, reviewer controls, pheno form and draft actions use evaluation terminology');
  const message = new Function(html.slice(html.indexOf('function genEvalError('), html.indexOf('async function genRpc('))+';return genEvalError;')();
  assert.equal(message('#7 has a newer call. Leave it unchanged.'),'#7 has a newer evaluation. Leave it unchanged.'); n++;
}
// Pheno hunts list: the latest saved decision or complete score per visible sample.
{
  const today = '2026-12-14', late = '2026-12-15T06:20:00Z', am = '2026-12-14T18:15:00Z';
  const h = { id:1, name:'A x B', site:'F', status:'active' };
  const hunts = [h, { ...h, id:2, name:'C x D' }, { ...h, id:3, status:'done' }, { ...h, id:4, deleted_at:am }];
  const p = (id, stage, x = {}) => ({id, num:id, hunt_id:1, site:'F', stage, ...x});
  const phenos = [p(1,'rerun',{ called:'2026-11-30' }), p(2,'keeper',{ called:'2026-12-01' }), p(3,'growing'),
    p(4,'growing'), p(5,'fast',{ updated_at:late }), p(6,'kill',{ hunt_id:2, called:'2026-11-29' }),
    p(7,'kill',{deleted_at:am}), p(8,'keeper',{hunt_id:3}), p(9,'rerun',{hunt_id:4}), p(10,'rerun',{site:'O'})];
  const score = (pheno_id, scored_at, x = {}) => ({pheno_id, hunt_id:1, run:1, nose:4, grind:3, taste:4, smooth:4, uniq:3.5,
    scored_at, scored_by:'alex', ...x});
  const runs = [score(1,am), score(1,late,{run:2, starred:true}), score(2,late),
    score(3,'2026-12-14T07:59:00Z',{updated_at:late}), score(4,late,{uniq:null}), score(4,late,{deleted_at:late})];
  const stamps = [{id:6, stage:'kill', author:'sam', at:am}, {id:5,stage:'rerun',author:'sam',at:late}];
  const calls = CM.huntCalls(hunts, phenos, runs, stamps, today);
  assert.deepEqual([calls.total, calls.today, calls.groups.map(g=>[g.day,g.author,g.samples.map(x=>x.p.num)])],
    [5,3,[[today,'alex',[1,2]],[today,'sam',[6]],['2026-12-13','alex',[3]],['','',[5]]]],
    'backdated saved calls and scores sort by LA save time, grouped by hunt and author, excluding unrelated edits, removed or incomplete results'); n++;
  ok(calls.groups[0].samples[0].r.run === 2 && CM.huntCalls([h],phenos,runs,stamps,today).total === 4,
    'one result per sample, opening its newest scored run and respecting filtered hunts');
  const calTraces = new Map([[1,{rows:[{n:1,calls:[phenos[0],phenos[1]]}]}],[2,{rows:[{n:3,calls:[phenos[5]]}]}]]);
  const days = CM.huntCalendarCalls(calls, calTraces, today);
  assert.deepEqual(days.map(d => [d.day,d.samples,d.hunts.size,[...d.authors],d.counts]),
    [[today,3,2,['alex','sam'],{rerun:1,keeper:1,kill:1}],['2026-12-13',1,1,['alex'],{growing:1}]],
    'calendar groups results by LA save day and counts a hunt once across runs, leaving undated calls off the axis'); n++;
  assert.deepEqual(days[0].rows.map(x => [x.h.id,x.run,x.samples[0].r?.run]),
    [[1,2,2],[1,1,1],[2,3,undefined]], 'scores belong to the scored run, unscored calls use the traced run'); n++;
  const older = CM.huntCalendarCalls(calls, calTraces, '2026-12-13');
  ok(older.length===1 && older[0].counts.growing===1, 'a future save cannot appear on the calendar early');
  const changed = CM.huntCalls([h],phenos,runs,[{id:1,stage:'rerun',at:'2026-12-15T06:50:00Z',author:'sam'}],today);
  const current = CM.huntCalendarCalls(changed,calTraces,today)[0];
  ok(current.rows.length===1 && current.rows[0].samples.length===2 && current.rows[0].samples[0].r===null,
    'same run groups across authors and a later decision never borrows a score from another run');
  const allScores = CM.huntCalendarCalls(calls,calTraces,today,[...runs,...runs,
    score(1,late,{site:'S',run:3}),score(7,late),score(8,late),score(11,late)])[0];
  ok(allScores.samples===4 && allScores.hunts.size===2 && allScores.counts.growing===1 &&
    allScores.rows.filter(x=>x.samples.some(s=>s.p.id===1 && s.r?.run===x.run)).length===2,
    'two runs scored today for one number get separate cards without duplicating the decision or showing hidden scores');
  const panel = new Function('CM','HC','esc','facShort','mon','whoName','GEN_SG',
    html.slice(html.indexOf('const hcByline = '),html.indexOf('function hcShowResults('))+';return hcResults;')
    (CM,{days:[allScores]},String,String,String,String,new Map(CM.GEN_STAGE))(today);
  ok((panel.match(/class="hc-sample"/g)||[]).length===4 && panel.includes('data-id="1" data-run="2"') &&
    panel.includes('data-id="1" data-run="1"') && panel.includes('aria-expanded="true"') &&
    panel.includes('Today’s evaluations') && panel.includes('Score only') && panel.includes('data-gh="2"') &&
    html.includes('hcShowResults(') && html.includes('data-hc="group-results"'),
    'today opens with every filtered pheno and exact scorecard visible, including separate links for unscored decisions');
  const dated = CM.huntCalls(hunts, phenos, [], null, today);
  ok(!dated.today && dated.groups[0].day === '2026-12-01' && !dated.groups[0].author,
    'without stamps, keep actual call dates and do not attribute them to later editors');
  const G = {phenos, runs, callStamps:stamps, show:{}};
  const draw = new Function('CM','S','genWork',`
    const esc=String, whoName=String, facShort=String;
    ${html.slice(html.indexOf('function genCallList('),html.indexOf('function huntsParts('))}
    return genCallList;`);
  const edit = draw(CM, {gen:G}, () => true), read = draw(CM, {gen:G}, () => false);
  const top = edit(hunts, today);
  ok(top.includes('3 today') && top.includes('18.5<small>/25') && top.includes('data-id="1" data-run="2"') &&
    top.includes('Show all 5') && !top.includes('Undated') && !top.includes('#3</b>') && !read(hunts,today).includes('data-gact="pscore"'),
    'every result from today leads, with edit actions hidden for viewers');
  ok(top.includes('gn-outcome keeper') && top.includes('gn-outcome kill') && top.includes('gn-outcome rerun') &&
    top.includes('Keepers<b>1</b>') && read(hunts,today).includes('data-gh="2"') && top.includes('alex') && top.includes('sam'),
    'outcomes separate the keepers, reruns and kills, preserving unscored hunt links and individual authors');
  runs[1].id=201; runs[2].id=202;
  G.sources=[{sheet_id:1,run_id:201},{sheet_id:1,run_id:202},{sheet_id:2,run_id:303}];
  ok(read(hunts,today).includes('Original sheets · 1') && !read([hunts[1]],today).includes('Original sheets') &&
    read(hunts,today).includes('data-gact="scorecard" data-id="1" data-run="2"') && top.includes('View scorecard'),
    'one link per visible sheet and the correct scorecard for workers and viewers');
  const sameBatch = edit([h], today);
  ok(sameBatch.includes('gn-savedby') && sameBatch.match(/alex/g).length === 1 &&
    html.includes('data-gact="stageToggle"') && html.includes('aria-controls="gn-stage-') && html.includes('G.closedStages?.clear()'),
    'a simultaneous upload has a single byline and each stage folds separately without hiding Open every run');
  G.show.calls = true;
  const expanded = edit(hunts,today);
  ok(expanded.includes('Undated') && expanded.includes('#3</b>Scored') && expanded.includes('Yesterday') &&
    !edit([],today) && html.includes('if (G.hunts && !filtered) list += genCallList(act, today, TR);'),
    'older decisions and score-only entries are easy to open without changing the stage groups or Drafts');
  const old = calls.groups.at(-1), first = {n:1, site:h.site, calls:[phenos[4]], rooms:['F1'], now:0,
    harvested:'2026-11-17', harvestDays:['2026-11-17'], trim:{kind:'share',days:['2026-11-28','2026-11-27']}};
  const later = {...first,n:2,calls:[],trim:{kind:'own',days:['2026-12-07']}};
  const trace = {rows:[first,later]}, traces = new Map([[h.id,trace]]);
  const estimate = opts => CM.huntCallEstimate(old,{rows:[{...first,...opts},later]},today);
  assert.deepEqual(estimate({}),{day:'2026-12-01',base:'2026-11-28',offset:3,source:'Trim'},
    'use the last trim day of the run carrying the call, even on a shared Phenos sheet'); n++;
  const withDates = read(hunts,today,traces);
  ok(withDates.includes('datetime="2026-12-01">Est. evaluation 12/1') && withDates.includes('Trim 11/28 + 3 days') &&
    withDates.includes('3 today') && !withDates.includes('Est. evaluation 12/10') && (withDates.match(/gn-callest/g)||[]).length===1 &&
    !phenos[4].called && !old.day && !withDates.includes('data-gact="pscore"'),
    'estimates replace only Undated, preserving activity, permissions and original records');
  ok(estimate({harvested:null, harvestDays:[], rooms:[], trim:null, trimIssue:'No linked harvest',
    source:{day:'2026-11-15',a:'2026-11-27',z:'2026-11-29'}})?.day==='2026-12-02',
    'a confirmed source link dates the estimate even without a Metrc match');
  const fallback = estimate({trim:null,trimIssue:'No matching trim line',harvested:'2026-11-16',harvestDays:['2026-11-16']});
  ok(fallback?.day==='2026-11-30' && fallback.source==='Harvest' && fallback.offset===14,
    'a single completed harvest without a matching trim uses the two-week fallback');
  ok([{site:'I'}, {now:1}, {calls:[]}, {rooms:['F1','F2']}, {harvestDays:['2026-11-17','2026-11-19']},
    {trimWarning:'Refresh failed'}, {trimIssue:'Check trim sheets'}, {trimIssue:'Reading trim sheets…'},
    {trim:{days:['2026-12-13']}}, {trim:{days:['2026-11-16']}}, {trim:null,harvested:null}].every(x=>!estimate(x)) &&
    !CM.huntCallEstimate({...old,day:today},trace,today) &&
    !CM.huntCallEstimate({...old,samples:[{p:p(5,'growing')}]},trace,today) &&
    !CM.huntCallEstimate({...old,samples:[{p:p(5,'fast',{called:'2026-11-30'})}]},trace,today),
    'never infer from a different facility, active or uncertain run, unread trim, invalid timeline, score only or dated decision');
  const sql = readFileSync(new URL('../supabase/cult-call-stamps.sql', import.meta.url),'utf8');
  ok(sql.includes('public.cult_can_view()') && sql.includes('public.cult_my_sites()') && sql.includes('h.site = p.site') &&
    sql.includes("split_part(stamp.edited_by, '@', 1)") && sql.includes("e.before->>'stage' is distinct from p.stage") &&
    sql.includes('revoke all on function public.cult_call_stamps() from public, anon;') && html.includes("sb.rpc('cult_call_stamps')"),
    'the decision timestamp read is scoped to the viewer and returns no email address or prior versions');
}

// The hunt calendar takes room dates from the same room cycle, plans and tasks as Overview.
{
  const room = { id: 'X1', site: 'X', name: 'Example room', harvest_day: 56, turnover_days: 2,
    tasks: [{ day: 63, text: 'HARVEST' }, { day: 73, text: 'TRIM' }] };
  const today = '2026-11-10', C = { flip: '2026-10-01', source: 'typed', H: 56, state: 'flower', harvestDate: '2026-11-25' };
  const crops = [{ first: '2026-09-01', last: '2026-09-01', state: 'trimmed', mainTab: { start: '2026-09-09', end: '2026-09-11' } }];
  const plans = [{ run_key: 'f20261127', flip_on: '2026-12-02', zones: [{ strain: 'A x B' }, { strain: 'A x B' }, { strain: '' }] }];
  const RN = CM.runs({ room, C, today, crops, plans });
  const T = CM.tasks(room, C, [], today);
  const dates = o => CM.huntRoomDates({ room, C, today, RN, T, ...o });
  const { current, upcoming } = dates();
  ok(current.flipSrc === 'typed' && current.harvest === '2026-11-25' && current.harvestSrc === 'plan' && !current.late &&
    current.trimSrc === 'cal' && current.a === '2026-12-05' && current.z === current.a, 'harvest week shift also moves the current trim');
  assert.deepEqual(upcoming, [{ room: 'X1', site: 'X', name: 'Example room', flip: '2026-12-02', harvest: '2027-01-26',
    a: '2027-02-05', z: '2027-02-07', flipSrc: 'plan', harvestSrc: 'plan', trimSrc: 'est', names: ['A x B'], late: false }],
    'the next flip uses its plan, 10 days of drying (not the room’s past 8) and its prior trim length, never this cycle’s calendar'); n++;
  const withCut = (cut, T = []) => dates({ RN:{...RN,next:[{...RN.next[0],cut}]}, T }).upcoming[0];
  const cut = {d:'2026-11-21',src:'plan',task:'cut-1'};
  ok(withCut(cut).cut===cut.d && withCut(cut).cutSrc==='plan' && !withCut({...cut,done:true}).cut &&
    !withCut(cut,[{key:cut.task,status:'skipped'}]).cut && !withCut({...cut,d:'2026-11-09'}).cut &&
    !withCut({...cut,d:upcoming[0].flip}).cut, 'only pending clone dates before the same room cycle starts are options');
  const moves = T.map((t, i) => ({ room_id: room.id, cycle: C.flip, task_key: t.key, moved_to: i ? '2026-12-16' : '2026-12-02', status: 'open' }));
  const moved = dates({ T: CM.tasks(room, C, moves, today) });
  ok(moved.current.harvestSrc === 'cal' && moved.current.harvest === '2026-12-02' && moved.current.a === '2026-12-16' &&
    !moved.upcoming.length, 'current moves win and an overlapping planned flip is unavailable');
  const skipped = dates({ T: CM.tasks(room, C, moves.map(x => ({ ...x, status: 'skipped' })), today) }).current;
  ok(skipped.harvest === C.harvestDate && skipped.trimSrc === 'est' && skipped.a === '2026-12-05', 'skipped tasks do not set the harvest or trim (10 days of drying)');
  const late = dates({ today: '2026-12-09' });
  ok(late.current.late && late.current.harvest === C.harvestDate && late.current.a === '2026-12-19' &&
    !late.upcoming.length, 'overdue preserves the target without a stale trim or past flip');
  const future = dates({ today: '2026-09-25', C: { ...C, state: 'upcoming' }, RN: { ...RN, cur: { ...RN.cur, state: 'veg' } } });
  ok(!future.current && future.upcoming[0].flip === C.flip && future.upcoming[0].trimSrc === 'est', 'a dated upcoming cycle is still a projection');
  ok(!dates({ C: { ...C, state: 'harvested' } }).current && !dates({ RN: { ...RN, cur: { ...RN.cur, harvest: { src: 'metrc' } } } }).current,
    'an actual harvest is never projected as in flower');
}
// The calendar shows the hunt's first five steps and the selected run's own evidence.
{
  const steps = CM.HUNT_STEPS.map(([k,title],i) => ({ k,title,step:i+1,status:i<5?'done':'todo' }));
  const first = { n:1, calls:[{stage:'keeper'}], steps:steps.slice(5,10).map(s=>({...s,status:'done'})),
    keeper:{...steps[10],status:'done'} };
  const second = { n:2, calls:[], steps:steps.slice(5,10).map(s=>s.step===6?{...s,status:'now'}:s), keeper:steps[10] };
  const T = { group:'wait', run:2, now:6, steps };
  const today = '2026-12-14';
  const waiting = CM.huntCalendarSteps(T,second,today), earlier = CM.huntCalendarSteps(T,first,today);
  assert.deepEqual(waiting.steps.map(s=>s.step),[1,2,3,4,5,6,7,8,9,10,11],'all steps are visible and ordered on a rerun'); n++;
  ok(waiting.waiting && waiting.current.step===6 && waiting.caption==='Awaiting room' &&
    waiting.steps.slice(6).every(s=>s.status==='todo') && earlier.steps.every(s=>s.status==='done') && !earlier.current,
    'the previous trim, test, decision and keeper stay on their own run');
  const flowering = CM.huntCalendarSteps({...T,group:'rerun'},{...second,now:5},today);
  ok(!flowering.waiting && flowering.caption==='In flower' && flowering.current.step===6,
    'an active run and a run waiting for a room look different at the same step');
  const veg = { n:1, now:0, steps:steps.slice(5,10), keeper:steps[10], calls:[] };
  const before = now => CM.huntCalendarSteps({now,run:1,group:'seedlings',
    steps:steps.map(s=>({...s,status:s.step===now?'now':s.step<now?'done':'todo'}))},veg,today);
  ok(before(4).current.title==='Number' && before(5).current.title==='Clone' && before(6).waiting && veg.steps[0].status==='todo',
    'numbering, cutting clones and awaiting first flower follow the hunt without modifying saved run steps');
  const scheduled = CM.huntCalendarSteps(T,{...first,day:'2026-12-15',harvested:'2027-02-15'},today);
  ok(scheduled.steps[5].status==='todo' && scheduled.steps[6].status==='todo' && first.steps[0].status==='done',
    'future dates entered in advance do not count as recorded flower or harvest');
  const room = {site:'X',name:'Example room',flip:'2027-01-23',cut:'2026-12-19',cutSrc:'plan'};
  const options = [{...room,site:'Y',flip:'2026-12-28'},room];
  const forecast = (r,f=flowering,slots=options)=>CM.huntCalendarForecast({site:'X',run:1,...r},f,slots,today);
  const vegNext = forecast({stage:'veg'},before(4));
  ok(vegNext.title==='Clone' && vegNext.dates[5].day===room.cut && vegNext.dates[5].kind==='Option' &&
    vegNext.dates[6].day===room.flip && !vegNext.dates[7], 'a same-site room option supplies no assigned crop dates');
  const unplanned = forecast({stage:'wait',run:2},waiting);
  ok(unplanned.title==='Flower' && unplanned.dates[6].kind==='Option' && !unplanned.dates[5] &&
    !forecast({stage:'veg'},before(4),[]).dates[5] && !forecast({stage:'veg',issue:'Multiple plans'},before(4)).dates[6],
    'reruns do not repeat clone steps, unresolved or conflicting room plans cannot supply targets');
  const crop = {stage:'flower',flip:'2026-10-31',harvest:'2026-12-30',a:'2027-01-09',z:'2027-01-09',trimSrc:'est'};
  const due = forecast(crop);
  ok(due.title==='Harvest' && due.dates[7].kind==='Target' && due.dates[7].day===crop.harvest &&
    due.dates[8].day===crop.a && due.dates[10].day==='2027-01-12' && due.dates[10].kind==='Estimate' &&
    due.dates[10].basis==='3 days after trim',
    'the next stage stays visible across the year boundary and the evaluation estimate follows the last trim day');
  ok(!forecast({...crop,late:true}).dates[10] && !forecast(crop,{...flowering,timingConflict:true}).dates[10] &&
    !forecast(crop,earlier).dates[10] && forecast({...crop,a:null,z:null}).dates[10].day==='2027-01-13',
    'no estimate replaces a real result or uses an overdue or conflicting cycle, with a 14-day fallback from harvest');
  const plan = forecast({...crop,stage:'plan',flip:room.flip,room:room.name,plan:'Preview',
    harvest:'2027-03-20',a:'2027-03-30',z:'2027-03-31'},before(4));
  ok(plan.dates[10].day==='2027-04-03' && Object.values(plan.dates).every(x=>x.kind==='Preview'),
    'the preview label carries through every projected stage');
  const items=[{x:160,width:70},{x:40,width:110},{x:40,width:110},{x:61,width:125}];
  assert.deepEqual(CM.huntBubbleLayout(items).map(b=>[b.x,b.lane]),[[40,0],[40,1],[61,2],[160,0]],
    'same-day and nearby steps stack without shifting the date, then reuse the first available row'); n++;
  const timeline=new Function('CM','HC','esc','otTw','mon','genTrimDate',
    html.slice(html.indexOf('const hcKind ='),html.indexOf('function hcNext('))+
    html.slice(html.indexOf('function hcOrigin('),html.indexOf('const hcByline ='))+
    html.slice(html.indexOf('function hcTimeline('),html.indexOf('function hcLane('))+
    html.slice(html.indexOf('function hcDates('),html.indexOf('function hcPanel('))+
    ';return hcTimeline;')(CM,{slots:[]}, String, t=>t.length*6, String, String);
  const dots=timeline({...crop,id:21,run:2,name:'Example',flow:{...flowering,recorded:{3:['2026-08-05'],5:['2026-09-28']}},
    forecast:due},0,'2026-08-01',20,today);
  ok(dots.includes('data-step="3" data-day="2026-08-05"') && dots.includes('data-step="5" data-day="2026-09-28"') &&
    dots.includes('data-step="6" data-day="2026-10-31"') && dots.includes('aria-current="step"') &&
    dots.includes('data-step="7" data-day="2026-12-30"') && dots.includes('data-step="8" data-day="2027-01-09"') &&
    dots.includes('data-step="10" data-day="2027-01-12"') && !dots.includes('data-step="9"') &&
    !dots.includes('data-step="4"'), 'only date-backed hunt steps become clickable timeline bubbles, including next year');
  ok(!html.includes('class="hc-steps"') && html.includes('data-hc="steps"') && html.includes('hcStepDetails(b,anchor)') &&
    html.includes('hcSteps(h.id,run)') && html.includes('hcSteps(r.id,r.run)'),
    'the pinned stage opens every step and its editor without a repeated strip');
  const example={...crop,run:2,id:21,name:'Example',site:'X',flipSrc:'metrc',flow:flowering,forecast:due};
  const unplaced={id:22,name:'Other',site:'X',stage:'veg',run:1,flow:before(4)};
  const slots=[{...room,name:'Another room',flip:'2026-12-16',cut:null},room];
  unplaced.forecast=forecast(unplaced,unplaced.flow,slots);
  const hc={slots,tab:'now',zoom:'day',days:[],rows:[example]};
  const {events,dayCard,table,next,banner,section}=new Function('CM','HC','esc','genRoomName','mon','genTrimDate','genShow','hcSteps','facShort',
    html.slice(html.indexOf('function hcSection('),html.indexOf('function hcData('))+
    html.slice(html.indexOf('const hcKind ='),html.indexOf('function hcTimeline('))+
    html.slice(html.indexOf('function hcOrigin('),html.indexOf('const hcByline ='))+
    html.slice(html.indexOf('function hcDates('),html.indexOf('function hcPanel('))+
    html.slice(html.indexOf('function hcDateTable('),html.indexOf('function hcChart('))+
    html.slice(html.indexOf('function hcDay('),html.indexOf('function hcAction('))+
    ';return {events:hcEvents,dayCard:hcDay,table:hcDateTable,next:hcNext,banner:hcPreviewBanner,section:hcSection};')(
      CM,hc,String,(_,room)=>room,String,(a,b)=>[a,b].join(' to '),h=>{hc.dialog=h;},()=>'',String);
  const marks=events(example,0,today);
  const dates=k=>marks.filter(e=>e.k===k).map(e=>[e.day,e.end]);
  assert.deepEqual(dates('flower'),[['2026-10-31','2026-12-29']]);n++;
  assert.deepEqual(dates('dry'),[['2026-12-31','2027-01-08']]);n++;
  ok(dots.includes('data-end="2027-01-08"') && dots.includes('data-kind="Target"') && dots.includes('data-kind="Estimate"'),
    'date guides use the actual interval and distinguish the harvest target from estimates');
  const choices=events(unplaced,1,today).filter(e=>e.option);
  ok(choices.length===2 && choices.every(e=>e.action.includes('data-projection="1"')) &&
    choices.map(e=>e.day).join(',')==='2026-12-19,2027-01-23',
    'one possible room for clone and flower, even when an earlier room lacks a clone date');
  const delayed={...example,late:true,forecast:forecast({...crop,late:true})};
  ok(!events(delayed,0,today).some(e=>['dry','trim','call'].includes(e.k)),
    'an overdue harvest keeps its target but cannot place a provisional trim on the calendar');
  const two={...example,a:'2027-01-10',z:'2027-01-11',flow:{...flowering,recorded:{5:['2026-09-23','2026-09-28','2026-09-23']}}};
  two.forecast=forecast(two);
  const singles=events(two,0,today).filter(e=>e.k==='clone');
  ok(singles.length===2 && singles.every(e=>e.day===e.end),'separate clone records do not create a continuous date assignment');
  hc.rows=[two];
  for(const [zoom,d,k] of [['day','2027-01-11','trim'],['week','2027-01-11','trim'],['day','2027-01-09','dry']]){
    hc.zoom=zoom;dayCard(d);
    ok(hc.dialog.includes('data-phase="'+k+'"'),'the day and week lists include work continuing into '+d+' in '+zoom+' mode');
  }
  dayCard('2027-01-18');
  ok(!hc.dialog.includes('data-phase="trim"'),'the next week excludes completed trims');
  const grid=table([example,unplaced],today);
  ok(grid.includes('Wed 12/30') && grid.includes('Target') && grid.includes('Preview Example room') &&
    grid.includes('data-stage="Harvest"') && grid.includes('data-step="10"'), 'the date table shares event actions and labels room options');
  const trial={...unplaced,stage:'plan',plan:'Preview',forecast:plan,room:room.name,flip:room.flip,veg:{n:3}};
  const undo='data-hc="undo-preview" data-id="22" data-run="1"';
  ok(section(trial)==='veg' && section({...trial,plan:'Room plan'})==='plan' &&
    next(trial,0,today).includes(undo) && next(trial,0,today).includes('Change room') &&
    table([trial],today).includes(undo) && !grid.includes(undo), 'a comparison stays in veg and offers undo beside the right run in both views');
  ok(!banner([]) && banner([trial]).includes(undo) && banner([trial,{...trial,id:23}]).includes('data-hc="clear-previews"'),
    'a single comparison offers undo, multiple comparisons offer clear all');
  ok(!/\.hc-bubble\.interval \.hc-caption\s*\{[^}]*sticky/.test(html) && html.includes('.hc-scroll .ot-band span{position:static}'),
    'interval and month labels move horizontally with the dates');
  const state={tab:'now',zoom:'day',rows:[trial],previews:{}};
  const apply=new Function('HC','$','document','closePop','genPatch',
    html.slice(html.indexOf('function hcPreview('),html.indexOf('function hcDay('))+';return hcPreview;')
    (state,()=>null,{querySelector:()=>null},()=>{},()=>{});
  apply(unplaced,room);
  apply(trial,slots[0]);
  ok(state.zoom==='day' && state.previews['22:1'].flip===slots[0].flip && state.tab==='now',
    'choosing and changing a preview preserves the date scale');
  state.previews['22:2']={room:'Hidden'};
  apply(trial);
  assert.deepEqual(Object.keys(state.previews),['22:2'],'undo clears just this run');n++;
  state.rows=[trial,{...trial,id:23}];
  for (const r of state.rows) apply(r,room);
  apply();
  assert.deepEqual(Object.keys(state.previews),['22:2'],'bulk undo leaves filtered-out runs alone');n++;
  apply({...trial,veg:{n:0}});
  ok(state.tab==='later','clearing an undated hunt returns to No dates');
}
// A run needs its own room evidence. Projections never insert assignments into hunt or room records.
{
  const h = { id: 71, site: 'X', status: 'active', name: 'A x B', metrc: ['A x B', 'Alpha x B'] };
  const today = '2026-12-01', veg = { first: '2026-10-20', n: 23 };
  const w = { n: 2, rooms: [], now: 0, mt: [], pm: [], typed: [] };
  const p = { num: 7, stage: 'rerun' }, k = { num: 11, stage: 'keeper' };
  const T = { run: 2, group: 'wait', phenos: [p,k], rows: [{ n: 1, calls: [p,k] }, w] };
  const slot = { room: 'X1', site: 'X', name: 'Test room', flip: '2027-01-01', flipSrc: 'plan', harvest: '2027-02-25',
    harvestSrc: 'plan', a: '2027-03-07', z: '2027-03-08', trimSrc: 'est', names: [] };
  const row = (o, upcoming = [slot]) => CM.huntCalendarRow({ h, T, w, today, hunts:[h], veg, roomDates:{ X1:{ upcoming } }, ...o });
  const planned = { ...slot, names: ['Alpha × B #7'] };
  ok(row().stage === 'veg' && !row().flip && row().veg === veg && row({ veg: { n: 0 } }).stage === 'wait', 'a possible room never places a hunt or turns a mother into veg');
  const preview = row({ target: slot });
  ok(preview.plan === 'Preview' && preview.flipSrc === 'preview' && preview.z === slot.z && !w.day && !slot.names.length && !row().flip,
    'a temporary comparison shows the full window and changes no records');
  ok(row({}, [planned]).plan === 'Room plan' && row({}, [planned]).flip === planned.flip, 'the same-site exact alias with the called number can use a saved move');
  for (const s of [{ ...planned, site:'Y' }, { ...slot, names:['B x A'] }, { ...slot, names:['A x B#11'] }, { ...slot, names:['A x B #7, #6'] }])
    ok(!row({}, [s]).flip, 'another facility, reversed parents, a keeper or an unknown pheno cannot plan this rerun');
  ok(!row({ hunts: [h, { ...h, id: 72 }] }, [planned]).flip && row({}, [planned, { ...planned, room:'X2' }]).issue,
    'duplicate name claims and conflicting room plans stay unassigned');
  const future = { ...w, rooms:['X1'], day:slot.flip, typed:[{ flowered:slot.flip }] };
  const recorded = { ...T, run:3, rows:[future, { n:3 }] };
  ok(row({ T: recorded, w: future }).plan === 'Hunt plan' && row({ T: recorded, w: future }).harvest === slot.harvest &&
    row({ T: recorded, w: { ...w, n:3 } }, [planned]).stage === 'skip', 'a recorded future move prevents a spurious additional run');
  ok(!row({ w: future }, [{ ...slot, flip:'2027-01-03' }]).harvest, 'a different cycle cannot supply the harvest of a typed move');
  const current = { ...slot, flip:'2026-11-15', harvest:'2027-01-09' }, roomDates = { X1:{ current, upcoming:[] } };
  const inRoom = { ...w, day:current.flip, rooms:['X1'], mt:[{ now:3 }], pm:[{ now:1 }], now:4 };
  const flower = row({ w:inRoom,roomDates });
  ok(flower.count === 3 && flower.stage === 'flower' && flower.harvest === current.harvest && flower.flipSrc === 'metrc',
    'the actual room provides the harvest and an individual traced tag is not double counted');
  for (const change of [{ rooms:['X1','X2'] },{ day:'2026-09-01' },{ harvested:'2026-11-23' }])
    ok(!row({ w:{ ...inRoom, ...change }, roomDates }).harvest, 'split rooms, older cycles and partial harvests need review');
  const cut = { ...w, n:1, day:'2026-09-09', harvested:'2026-11-03', trim:{days:['2026-11-14','2026-11-15']} };
  const prior = row({ w:cut });
  ok(prior.stage === 'past' && prior.trimSrc === 'sheet' && prior.z === '2026-11-15' && !row({ w:{...cut,trimWarning:'stale'} }).a,
    'the prior run keeps its own verified sheet range while a failed read cannot confirm a trim');
  const timing = { a:'2026-12-01', z:'2026-12-02', src:'est', checkOn:'2026-12-05', elapsed:false };
  const drying = row({ w:{ ...cut, n:2, trim:{kind:'waiting'} }, T:{ ...T, group:'call' }, timing });
  ok(drying.stage === 'dry' && drying.checkOn === timing.checkOn, 'the calendar uses the same sheet-posting grace period as the draft');
  const linked = row({ w:{...w, n:1, source:{ room:'Earlier room', day:'2026-10-20', a:'2026-11-01', z:'2026-11-02' }} });
  ok(linked.stage === 'past' && linked.trimSrc === 'linked' && linked.room === 'Earlier room' && !linked.flip,
    'a staff-linked trim source never creates flower evidence');
}
// Photo review uses invented sheets. Reading one must never approve a new number, an overwrite or a call change.
{
  const h = { id: 84, name: 'Amber Lake x Clover', metrc: ['AL x CV'], site: 'X', popped: '2026-01-10', version: 'hunt-a' };
  const reverse = { id: 85, name: 'Clover x Amber Lake', metrc: ['CV x AL'], site: 'X' };
  const hunts = [h, reverse];
  ok(CM.evalMatch('A-L × CV', hunts) === h && CM.evalMatch('cv X al', hunts) === reverse &&
    !CM.evalMatch('Clover x Amber Lake', [h]), 'paper aliases preserve which parent comes first');
  ok(CM.evalMatch('Amber L × Clover', hunts) === h && !CM.evalMatch('Amber L × Clov', hunts) &&
    !CM.evalMatch('Amber × Clover', [...hunts, { name: 'Amber Peak x Clover' }]), 'a unique first-parent abbreviation needs the full second parent');
  ok(!CM.evalMatch('AL x CV', [...hunts, { ...h, site: 'Y', id: 86 }]) && !CM.evalMatch('', hunts),
    'ambiguous facilities and blank names require a manual hunt choice');

  const today = '2026-06-15', day = '2026-06-01';
  const ph = { id: 42, hunt_id: h.id, num: 9, stage: 'rerun', version: 'pheno-b' };
  const run = { id: 51, hunt_id: h.id, pheno_id: ph.id, run: 1, harvested: '2026-05-01', dry_g: 215, version: 'run-c' };
  const ctx = { hunts, phenos: [ph], runs: [run] };
  const sheet = { cross: 'AL x CV', num: 9, nose: 3, grind: 3.5, taste: 4, smooth: 2.5, uniq: 5, blic: 'Y-NY',
    calls: ['rerun'], look: ' Round ', aroma: ' Fresh ', flavor: ' Bright ', grams: 52.5, starred: true };
  const row = CM.evalRow(ctx, sheet, day);
  const check = (edits, data = ctx, batch = []) => CM.evalCheck(data, { ...row, ...edits }, today, batch).payload;
  ok(row.status === 'open' && row.hunt_id === h.id && row.run === 1 && row.stage === 'rerun',
    'one prior harvested run can be suggested while the review remains open');
  const unsure = CM.evalRow({ ...ctx, hunts: [...hunts, { ...h, site: 'Y', id: 86 }] }, sheet, day);
  ok(!unsure.hunt_id && !unsure.run && !check({ ...unsure, run: 1 }), 'a matching sample number alone cannot resolve the facility');
  const next = { ...run, id: 52, run: 2, harvested: '2026-06-12' };
  ok(!CM.evalRow({ ...ctx, runs: [next] }, sheet, day).run && !CM.evalRow({ ...ctx, runs: [run, next] }, sheet, today).run,
    'future harvests and multiple eligible runs cannot pick a run automatically');
  const both = CM.evalRow(ctx, { ...sheet, calls: ['keeper', 'rerun'] }, day);
  ok(both.marks.length === 2 && !both.stage && !check(both) && !check(CM.evalRow(ctx, { ...sheet, calls: [] }, day)),
    'a double mark or an empty verdict must be resolved explicitly');
  ok(!check({ stage: 'keeper' }) && check({ stage: 'keeper', change_call: true }).change_call &&
    check({ ...both, stage: 'same' }).stage === null, 'changing a prior call needs consent and Score only keeps the current call');
  const linked = { ...ctx, phenos: [{ ...ph, stage: 'keeper', linked: true }] };
  ok(!check({ stage: 'kill', change_call: true }, linked) && check({ stage: 'same' }, linked).stage === null,
    'even explicit replacement cannot demote a keeper linked to a catalog strain');
  const missing = { num: 13, run: 2 };
  const create = check({ ...missing, create_number: true });
  ok(!check(missing) && create.create_number && create.pheno_version === null && create.run_version === null,
    'only a reviewer can accept a missing number, with absent versions checked on save');
  const scored = { ...ctx, runs: [{ ...run, nose: 4 }] };
  ok(!check({}, scored) && !check({}, { ...ctx, runs: [{ ...run, traits: 'Prior observations' }] }) &&
    check({ replace_score: true }, scored).replace_score, 'existing scores and written notes require explicit replacement');
  const accepted = check({});
  ok(accepted.confirmed && accepted.hunt_version === h.version && accepted.pheno_version === ph.version && accepted.run_version === run.version &&
    accepted.date === day && accepted.blic === sheet.blic && accepted.starred && accepted.look === 'Round' && accepted.aroma === 'Fresh' &&
    accepted.flavor === 'Bright' && CM.evalScores.every(k => accepted[k] === sheet[k]), 'review sends the versions, paper date, five scores and notes as checked');
  ok(accepted.grams === 52.5 && !accepted.apply_weight && run.dry_g === 215 && check({ apply_weight: true }).apply_weight &&
    check({ grams: '' }).grams === null && !check({ grams: '', apply_weight: true }), 'paper grams only change dry flower by explicit choice');
  ok(!check({ date: '2026-05-32' }) && check({ date: run.harvested }) && check({ date: today }),
    'review accepts harvest day and today, and rejects an impossible day within that range');
  for (const edits of [{ hunt_id: 999 }, { num: 0 }, { run: '' }, { run: 51 }, { taste: '' }, { smooth: 2.25 }, { uniq: 5.5 },
    { blic: 'Y?-Y' }, { grams: -1 }, { grams: 3.14 }, { look: 'x'.repeat(501) }, { date: '' }, { date: '2026-06-16' }, { date: '2026-04-30' }])
    ok(!check(edits), 'review blocks an invalid field: ' + Object.keys(edits)[0]);
  ok(!check({}, { ...ctx, hunts: [{ ...h, popped: '2026-06-02' }] }) &&
    !check({ stage: 'kill', change_call: true }, { ...ctx, phenos: [{ ...ph, called: '2026-06-02' }] }),
    'a sheet cannot predate the hunt or replace a newer call');
  const ready = { ...row, status: 'ready' };
  ok(!check({}, ctx, [ready]) && !check({ run: 2 }, ctx, [ready]) && !check({}, ctx, [{ ...row, status: 'saved' }]) &&
    check({}, ctx, [{ ...ready, hunt_id: reverse.id }]) && check({}, ctx, [{ ...row, status: 'held' }]) &&
    CM.evalCheck(ctx, ready, today, [ready]).payload,
    'a batch reviews one number per hunt only once, even across runs, without blocking other crosses or the row itself');
}
// The scorecard is readable without edit access. The paper notes and numeric
// ratings stay distinct, including half marks, crosses and unmarked boxes.
{
  const traits='Sweet on the finish\nSecond line\nSheet 2026-11-30 · BLIC Y-NY · 91.5 g on paper';
  assert.deepEqual(CM.evalPaper({traits}),{date:'2026-11-30',blic:'Y-NY',grams:'91.5',notes:'Sweet on the finish\nSecond line'});n++;
  assert.deepEqual(CM.evalPaper({traits:'Sheet 2026-12-01 · BLIC ----'}),{date:'2026-12-01',blic:'----',grams:'',notes:''});n++;
  ok(CM.evalPaper({traits:'Sheet music\nBLIC'}).notes==='Sheet music\nBLIC' && CM.evalPaper({}).blic==='',
     'keep free-form comments intact and never infer marks from missing data');
  const a={hunt_id:1},b={hunt_id:2},c={hunt_id:1},d={hunt_id:3};
  const pages=[{blob:'one',rows:[a,b]},{blob:'held',rows:[d]},{blob:'two',rows:[c]}];
  const hunts=[{id:1,site:'I'},{id:2,site:'F'},{id:3,site:'S'}];
  assert.deepEqual(CM.evalPages(pages,[c,a],hunts),{sheets:[{blob:'one',sites:['F','I']},{blob:'two',sites:['I']}],numbers:[2,1]},
    'one copy of each confirmed page and stable mapping in review order, with held sites on the same sheet protected');n++;
  assert.deepEqual(CM.evalPages(pages,[a,b],hunts).numbers,[1,1]);n++;
  assert.deepEqual(CM.evalPages([{blob:'one',rows:[a,{}]}],[a],hunts).sheets[0].sites,['F','I','O','S']);n++;
  assert.deepEqual(CM.evalPages([{rows:[c]}],[c],hunts),{sheets:[],numbers:[0]});n++;
  const draftSql=readFileSync(new URL('../supabase/cult-eval-drafts.sql',import.meta.url),'utf8');
  const sql=readFileSync(new URL('../supabase/cult-eval-sheets.sql',import.meta.url),'utf8');
  ok(sql.includes('s.sites <@ allowed_sites') && sql.includes('r.site=any(allowed_sites)') &&
    sql.includes('x.run_id=p_run and x.sheet_id=s.id') && sql.includes('revoke all on public.cult_eval_sheets,public.cult_eval_links from public, anon, authenticated;') &&
    sql.includes('l.score_hash<>public.cult_eval_hash(r)'),'sheet links check every facility, the exact run, and subsequent changes');
  ok(sql.includes('result := public.cult_eval_confirm(p)') && sql.includes('r.run=(j->>') &&
    sql.includes('insert into public.cult_eval_links') && sql.includes('if n=0 or n<>') &&
    html.includes("sb.rpc('cult_eval_finish'") && draftSql.includes('public.cult_eval_confirm_sheets(entries,pages)') && draftSql.includes('public.cult_eval_confirm(entries)'),
    'photo approvals attach the exact run atomically while manual scores still work without a photo');
  for(const sig of ['cult_eval_confirm_sheets(jsonb,jsonb)','cult_eval_photo(bigint,bigint)','cult_eval_sources()']) {
    ok(sql.includes('revoke all on function public.'+sig+' from public, anon;') &&
      sql.includes('grant execute on function public.'+sig+' to authenticated;'),sig+' requires authentication');
  }
  ok(html.includes('data-rvcard=') && html.includes('class="gn-sc" data-gact="scorecard"') &&
    html.includes('View original sheet') && html.includes('b.hasAttribute(\'data-edit\') && genWork()') &&
    html.includes('if (!box.isConnected || S.leaving) return;'), 'reviewers and viewers can see score details, only editors can edit, and late photo replies are discarded');
}
// Full-site read access with sheet uploads is a separate, explicit grant.
{
  const db = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8');
  const access = readFileSync(new URL('../supabase/cult-evaluations.sql', import.meta.url), 'utf8');
  const photos = readFileSync(new URL('../supabase/cult-photos.sql', import.meta.url), 'utf8');
  ok(db.includes('eval_viewer boolean not null default false') && db.includes('check (not eval_viewer or not (can_work or can_setup or can_lists))')
    && db.includes('eval_viewer = ca.eval_viewer and not (excluded.can_work or excluded.can_setup or excluded.can_lists)')
    && db.includes('u.id = auth.uid() and a.eval_viewer and not public.cult_admin_of(u.id)')
    && db.includes("'eval_viewer', public.cult_eval_viewer()") && db.includes("'eval_viewer', a.eval_viewer")
    && db.includes("case when public.cult_eval_viewer() then 'eval_viewer' end"), 'evaluation viewer is opt-in, incompatible with editing and included in access refresh and People');
  ok(/if public.cult_can_view\(\) then\s+if public.cult_eval_viewer\(\) and exists[\s\S]*?then return public.cult_my_sites\(\); end if;\s+return '\{\}';/.test(access)
    && access.includes('and public.cult_can_view() is false and cardinality(public.cult_eval_sites()) > 0'),
    'only assigned sites accept uploads and ordinary viewers do not inherit the limited reviewer role');
  for (const fn of ['add','set','delete','alert']) {
    const body = photos.split('create or replace function public.cult_photo_' + fn + '(')[1].split('end $$;')[0];
    ok(body.includes("or public.cult_eval_viewer() then raise exception 'not allowed'"), 'evaluation viewers cannot call photo ' + fn);
  }
  const gate = html.match(/const canEvaluate = (.*);/)[1];
  const allowed = (me,work=false) => Function('S','genWork','return (' + gate + ')()')({me},()=>work);
  ok(allowed({view:true,eval_viewer:true}) && allowed({evalOnly:true}) && allowed({view:true},true)
    && !allowed({view:true}) && !allowed({eval_viewer:true,view:false}) && !allowed({view:true,eval_viewer:true,preview:'F'}) && !allowed({view:true,eval_viewer:true,guest:true})
    && html.includes('pg.hunts && canEvaluate()') && html.includes("a === 'evopen' && canEvaluate()")
    && html.includes("$('ev-dry').innerHTML=!genWork()") && html.includes('if (S.me?.eval_viewer) return;'),
    'evaluation viewers can submit sheets and resume drafts without general edits or dry weight access');
}
// Outside Wizard Trees, view only (Gianni, 2026-12-29: "can we send a view on access login"): an address marked guest from his Mac
// reads this app and saves nothing; nobody can let another outside address in from the page, and no such address is in the repo.
{
  const db = readFileSync(new URL('../supabase/cultivation.sql', import.meta.url), 'utf8'), ev = readFileSync(new URL('../supabase/cult-evaluations.sql', import.meta.url), 'utf8');
  const fn = readFileSync(new URL('../supabase/functions/cult-account/index.ts', import.meta.url), 'utf8'), docs = readFileSync(new URL('../docs/cultivation.md', import.meta.url), 'utf8');
  const def = (src, f) => (src.match(new RegExp(`create or replace function public\\.${f}\\([\\s\\S]*?\\$\\$;`)) || [''])[0];
  ok(db.includes('add column if not exists guest boolean not null default false check (not guest or eval_viewer);')
    && /add constraint cult_access_email_check\s+check \(email ~ '\^\[a-z0-9\._%\+-\]\+@wizardtrees\\\.com\$' or \(guest and email ~ /.test(db),
    'only a row marked guest may hold an outside address, and a guest is always a strict viewer');
  const g = def(db, 'cult_guest');
  ok(/a\.guest and u\.email_confirmed_at is not null\) and not public\.cult_admin_of\(auth\.uid\(\)\);/.test(g) && db.includes('revoke all on function public.cult_guest() from public, anon;'),
    'a guest is the confirmed address on the list, never an admin');
  for (const [src, f] of [[db, 'cult_scope_guard'], [ev, 'cult_eval_scope_guard']])
    ok(/if auth\.uid\(\) is not null and not public\.cult_admin_of\(auth\.uid\(\)\) then\n\s+if public\.cult_guest\(\) then raise exception 'View only: nothing is saved'; end if;/.test(def(src, f)), `${f}: a guest saves nothing`);
  ok(/language plpgsql/.test(def(ev, 'cult_eval_sites')) && /public\.is_staff\(\) is not true/.test(def(ev, 'cult_eval_sites')), 'evaluations stay closed to anyone outside');
  const pa = def(db, 'cult_people_access');
  ok(/if exists \(select 1 from public\.cult_access a where a\.email = em and a\.guest\) then\n\s+if coalesce\(p_admin, false\) or coalesce\(p_work, true\) or coalesce\(p_setup, false\) or coalesce\(p_lists, false\) then raise exception 'They are view only/.test(pa)
    && /elsif em !~ '\^\[a-z0-9\._%\+-\]\+@wizardtrees\\\.com\$' then raise exception 'Use a Wizard Trees email'; end if;/.test(pa) && !/set[^;]*\bguest\b\s*=/.test(pa) && /where a\.email = em and a\.guest;\n\s+if found then/.test(pa),
    "Change access: a guest's facilities and Trim Yields only; the page never marks or unmarks a guest");
  const inv = (fn.match(/async function invite\(by: By, b: any\) \{[\s\S]*?\n\}/) || [''])[0], rst = (fn.match(/async function reset\(by: By, b: any\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/from\("cult_access"\)\.select\("email"\)\.eq\("email", email\)\.eq\("guest", true\)\.maybeSingle\(\);\n\s+if \(error\) throw new Error/.test(fn)
    && /const guest = await guestEmail\(email\);\n\s+if \(!guest && !WT\.test\(email\)\) return json\(\{ ok: false, error: "bad_input"/.test(inv) && /const acc = guest \? null :/.test(inv) && /active: !guest \}/.test(inv)
    && /const m = guest \? guestMail\(/.test(inv) && /if \(!WT\.test\(email\) && !\(await guestEmail\(email\)\)\) return json/.test(rst), 'cult-account invites and resets an outside address only when it is already marked guest, and changes no access for it');
  ok(!/@(?:gmail|yahoo|outlook|hotmail|icloud|aol)\.com/i.test(html + db + ev + fn + docs), 'no outside address in the repo');
  // the page: no Admin, no saving permission offered on a guest's row; everyone else's form as it was
  const src = html.match(/function ppAccessHTML\(a\) \{[\s\S]*?\n\}/)[0], can = html.match(/const PP_CAN = .*/)[0];
  const form = a => Function('a', `const SITES_=[{id:'F'},{id:'S'}], ppSites=()=>SITES_, esc=x=>x, facShort=x=>x; ${can}; ${src}; return ppAccessHTML(a);`)(a);
  const gf = form({ guest: true, admin: false, sites: ['F'], yields: true }), sf = form({ admin: false, sites: ['F'], work: true });
  ok(gf.includes('data-ppguest') && !gf.includes('data-ppaa') && !/data-ppcan="(?:work|setup|lists)"/.test(gf) && /data-ppcan="yields" checked/.test(gf) && /data-ppsite="F" checked/.test(gf)
    && !sf.includes('data-ppguest') && (sf.match(/data-ppaa=/g) || []).length === 2 && (sf.match(/data-ppcan=/g) || []).length === 4, "People: a guest's Change access offers facilities, Trim Yields and alerts only");
  ok(html.includes("ac.guest ? '<span class=\"pp-tag\">Outside · view only</span>'") && /const out = \(P\.rows \|\| \[\]\)\.some\(r => r\.email === email && r\.access && r\.access\.guest\);/.test(html)
    && /if \(!out && !\/\^\[a-z0-9\._%\+-\]\+@wizardtrees\\\.com\$\/\.test\(email\)\)/.test(html) && html.includes('<p>Sign in with your email and password.</p>'),
    'People tags someone outside, Add a person takes an outside address only when it is already listed, and the sign-in fits them');
}
// Limited reviewers must not inherit the general room, staffing or planning surfaces.
{
  const access=readFileSync(new URL('../supabase/cult-evaluations.sql',import.meta.url),'utf8');
  const schedule=readFileSync(new URL('../supabase/cult-evaluation-schedule.sql',import.meta.url),'utf8');
  const ui=html.slice(html.indexOf('async function rvRoute('),html.indexOf('// Evaluation photos stay'));
  const boot=html.slice(html.indexOf('async function startApp()'),html.indexOf('try { await loadAll(false);',html.indexOf('async function startApp()')));
  ok(/if \(S\.me\?\.evalOnly\)[\s\S]*?rvRoute\(\);\s+return;/.test(boot) && /if \(S\.me\.evalOnly\) \{ rvRoute\(\); return; \}/.test(html)
    && /rvScope\(scope\)!==rvScope\(S\.me\.evalScope\)/.test(html),'reviewer access is checked at sign-in, on navigation and when access changes');
  ok(/scope.schedule === true && location.hash === '#schedule'/.test(ui) && /ovTlHTML\(groups,today,new Map\(\),false,finish\)/.test(ui)
    && !/loadAll\(|scheduleLoad\(|scheduleWire\(|tsLoad\(|topNav\(|cult_schedule_apply|cult_room_set|cult_task_mark|cult_notify/.test(ui),
    'only schedule readers get a timeline, with the full planning and staff paths excluded');
  ok(/can_schedule boolean not null default false/.test(access) && /cult_eval_scope\(\)/.test(schedule) &&
    /scope->'schedule' is distinct from 'true'::jsonb/.test(schedule) && /r.active and \(scope->'sites'\) \? r.site/.test(schedule),
    'schedule reads use an explicit opt-in and server-side site filter');
  const result=schedule.slice(schedule.indexOf("select jsonb_build_object('rooms'"));
  ok(result.includes("'harvested'") && result.includes("'mainTab'") && !/'(?:license|strain|code|note|done_by|zones|wet_g|dry_g|layout|staff|file|email|tab)'/.test(result),
    'reviewer room dates omit notes, identities, yields and sheet references');
  ok(/'dry_g', case when public.cult_can_work\(\) then r.dry_g end/.test(access) &&
    /apply_weight' = 'true'::jsonb and public.cult_can_work\(\) is not true/.test(access),
    'reviewers cannot read or replace dry weights through the RPCs');
  const call=access.slice(access.indexOf('create or replace function public.cult_eval_call('));
  ok(call.includes('public.cult_eval_scope() is null') && call.includes("p->'confirmed' is distinct from 'true'::jsonb")
    && call.includes('x.hunt_id=h.id and x.site=h.site') && call.includes('ph.strain_id is not null') && call.includes("p->>'pheno_version'")
    && call.includes('insert into public.cult_strain_edits') && !/update public\.cult_(?:rooms|hunts|pheno_runs)|insert into public\.cult_phenos/.test(call),
    'confirmed calls guard site, version and linked keepers, preserve scores and have history');
  for (const fn of ['cult_eval_scope()','cult_eval_schedule()','cult_eval_people()','cult_eval_call(jsonb)']) {
    const body=fn==='cult_eval_schedule()'?schedule:access;
    ok(body.includes(`revoke all on function public.${fn} from public, anon;`) &&
      body.includes(`grant execute on function public.${fn} to authenticated;`),`${fn} requires sign-in`);
  }
  ok(/if public.cult_is_admin\(\) is not true then raise exception 'Admin access required'/.test(access)
    && /cult_eval_people/.test(html) && /Schedule · view only/.test(html),'only admins can list reviewer assignments');
}
// One unsent request, scoped to the facility, hunt and relevant run. Use invented records throughout.
{
  const h = { id: 71, name: 'A x B', site: 'F', status: 'active' };
  const p = { id: 17, num: 4, stage: 'growing' }, q = { id: 18, num: 8, stage: 'growing' };
  const k = { ...q, stage: 'keeper', strain_id: 52 }, r = { ...p, stage: 'fast' };
  const first = { n: 1, calls: [], phenos: [], typed: [], rooms: [] }, second = { ...first, n: 2 };
  const base = { run: 1, group: 'pop', phenos: [], rows: [first] };
  const next = (t, opts, hunt = h) => CM.huntHandoff(hunt, { ...base, ...t }, opts);
  const pop = next();
  ok(pop.kind === 'draft' && pop.code === 'start' && pop.message.includes('A x B') && !/count|how many/i.test(pop.message),
    'the proposed start asks about run type without requiring seed counts');
  ok(CM.huntHandoff(h, null).kind === 'hold' && CM.huntHandoff({ ...h, status: 'done' }, null).kind === 'done' &&
    next({ group: 'named' }).kind === 'hold' && next({ rows: null }).kind === 'hold', 'incomplete traces cannot silently close an active hunt');
  ok(next({}, { blocked: 'Read failed' }).kind === 'hold' && !next({}, { blocked: 'Read failed' }).message &&
    !next({}, { canDraft: false }).message && !next({}, {}, { ...h, deleted_at: 'x' }).message, 'no draft for stale, read-only or deleted records');
  ok(pop.key === next().key && pop.key !== next({}, {}, { ...h, site: 'I' }).key && pop.key !== next({}, {}, { ...h, id: 72 }).key &&
    !pop.key.includes(h.name), 'stable task identity excludes cross names and distinguishes facilities and hunts');
  const veg = { group: 'seedlings', veg: { n: 37 } }, numbered = { ...veg, phenos: [{ ...p, tag: 'present' }, { ...q, tag: 'present', mom_tag: 'present' }] };
  ok(next(veg).action === 'Confirm numbers' && next(veg, {}, { ...h, notes: 'Rerun' }).action === 'Check run type' &&
    !next(veg).message.includes('37'), 'veg counts never establish numbers or rerun identities');
  ok(next(numbered).message.includes('#4') && !/#8|seedling|present/.test(next(numbered).message) &&
    next({ ...veg, phenos: [numbered.phenos[1]] }).kind === 'auto', 'only outstanding tags for the relevant numbers appear');
  const flower = { ...first, where: '25th Room 1', rooms: ['F1'], site: 'F', day: '2026-06-12', now: 6 };
  ok(next({ group: 'flower1', rows: [flower] }).kind === 'auto' && next({ group: 'flower1', rows: [{ ...flower, rooms: ['F1', 'F2'] }] }).code === 'room',
    'flower monitors Metrc and routes conflicting rooms to growers');
  const wait = { group: 'wait', run: 2, phenos: [k, r], rows: [{ ...first, calls: [k, r] }, second] };
  const live = { ...wait, moms: { now: 1 } }, note = { ...h, notes: 'Room B. Rerun all.' };
  const src = next(live, {}, note);
  ok(src.code === 'source' && src.owner === 'Nouri' && src.role === 'Trim manager' && src.stage === 'Find trim' && src.action === 'Compare trims' &&
    src.task === 'Which trim was this?' && src.run === 1 && /original facility.*room.*dates.*sample numbers/.test(src.message) &&
    !/25th|Room B|tasting|#8/.test(src.message) && next(live, {}, { ...h, notes: 'Room B' }).code !== 'source',
    'an unresolved broad rerun checks original labels without inferring a prior room or tasting');
  ok(next({ ...live, rows: [{ ...live.rows[0], source: { line: 'Phenos' } }, second] }, {}, note).code === 'mothers',
    'after a staff-confirmed original sheet, the rerun moves on to the next missing evidence');
  ok(next(wait, {}, note).kind === 'auto' && !next(wait).message && next(live).code === 'mothers' &&
    /proposed run 2/.test(next(live).message) && !next(live).message.includes('#8'), 'historic calls are quiet and proposed runs exclude keeper numbers');
  ok(next({ ...live, phenos: [k, { ...r, mom_tag: 'present' }] }).code === 'plan' &&
    next({ ...live, group: 'rerun', rows: [wait.rows[0], { ...flower, n: 2 }] }).kind === 'auto', 'room planning stops once a rerun enters flower');
  const crop = { ...flower, now: 0, harvested: '2026-08-18' };
  const call = (w, P = [p, q]) => next({ group: 'call', phenos: P, rows: [{ ...crop, ...w }] });
  const cut = { first: '2026-08-17', last: crop.harvested, days: ['2026-08-17', crop.harvested], state: 'drying' };
  const date = (today, opts) => CM.huntTrimTiming({ crop: cut, today, ...opts });
  const before = date('2026-08-31'), due = date('2026-09-01');
  ok(before.a === '2026-08-28' && before.z === '2026-08-29' && before.src === 'est' && !before.due &&
    due.checkOn === '2026-09-01' && due.due, 'two complete calendar days after the estimated end, using the last harvest day, also across months');
  const prior = { first: '2026-06-01', last: '2026-06-01', state: 'trimmed', mainTab: { start: '2026-06-09', end: '2026-06-11' } };
  const later = { first: '2026-10-01', last: '2026-10-01', state: 'trimmed', mainTab: { start: '2026-10-02', end: '2026-10-02' } };
  const typical = date('2026-11-01', { crops: [prior, cut, later] });
  ok(typical.a === '2026-08-28' && typical.z === '2026-08-30' && typical.checkOn === '2026-09-02',
    'an old trim uses 10 days of drying and the prior trim length, and cannot learn its dates from a subsequent cycle');
  const calendar = { date: '2026-09-02', moved: true };
  const posted = date('2026-09-10', { calendar, crop: { ...cut, state: 'trimmed', mainTab: { start: '2026-08-26', end: '2026-08-27' } } });
  ok(posted.src === 'sheet' && posted.elapsed && !posted.due && posted.z === '2026-08-27' &&
    date('2026-09-01', { calendar }).checkOn === '2026-09-05' && !date('2026-09-01', { calendar }).due &&
    date('2026-09-01', { calendar: { ...calendar, status: 'skipped' } }).src === 'est' &&
    !date('2026-08-15') && !date('2026-09-01', { crop: { ...cut, double: true } }),
    'a posted trim wins over a moved calendar date, and a future or conflicting harvest never yields a due date');
  const split = date('2026-08-31', { crop: { ...cut, state: 'trimmed', mainTab: { start: '2026-08-26', end: '2026-08-27' }, trimEnd: '2026-08-30' } });
  ok(!split.elapsed && split.checkOn === '2026-09-02', 'split sheets get two full days after their last posted day');
  const dry = { ...crop, trim: { kind: 'drying' }, phenos: [p] };
  const timed = (timing, row = dry, opts) => next({ group: 'call', phenos: [p, q], rows: [row] }, { timings: { 1: timing }, ...opts });
  ok(timed(before).kind === 'auto' && !timed(before).message && /8\/28-29.*9\/1/.test(timed(before).why) &&
    timed(due).owner === 'Nouri' && timed(due).code === 'trimDue' && timed(due).message.includes('#4') && !timed(due).message.includes('#8'),
    'the due date can arrive while the generic room status is still drying and only the linked number goes in the draft');
  ok(timed(due, { ...dry, trim: { kind: 'waiting' }, phenos: [] }).code === 'trimDue' &&
    timed(posted, { ...crop, trimIssue: 'No matching trim line' }).owner === 'Nouri' &&
    timed(posted, { ...dry, trim: { kind: 'share' } }).owner === 'Nouri' &&
    timed(before, { ...dry, typed: [{ pheno_id: p.id, dry_g: 10 }] }).code === 'tasting' &&
    !timed(due, dry, { blocked: 'Stale records' }).message && !timed(due, { ...dry, trimWarning: 'Refresh failed' }).message &&
    !timed(due, dry, { canDraft: false }).message, 'Nouri handles missing sheets, labels and weights, while manual results, restricted access and stale reads suppress the trim request');
  {
    const room = { id: 'F1', site: 'F', license: 'L', metrc_location: 'Room 1', flip_date: '2026-06-17', harvest_day: 63, tasks: [{ day: 73, text: 'TRIM' }] };
    const plant = { license: 'L', location: 'Room 1', strain: 'A x B', plants: 4 };
    const S = { plants: [{ ...plant, state: 'harvested', day: crop.harvested }], done: [{ room_id: room.id, cycle: room.flip_date, task_key: '73|TRIM', moved_to: '2026-09-02', status: 'open' }] };
    const timing = new Function('CM', 'S', html.slice(html.indexOf('function genTrimTiming('), html.indexOf('function genHandoff(h, T)')) + ';return genTrimTiming;')(CM, S);
    const actual = () => timing(room, cut, [cut], '2026-09-01');
    ok(actual().src === 'cal' && actual().a === '2026-09-02', 'the matching calendar TRIM follows a manually moved day');
    S.plants.push({ ...plant, state: 'flowering', day: '2026-08-21' });
    ok(actual().a === '2026-09-02', 'an unambiguous saved move stays with the previous cycle after replanting');
    S.done = [];
    ok(actual().src === 'est' && actual().a === '2026-08-28', 'a replanted room cannot give the previous harvest its new calendar date');
  }
  ok(call({ trim: { kind: 'drying' } }).kind === 'auto' && call({ trim: { kind: 'waiting' } }).kind === 'auto' &&
    call({ trimIssue: 'No matching trim line' }).code === 'roster', 'drying and missing rosters do not prompt a tasting');
  ok(call({ trimIssue: 'Room history unavailable' }).kind === 'hold' && call({ trimIssue: 'Reading trim sheets…' }).kind === 'hold' &&
    call({ trimWarning: 'Old read' }).kind === 'hold' && call({ trimIssue: 'Check harvest rooms' }).code === 'harvest',
    'missing and stale reads suppress drafts, while true room conflicts go to growers');
  const share = { kind: 'share', flower: 73, est: true }, weights = call({ phenos: [p], trim: share });
  ok(weights.code === 'weights' && weights.message.includes('#4') && !/#8|73/.test(weights.message) &&
    weights.message.match(/25th/g).length === 1, 'a shared estimate and other numbers are not individual dry weights and the room label stays clean');
  const direct = { kind: 'own', by: { 17: { numbered: true, flower: 21 }, 18: { numbered: false, flower: 52 } } };
  const tasting = call({ trim: direct, labs: { flower: [{ thc: 18 }] } });
  ok(tasting.code === 'tasting' && tasting.owner === 'Carlos' && tasting.message.includes('#4') && !tasting.message.includes('#8') &&
    /existing log/.test(tasting.message), 'only an exact numbered weight prompts a log check, and a COA does not complete it');
  const score = { pheno_id: p.id, nose: 2, grind: 4, taste: 5, smooth: 4, uniq: 3 };
  ok(call({ typed: [score], trim: share }).code === 'decision' &&
    call({ typed: [{ ...score, uniq: null, dry_g: 10 }] }).code === 'tasting', 'an actual full score triggers decision review without requesting retroactive weights');
  const mix = next({ group: 'named', phenos: [p, k], rows: [{ ...crop, typed: [score], calls: [k] }] });
  ok(mix.code === 'decision' && !mix.message.includes('#8') && next({ ...live, phenos: [p, { ...q, stage: 'rerun' }],
    rows: [{ ...crop, typed: [score], calls: [{ ...q, stage: 'rerun' }] }, second] }).run === 1,
    'a keeper or a rerun choice cannot hide an outstanding decision on this harvest');
  const again = next({ run: 2, group: 'call', phenos: [r, q], rows: [{ ...crop, calls: [r], phenos: [q] },
    { ...crop, n: 2, phenos: [r], typed: [{ pheno_id: r.id, dry_g: 70 }] }] });
  ok(again.code === 'tasting' && again.run === 2 && again.message.includes('#4') && !again.message.includes('#8'),
    'an old call stays on run one and old unlinked cuts cannot leak into a later harvest');
  ok(next({ group: 'name', phenos: [{ ...k, strain_id: null }] }).code === 'catalog' &&
    next({ group: 'named', phenos: [k] }).kind === 'done' && next({ group: 'killed', phenos: [{ ...q, stage: 'kill' }] }).kind === 'done',
    'unnamed keepers get a catalog step and linked or killed numbers stay quiet');
}
// a pheno hunt traced (Gianni, 2026-12-10: "link every seed to mother, every clone to a seed ... Can we make the current pheno
// hunt page more clear about the order of operation and tracing keeper, reruns, and kills back to the mother plant and clone cut",
// then "Yes, build it"): the cross's mom and dad, the 11 steps, the list's groups, each pheno's tag, clone cut, runs and call
{
  assert.deepEqual(CM.crossParts('Dark Matter x Zangbanger'), { mom: 'Dark Matter', dad: 'Zangbanger', self: false }, 'a cross is mom x dad (the pollen)'); n++;
  assert.deepEqual(CM.crossParts('Riptide X TB x Zoap'), { mom: 'Riptide X TB', dad: 'Zoap', self: false }, 'the last x splits a cross of a cross'); n++;
  ok(CM.crossParts('Tide S1').self && CM.crossParts('2424 X 2424').self && CM.crossParts('Tide S1').dad === 'Tide', 'S1, or a strain crossed with itself, is selfed');
  assert.deepEqual(CM.crossParts('Riptide'), { mom: 'Riptide', dad: null, self: false }, 'a name with no x has no dad'); n++;
  const rooms = [{ id: 'F1', site: 'F', name: '25th Room 1', license: 'L1', metrc_location: 'FLOWER 1' }, { id: 'F2', site: 'F', name: '25th Room 2', license: 'L1', metrc_location: 'FLOWER 2' }];
  const strains = [{ id: 1, name: 'Dark Matter', code: '2507', aliases: [] }, { id: 2, name: 'Zangbanger', code: '2504', aliases: [] }, { id: 3, name: 'Gravitide', code: '2560', aliases: [] }];
  const plants = [
    { license: 'L1', location: 'FLOWER 1', strain: 'DM X ZB', state: 'left', day: '2026-06-27', plants: 10 },
    { license: 'L1', location: 'FLOWER 1', strain: 'dm x zb', state: 'left', day: '2026-06-30', plants: 2 },
    { license: 'L1', location: 'FLOWER 1', strain: 'DM X ZB', state: 'harvested', day: '2026-08-24', plants: 12 },
    { license: 'L1', location: 'VEG MOM', strain: 'DM X ZB', state: 'flowering', day: '2026-05-20', plants: 1 },
    { license: 'L1', location: 'VEG MOM', strain: 'DM X ZB', state: 'left', day: '2026-05-20', plants: 2 },
    { license: 'L1', location: 'VEG MOM', strain: 'DM X ZB', state: 'destroyed', day: '2026-11-03', plants: 2 },
    { license: 'L1', location: 'FLOWER 1', strain: 'Riptide X TB', state: 'flowering', day: '2026-10-31', plants: 11 },
    { license: 'L1', location: 'FLOWER 2', strain: 'M8 X BB', state: 'left', day: '2026-08-06', plants: 29 },
    { license: 'L1', location: 'FLOWER 2', strain: 'M8 X BB', state: 'harvested', day: '2026-10-10', plants: 29 },
    { license: 'L1', location: 'FLOWER 1', strain: 'M8 X BB', state: 'flowering', day: '2026-11-20', plants: 4 }];
  const veg = [{ license: 'L1', location: 'Veg', strain: 'Smoothie X TB', planted: '2026-11-02', count: 27 }];
  const hunt = (id, name, metrc, x) => ({ id, site: 'F', name, metrc, status: 'active', ...x });
  const ph = (id, hunt_id, num, stage, x) => ({ id, hunt_id, num, stage, ...x });
  const dm = hunt(1, 'Dark Matter x Zangbanger', ['DM X ZB']);
  const T = (h, phenos, runs = []) => CM.huntTrace(h, { plants, veg, rooms, strains, phenos, runs, today: '2026-12-10' });
  const named = [ph(5, 1, 5, 'kill'), ph(6, 1, 6, 'kill'), ph(7, 1, 7, 'keeper', { strain_id: 3 }), ph(8, 1, 8, 'keeper', { deleted_at: 'x' })];
  const r7 = { id: 70, pheno_id: 7, hunt_id: 1, run: 1, room: '25th Room 1', plants: 1, flowered: '2026-06-27', harvested: '2026-08-24', dry_g: 412.4, thc: 27.46 };
  const A = T(dm, named, [r7, { id: 71, pheno_id: 7, hunt_id: 1, run: 2, dry_g: 9, deleted_at: 'x' }]);
  assert.deepEqual(A.runs.map(r => [r.n, r.where, r.day, r.plants, r.now, r.harvested]), [[1, '25th Room 1', '2026-06-27', 12, 0, { n: 12, day: '2026-08-24' }]],
    "Metrc's runs: one location's plants into flower within a week are one run, with its harvest (names in any case)"); n++;
  assert.deepEqual([A.seed.plants, A.seed.where, A.moms.now, A.moms.ever, A.moms.where, A.moms.destroyed, A.first, A.unnumbered],
    [12, '25th Room 1', 1, 3, ['VEG MOM'], { n: 2, last: '2026-11-03' }, '2026-05-20', 9],
    'the seedling run is the first; a moms location (not a room) holds the moms; the seedlings with no number are counted'); n++;
  assert.deepEqual([A.group, A.now, A.say, A.momCat.id, A.dadCat.id, A.phenos.map(p => p.num), A.typed.length],
    ['named', 0, '#7 is Gravitide (2560)', 1, 2, [5, 6, 7], 1], "a hunt whose keeper has a name is done; the cross's mom and dad come from the catalog; removed phenos and runs are left out"); n++;
  assert.deepEqual(A.steps.map(s => `${s.step} ${s.status} ${s.say} | ${s.sub}`), [
    '1 done Dark Matter × Zangbanger | made here', '2 done Collected | ', '3 done Popped | in Metrc by 5/20 · 12 seedlings flowered',
    '4 done 3 of 12 numbered | #5 to #7', '5 done Clones cut | 1 mom in VEG MOM · 2 destroyed 11/3', '6 done Flowered | 25th Room 1',
    '7 done Harvested | 12 plants', '8 done Trimmed | 1 run weighed', '9 done Tested | 1 run tested', '10 done Evaluations recorded | 1 keeper · 2 kills', '11 done #7 is Gravitide | '],
    'the 11 steps: done from Metrc or what was written down; a step gone past with nothing to show says what is missing'); n++;
  const W = T(dm, [ph(6, 1, 6, 'rerun'), ph(7, 1, 7, 'keeper', { strain_id: 3 })]);
  assert.deepEqual([W.group, W.run, W.now, W.say, W.steps[5].status, W.steps[5].say], ['wait', 2, 6, '#6 rerun · #7 keeper · 1 mom in VEG MOM', 'now', 'Run 2 waiting'],
    'a rerun called and no run in flower: waiting for a room, the next run'); n++;
  const Wt = T(dm, [ph(6, 1, 6, 'rerun'), ph(7, 1, 7, 'keeper', { strain_id: 3 })], [{ id: 72, pheno_id: 6, hunt_id: 1, run: 2, room: '25th Room 2', flowered: '2026-11-01' }]);
  assert.deepEqual([Wt.group, Wt.run, Wt.say], ['rerun', 2, 'run 2 in 25th Room 2 since 11/1 · #6 rerun · #7 keeper'], 'a run written down as in flower is in flower'); n++;
  const rp = T(hunt(2, 'Riptide x Tidebanger', ['Riptide X TB']), [ph(21, 2, 1, 'keeper'), ph(26, 2, 6, 'fast')]);
  assert.deepEqual([rp.runs.map(r => r.n), rp.seed, rp.group, rp.run, rp.say, rp.steps[5].say, rp.steps[5].sub, rp.steps[5].when],
    [[2], null, 'rerun', 2, '11 in 25th Room 1 since 10/31 · #6 fast track · #1 keeper', 'Run 2 in flower', '25th Room 1', '10/31'],
    "calls made and Metrc's first run still in flower: the seedling run was before Metrc's window, so that one is run 2"); n++;
  const m8 = T(hunt(3, 'M8 x Bluebanger', ['M8 X BB']), [ph(33, 3, 3, 'rerun')]);
  assert.deepEqual([m8.runs.map(r => `${r.n} ${r.where} ${r.day}`), m8.seed.harvested, m8.group, m8.run, m8.say, m8.unnumbered],
    [['1 25th Room 2 2026-08-06', '2 25th Room 1 2026-11-20'], { day: '2026-10-10', n: 29 }, 'rerun', 2, '4 in 25th Room 1 since 11/20 · #3 rerun', 28],
    'a later run of the cross in another room is the rerun'); n++;
  const pop = T(hunt(4, 'Larry OG x Sour Dub', [], { seeds: 9 }), []);
  assert.deepEqual([pop.group, pop.say, pop.steps.map(s => s.status).join(' '), pop.steps[2].say, pop.steps[2].sub],
    ['pop', 'Pop the 9 seeds', 'done done now todo todo todo todo todo todo todo todo', 'Not popped', '9 seeds to pop'], 'seeds and nothing in Metrc: pop them'); n++;
  const sm = T(hunt(5, 'Smoothie x Tidebanger', ['Smoothie X TB']), []);
  assert.deepEqual([sm.group, sm.now, sm.say, sm.steps[2].sub], ['seedlings', 4, '27 in veg since 11/2 · none numbered yet', 'in Metrc by 11/2'], 'seedlings in veg: number them'); n++;
  const grow = [ph(5, 1, 5, 'growing'), ph(6, 1, 6, 'growing')];
  assert.deepEqual([T(dm, grow).group, T(dm, grow).now, T(dm, grow).say], ['call', 8, 'Harvested 8/24 · 12 plants · no evaluations yet'], 'harvested with no calls: trim, test and call'); n++;
  assert.deepEqual([T(dm, [ph(5, 1, 5, 'kill'), ph(6, 1, 6, 'kill')]).group, T(dm, [ph(5, 1, 5, 'kill'), ph(6, 1, 6, 'kill')]).say], ['killed', 'All 2 killed · moms destroyed 11/3'], 'every pheno killed'); n++;
  assert.deepEqual([T(dm, [ph(7, 1, 7, 'keeper')]).group, T(dm, [ph(7, 1, 7, 'keeper')]).say], ['name', '#7 keeper, not named yet'], 'a keeper with no strain yet'); n++;
  const fl1 = CM.huntTrace(dm, { plants: [{ license: 'L1', location: 'FLOWER 1', strain: 'DM X ZB', state: 'flowering', day: '2026-11-20', plants: 12 }], veg: [], rooms, strains, phenos: [], runs: [], today: '2026-12-10' });
  assert.deepEqual([fl1.group, fl1.run, fl1.say], ['flower1', 1, '12 in 25th Room 1 since 11/20 (20 days)'], 'the seedling run in flower'); n++;
  ok(CM.HUNT_STEPS.length === 11 && CM.HUNT_GROUPS.map(g => g[0]).join() === 'pop,seedlings,flower1,wait,rerun,call,killed,name,named', 'the list groups the hunts in the order of operations');
  // a row per run (Gianni, 2026-12-10: "in the case of a rerun, shouldn't there be like a second row starting at 6 flower since it
  // will come from a diff harvest and diff trim ect?", then "Yes, build 1-3"), each run's trim from the trim sheets and its test
  // from the lab's results; the seed count never asked for ("if they don't pop/flower they aren't going anywhere")
  const nc = T(hunt(4, 'Larry OG x Sour Dub', []), []);
  ok(nc.steps[1].status === 'done' && nc.steps[1].sub === '' && nc.say === 'Not popped yet' && nc.steps[2].sub === '', 'the seed count is never asked for');
  assert.deepEqual([CM.labBatch('F1-102926-TB-F', '2026-11-16'), CM.labBatch('FB-MM-111726-I', '2026-11-30'), CM.labBatch('FA-Z-10226-I', '2026-10-16'),
    CM.labBatch('TB-91526-F-5PK', '2026-10-21'), CM.labBatch('BF11526-AIO', '2026-11-09'), CM.labBatch('N-92826-1', '2026-11-23'), CM.labBatch('', null)],
  [{ kind: 'flower', room: '1', code: 'TB', day: '2026-10-29', site: 'F' }, { kind: 'flower', room: 'B', code: 'MM', day: '2026-11-17', site: 'I' },
    { kind: 'flower', room: 'A', code: 'Z', day: '2026-10-02', site: 'I' }, { kind: 'product', room: null, code: 'TB', day: '2026-09-15', site: 'F' },
    { kind: 'product', room: null, code: 'BF', day: '2026-11-05', site: null }, { kind: 'product', room: null, code: 'N', day: '2026-09-28', site: null }, null],
  "a lab's batch number: flower's room, harvest day and facility (either way round); a product's strain, day and facility when it has one; an unpadded day is the latest real one on or before the sample"); n++;
  ok(CM.labDay('10226', '2026-01-05') === '2026-01-02' && CM.labDay('13126', null) === '2026-01-31' && CM.labDay('2302', '2026-12-10') === null && CM.labType('Preroll') === 'Pre-roll' && CM.labType('Vape') === 'Vape',
    "the same digits are January when the sample came before October; no real day, none; the lab's types in words");
  // Smoothie x Zangbanger: 11 seedlings in 25th Room 1, harvested 10/29, trimmed on Nov 6-7 under the keeper's name, Brain Freeze;
  // its only lab result is a vape made under that name; #2 and #9 wait for run 2
  const bfS = [...strains, { id: 9, name: 'Brain Freeze', code: '3000', aliases: [] }];
  const bfH = { harvests: [{ name: 'F1-2504-10292026', day: '2026-10-29', code: '2504', strain: 'Zangbanger', plants: 54, wet_g: 47699, packaged_g: 7862, finished: '2026-11-18' },
    { name: 'F1-Smoothie X ZB-10292026', day: '2026-10-29', code: 'Smoothie X ZB', strain: 'Cream', plants: 11, wet_g: 8738, packaged_g: 77, finished: '2026-11-18' }],
  trims: [{ file: 'f', tab: 'Nov 6-7', block: 1, line: 1, room: '1', start: '2026-11-06', end: '2026-11-07', lights: 4, strain: 'Zangbanger', code: '2504', bigs_g: 6000, littles_g: 900, trim_g: 2000 },
    { file: 'f', tab: 'Nov 6-7', block: 1, line: 2, room: '1', start: '2026-11-06', end: '2026-11-07', lights: 4, strain: 'Brain Freeze', code: '3000', bigs_g: 1190, littles_g: 157, trim_g: 590 }],
  trims_from: '2026-01-01', site_harvests: [] };
  const bfC = CM.history(bfH, { license: 'L1', codes: {}, today: '2026-12-10', room: '1', site: 'F' }).crops;
  const bfLabs = [{ id: '2611EXL9561.37775', strain: 'Brain Freeze', type: 'Vape', batch: 'BF11526-AIO', collected: '2026-11-09', completed: '2026-11-13', result: 'Pass', thc: 77.086 },
    { id: '2611EXL9740.38868', strain: 'TIDEBANGER', type: 'Bulk Flower', batch: 'F1-102926-TB-F', collected: '2026-11-16', completed: '2026-11-19', result: 'Pass', thc: 27.248 }];
  const bf = hunt(28, 'Smoothie x Zangbanger', ['Smoothie X ZB']), bfP = [ph(2, 28, 2, 'rerun'), ph(9, 28, 9, 'rerun'), ph(16, 28, 16, 'keeper', { strain_id: 9 })];
  const bfPl = [{ license: 'L1', location: 'FLOWER 1', strain: 'Smoothie X ZB', state: 'left', day: '2026-09-01', plants: 11 },
    { license: 'L1', location: 'FLOWER 1', strain: 'Smoothie X ZB', state: 'harvested', day: '2026-10-29', plants: 11 },
    { license: 'L1', location: 'VEG MOM', strain: 'Smoothie X ZB', state: 'flowering', day: '2026-08-20', plants: 3 }];
  const BF = (labs, P = bfP) => CM.huntTrace(bf, { plants: bfPl, veg: [], rooms, strains: bfS, phenos: P, runs: [], today: '2026-12-10', rows: true, crops: { F1: bfC }, labs, hunts: [bf] });
  const B1 = BF(bfLabs), st = w => w.steps.map(s => `${s.step} ${s.status} ${s.say} | ${s.sub}`);
  assert.deepEqual([B1.group, B1.rows.map(w => `${w.n} ${w.label}`), st(B1.rows[0]), st(B1.rows[1])],
    ['wait', ['1 seedling run', '2 #2, #9 rerun'],
      ['6 done 25th Room 1 | seedling run · 11 plants', '7 done Harvested | 11 plants', '8 done 1,347 g flower | Brain Freeze line · 590 g trim',
        '9 miss No flower test | Vape 77.1% THC 11/13', '10 done Evaluations recorded | 1 keeper · 2 reruns'],
      ['6 now Run 2 waiting | 3 moms in VEG MOM', '7 todo Not harvested | ', '8 todo Not weighed | ', '9 todo Not tested | ', '10 todo No evaluations | ']],
    "a row per run: the seedling run's own harvest, trim (a keeper's name on the trim sheet, the whole run) and calls; a vape made under the keeper's name is shown, never as the flower's test; the rerun waits at Flower"); n++;
  ok(B1.rows[0].trim.whole && !Object.keys(B1.rows[0].trim.by).length && B1.rows[0].labs.other[0].p.num === 16 && !B1.rows[0].labs.flower.length && B1.steps[1].status === 'done',
    "one line under a keeper's name is the whole run's; the vape is the keeper's");
  const B2 = BF([...bfLabs, { id: 'x1', strain: 'SMOOTHIE X ZB', type: 'Bulk Flower', batch: 'F1-SZ-102926-F', collected: '2026-11-16', completed: '2026-11-19', result: 'Pass', thc: 27.2 },
    { id: 'x2', strain: 'SMOOTHIE X ZB', type: 'Bulk Flower', batch: 'F2-SZ-102926-F', collected: '2026-11-16', completed: '2026-11-19', result: 'Pass', thc: 30 },
    { id: 'x3', strain: 'SMOOTHIE X ZB #9', type: 'Bulk Flower', batch: 'F1-102926-SZ9-F', collected: '2026-11-16', completed: '2026-11-20', result: 'Pass', thc: 29.1 }]);
  assert.deepEqual([st(B2.rows[0])[3], B2.rows[0].steps[3].when, B2.rows[0].labs.flower.map(L => `${L.id} ${L.own ? '#' + L.p.num : 'run'}`)], ['9 done THC 27.2% to 29.1% | lab result · passed', '11/20', ['x3 #9', 'x1 run']],
    "the lab's flower result of the run's room and harvest day is its test (another room's is not); one the lab named by number is that pheno's"); n++;
  const B3 = BF(bfLabs, [ph(2, 28, 2, 'rerun', { called: '2026-11-20' }), ph(9, 28, 9, 'kill', { called: '2026-11-20' }), ph(16, 28, 16, 'keeper', { strain_id: 9 })]);
  ok(st(B3.rows[0])[4] === '10 done Evaluations recorded | 1 keeper · 1 rerun · 1 kill', "a call's day puts it on the run harvested last before it");
  // each run's keeper beside it, and each run in plain words for the hunts list (Gianni, 2026-12-11: "not sure brainfreeze should
  // extend vertically like this"; "the drop down isn't very intuitively readable")
  const fx = w => { const F = w.fact; return F.wait ? `wait ${F.wait}` : ['where', 'flowered', 'harvested', 'flower', 'thc', 'calls'].map(k => `${F[k].v}${F[k].n ? ` (${F[k].n})` : ''}${F[k].now ? ' now' : ''}`).join(' | '); };
  const kc = w => `${w.keeper.step} ${w.keeper.status} ${w.keeper.say}${w.keeper.sub ? ` | ${w.keeper.sub}` : ''}`;
  assert.deepEqual([fx(B1.rows[0]), fx(B1.rows[1]), kc(B1.rows[0]), kc(B1.rows[1]), B1.rows[0].fact.flower.h, B1.rows[0].fact.thc.h],
    ['25th Room 1 | 9/1 (11 plants) | 10/29 | 1,347 g (Brain Freeze line) |  (Vape 77.1%, not flower) | #16 keeper (Brain Freeze) · #2, #9 rerun',
      'wait Waiting for a room · 3 moms in VEG MOM', '11 done #16 is Brain Freeze', '11 todo No keeper yet', 'Nov 6-7 · Brain Freeze line · 590 g trim', undefined],
    "a run in plain words: its room, into flower, harvest, trimmed flower (the trim sheet's line in its note), a product's THC only as a note, the calls by number with the keeper's name; a run waiting for a room on one line; each run's keeper beside it"); n++;
  assert.deepEqual([fx(B2.rows[0]).split(' | ')[4], fx(B3.rows[0]).split(' | ')[5]], ['27.2% to 29.1% (lab 11/20 · passed)', '#16 keeper (Brain Freeze) · #2 rerun · #9 kill'],
    "the lab's flower result is the run's THC; kills and reruns by number"); n++;
  const B4 = BF(bfLabs, [ph(2, 28, 2, 'kill', { called: '2026-11-20' }), ph(9, 28, 9, 'kill', { called: '2026-11-20' }), ph(16, 28, 16, 'keeper')]);
  assert.deepEqual([B4.group, kc(B4.rows[0]), fx(B4.rows[0]).split(' | ')[5]], ['name', '11 now #16 keeper | not named yet', '#16 keeper · #2, #9 kill'],
    "a keeper not named yet is where the hunt is, on the run it came from"); n++;
  const nf = CM.huntTrace(bf, { plants: bfPl.slice(0, 1).map(r => ({ ...r, state: 'flowering', day: '2026-11-20' })), veg: [], rooms, strains: bfS, phenos: [], runs: [], today: '2026-12-10', rows: true, crops: {}, labs: [], hunts: [bf] });
  ok(/^25th Room 1 \| 11\/20 \(11 plants\) \| In flower \(20 days\) now \| /.test(fx(nf.rows[0])) && nf.rows[0].fact.flower.h === '' && nf.rows[0].fact.thc.h === '',
    'a run in flower says so, with its days, and nothing is missing yet');
  // 15th Room B: six crosses' seedlings harvested 11/17 and trimmed as one Phenos line: a cross's share by its wet weight in Metrc
  const ibR = [{ id: 'IB', site: 'I', name: '15th Room B', license: 'L2', metrc_location: 'B' }];
  const ibH = { harvests: [{ name: 'FB-2556-11172026', day: '2026-11-17', code: '2556', strain: 'Riptide', plants: 30, wet_g: 24427, packaged_g: 2343, finished: '2026-12-02' },
    { name: 'FB-Blue Magic X Zoap-11172026', day: '2026-11-17', code: 'Blue Magic X Zoap', strain: 'Cream', plants: 6, wet_g: 5131, packaged_g: 499, finished: '2026-12-02' },
    { name: 'FB-LL X Zoap-11172026', day: '2026-11-17', code: 'LL X Zoap', strain: 'Cream', plants: 6, wet_g: 4843, packaged_g: 499, finished: '2026-12-02' }],
  trims: [{ file: 'f', tab: 'Nov 27-28', block: 1, line: 1, room: 'B', start: '2026-11-27', end: '2026-11-28', lights: 4, strain: 'Riptide', code: '2556', bigs_g: 2000, littles_g: 300, trim_g: 900 },
    { file: 'f', tab: 'Nov 27-28', block: 1, line: 2, room: 'B', start: '2026-11-27', end: '2026-11-28', lights: 4, strain: 'Phenos', code: '', bigs_g: 3032, littles_g: 0, trim_g: 1238 }],
  trims_from: '2026-01-01', site_harvests: [] };
  const ibC = CM.history(ibH, { license: 'L2', codes: {}, today: '2026-12-10', room: 'B', site: 'I' }).crops;
  const bmz = { id: 10, site: 'I', name: 'Blue Magic x Zoap', metrc: ['Blue Magic X Zoap'], status: 'active' }, llz = { id: 5, site: 'I', name: 'Limelight x Zoap', metrc: ['LL X Zoap'], status: 'active' };
  const sh = CM.runTrim(ibC[0], CM.huntNames(bmz, [], strains, [bmz, llz]));
  assert.deepEqual([sh.kind, sh.est, sh.flower, sh.trim, sh.crosses, sh.line, sh.tabs], ['share', true, 1560, 637, 2, { flower: 3032, trim: 1238 }, ['Nov 27-28']],
    "a room's Phenos line is shared by the crosses harvested with it that no line names, by their wet weight in Metrc"); n++;
  const solo = CM.runTrim(CM.history({ ...ibH, harvests: ibH.harvests.slice(0, 2) }, { license: 'L2', codes: {}, today: '2026-12-10', room: 'B', site: 'I' }).crops[0], CM.huntNames(bmz, [], strains, [bmz]));
  ok(solo.kind === 'share' && !solo.est && solo.flower === 3032 && solo.trim === 1238, 'a cross harvested alone with the Phenos line has all of it');
  const cream = CM.runTrim(CM.history({ ...ibH, harvests: [...ibH.harvests.slice(0, 2), { name: 'FB-Cream-11172026', day: '2026-11-17', code: 'Cream', strain: 'Cream', plants: 6, wet_g: 5131, packaged_g: 400, finished: '2026-12-02' }] },
    { license: 'L2', codes: {}, today: '2026-12-10', room: 'B', site: 'I' }).crops[0], CM.huntNames(bmz, [], strains, [bmz]));
  ok(cream.kind === 'share' && cream.est && cream.flower === 1516 && cream.crosses === 2, "plants under Metrc's pheno placeholder (Cream) harvested with it share the Phenos line too");
  const drying = CM.runTrim(CM.history({ ...ibH, trims: [] }, { license: 'L2', codes: {}, today: '2026-11-20', room: 'B', site: 'I' }).crops[0], CM.huntNames(bmz, [], strains, [bmz]));
  ok(drying.kind === 'drying' && drying.dryDay === 4, 'a run harvested days ago and not on the trim sheets yet is drying');
  const split = CM.runTrim(bfC[0], CM.huntNames(bf, bfP, bfS, [bf]));
  ok(split.kind === 'own' && split.flower === 1347 && split.trim === 590 && split.names.join() === 'Brain Freeze', "a line under the strain a keeper became, or its number, is the hunt's");
  const byNum = CM.runTrim(CM.history({ ...bfH, trims: [...bfH.trims, { ...bfH.trims[1], line: 3, strain: 'Smoothie x ZB #2', code: '', bigs_g: 400, littles_g: 50, trim_g: 100 }] },
    { license: 'L1', codes: {}, today: '2026-12-10', room: '1', site: 'F' }).crops[0], CM.huntNames(bf, bfP, bfS, [bf]));
  ok(!byNum.whole && byNum.by[2].flower === 450 && byNum.by[16].flower === 1347 && byNum.flower === 1797, 'lines split by pheno are each its own');
  // the trimmers weigh each seedling pheno on its own line (Gianni, 2026-12-11: "yes"), with or without its #
  ok(CM.ykey('DM x ZB 7') === CM.ykey('Dark Matter x Zangbanger #7') && CM.ykey('Smoothie X ZB 9') === CM.ykey('Smoothie x Zangbanger #9')
    && CM.ykey('#9 Smoothie x ZB') === CM.ykey('Smoothie X ZB #9') && CM.skey('Zoza x Tide 17') === 'ZOZAXTIDE17' && CM.skey('Wizzy X 2424') === 'WIZZYX2424' && CM.skey('M8 X BB') === 'VOODOOXBB',
    "a pheno's number after the cross, with or without its # and under the cross's short names, is that pheno");
  const byNum2 = CM.runTrim(CM.history({ ...bfH, trims: [bfH.trims[0], { ...bfH.trims[1], line: 2, strain: 'Smoothie X ZB 9', code: '', bigs_g: 300, littles_g: 20, trim_g: 80 },
    { ...bfH.trims[1], line: 3, strain: 'SMOOTHIE x ZB #2', code: '', bigs_g: 400, littles_g: 50, trim_g: 100 }] }, { license: 'L1', codes: {}, today: '2026-12-10', room: '1', site: 'F' }).crops[0], CM.huntNames(bf, bfP, bfS, [bf]));
  ok(byNum2.kind === 'own' && !byNum2.whole && byNum2.by[9].flower === 320 && byNum2.by[2].flower === 450 && byNum2.flower === 770, "a seedling run weighed pheno by pheno gives each pheno its own trim");
  { // The collapsed list, each run and the score card use the same read-only sheet evidence.
    const P = [ph(2, 28, 2, 'growing')];
    const crop = CM.history({ ...bfH, trims: [bfH.trims[0], { ...bfH.trims[1], strain: 'Smoothie X ZB #2', code: '', bigs_g: 300.5, littles_g: 20 }] },
      { license: 'L1', codes: {}, today: '2026-12-10', room: '1', site: 'F' }).crops[0];
    const ctx = { plants: bfPl, rooms, strains: bfS, phenos: P, runs: [], today: '2026-12-10', rows: true, crops: { F1: [crop] }, hunts: [bf] };
    const trace = extra => CM.huntTrace(bf, { ...ctx, ...extra }), measured = trace(), first = measured.rows[0];
    ok(measured.now === 9 && measured.say.includes('Test next') && measured.steps[7].status === 'done' &&
      measured.steps[7].say === first.steps[2].say && /Run 1 · 321 g · Trim sheet · Nov 6-7/.test(first.trimNote),
      'the list follows its harvested run to Test when a numbered trim arrives, and exposes the sheet tab');
    ok(trace({ labs: [B2.rows[0].labs.flower[0]] }).now === 10 && !measured.typed.length && !P[0].dry_g,
      'a matching flower result advances the same run to Call without recording a score or a weight');
    ok(B1.now === 6 && B1.run === 2 && B1.steps[7].status === 'todo' && B1.rows[0].trimNote.includes('1,347 g') && !B1.rows[1].trimNote,
      'a waiting rerun never inherits the prior trim');
    const rr = { hunt_id: 28, run: 2, pheno_id: 2, room: '25th Room 2', flowered: '2026-11-04', harvested: '2026-12-08' };
    const reran = trace({ phenos: [{ ...P[0], stage: 'rerun', called: '2026-11-02' }], runs: [rr], crops: { F1: [crop], F2: [] } });
    ok(reran.group === 'call' && reran.run === 2 && reran.now === 8 && reran.rows[1].trimIssue === 'No matching harvest' &&
      reran.steps[7].status === 'now' && !reran.rows[1].trim, 'an earlier rerun call does not put a harvested rerun into a fictional third run');
    const prior = trace({ plants: [], phenos: [{ ...P[0], stage: 'fast' }] });
    ok(prior.rows[0].trimNote === 'Run 1 · No linked harvest' && !prior.rows[0].trim && prior.run === 2,
      'an unlinked prior run gets no trim from a similarly sized harvest');
    const mixed = trace({ runs: [{ ...rr, run: 1, harvested: '2026-10-29' }] });
    const conflict = trace({ runs: [{ ...rr, room: '25th Room 1', harvested: '2026-10-29' }] });
    ok(mixed.now === 8 && mixed.rows[0].trimIssue === 'Check harvest rooms' && conflict.rows.every(w => !w.trim && w.trimIssue === 'Check run dates')
      && trace({ crops: { F1: [{ ...crop, double: ['a', 'b'] }] } }).now === 8, 'conflicting rooms, reused crops and double tabs all require review');
    const cream = { ...ibC[0], harvests: [{ label: 'Cream', keys: ['CREAM'], wet: 1000 }] };
    const pooled = CM.runTrim(cream, CM.huntNames(bmz, [], strains, [bmz]));
    ok(pooled.kind === 'none' && !pooled.flower, 'a generic Phenos line needs evidence for this specific cross');
    const slice = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
    const hint = new Function('esc', slice('function genRunFacts(', '// a trim from the trim sheet,') + '; return genWeightHint;')(String);
    ok(/Nov 6-7 · #2 · 320.5 g/.test(hint(measured, 1, P[0])) && !hint(B1, 1, bfP[2]) && !hint(measured, 1, bfP[1])
      && !hint({ rows: [{ n: 1, trim: sh }] }, 1, P[0]) && html.includes('genWeightHint(T, run, p)}</label>'),
      'scoring offers only the numbered cut’s own sheet weight as a hint, never a group estimate or another cut');
    const manual = trace({ runs: [{ ...rr, room: '25th Room 1', run: 1, harvested: '2026-10-29', dry_g: 85 }] }).rows[0];
    ok(manual.steps[2].say === '85 g dry' && manual.trimNote.includes('85 g dry recorded · 321 g · Trim sheet'),
      'manual overrides keep their own value while the separate source remains visible');
    const calls = [], S = { rooms, hist: {}, gen: { site: 'F', q: '', phenos: P, strains: bfS, mts: {}, open: new Set(),
      hunts: [bf, { ...bf, id: 29 }, { ...bf, id: 30, status: 'done' }, { ...bf, id: 31, deleted_at: 'x' }, { ...bf, id: 32, site: 'I' }] } };
    const ui = new Function('CM', 'S', 'calls', 'plants', `
      const genCtx = () => ({ plants, rooms: S.rooms }), genPM = () => ({}), genRows = () => [], genSites = () => [],
        genPg = () => ({hunts:true}), genTagged = () => true, genMetrcLoad = id => calls.push('tag '+id),
        genLabsLoad = force => calls.push('labs '+!!force), loadHistory = (id, force) => calls.push(id+' '+!!force),
        histOf = r => ({e:S.hist[r.id],R:S.hist[r.id]?.R}), genWork = () => false, genFold = () => '', genUndoHTML = () => '',
        genCounts = () => '', esc = String, num = String, setTimeout = f => f();
      ${slice('function genVisibleHunts(', 'async function genLabsLoad(')}
      ${slice('function genCrops(', '// each tagged pheno of a hunt')}
      ${slice('const genNeedsRuns =', '// one hunt: where it came from')}
      return { draw: () => huntsParts().list, refresh: genFactsSoon, load: genFactsLoad };
    `)(CM, S, calls, bfPl);
    ok(ui.draw().includes('Reading trim sheets…') && calls.join() === 'F1 false,labs false',
      'the collapsed list requests one permitted harvest room for two hunts and never loads plant tags');
    calls.length = 0; ui.refresh();
    ok(calls.join() === 'F1 true,labs true', 'Refresh includes collapsed active hunts once per room');
    calls.length = 0; ui.load([{ rows: [{ rooms: ['other'], harvested: '2026-10-01' }, { rooms: ['F2'] }] }]);
    ok(!calls.some(x => /other|F2/.test(x)), 'the list skips inaccessible rooms and unharvested runs');
    S.hist.F1 = { err: 'read' };
    ok(ui.draw().includes('Trim read failed'), 'failed reads are distinct from missing trim lines');
    S.hist.F1.R = { crops: [crop] };
    ok(ui.draw().includes('refresh failed'), 'a stale cached value is labeled after a failed refresh');
    S.hist.F1.err = null; S.gen.open.add(28); calls.length = 0;
    const drawn = ui.draw();
    ok(drawn.includes('Test next') && drawn.includes('Trim sheet · Nov 6-7') && drawn.includes('321 g') &&
      calls.filter(x => x.startsWith('tag ')).join() === 'tag 28', 'opening one run keeps the same result and only fetches its own tags');
    S.gen.q = 'unmatched'; calls.length = 0; ui.draw(); ui.refresh();
    ok(!calls.length, 'search filters constrain automatic reads and Refresh');
  }
  { // a date on each step card (Gianni, 2026-12-11: "dates on these would be real nice")
    assert.deepEqual([CM.span(['2026-11-30', '2026-12-02', '2026-11-30']), CM.span(['2026-11-27', '2026-11-28']), CM.span(['2026-11-27', null]), CM.span([])],
      ['11/30-12/2', '11/27-28', '11/27', ''], 'the days a step took, short'); n++;
    const wn = w => w.steps.map(s => s.when).concat(w.keeper.when);
    assert.deepEqual(wn(B1.rows[0]), ['9/1', '10/29', '11/6-7', '', '', ''], "a run: into flower, harvested and the days of its trim sheet tabs"); n++;
    assert.deepEqual([B1.steps[2].when, B1.steps[2].sub, B1.steps[4].when], ['', 'in Metrc by 8/20 · 11 seedlings flowered', '8/20'],
      "popped: no day when Metrc only shows the plants by then; clones: its moms in Metrc"); n++;
    const Bb = CM.huntTrace(bf, { plants: bfPl, veg: [{ license: 'L1', location: 'Veg', strain: 'SMOOTHIE X ZB', planted: '2026-08-12', count: 9, kind: 'clones' }], rooms, strains: bfS, phenos: bfP, runs: [],
      today: '2026-12-10', rows: true, crops: { F1: bfC }, hunts: [bf], batches: [{ license: 'L1', location: 'VEG MOM', strain: 'Smoothie X ZB', planted: '2026-06-05' },
        { license: 'L1', location: 'FLOWER 1', strain: 'Smoothie X ZB', planted: '2026-07-21' }, { license: 'L1', location: 'FLOWER 1', strain: 'Tide x TB', planted: '2026-05-01' }] });
    assert.deepEqual([Bb.steps[2].when, Bb.steps[2].say, Bb.steps[2].sub, Bb.steps[4].when], ['6/5', 'Popped', 'seed batch in Metrc · 11 seedlings flowered', '8/12'],
      "popped: the cross's first batch in Metrc, its seeds (not another cross's); clones: its first clone batch"); n++;
    ok(CM.huntTrace({ ...bf, popped: '2026-06-01' }, { plants: bfPl, veg: [], rooms, strains: bfS, phenos: bfP, runs: [], today: '2026-12-10', batches: [{ license: 'L1', strain: 'Smoothie X ZB', planted: '2026-06-05' }] }).steps[2].when === '6/1',
      'a popped day written down is the one shown');
    const Bc = BF(bfLabs, bfP.map(p => (p.num === 16 ? { ...p, called: '2026-11-12' } : p.num === 2 ? { ...p, called: '2026-11-10' } : p)));
    assert.deepEqual([Bc.rows[0].steps[4].when, Bc.rows[0].keeper.when], ['11/10-12', '11/12'], 'the calls: the days they were made; the keeper: its call'); n++;
    ok(B1.rows[1].steps.every(s => !s.when) && !B1.rows[1].keeper.when, 'a run waiting for a room has none');
    ok(/<span class="dt">\$\{esc\(s\.when\)\}<\/span>/.test(html), 'each card shows its date top right');
  }
  { // the smoke test (Gianni, 2026-12-11, of Carlos's pheno log: "carlos sent me this, we should save the data, this is what the call
    // section will look like"; Victoria: "Testing=smoking all of them. Different from lab testing")
    assert.deepEqual([CM.SCORE_CATS.map(c => c[0]).join(' '), CM.scoreTotal({ nose: 4.5, grind: 4, taste: 5, smooth: 3.5, uniq: 4 }), CM.scoreTotal({ nose: 4.5, grind: 4, taste: 5, smooth: 3.5 }),
      CM.scoreTotal({ nose: '4.5', grind: '4.0', taste: '5.0', smooth: '3.5', uniq: '4.0' }), CM.scoreTotal(null), CM.scoreNum(21), CM.scoreNum(21.5), CM.scoreNum(null)],
      ['nose grind taste smooth uniq', 21, null, 21, null, '21', '21.5', ''], 'a smoke test: five scores out of 25, a total only when all five are in'); n++;
    const sc = (id, pheno_id, x, at, more) => ({ id, pheno_id, hunt_id: 1, run: 1, nose: x[0], grind: x[1], taste: x[2], smooth: x[3], uniq: x[4], scored_at: at, ...more });
    // two of the three numbered phenos smoked, one at 6 PM in LA (the next day in UTC); a third pheno scored only in part counts for nothing
    const smR = [sc(80, 5, [4, 4, 4.5, 4, 5], '2026-11-08T19:00:00Z'), sc(81, 6, [3, 3, 3, 3, 3.5], '2026-11-09T02:00:00Z'), sc(82, 9, [5, 5, null, null, null], '2026-11-09T02:00:00Z')];
    const smP = [...grow, ph(9, 1, 9, 'growing')], Sm = T(dm, smP, smR);
    assert.deepEqual([Sm.group, Sm.now, Sm.say, `${Sm.steps[8].status} ${Sm.steps[8].say} | ${Sm.steps[8].sub}`, `${Sm.steps[9].status} ${Sm.steps[9].say} | ${Sm.steps[9].sub}`],
      ['call', 10, 'Harvested 8/24 · 12 plants · 2 smoked · no evaluations yet', 'done Smoked | 2 of 3 scored · best #5 21.5', 'now No evaluations | 2 smoked'],
      'smoked: the test is done and the calls are next, with how many were smoked and the best'); n++;
    const SmR = CM.huntTrace(dm, { plants, veg, rooms, strains, phenos: smP, runs: smR, today: '2026-12-10', rows: true }), r9 = SmR.rows[0].steps[3];
    assert.deepEqual([r9.status, r9.say, r9.sub, r9.when, SmR.rows[0].steps[4].status, SmR.rows[0].fact.calls],
      ['done', 'Smoked', '2 of 3 scored · best #5 21.5', '11/8', 'now', { v: '2 smoked', n: 'best #5 21.5', now: true }],
      "a run's test is its smoke test: its day is the day it was scored in LA; the hunts list shows it under Calls"); n++;
    const SmC = CM.huntTrace(dm, { plants, veg, rooms, strains, phenos: [ph(5, 1, 5, 'keeper', { called: '2026-11-09' }), ph(6, 1, 6, 'kill', { called: '2026-11-09' })], runs: smR, today: '2026-12-10', rows: true });
    assert.deepEqual([SmC.rows[0].steps[3].sub, SmC.rows[0].steps[4].say, SmC.rows[0].fact.calls.v, SmC.rows[0].fact.calls.n], ['2 scored · best #5 21.5', 'Evaluations recorded', '#5 keeper · #6 kill', '2 smoked · best #5 21.5'],
      'once the calls are made they lead, the smoke test under them'); n++;
    const Lab = T(dm, grow, [{ ...smR[0], thc: 27.5 }]);
    ok(Lab.steps[8].say === 'Tested' && Lab.steps[8].sub === '1 of 2 scored · best #5 21.5 · 1 run tested', 'a THC written down still reads Tested, the smoke test beside it');
    ok(A.steps[8].sub === '1 run tested' && T(dm, grow).steps[8].say === 'Not tested', 'no smoke test: as before');
    // the database: each score 1 to 5 in half points, all five or none, notes up to 500, who scored it kept until a score changes
    const htS = readFileSync(new URL('../supabase/cult-hunt-trace.sql', import.meta.url), 'utf8');
    ok(['nose', 'grind', 'taste', 'smooth', 'uniq'].every(k => new RegExp(`add column if not exists ${k} numeric\\(2,1\\);`).test(htS) && new RegExp(`\\(${k} is null or \\(${k} between 1 and 5 and ${k} \\* 2 = trunc\\(${k} \\* 2\\)\\)\\)`).test(htS))
      && /add column if not exists starred boolean not null default false;/.test(htS) && /add column if not exists scored_by text;/.test(htS) && /add column if not exists scored_at timestamptz;/.test(htS)
      && /check \(length\(look\) <= 500 and length\(terp_notes\) <= 500 and length\(traits\) <= 500\)/.test(htS),
      'cult_pheno_runs: five scores, 1 to 5 in half points; three notes; a star; who scored it and when');
    const saveS = (htS.match(/create or replace function public\.cult_pheno_run_save\([\s\S]*?end \$\$;/) || [''])[0], restS = (htS.match(/create or replace function public\.cult_hunt_restore\([\s\S]*?end \$\$;/) || [''])[0];
    ok(/raise exception 'A score is 1 to 5, in half points'/.test(saveS) && /not in \(0, 5\) then\s+raise exception 'Score all five/.test(saveS) && /raise exception 'The star is on or off'/.test(saveS)
      && /if sc is distinct from array\[x\.nose, x\.grind, x\.taste, x\.smooth, x\.uniq\] then\s+if sc\[1\] is null then sby := null; sat := null; else sby := who; sat := now\(\); end if;/.test(saveS)
      && /nose = sc\[1\], grind = sc\[2\], taste = sc\[3\], smooth = sc\[4\], uniq = sc\[5\],\s+look = lk, terp_notes = tn, traits = tr, starred = st, scored_by = sby, scored_at = sat/.test(saveS)
      && /'nose', a->'nose', 'grind', a->'grind', 'taste', a->'taste', 'smooth', a->'smooth', 'uniq', a->'uniq', 'look', a->'look',\s+'terp_notes', a->'terp_notes', 'traits', a->'traits', 'starred', coalesce\(a->'starred', 'false'::jsonb\)/.test(restS),
      'the save refuses a quarter point, four of five and a star that is not on or off, stamps who scored it when a score changes; a put back version brings its smoke test back');
    // the page: the run reads them, the Call cell shows the total and opens the smoke test, one run at a time, history in words
    ok(/'cult_pheno_runs'\)\.select\('id,pheno_id,hunt_id,site,run,room,plants,flowered,harvested,dry_g,thc,terps,test,nose,grind,taste,smooth,uniq,look,terp_notes,traits,starred,scored_by,scored_at,/.test(html)
      && /<td data-h="Evaluation">\$\{scoreC\(p, r1\)\}/.test(html) && /data-gact="pscore"/.test(html) && /else if \(a === 'pcall' \|\| a === 'pscore'\) \{[^\n]*genScoreForm\(p, t, \+t\.dataset\.run \|\| null\)/.test(html)
      && /function genScoreForm\(p, anchor, want\)/.test(html) && /const HALF = \[1, 1\.5, 2, 2\.5, 3, 3\.5, 4, 4\.5, 5\];/.test(html) && /Still to score: \$\{/.test(html)
      && /genRpc\('cult_pheno_run_save', \{ p: q \}, msg\)/.test(html) && /genRpc\('cult_pheno_save', \{ p: \{ id: p\.id, stage: st\.stage \} \}, msg\)/.test(html)
      && /Save and score #\$\{next\.num\}/.test(html) && !/genCallPop|data-gstage/.test(html),
      "the Call cell: the total out of 25 and the call, opening the smoke test (scores, weight, notes, star, call); Save and score the next one");
    ok(/\['nose', 'Nose'\], \['grind', 'Grind'\], \['taste', 'Taste'\], \['smooth', 'Smoothness'\], \['uniq', 'Uniqueness'\], \['look', 'Look'\], \['terp_notes', 'Terpene notes'\],\s+\['traits', 'Traits'\], \['starred', 'Star'\]\]/.test(html)
      && /\['notes', 'test', 'look', 'terp_notes', 'traits'\]\.includes\(k\) \? `\$\{w\} changed`/.test(html), "a run's history names each score, note and the star");
  }
  const m8r = CM.huntTrace(hunt(3, 'M8 x Bluebanger', ['M8 X BB']), { plants, veg, rooms, strains, phenos: [ph(33, 3, 3, 'rerun')], runs: [], today: '2026-12-10', rows: true });
  assert.deepEqual([m8r.rows.map(w => `${w.n} ${w.label}`), m8r.rows[1].steps[0], m8r.rows[0].steps.map(s => s.status).join(' ')],
    [['1 seedling run', '2 #3 rerun'], { k: 'flower', step: 6, title: 'Flower', status: 'now', say: 'Run 2 in flower', sub: '25th Room 1', when: '11/20' }, 'done done miss miss done'],
    "a rerun in flower is its own row at Flower; the run before it gone past, a step with nothing to show says what is missing"); n++;
  ok(m8r.rows[1].fact.flowered.v === '11/20' && m8r.rows[1].fact.where.v === '25th Room 1', "the hunts list keeps the day a rerun went into flower in its own column");
  const nr = CM.huntTrace(hunt(40, 'Frog x Sour Dub', ['FROG X SD']), { plants, veg, rooms, strains, phenos: [ph(60, 40, 1, 'keeper')], runs: [], today: '2026-12-10', rows: true });
  assert.deepEqual(nr.rows[0].steps.map(s => `${s.step} ${s.status} ${s.say} | ${s.sub}`),
    ['6 miss Flowered | not in Metrc or written down', '7 miss Harvested | not in Metrc or written down', '8 miss Trimmed | no weights written down',
      '9 miss Tested | no lab result or written down', '10 done Evaluations recorded | 1 keeper'],
    'a run with calls made but nothing recorded: it was flowered, harvested, trimmed and tested, nothing says when or how much'); n++;
  ok(T(dm, named).rows === null && /const genTrace = \(h, pm, rows, sheets\) => CM\.huntTrace/.test(html) && /T = genTrace\(h, PM, true\)/.test(html) && /setTimeout\(\(\) => genFactsLoad\(T\), 0\);/.test(html)
    && /if \(S\.strainsPg && !S\.room && genPg\(\)\.hunts\) genSoon\(\);/.test(html) && /sb\.rpc\('cult_lab_results'\)/.test(html),
    "a hunt's page and the collapsed list works out its runs, reading the trim sheets of the rooms they were harvested in and the lab's results, and draws again with each answer");
  // the hunts list: a dropdown per cross with a line per run (Gianni, 2026-12-11: "separate lines or dropdowns per cross, so we can better track each run")
  const grl = (html.match(/function genRunLines\(h, T\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/data-gop="\$\{h\.id\}" aria-expanded="\$\{op\}"/.test(html) && html.includes('const cols = one ? 6 : 7') &&
    /\(op \? `<tr class="gn-rw"><td colspan="\$\{cols\}">\$\{genRunLines\(h, T\)\}<\/td><\/tr>` : ''\)/.test(html)
    && /localStorage\.getItem\('cult\.huntRuns'\)/.test(html) && /localStorage\.setItem\('cult\.huntRuns', JSON\.stringify\(\[\.\.\.S\.gen\.open\]\)\)/.test(html)
    && /data-gop="all" data-ids="\$\{act\.map\(h => h\.id\)\.join\(','\)\}"/.test(html) && /\[data-gh\],\[data-gop\]/.test(html) && /genOpenSave\(\); genPatch\(\); return;/.test(html)
    && /const R = T\.rows \|\| \[\]/.test(grl) && /if \(tagged\) setTimeout\(\(\) => genMetrcLoad\(h\.id\), 0\);/.test(grl)
    && /const GEN_RT = \['Room', 'Into flower', 'Harvested', 'Trimmed flower', 'THC', 'Evaluations'\];/.test(html) && grl.includes("action(w.n,6,'Flower',esc(F.wait))") && grl.includes('data-hunt="${h.id}" data-step="${step}" data-run="${run}"')
    && /td\('Trimmed flower', tW \? READ : F\.flower\) \+ td\('THC', eW \? READ : F\.thc\)/.test(grl) && /'<span class="gn-rgx">–<\/span>'/.test(grl) && /\$\{f\.h \? ` title="\$\{esc\(f\.h\)\}"` : ''\}/.test(grl)
    && /\.gn-rgr>div\[data-h\]::before\{content:attr\(data-h\)/.test(html),
    "expanded runs link to their own steps and keep the read-only fallback, source hints, mobile labels, saved expansion and scoped tag reads");
  ok(!/G\.mt\b/.test(html) && /const Y = G\.mts\[id\] = \{/.test(html) && /if \(G\.mts\[id\] !== Y\) return;/.test(html) && (html.match(/G\.mts\[h\.id\] \? G\.mts\[h\.id\]\.data : null/g) || []).length === 2
    && /else if \(pg\.hunts\) for \(const h of genOpenHunts\(\)\) if \(genTagged\(h\.id\)\) genMetrcLoad\(h\.id, true\);/.test(html) && /else if \(pg\.hunts\) genFactsLoad\(genVisibleHunts\(\)\.filter\(genNeedsRuns\)\.map\(x => genTrace\(x, null, true\)\), true\);/.test(html),
    "Metrc's tags are kept by hunt, so a hunt's page and the crosses open on the list each keep theirs; Refresh reads the open crosses again");
  ok(/cell\(R \? R\[0\]\.keeper : T\.steps\[10\], 'grid-column:11;grid-row:1'\)/.test(html) && /cell\(w\.keeper, `grid-column:11;grid-row:\$\{j \+ 2\}`, w\.n\)/.test(html) && !/grid-row:1 \/ span \$\{/.test(html) && /<b>↺ Run \$\{w\.n\}<\/b>/.test(html) && /\.gn-steps > \*\{grid-column:auto !important;grid-row:auto !important\}/.test(html)
    && html.includes('genSheetTrimHTML(facts.trim, facts.w) || genMtEst(m)') && html.includes('cell(9, testC(r), genLabHTML(facts.test)') && html.includes('runCells(p, 1, r1, m1)') && /const F0 = genRunFacts\(T, 1, null\);/.test(html),
    "Order of operations shows a row per run, each ending in the keepers called on it (stacked on a phone); each pheno's Trim and Test fill in from the trim sheets and the lab, in grey, until written down");
  // a change in words, for the History
  const hc = { phenos: [{ id: 7, num: 7 }], strains, site: s => (s === 'F' ? '25th St' : s) };
  assert.deepEqual(CM.huntEditSay({ kind: 'pheno', before: { num: 7, stage: 'growing', called: null, tag: null, strain_id: null }, after: { num: 7, stage: 'keeper', called: '2026-12-10', tag: '1A4060200056609000017499', strain_id: 3 } }, hc),
    { who: '#7', what: 'changed', changes: ['Evaluation Growing → Keeper', 'Evaluated on blank → 12/10', 'Tag blank → …017499', 'Became blank → Gravitide'] }, 'a pheno change: each field before and after'); n++;
  assert.deepEqual(CM.huntEditSay({ kind: 'run', before: { pheno_id: 7, run: 1, dry_g: 288.6, test: 'a' }, after: { pheno_id: 7, run: 1, dry_g: 301, test: 'b' } }, hc),
    { who: '#7, run 1', what: 'changed', changes: ['Dry flower 288.6 g → 301 g', 'Test changed'] }, "a run's change names its pheno"); n++;
  ok(CM.huntEditSay({ kind: 'hunt', before: null, after: { name: 'X' } }, hc).what === 'written down' && CM.huntEditSay({ kind: 'run', before: null, after: { pheno_id: 7, run: 2 } }, hc).what === 'added'
    && CM.huntEditSay({ kind: 'pheno', before: { num: 7 }, after: { num: 7, deleted_at: 'x' } }, hc).what === 'removed' && CM.huntEditSay({ kind: 'pheno', before: { num: 7, deleted_at: 'x' }, after: { num: 7 } }, hc).what === 'put back'
    && CM.huntEditSay({ kind: 'hunt', before: { site: 'S' }, after: { site: 'F' } }, hc).changes[0] === 'Facility S → 25th St',
    'written down, added, removed, put back; a facility by its name');
  // the germination rate (Nick, 2026-12-10, through Gianni: "if we pop 30 seeds and only 20 pop it could be useful for germination
  // which 66% would be good to maybe note that data each time"): of the seeds popped, how many sprouted
  assert.deepEqual([CM.germ({ seeds: 30, sprouted: 20 }), CM.germ({ seeds: '31', sprouted: '0' }), CM.germ({ seeds: 30 }), CM.germ({ sprouted: 5 }), CM.germ(null)],
    [{ n: 30, up: 20, pct: 67, say: '20 of 30 sprouted (67%)' }, { n: 31, up: 0, pct: 0, say: '0 of 31 sprouted (0%)' }, { n: 30, up: null, pct: null, say: '30 seeds popped' }, null, null],
    'germination: of the seeds popped, how many sprouted'); n++;
  const gp = T(hunt(4, 'Larry OG x Sour Dub', [], { seeds: 30, sprouted: 20 }), []), gq = T(hunt(4, 'Larry OG x Sour Dub', [], { seeds: 30 }), []);
  ok(gp.steps[2].status === 'done' && gp.steps[2].sub === '20 of 30 sprouted (67%)' && gp.steps[1].say === '30 seeds' && gp.group === 'seedlings'
    && gq.steps[2].status === 'now' && gq.steps[2].sub === '30 seeds to pop', 'the Pop step shows how many sprouted, which also says they were popped');
  assert.deepEqual(CM.huntEditSay({ kind: 'hunt', before: { seeds: 30, sprouted: null }, after: { seeds: 31, sprouted: 20 } }, hc).changes,
    ['Seeds popped 30 → 31', 'Sprouted blank → 20'], 'the counts in the History'); n++;
  ok(/<label>Sprouted<input type="number" id="hf-up" value="\$\{v\.sprouted != null \? v\.sprouted : ''\}" min="0" max="5000" step="1"><\/label>/.test(html)
    && /if \(up && \+up > \+seeds\) \{ msg\.textContent = 'More sprouted than seeds popped\.'; return; \}/.test(html)
    && /if \(up && !seeds\) \{ msg\.textContent = 'Sprouted needs how many seeds were popped\.'; return; \}/.test(html)
    && /sprouted: up \? \+up : null/.test(html) && /select\('id,site,name,seeds,sprouted,popped,/.test(html)
    && /seeds: x\.seeds, sprouted: x\.sprouted != null \? x\.sprouted : null,/.test(html) && /if \(up != null && up > \+v\.seeds\) throw new Error\('More sprouted than seeds popped'\);/.test(html)
    && (html.match(/CM\.germ\(h\) \? CM\.germ\(h\)\.say : ''/g) || []).length === 2,
    "the hunt's Edit takes how many sprouted (a whole number, only with the seeds popped and never more); the page and the preview read, show and restore it");
  { const htg = readFileSync(new URL('../supabase/cult-hunt-trace.sql', import.meta.url), 'utf8');
    ok(/alter table public\.cult_hunts add column if not exists sprouted int;/.test(htg)
      && /add constraint cult_hunts_sprouted_ok check \(sprouted is null or \(seeds is not null and sprouted between 0 and seeds\)\);/.test(htg)
      && /'seeds', x\.seeds, 'sprouted', x\.sprouted,/.test(htg) && /if up is not null and sd is null then raise exception 'Sprouted needs how many seeds were popped'; end if;/.test(htg)
      && /if up > sd then raise exception 'More sprouted than seeds popped'; end if;/.test(htg) && /seeds = sd::int, sprouted = up::int,/.test(htg)
      && /values \(s, nm, sd::int, up::int, pd,/.test(htg) && /'seeds', a->'seeds', 'sprouted', a->'sprouted',/.test(htg),
      'cult_hunts.sprouted: saved only with the seeds popped and never more, kept in every change and put back by restore'); }
  ok(/const rr = p\.stage === 'fast' \? 'fast track' : 'rerun';/.test(html) && html.includes('<td class="gn-pn">run ${n}<small>${rr}</small></td>') && html.includes('runCells(p, n, r, m)') && html.includes('m = mts.find(y => y.run === n)'),
    "each pheno's later runs say rerun (or fast track) under their number; run 1 is the seedling run");
  // the database (supabase/cult-hunt-trace.sql): runs read-only to the facility's people, changed only through the functions, every change kept
  const ht = readFileSync(new URL('../supabase/cult-hunt-trace.sql', import.meta.url), 'utf8');
  ok(/alter table public\.cult_pheno_runs enable row level security;/.test(ht) && /revoke all on table public\.cult_pheno_runs from anon, authenticated;/.test(ht)
    && /grant select on table public\.cult_pheno_runs to authenticated;/.test(ht) && !/grant (insert|update|delete|all)[^;]*on table public\.cult_pheno_runs/.test(ht)
    && /for select to authenticated\s+using \(public\.cult_can_view\(\) and site = any\(\(select public\.cult_my_sites\(\)\)::text\[\]\) and \(deleted_at is null or public\.cult_can_work\(\)\)\);/.test(ht)
    && /create or replace trigger cult_scope_guard before insert or update or delete on public\.cult_pheno_runs/.test(ht),
    "cult_pheno_runs: only its facility's people read it (removed ones only those who record hunts), nobody writes it but the functions");
  ok(/check \(tag is null or tag ~ '\^1A4\[0-9A-Z\]\{21\}\$'\)/.test(ht) && /create unique index if not exists cult_phenos_tag on public\.cult_phenos \(tag\) where deleted_at is null and tag is not null;/.test(ht)
    && /check \(mom_tag is null or mom_tag ~ '\^1A4\[0-9A-Z\]\{21\}\$'\)/.test(ht) && /create unique index if not exists cult_phenos_mom_tag on public\.cult_phenos \(mom_tag\) where deleted_at is null and mom_tag is not null;/.test(ht)
    && /where tg in \(y\.tag, y\.mom_tag\)/.test(ht) && /where mt in \(y\.tag, y\.mom_tag\)/.test(ht) && /The mom''s tag is the seedling''s own tag/.test(ht)
    && /'mom_tag', a->'mom_tag'/.test(ht)
    && /const m = \/\^1A4\[0-9A-Z\]\{21\}\$\/\.test\(t\) \? \[t\] : t\.length >= 3 \? list\.filter\(x => x\.tag\.endsWith\(t\)\)\.map\(x => x\.tag\) : \[\];/.test(html)
    && /if \(m\.length === 1\) \{ inp\.value = m\[0\]; inp\.dataset\.ok = m\[0\];/.test(html) && html.includes("inp.setAttribute('aria-invalid', 'true');")
    && /genPickWire\(ti, seedL, msg, 'seedling', genTagIn\);/.test(html) && /genPickWire\(mti, momL, msg, 'mom', genTagIn\);/.test(html),
    "a pheno's tag and its mom's tag are Metrc plant tags, each one pheno's (never two), picked by typing its last digits or the whole tag (else refused, the last one kept), and a put back version brings its mom's tag back");
  ok(/check \(kind in \('strain', 'hunt', 'pheno', 'run'\)\)/.test(ht) && (ht.match(/insert into public\.cult_strain_edits \(kind, row_id, before, after, edited_by\) values \('run'/g) || []).length === 3,
    'every run added, changed, removed or put back keeps before and after');
  for (const [f, sig] of [['cult_hunt_save', 'jsonb'], ['cult_pheno_save', 'jsonb'], ['cult_pheno_run_save', 'jsonb'], ['cult_pheno_run_delete', 'bigint, boolean'], ['cult_hunt_history', 'bigint'], ['cult_hunt_restore', 'bigint']]) {
    const body = (ht.match(new RegExp(`create or replace function public\\.${f}\\([\\s\\S]*?end \\$\\$;`)) || [''])[0];
    ok(/language plpgsql (stable )?security definer set search_path = public as \$\$/.test(body) && /if not public\.cult_can_work\(\) then raise exception/.test(body)
      && new RegExp(`revoke all on function public\\.${f}\\(${sig}\\) from public, anon;`).test(ht) && new RegExp(`grant execute on function public\\.${f}\\(${sig}\\) to authenticated;`).test(ht)
      && new RegExp(`'${f}'`).test(html) && !new RegExp(`GV_READ = new Set\\([^\\n]*'${f}'`).test(html),
      `${f}: only those who check off tasks, signed in; the page calls it; Grower view refuses it`);
  }
  ok(/cult_my_sites\(\)\)\) then raise exception 'No such pheno hunt'; end if;\n  return query/.test(ht) && /z\.kind in \('hunt', 'pheno', 'run'\)/.test(ht)
    && /return public\.cult_hunt_save\(/.test(ht) && /return public\.cult_pheno_save\(/.test(ht) && /return public\.cult_pheno_run_save\(/.test(ht)
    && /raise exception 'That change removed it: Put back brings it back'/.test(ht),
    "a hunt's history only at its facility; a restore goes through the saves (their checks, a change of its own), a removal comes back with Put back");
  ok(/drop function if exists public\.cult_run_save\(jsonb\);/.test(ht) && /drop function if exists public\.cult_run_delete\(bigint, boolean\);/.test(ht)
    && !/drop function if exists public\.cult_run_save\(text|drop function if exists public\.cult_run_delete\(text/.test(ht)
    && /cult_run_save', \{ p_room: V\.room\.id, p_run/.test(html) && !/genRpc\('cult_run_save'/.test(html),
    "the room runs keep cult_run_save and cult_run_delete; the phenos' runs have their own");
  // the page
  ok(/sb\.from\('cult_pheno_runs'\)\.select\('id,pheno_id,hunt_id,site,run,room,plants,flowered,harvested,dry_g,thc,terps,test,/.test(html)
    && /G\.runs = res\[3\] && !res\[3\]\.error \? res\[3\]\.data \|\| \[\] : G\.runs \|\| \[\];/.test(html) && /const bad = res\.slice\(0, 3\)\.find/.test(html),
    'the hunts read their runs, and work as before where the runs are not set up');
  ok(/list="pf-mom-l"/.test(html) && /genPickWire\(mi, locs, msg, 'a location'\)/.test(html) && /list="rf-room-l"/.test(html) && /genPickWire\(ri, rooms, msg, 'a room'\)/.test(html)
    && /if \(!p\) \{ msg\.textContent = `"\$\{t\}" isn't \$\{what\} on the list\. Kept \$\{inp\.dataset\.ok \|\| 'none'\}\.`; inp\.value = inp\.dataset\.ok \|\| ''; return null; \}/.test(html),
    "where the mom lives and where a run flowered are typable and keep only a place on the list (anything else refused, the old one kept)");
  ok(/if \(!confirm\(`Put \$\{s\.who === 'The hunt' \? 'the hunt' : s\.who\} back as it was after this change/.test(html) && /const can = !latest && e\.after && !e\.after\.deleted_at && cur && !cur\.deleted_at;/.test(html),
    'History: Restore on any version but the latest, asking first; a removal comes back with Put back');
  ok(/const genDots = T => `<span class="gn-dots" title=/.test(html) && /CM\.HUNT_GROUPS\.filter\(\(\[g\]\) => by\.has\(g\)\)/.test(html) && /function genTreeHTML\(h, T, w\)/.test(html)
    && /function genStepsHTML\(T\)/.test(html) && /function genPhenoTable\(h, T, w, today, PM\)/.test(html),
    'the list by step, the family tree, the order of operations and each pheno start to finish');
  ok(/cult_pheno_runs: D\.pheno_runs \|\| \[\] \};/.test(html) && /cult_pheno_run_save: a => \{/.test(html) && /cult_hunt_history: a => \{/.test(html) && /cult_hunt_restore: a => \{/.test(html),
    'the preview has the runs, the history and restore');
}
// each pheno filled in from Metrc (Gianni, 2026-12-10: "For the pheno hunt, let's try to device a simple workflow for nick and
// liz, see how much can be automated by pulling from METRC and how much will need to be entered by hand by liz/nick", then "Yes,
// build it"): its seedling's and its mom's tags trace its clone batches, moms and runs; only the batches whose strain fits it count
{
  const rooms = [{ id: 'F1', site: 'F', name: '25th Room 1', license: 'L1', metrc_location: 'Flower 1' }, { id: 'F3', site: 'F', name: '25th Room 3', license: 'L1', metrc_location: 'Flower 3' }];
  const strains = [{ id: 3, name: 'Gravitide', code: '2560', cross_of: 'Dark Matter x Zangbanger #7', aliases: [] }, { id: 9, name: 'King Tide 23', code: '2559', cross_of: 'Wizzy x Tide #23', aliases: [] },
    { id: 8, name: 'Pool Party', code: '2558', cross_of: 'Tea Party x Tide #23', aliases: [] }, { id: 11, name: 'Zangbanger', code: '2504', aliases: [] }];
  const codes = { 'L1|2504': { license: 'L1', code: '2504', name: 'Zangbanger' } };
  const h = { id: 3, site: 'F', name: 'Dark Matter x Zangbanger', metrc: ['DM X ZB'] };
  const T1 = '1A4000000000000000000001', T2 = '1A4000000000000000000002', K = i => `1A40000000000000000001${String(i).padStart(2, '0')}`;
  const g = (batch, location, flowering, phase, cnt, x) => ({ root: T2, gen: 1, batch, location, flowering, phase, n: cnt, harvested: null, harvested_to: null, destroyed: null, wet: null, hids: [], mom: false, tags: null, note: null, ...x });
  const cut = (gen, name, strain, planted, sb) => ({ root: T2, gen, src: gen === 1 ? T2 : K(gen), sb: sb || 'SEED', license: 'L1', name, strain, planted });
  const mt = { licenses: ['L1'], names: ['dm x zb'], synced: '2026-12-10T21:00:00Z',
    plants: [{ tag: T1, strain: 'DM X ZB', location: 'Flower 1', phase: 'harvested', planted: '2026-05-19', flowering: '2026-06-27', harvested: '2026-08-24', destroyed: null, batch: 'SEED', hid: 500, wet: 870, note: null },
      { tag: T2, strain: 'DM X ZB', location: 'Veg Mom', phase: 'destroyed', planted: '2026-05-19', flowering: '2026-05-20', harvested: null, destroyed: '2026-11-03', batch: 'SEED', hid: null, wet: null, note: 'old mom' }],
    cuts: [cut(1, 'B-GRAV', 'Gravitide', '2026-10-15'), cut(1, 'B-POOL', 'Pool Party', '2026-08-05'), cut(1, 'B-ZB', '2504', '2026-06-30'), cut(1, 'B-DM', 'dm x zb', '2026-06-20'),
      cut(2, 'B-UNDER-POOL', 'Gravitide', '2026-11-01', 'B-POOL'), cut(2, 'B-GRAV2', 'Gravitide', '2026-11-20', 'B-GRAV')],
    groups: [g('B-DM', 'Flower 3', '2026-07-10', 'harvested', 6, { harvested: '2026-09-05', harvested_to: '2026-09-06', wet: 3000, hids: [600] }),
      g('B-DM', 'Flower 3', '2026-07-12', 'destroyed', 1, { destroyed: '2026-08-01', note: 'hermie' }), g('B-DM', 'Veg Mom', '2026-07-01', 'flowering', 1, { mom: true, tags: [K(3)] }),
      g('B-GRAV', 'Flower 3', '2026-11-27', 'flowering', 36), g('B-POOL', 'Flower 1', '2026-09-01', 'flowering', 20), g('B-UNDER-POOL', 'Flower 1', '2026-11-25', 'flowering', 9, { gen: 2 })],
    harvests: { 500: { name: 'F1-DM X ZB', plants: 12, wet: 8127, waste: 1524, packaged: 2332.41, unit: 'Grams', finished: '2026-09-07' }, 600: { name: 'F3-DM', plants: 6, wet: 6, packaged: 1.5, unit: 'Kilograms', finished: null } } };
  const o = { rooms, hunt: h, strains, codes };
  const p7 = { id: 7, hunt_id: 3, num: 7, stage: 'rerun', tag: T1, mom_tag: T2, strain_id: null, called: '2026-08-30' };
  const R = CM.phenoMetrc(p7, mt, o);
  assert.deepEqual(R.cuts.map(c => c.name), ['B-DM', 'B-GRAV', 'B-GRAV2'],
    "its clone batches: under the cross's name, or the keeper whose cross is this pheno's (Gravitide, Dark Matter x Zangbanger #7), and a batch cut from one of those"); n++;
  assert.deepEqual(R.odd.map(c => c.name), ['B-ZB', 'B-POOL'], "batches of other strains that name its mom as their source (Zangbanger by its Metrc code, Pool Party) are only listed, and nothing cut from them counts"); n++;
  assert.deepEqual(R.runs.map(r => [r.run, r.where, r.day, r.plants, r.now, r.destroyed, r.harvested, r.wet, r.est && r.est.g, r.after]),
    [[1, '25th Room 1', '2026-06-27', 1, 0, 0, '2026-08-24', 870, 250, false], [2, '25th Room 3', '2026-07-10', 7, 0, 1, '2026-09-05', 3000, null, false], [3, '25th Room 3', '2026-11-27', 36, 36, 0, null, 0, null, false]],
    "its runs: its own plant is the seedling run; its clones' plants by room and week, numbered on; a finished harvest's packaged weight shared by wet weight (2,332 g × 870 / 8,127)"); n++;
  assert.deepEqual([R.runs[1].note, R.runs[1].destroyedDay, R.runs[1].harvested_to, R.moms.map(m => m.tag), R.own.tag, R.mom.tag], ['hermie', '2026-08-01', '2026-09-06', [T2, K(3)], T1, T2],
    'a run keeps its destroy note; its moms are its own mom and its clones kept in a mom location'); n++;
  assert.deepEqual(CM.phenoMetrc({ ...p7, stage: 'keeper' }, mt, o).runs.map(r => r.after), [false, false, true], "a keeper's runs after its call are production, not the hunt's"); n++;
  assert.deepEqual([CM.phenoMetrc({ ...p7, tag: null, mom_tag: null }, mt, o).runs.length, CM.phenoMetrc(p7, null, o).cuts.length, CM.phenoMetrc({ ...p7, tag: null }, mt, o).runs.map(r => r.run)],
    [0, 0, [2, 3]], 'no tags, nothing from Metrc; with only its mom tagged the runs it has start at 2 (the seedling run is its own plant)'); n++;
  assert.equal(CM.harvestShare({ ...mt.harvests[600], finished: '2026-09-10' }, 3000).g, 750, 'a harvest weighed in kilograms is shared in grams'); n++;
  ok(CM.harvestShare(mt.harvests[600], 3000) === null && CM.harvestShare(mt.harvests[500], 9000) === null && CM.harvestShare(mt.harvests[500], 0) === null,
    'no share from a harvest not finished, from more wet weight than the harvest had, or from no weight');
  const wt = { id: 26, site: 'F', name: 'Wizzy x Tide', metrc: ['Wizzy X Tide'] }, kt = { ...mt, cuts: [{ ...cut(1, 'B-KT', 'King Tide', '2026-09-01') }], groups: [] };
  ok(CM.phenoMetrc({ ...p7, hunt_id: 26, num: 23 }, kt, { ...o, hunt: wt }).cuts.length === 1 && CM.phenoMetrc({ ...p7, hunt_id: 26, num: 3 }, kt, { ...o, hunt: wt }).odd.length === 1,
    "Metrc's short name for a keeper (King Tide for King Tide 23, Wizzy x Tide #23) fits #23 and no other pheno");
  const TR = CM.huntTrace(h, { plants: [], veg: [], rooms, strains, phenos: [p7], runs: [], today: '2026-12-10', pm: { 7: R } });
  assert.deepEqual([TR.group, TR.run, TR.steps[4].status, TR.steps[6].status, TR.say], ['rerun', 3, 'done', 'done', '36 in 25th Room 3 since 11/27 · #7 rerun'],
    "the hunt's order of operations counts its phenos' own clones, harvests and runs in flower from Metrc"); n++;
  // the database (supabase/cult-hunt-metrc.sql): the job's copy of Metrc read by nobody directly, saved only with the job's token
  const hm = readFileSync(new URL('../supabase/cult-hunt-metrc.sql', import.meta.url), 'utf8');
  ok(['cult_metrc_tags', 'cult_metrc_pbatches', 'cult_metrc_trace_meta'].every(t => hm.includes(`alter table public.${t} enable row level security;`) && hm.includes(`revoke all on table public.${t} from public, anon, authenticated;`))
    && !/create policy/.test(hm), "the Metrc copy's tables: row security on, no policies, nobody reads or writes them directly");
  ok(/where token_hash = encode\(sha256\(convert_to\(coalesce\(p_token, ''\), 'utf8'\)\), 'hex'\)/.test(hm) && /where t\.lm is null or excluded\.lm is null or excluded\.lm >= t\.lm;/.test(hm),
    "only the job (its token) saves, and an older copy of a plant or batch never overwrites a newer one");
  ok(/if not public\.cult_can_view\(\) then raise exception 'Not allowed'; end if;/.test(hm) && /not \(h\.site = any\(public\.cult_my_sites\(\)\)\)/.test(hm)
    && /revoke all on function public\.cult_hunt_metrc\(bigint\) from public, anon;/.test(hm) && /grant execute on function public\.cult_hunt_metrc\(bigint\) to authenticated;/.test(hm),
    "a hunt's Metrc is read only by those signed in who may see the hunt's facility");
  ok(/union\s+select t\.\* from public\.cult_metrc_tags t where t\.license = any\(lics\) and t\.label = any\(roots\)\)/.test(hm) && /sp\.batch as sb/.test(hm) && /where tr\.gen < 4\)/.test(hm),
    "a pheno's own plants always come back (past the 600 under its names); each batch says the batch its source plant was in; 4 deep at most");
  // the page
  ok(/try \{ r = await sb\.rpc\('cult_hunt_metrc', \{ p_hunt: id \}\); \}/.test(html) && !/from\('cult_metrc_(?:tags|pbatches|trace_meta)'\)/.test(html)
    && /out\[p\.id\] = CM\.phenoMetrc\(p, M, o\);/.test(html) && /if \(!force && X && \(X\.data \|\| X\.err\) && Date\.now\(\) - X\.at < 2 \* 60e3\) return;/.test(html),
    "the hunt page reads its Metrc in one call (again after 2 minutes, on Refresh or when a tag changes), never the tables");
  ok(html.includes('const value = manual || source;') && html.includes("cell(6, flowerC(r), genMtFlower(m) || (n === 1 ? seedF : '')") &&
    html.includes("cell(7, harvestC(r), genMtHarvest(m) || (n === 1 ? seedH : '')") &&
    html.includes('const genMtFlower = m => (m ? `<span class="gn-mt"') && html.includes("${r ? 'Edit' : 'Add'} run ${n}"),
    "what is written down comes first; Metrc fills the rest in grey; a run Metrc has and nobody wrote down can be written down from it");
  ok(html.includes('const pr = PM[p.id]?.runs.find(x => !x.after && x.run === next)') &&
    html.includes('!pr && matches.length === 1 ? matches[0] : null') && html.includes('const v = r || (pr ? { run: next, room: pr.where') &&
    html.includes('cult_hunt_metrc: a => {'),
    "a new run starts from the pheno's own Metrc run; the preview answers the Metrc read");
  ok(/if \(!isFinite\(at\) \|\| Date\.now\(\) - at > 7 \* 3600e3\) x \+= `<p class="warn" style="margin:8px 0 0">\$\{isFinite\(at\) \? `Metrc's plant tags were last read /.test(html),
    "the hunt page flags Metrc data over 7 hours old for its facility");
}
// the veg rooms' maps (Gianni, 2026-12-10: "Can we make the veg room pages look a bit more like the grow room where we can see
// the shape of the room and what strains are in there", then "Yes, build it"): the crew put strains on tables, the rest fill in
{
  const L2 = { w: 20, h: 10, tables: [{ n: 1, x: 0, y: 0, w: 2, h: 5 }, { n: 2, x: 3, y: 0, w: 6, h: 5 }] };
  const sl = r => r.slots.map(z => `${z.zone}:${z.name}:${z.plants}${z.mom ? 'm' : ''}`).join(' ');
  const list = [{ name: 'A', plants: 40 }, { name: 'B', plants: 40 }];
  assert.equal(sl(CM.vegPlace(L2, list, [], [])), '1:A:20 2:A:20 2:B:40', 'nobody set any: the strains fill the tables in order, each its share by floor area'); n++;
  assert.equal(sl(CM.vegPlace(L2, list, [], [{ t: 2, s: 'a' }])), '1:B:40 2:A:40', "a strain the crew put on a table is there (named any way); the rest fill the tables nobody set"); n++;
  assert.equal(sl(CM.vegPlace(L2, [{ name: 'A', plants: 41 }], [], [{ t: 1, s: 'A' }, { t: 2, s: 'A' }])), '1:A:21 2:A:20', 'a strain on two tables shares its plants evenly'); n++;
  const pm = CM.vegPlace(L2, list, [{ name: 'C', plants: 6 }, { name: 'A', plants: 2 }], [{ t: 1, s: 'Moms' }, { t: 2, s: 'B' }]);
  assert.equal(sl(pm), '1:C:6m 1:A:2m 2:B:40', "the moms fill the moms tables; a strain no table is left for is said"); n++;
  assert.deepEqual(pm.unplaced, [{ name: 'A', plants: 40 }], 'the clones no table is left for are the map key\'s Not on a table'); n++;
  assert.equal(sl(CM.vegPlace(L2, list, [{ name: 'C', plants: 6 }], [])), '1:A:20 2:A:20 2:B:40', 'with no moms table the moms stay off the map (the panel counts them)'); n++;
  assert.equal(sl(CM.vegPlace(L2, list, [], [{ t: 2, s: 'Gone' }, { t: 7, s: 'A' }])), '1:A:20 2:A:20 2:B:40', 'a line for a strain not in the room now, or a table not on the map, is passed over'); n++;
  const fl = { w: 10, h: 20, tables: [{ n: 1, x: 1, y: 1, w: 4, h: 17, floor: true }] };
  assert.equal(sl(CM.vegPlace(fl, list, [], [{ t: 1, s: 'B' }])), '1:A:40 1:B:40', 'a room with no tables drawn fills its floor, crew lines aside'); n++;
  const b = { tables: [{ n: 1, x: 0, y: 0, w: 2, h: 5 }, { n: 2, x: 3, y: 0, w: 6, h: 5 }, { n: 3, x: 10, y: 0, w: 2, h: 5 }], placements: [] };
  const a = { tables: [{ n: 1, x: 1, y: 0, w: 2, h: 5 }, { n: 2, x: 3, y: 0, w: 5, h: 6 }, { n: 4, x: 14, y: 0, w: 2, h: 5 }], placements: [{ t: 1, s: 'A' }, { t: 3, s: 'B' }] };
  assert.equal(CM.vegEditSay(b, a), 'added table 4; removed table 3; moved table 1; turned table 2; changed the strains on table 1', 'a change in words, for the History'); n++;
  assert.equal(CM.vegEditSay(b, { ...b, tables: b.tables.map(t => (t.n === 2 ? { ...t, w: 8 } : t)) }), 'resized table 2'); n++;
  assert.equal(CM.vegEditSay(b, JSON.parse(JSON.stringify(b))), 'saved with no change'); n++;
  // the database: read-only tables at each facility, changed only through the two functions, every change kept
  const vm = readFileSync(new URL('../supabase/cult-veg-maps.sql', import.meta.url), 'utf8');
  for (const t of ['cult_veg_maps', 'cult_veg_map_edits']) {
    ok(new RegExp(`alter table public\\.${t} enable row level security;`).test(vm) && new RegExp(`revoke all on table public\\.${t} from anon, authenticated;`).test(vm)
      && new RegExp(`grant select on table public\\.${t} to authenticated;`).test(vm) && !new RegExp(`grant (insert|update|delete|all)[^;]*on table public\\.${t}`).test(vm)
      && new RegExp(`create policy ${t}_select on public\\.${t} for select to authenticated\\s+using \\(public\\.cult_can_view\\(\\) and site = any\\(\\(select public\\.cult_my_sites\\(\\)\\)::text\\[\\]\\)\\);`).test(vm)
      && new RegExp(`create or replace trigger cult_scope_guard before insert or update or delete on public\\.${t}`).test(vm),
      `${t}: only its facility's people read it, nobody writes it but the functions, and the facility guard stands on it`);
  }
  for (const f of ['cult_veg_map_set', 'cult_veg_map_restore']) {
    const body = (vm.match(new RegExp(`create or replace function public\\.${f}\\([\\s\\S]*?end \\$\\$;`)) || [''])[0];
    ok(/language plpgsql security definer set search_path = public as \$\$/.test(body) && /if not public\.cult_can_edit\(\) then raise exception/.test(body)
      && /insert into public\.cult_veg_map_edits \(map_id, site, what, [^)]*before, after, edited_by\)/.test(body) && / for update;/.test(body)
      && new RegExp(`revoke all on function public\\.${f}\\([^)]*\\) from public, anon;`).test(vm) && new RegExp(`grant execute on function public\\.${f}\\([^)]*\\) to authenticated;`).test(vm)
      && new RegExp(`'${f}'`).test(html) && !new RegExp(`GV_READ = new Set\\([^\\n]*'${f}'`).test(html),
      `${f}: only people who set up rooms, the row locked, the change kept with before and after; Grower view refuses it`);
  }
  ok(/revoke all on function public\.cult_veg_tables_ok\(jsonb, jsonb\) from public, anon, authenticated;/.test(vm) && /revoke all on function public\.cult_veg_places_ok\(jsonb, jsonb\) from public, anon, authenticated;/.test(vm),
    'the checks are called only by the two functions');
  ok(!/"outline"|'outline'|insert into public\.cult_veg_maps/.test(vm) && !/"outline"\s*:\s*\[\[/.test(html),
    'no floor plan in the public repo or page: the traced maps are seeded from Gianni\'s Mac');
  // the page
  ok(/const act = L && !E && S\.me && S\.me\.edit && !S\.me\.preview \? `<button class="btn" type="button" data-vmedit=/.test(html),
    'Edit tables shows only to people who set up rooms, never in Grower view');
  ok(/list="vm-tl-\$\{id\}"/.test(html) && /list="vm-sl-\$\{id\}"/.test(html) && /const lab = pickFrom\(ctx\.opts\.map\(o => o\.label\), typed\)/.test(html)
    && /inp\.value = prev; if \(pressing\) refusedNow = true; return false;/.test(html),
    "the table and strain boxes are typable and keep only a table on the map or a strain in the room (anything else is refused, the old value kept)");
  ok(/\|\| S\.vegEdit \|\| S\.vmEdit \|\| /.test(html) && /S\.vegEdit = null; S\.vmEdit = null;/.test(html),
    'an open Edit tables holds off redraws, and leaving the page lets go of it');
  ok(/rpc\('cult_veg_map_restore', \{ p_id: ctx\.id, p_edit: edit \}\)/.test(html) && /if \(!E \|\| !confirm\(`Put \$\{ctx\.M\.name\}'s tables and strains back/.test(html)
    && /h \+= rows\.length \? `<li><b>As first traced<\/b>\$\{rb\(0, ''\)\}<\/li>`/.test(html),
    "History lists every change with Restore (and the map as first traced), asking first");
  ok(/sb\.from\('cult_veg_maps'\)\.select\('id,site,name,sort,metrc_locations,layout,placements,updated_by,updated_at'\)/.test(html)
    && /else if \(\/does not exist\|schema cache\|relation\/i\.test\(error\.message\)\) S\.vegMaps = \[\];/.test(html),
    'the Veg page reads the maps, and works as before where they are not set up');
}
  ok(/const ps = groups\.flatMap\(g => sitePlaces\(g\.site\.id, 'veg'\)\);\n  let h = ps\.length \|\| S\.places == null \? `<div class="panel ov"><h3>Sensors now<\/h3><div id="veg-gl">\$\{ps\.length \? vegGlHTML\(ps\) :/.test(html)
    && /ovVegLoad\(\); ovGlLoad\(\); return; \}/.test(html) && /const vegOvPlaces = \(\) => ovShown\(CM\.todayLA\(\)\)\.flatMap\(g => sitePlaces\(g\.site\.id, 'veg'\)\);/.test(html)
    && /if \(S\.ovf !== 'veg' \|\| \$\('view-rooms'\)\.hidden \|\| S\.places == null\) return;/.test(html),
    "the Overview's Veg Only shows every facility's veg sensors first, read and drawn again like the rest of the Overview");
// who each alert is for (2026-12-10: "can we make it more clear who these alerts belong to?")
{ const dg = readFileSync(new URL('../supabase/cult-alert-digest.sql', import.meta.url), 'utf8');
  ok(/if \(a\.k === 'glsys'\) return 'Gianni';\s+if \(CREW_K\(a\.k\)\) \{ const g = \(D\.growers \|\| \{\}\)\[site\] \|\| \[\]; return g\.length \? ntAnd\(g\) : `\$\{facShort\(site\)\} growers`; \}/.test(html)
    && /<td class="al-for">\$\{esc\(alFor\(x\.room\.site, t\)\)\}<\/td>/.test(html) && /function public\.cult_alert_owners\(\) returns jsonb/.test(dg)
    && /from public\.cult_notes_growers\(public\.cult_my_sites\(\)\) g/.test(dg) && dg.includes('grant execute on function public.cult_alert_owners() to authenticated;')
    && !/'email',|lower\(a\.email\)\)/.test(dg.slice(dg.indexOf('cult_alert_owners'))), "Alerts: a For column, the facility's growers by name, room setup's people, the app's own to Gianni; names only");
}
// Work queues and private drafts use invented samples and keep authorization
// separate from saved scores. A rerun request must survive another owner's task.
{
  const today='2026-11-27', h={id:2,site:'F',name:'A x B',version:'v1',status:'active'};
  const sample={id:3,num:12,hunt_id:2,stage:'growing',version:'p1'};
  const run={id:5,hunt_id:2,pheno_id:3,run:1,harvested:'2026-11-22',version:'r1'};
  const scores={nose:3,grind:3,taste:4,smooth:4,uniq:4};
  const ctx={hunts:[h],phenos:[sample],runs:[run]};
  const queue=(p,runs)=>CM.evalQueue({...ctx,phenos:[{...sample,...p}],runs},['F'],today)[0].bucket;
  ok(queue({},[])==='waiting' && queue({},[{...run,harvested:'2027-02-01'}])==='waiting' &&
    queue({},[run])==='ready' && !CM.evalQueue(ctx,['I'],today).length,'only in-scope harvested samples are ready');
  const scored={...run,...scores};
  const file={...ctx,runs:[{...scored,terp_notes:'note',traits:'details\nSheet 2026-11-24 · BLIC YN-- · 8.5 g on paper',starred:true}]};
  const edit=CM.evalDirect(file,h,sample,1,today), fresh=CM.evalDirect(file,h,sample,null,today);
  ok(edit.editing && edit.nose===3 && edit.aroma==='note' && edit.flavor==='details' && edit.date==='2026-11-24' &&
    edit.starred && edit.grams==='8.5' && edit.blic==='YN--' && !CM.evalCheck(file,edit,today).payload &&
    !fresh.editing && !fresh.nose && !fresh.flavor && !fresh.run,'review preloads exactly one score without replacement consent or transferring it to another run');
  const rerun={...sample,stage:'rerun',called:'2026-11-23'};
  ok(queue({},[scored])==='decision' && queue(rerun,[scored])==='finished' &&
    queue(rerun,[scored,{...run,run:2,harvested:'2026-11-26'}])==='ready' &&
    queue(rerun,[scored,{...scored,run:2,harvested:'2026-11-26'}])==='decision','one evaluation stays with its run and a later harvest can return to the queue');
  ok(queue(rerun,[scored,{...scored,run:2,harvested:null,traits:'Sheet 2026-11-26 · BLIC ----'}])==='decision',
    'newer paper on a later run does not inherit a previous rerun decision');
  const row={...CM.evalRow(ctx,{cross:h.name,num:12,blic:'----'},today),...scores,stage:'same',status:'ready',apply_weight:true};
  const decision={...row,decision:true,verdict:'rerun'};
  ok(CM.evalDecision(ctx,decision,today).payload.stage==='rerun' && !CM.evalDecision({...ctx,phenos:[{...sample,linked:true}]},decision,today).payload &&
    !CM.evalDecision(ctx,{...decision,date:'2026-01-01'},today).payload,'decision-only review checks date and linked keepers');
  const other={...row,num:14,status:'held',look:'verify',create_number:true};
  const e={ctx,email:'private',row,pages:[{photo:'photo-id',blob:'image',url:'secret',rows:[row,other]}]};
  const d=CM.evalDraft(e,[row]);
  ok(d.held===1 && d.remaining===1 && d.cursor===1 && d.pages[0].rows[0].status==='saved' && d.pages[0].rows[1].look==='verify' &&
    !/private|secret|image|create_number|apply_weight/.test(JSON.stringify(d)) && !CM.evalDraft(e,[row,other]),'partial confirmations preserve held work without credentials, cached URLs or confirmations');
  ok(CM.evalDraft(e).pages[0].rows[0].status==='open','dry weight permission needs fresh review after reopening');
  row.apply_weight=false;
  const saved=CM.evalDraft(e).pages[0].rows[0];
  ok(CM.evalRestore(ctx,saved,today).status==='ready' && CM.evalRestore({...ctx,runs:[{...run,version:'new'}]},saved,today).status==='open',
    'unchanged reviews can resume but changed records require review');
  const n={code:'decision',kind:'draft',owner:'Decision lead',sampleIds:[9]}, team=p=>CM.vegHandoff(h,{phenos:p},n);
  ok(team([rerun]).code==='mothers' && team([rerun]).sampleIds.join()==='3' && n.owner==='Decision lead' &&
    team([{...rerun,mom_tag:'tag'}])===n && team([{...rerun,called:null}])===n && team([{...rerun,stage:'kill'}])===n,
    'saved dated rerun opens a parallel missing-tag request and completing or revising it removes the request');
  const hold={...n,kind:'hold'};
  ok(CM.vegHandoff(h,{phenos:[rerun]},hold)===hold && CM.vegHandoff({...h,status:'done'},{phenos:[rerun]},n)===n,
    'pending data checks and closed hunts cannot create team work');
  ok(html.includes('Save &amp; next') && html.includes('data-rveval') && !html.includes('data-rvscore=') &&
    html.includes('genWalkNext(walk,anchor)') && html.includes('Private draft saved'),'one evaluate action, tag walk and private autosave');
  const db=readFileSync(new URL('../supabase/cult-eval-drafts.sql',import.meta.url),'utf8');
  ok(db.includes('enable row level security') && db.includes('x.owner_id=me and x.sites <@ allowed and x.worker=staff') &&
    db.includes('revision is distinct from d.rev') && db.includes("public.cult_eval_draft(case when remaining is null") &&
    db.includes('x.updated_at is distinct from') && db.includes('return public.cult_pheno_save(p)'),
    'private rescoped and versioned drafts, atomic retirement, guarded tag-only saves');
}

// ---- added tasks, usual days and their history (Gianni, 2026-12-23: "we should have a add button? ... that thing will show up on
// tasks lists and other places it might be needed"; "so they can handle all the scheduling and task themselves")
{ const cut = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); assert.ok(i > 0 && j > i, a); return html.slice(i, j); }, S = { otx: [], me: null, dated: [], done: [] }, today = '2026-12-23';
  const esc = x => String(x).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'), tidy = x => String(x || '');
  const X = new Function('CM', 'S', 'esc', 'tidy', 'otTw', 'OT_DW', 'ntWhere', 'NT_WHOLE', cut('const OT_TASK = ', '\nconst schedAdd = ') + '\nreturn { otxHTML, otxFacility, otxFit, canAdd };')
    (CM, S, esc, tidy, t => t.length * 6, 24, r => r.place || 'Whole facility', 'Whole facility');
  const it = (date, text, status = 'next') => ({ t: { date, text, status }, where: 'Room 1' }), marks = h => [...h.matchAll(/class="ot-x([^"]*)"[^>]*style="left:(-?\d+)px;--xl:(\d+)"[^>]*aria-label="([^"]*)"[^>]*><svg[\s\S]*?<\/svg><span>([^<]*)<\/span>/g)].map(m => [m[1].trim(), +m[2], +m[3], m[4], m[5]]);
  const d = X.otxHTML([it('2026-12-24', 'Flush lines'), it('2026-12-25', 'Top "A"', 'late'), it('2027-01-04', 'Swap filters', 'done'), it('2027-01-05', 'Last'), it('2027-02-20', 'Off the chart')], '2026-12-21', 16);
  assert.deepEqual([marks(d.h), d.n], [[['', 73, 0, 'Room 1 · Flush lines · Thu 12/24', 'Flush lines'], ['late', 97, 1, 'Room 1 · Top &quot;A&quot; · Fri 12/25 · Not done', 'Top &quot;A&quot;'], ['done l', 337, 0, 'Room 1 · Swap filters · Mon 1/4 · Done', 'Swap filters'], ['l', 361, 1, 'Room 1 · Last · Tue 1/5', 'Last']], 2],
    'every added task has its words beside its square, on another line when they would run into the next, to the left at the chart\'s end; none outside the days drawn'); n++;
  S.dated = [{ id: 1, site: 'F', day: '2026-12-28', text: 'Order trays', status: 'todo', place: 'veg' }, { id: 2, site: 'F', day: '2026-12-29', text: 'Fix gate', status: 'todo', section: 'fix' }];
  const fac = v => X.otxFacility({ id: 'F', short: '25th St' }, v, '2026-12-21', 30, today), none = X.otxFacility({ id: 'O', short: 'Olympic' }, true, '2026-12-21', 30, today);
  assert.deepEqual([[true, false].map(v => (fac(v).row.match(/<span class="nm plain">([^<]*)</) || [])[1]), [true, false].map(v => marks(fac(v).row).map(m => m[4])), none.row, none.px], [['Veg room', 'Whole facility'], [['Order trays'], ['Fix gate']], '', 0],
    'a facility\'s own tasks are on a line below its rooms, which it has only when it has some'); n++;
  assert.deepEqual([X.otxFit([{ n: 0 }, { n: 2 }], { px: 28 }), X.otxFit([{ n: 0 }], { px: 0 })], [{ sum: 72, style: ' style="grid-template-rows:var(--ot-row) calc(var(--ot-row) + var(--otx,1)*44px) calc(var(--otx,1)*28px)"' }, { sum: 0, style: '' }], 'a room\'s line grows by its added tasks, the others stay'); n++;
  assert.deepEqual([null, { work: true }, { edit: true }, { work: true, preview: true }, {}].map(me => { S.me = me; return X.canAdd(); }), [false, true, true, false, false], 'whoever checks off tasks can add them; nobody in a preview'); n++;
  const keep = new Function(cut('function calKeep(old, day) {', '\nfunction ') + '\nreturn calKeep;')(), old = { day: 9, kind: 'ACTION', text: 'Top plants', add: true, from: '2026-12-01', veg: true, hv: false };
  assert.deepEqual([keep(old, 9), keep(old, 12), keep(null, 9), keep({ day: 9, text: 'x' }, 9)], [{ add: true, from: '2026-12-01', veg: true, hv: false }, { add: true, from: '2026-12-01', veg: true }, {}, {}], 'editing a calendar keeps what an added task carries'); n++;
  ok((html.match(/\{ \.\.\.calKeep\(old, day\), day, kind: kd\.value\.toUpperCase\(\), text, key \}/g) || []).length === 2, 'both calendar editors do');
  ok((html.match(/\$\{canAdd\(\) \? '<button class="btn primary" type="button" id="sc-add">Add a task<\/button>' : ''\}/g) || []).length === 2 && (html.match(/data-stage="tasks" class="task-key"/g) || []).length === 2
    && /data-vadd="\$\{esc\(groups\[0\]\.site\.id\)\}">Add a task</.test(html) && /canAdd\(\) \? '<button class="btn" type="button" data-vadd="">Add a task<\/button>'/.test(html), 'Add a task is on both schedules, a site\'s Veg page and the Overview\'s Veg list');
  ok(/if \(!ln \|\| !og\.contains\(ln\) \|\| !canAdd\(\) \|\| !\$\('pop'\)\.hidden \|\| Math\.hypot\(e\.clientX - x, e\.clientY - y\) > 4\) return;/.test(html) && /if \(due < CM\.todayLA\(\)\) return;/.test(cut('function otAddAt(e, og) {', '\n}')), 'a press on an empty day adds there: not a drag, not with a card open, not a past day');
  ok(/p_place: where\.place, p_dated: repeat !== 'day', \.\.\.wk \}\)/.test(html) && /p_text: text, p_veg: isVeg, \.\.\.wk \}\)/.test(html) && /wk = \{ p_every: n, p_until: end \};/.test(html), 'a weekly task is saved as its dates, a facility\'s for its day');
  ok(/const stage = \(\/\^\(\?:FLIP\|HARVEST\|TRIM\|TRANSPLANT\|CUT CLONES\)\\b\/i\.exec\(text\)/.test(html), 'an every-cycle task can\'t take the words the dates are worked out from');
  ok(/loadAll\(false, \['rooms','done','oneoffs','dated'\]\)/.test(html) && /await loadAll\(true, only \|\| \['rooms', 'done', 'oneoffs', 'dated'\]\);/.test(html) && (html.match(/=> readPages\(\(\) => sb\.from\(/g) || []).length === 2, 'every list reads them again after a change, past the server\'s 1,000 rows');
  ok(/const undoBatch = batch => \(batch \? async \(\) => \{ const r = await sb\.rpc\('cult_task_restore', \{ p_batch: batch \}\)/.test(html) && /await ntCall\('cult_task_restore', \{ p_batch: data\[\+btn\.dataset\.restoreTask\]\.L\[0\]\.batch \}\)/.test(html), 'Undo and History & restore put a change back');
  const mk = cut('function vgMark(X, v, kind, e) {', '\n}');
  ok(/!canAdd\(\) \|\| v\.forecast \|\| r !== X\.RN\.next\[0\] \|\| CM\.diff\(CM\.todayLA\(\), d\.d\) > 14\) return null;/.test(mk), 'a cut or transplant is marked done on the next round, from two weeks before it, by whoever checks off tasks');

  const [sql, nt, th, sc] = ['cultivation', 'cult-notes', 'cult-task-history', 'cult-schedule'].map(k => readFileSync(new URL(`../supabase/${k}.sql`, import.meta.url), 'utf8')), U = k => `${k} ${CM.USUAL_MIN[k]} to ${CM.USUAL_MAX[k]}`;
  ok(sql.includes(`usual days: ${['veg', 'dry', 'trim'].map(U).join(', ')}`) && /case e\.key when 'trim' then 1 else 3 end and case e\.key when 'veg' then 60 when 'dry' then 30 else 14 end/.test(sql) && /await sb\.rpc\('cult_room_set', \{ p_room: id, p_set: \{ usual \} \}\)/.test(html)
    && /tasks, usual\) order by id\)/.test(sc), 'a room\'s usual days: the same limits on the page and the server, and a schedule open elsewhere knows they changed');
  ok(/alter table public\.cult_task_changes enable row level security;\nrevoke all on table public\.cult_task_changes from public, anon, authenticated;\ngrant select on table public\.cult_task_changes to authenticated;/.test(th)
    && /site = any\(\(select public\.cult_my_sites\(\)\)::text\[\]\) and \(room_id is null or room_id = any\(\(select public\.cult_my_rooms\(\)\)::text\[\]\)\)\);/.test(th), 'the history is read only, a person\'s own sites and rooms');
  ok(/revoke all on function public\.cult_task_fields\(text, jsonb\) from public, anon, authenticated;/.test(th) && /revoke all on function public\.cult_task_log\([^)]*\) from public, anon, authenticated;/.test(th)
    && /revoke all on function public\.cult_task_restore\(bigint\) from public, anon;\ngrant execute on function public\.cult_task_restore\(bigint\) to authenticated;/.test(th), 'only the server writes it');
  const rs = th.slice(th.indexOf('function public.cult_task_restore('));
  ok(/if not public\.cult_can_work\(\) then raise exception 'not allowed'/.test(rs) && /if not public\.cult_can_edit\(\) then raise exception 'Only someone who sets up rooms/.test(rs) && /if not \(public\.cult_can_edit\(\) or t\.created_by = me\)/.test(rs)
    && (rs.match(/It has changed again since\. Nothing was put back\./g) || []).length === 4, 'put back by whoever may change it, and only while nothing has changed it since');
  for (const [src, fn, sig] of [[sql, 'cult_room_task_add', 'text, date, text, text, boolean, int, date'], [nt, 'cult_note_add', 'text, date, text, text, text, text[], boolean, text, text, double precision, boolean, int, date']])
    ok(src.includes(`revoke all on function public.${fn}(${sig}) from public, anon;\ngrant execute on function public.${fn}(${sig}) to authenticated;`) && /or n >= 60;/.test(src) && /p_every not between 1 and 12/.test(src), `${fn}: once or weekly, 60 dates at most, for signed-in people`);
  ok(/public\.cult_task_log\(bt, 'room', x\.id, st, x\.room_id, 'delete'/.test(sql) && /public\.cult_task_log\(bt, 'note', o\.id, o\.site, o\.room_id, 'delete'/.test(nt) && /'cal', null, r\.site, r\.id, 'edit', b, a\)/.test(sql), 'a deleted task and a changed calendar are kept');
  ok(/and not t\.dated   -- added ahead/.test(nt), 'a task added ahead for a day does not stop the meeting notes for it');
}

// ===== the flip is entered in the app (Scott, 2026-12-28): a run plan's counts too, the app asks for one that is missing, and dates still on Metrc's day show ≈ =====
{
  const is = (a, b, msg) => { assert.deepEqual(a, b, msg); n++; };
  const r0 = { ...room, flip_date: null }, at = (d, h = 20) => `${d}T${String(h).padStart(2, '0')}:00:00Z`;   // 20:00Z: noon in LA
  const plan = (flip_on, flip_at, more) => ({ room_id: 'S3', run_key: 'f' + String(flip_on || '2026-10-12').replace(/-/g, ''), flip_on, flip_at, ...more });
  const cyc = (plans, r = r0, p = P, t = today) => { const c = CM.cycle(r, p, t, plans); return `${c.flip} ${c.source}`; };
  const metrc = '2026-10-16 metrc';
  is(cyc([plan('2026-10-14', at('2026-10-13'))]), '2026-10-14 typed', "a run plan's flip entered as the room was loaded is the run's flip, not Metrc's day");
  is(cyc([plan('2026-10-14', at('2026-10-07'))]), '2026-10-14 typed', 'entered a week ahead of its day still counts');
  is(cyc([plan('2026-10-14', at('2026-10-06'))]), metrc, 'one planned further ahead is only the plan');
  is(cyc([plan('2026-10-14', at('2026-11-20'))]), '2026-10-14 typed', 'one entered after the day counts');
  is(cyc([plan('2026-10-18', at('2026-10-15'))]), metrc, "a day after Metrc's, entered before Metrc had the plants, is only the plan");
  is(cyc([plan('2026-10-18', at('2026-10-17'))]), '2026-10-18 typed', '... and is the flip when it was entered since');
  is(cyc([plan('2026-09-24', at('2026-09-24')), plan('2026-11-07', at('2026-11-07'))]), metrc, "a flip over 3 weeks from Metrc's is another run's");
  is(cyc([plan('2026-10-14', at('2026-10-13'), { deleted_at: at('2026-10-14') })]), metrc, 'a deleted plan counts for nothing');
  is(cyc([plan(null, null), plan('2026-10-14', null)]), metrc, 'nor a plan with no flip day, or no day it was entered');
  is(cyc([plan('2026-10-05', at('2026-10-05')), plan('2026-10-15', at('2026-10-15'))]), '2026-10-15 typed', "the plan nearest Metrc's day is the run's");
  is(cyc([plan('2026-10-15', at('2026-10-15'))], room), '2026-10-14 typed', "the room's own date comes first");
  is(cyc([plan('2026-10-14', at('2026-10-13'))], { ...room, flip_date: '2026-08-01' }), '2026-10-14 typed', "an earlier round's date in the room gives way to the plan's");
  is(cyc([plan('2026-11-20', at('2026-11-20'))], r0, empty), 'null none', 'a plan never starts a round before Metrc has its plants');
  is(cyc(undefined), metrc, 'with no flip entered, Metrc has the day');
  // LA days: 6 AM UTC on 10/7 is still 10/6 there
  is(cyc([plan('2026-10-14', at('2026-10-07', 6))]), metrc, 'the day it was entered is the LA day');

  // the ask, and what still rests on Metrc's day
  const Cm = CM.cycle(r0, P, today), Ct = CM.cycle(room, P, today), open = { cur: { harvest: { d: Cm.harvestDate, src: 'plan' } } }, cut = { cur: { harvest: { d: '2026-12-06', last: '2026-12-06', ticked: true } } };
  is([CM.flipNeed(Cm, open), CM.flipNeed(Ct, open), CM.flipNeed(Cm, cut), CM.flipNeed({ ...Cm, typed: '2026-12-20' }, open), CM.flipNeed({ ...Cm, state: 'harvested' }, open), CM.flipNeed(null, null)], ['2026-10-16', null, null, null, null, null],
    "the app asks for the flip only for a run in flower on Metrc's day, not cut yet, with no later flip in the room");
  is([CM.flipGuess({ ...Cm, typed: '2026-12-20' }, open), CM.flipGuess(Ct, open)], [true, false], "its dates are Metrc's either way");
  const pageOf = (S, names) => new Function('CM', 'S', 'esc', 'document', html.slice(html.indexOf('const flipNeeded ='), html.indexOf("document.addEventListener('click', e => {\n  const b = e.target.closest('[data-flipask]');")) + `\nreturn { ${names} };`)(CM, S, String, null);
  const Sx = { flips: [], me: { edit: true }, rooms: [{ id: 'S3' }] }, V = { room: { id: 'S3' }, C: Cm, T: CM.tasks(r0, Cm, [], today) };
  const { flipNeeded, flipAsk, guessed } = pageOf(Sx, 'flipNeeded, flipAsk, guessed');
  ok(/^<button type="button" class="pill due" data-flipask="S3">Flip date needed<\/button>$/.test(flipAsk(V, open, 'pill due')), 'the ask is a button for those who set up rooms');
  Sx.me = { work: true }; is(flipAsk(V, open, 'pill due'), '<span class="pill due">Flip date needed</span>', '... and words for everyone else');
  Sx.me = { edit: true, evalOnly: true }; is(flipNeeded(V, open), null, 'never for someone who only sees evaluations');
  Sx.me = { edit: true }; Sx.flips = null; is(flipNeeded(V, open), null, "not before the plans' flips are read");
  Sx.flips = []; Sx.rooms = []; is(flipNeeded(V, open), null, 'nor for a room outside those shown'); Sx.rooms = [{ id: 'S3' }];
  is(guessed(V, open), { flip: true, harvest: true, trim: true }, "flip, harvest and trim all rest on Metrc's day");
  is(guessed({ ...V, C: Ct }, open), { flip: false, harvest: false, trim: false }, '... and none once the flip is entered');
  const Tset = (re, more) => V.T.map(t => (re.test(t.text) ? { ...t, ...more } : t));
  is(guessed({ ...V, T: Tset(/^TRIM/, { pinned: true }) }, open).trim, false, 'a trim set by hand is not marked');
  is([guessed({ ...V, T: Tset(/^HARVEST/, { pinned: true }) }, open)], [{ flip: true, harvest: false, trim: false }], 'nor a harvest set by hand, or the trim that follows it');
  is(guessed(V, { cur: { ...open.cur, trim: { src: 'sheet' } } }).trim, false, 'nor a trim on the trim sheets');
  const Ch = { ...Ct, state: 'harvested' }, met = { cur: { harvest: { d: '2026-12-09', last: '2026-12-09', src: 'metrc' } } };
  is([guessed({ ...V, C: Ch }, met).trim, guessed({ ...V, C: Ch, T: Tset(/^HARVEST/, { status: 'done' }) }, met).trim], [true, false], "a trim counted from Metrc's harvest is marked until HARVEST is marked complete");

  // drawn: the Overview's dates and the Cult Schedule's room cell
  const { ovxDate } = new Function('CM', 'esc', html.slice(html.indexOf('const ovxDays ='), html.indexOf("// a room's lights beside its name")) + '\nreturn { ovxDate };')(CM, String);
  ok(ovxDate('2026-12-20', '', '2026-12-14', true).includes('</span>≈ 12/20</b>') && !ovxDate('2026-12-20', '', '2026-12-14', false).includes('≈'), "the Overview marks a date on Metrc's day with ≈");
  const sui = html.slice(html.indexOf('function otRoomDates('), html.indexOf('function otLaneHTML('));
  const cell = new Function('CM', 'RUN_STATE', 'esc', 'scheduleDay', 'ovxDays', sui + 'return otRoomDates;')(CM, {}, String, String, k => k + ' days'), see = s => s.replace(/<[^>]*>/g, ' ').trim().replace(/\s+/g, ' ');
  const Cs = { state: 'flower', day: 5, harvestDate: '2027-02-04', daysLeft: 51 }, cur = { kind: 'cur', flip: { d: '2026-12-11' }, harvest: { d: '2027-02-04' }, trim: { a: '2027-02-14', z: '2027-02-16' } }, nxt = { kind: 'next', flip: { d: '2027-02-06' }, harvest: { d: '2027-04-02' }, trim: { a: '2027-04-12', z: '2027-04-13' } };
  is(see(cell(Cs, { cur, next: [] }, null, { harvest: true, trim: true, ask: '<b>Flip date needed</b>' })), '5 ≈ 02/04 ≈ 02/14 Flip date needed', 'the Cult Schedule marks them too, with the ask under them');
  is(see(cell(Cs, { cur, next: [] }, null, { harvest: false, trim: false, ask: '' })), '5 02/04 02/14', '... and nothing when the flip is entered');
  ok(!see(cell({ state: 'empty' }, { next: [nxt] }, null, { harvest: true, trim: true, ask: 'x' })).includes('≈'), "a planned run's dates are the plan's, never marked");

  // every page works a room out with its plans, read whenever the rooms are
  ok(html.includes('const C = CM.cycle(room, P, today, flipsOf(room.id));') && html.includes('const C = CM.cycle(room, x.V.P, today, plans);') && html.includes('const C=CM.cycle(room,plants,today,plans)')
    && html.includes('const C = CM.cycle(room, CM.roomPlants(room, S.plants, S.codes), today, S.flips?.filter(p => p.room_id === room.id));') && (html.match(/CM\.cycle\(/g) || []).length === 5,
    "every page works a room's flip out with its plans, so they never disagree (the fifth is the date box's, without the room's own date)");
  ok(/want\.includes\('rooms'\) \? readFlips\(\) : null\]\);/.test(html) && /if \(flips && !flips\.error\) S\.flips = flips\.data \|\| \[\];/.test(html) && /const readFlips = \(\) => sb\.from\('cult_runs'\)\.select\('room_id,run_key,flip_on,flip_at'\);/.test(html)
    && /if \(S\.flips\) S\.flips = S\.flips\.filter\(p => p\.room_id !== room\.id\)\.concat\(e\.plans\);/.test(html), "the plans' flips are read with the rooms, a failed read keeps the last copy, and a room's plans read again keep them in step");

  // the date box: what is saved, refused and put back
  const boxSrc = html.slice(html.indexOf('function flipPop(V, anchor) {'), html.indexOf('function codePop(V, code, anchor) {'));
  const open1 = (rm, plans, p = P, fail) => {
    const sent = [], els = {}, said = [], el = id => (els[id] ||= { value: '', textContent: '', on: {}, addEventListener(k, f) { this.on[k] = f; }, querySelectorAll: () => [] });
    rm = { ...rm };
    const S = { rooms: [rm], runsBy: { S3: { at: 1, plans } }, flips: plans };
    let shown = '';
    const V = { room: rm, P: p, C: CM.cycle(rm, p, today, plans) };
    const M = { ...CM, todayLA: () => today };
    new Function('CM', 'S', 'sb', '$', 'esc', 'showPop', 'closePop', 'loadAll', 'loadRuns', 'render', 'did', 'flipsOf', 'roomView', 'runsOf', boxSrc + '\nreturn flipPop;')(M, S, { rpc: async (f, a) => { sent.push([f, a]); return { error: fail ? { message: fail } : null }; } }, id => (id === 'flip-clear' && !shown.includes('id="flip-clear"') ? null : el(id)),
      String, h => { shown = h; el('flip-in').value = (h.match(/id="flip-in"[^>]*value="([^"]*)"/) || [])[1]; }, () => {}, async () => {}, async () => {}, () => {}, (w, u) => said.push([w, u]), () => plans, () => V, () => ({ next: [{ key: 'f20261210' }] }))(V, {});
    return { sent, said, S, el, shown: () => shown, save: async v => { if (v !== undefined) el('flip-in').value = v; await el('flip-save').on.click(); await new Promise(r => setTimeout(r, 0)); }, clear: async () => { await el('flip-clear').on.click(); await new Promise(r => setTimeout(r, 0)); } };
  };
  const nm = { ...room, name: '23rd Room 3' };
  let b = open1({ ...nm, flip_date: null }, []);
  ok(b.el('flip-in').value === '' && !b.shown().includes('flip-clear') && b.shown().includes('10/16 (200)'), "with no flip entered the box is empty: Metrc's day is shown, not filled in");
  await b.save(); is([b.sent.length, b.el('flip-msg').textContent], [0, 'Pick a date.'], 'an empty box saves nothing');
  await b.save('2026-10-14'); is([b.sent, b.said.map(x => x[0]), b.S.rooms[0].flip_date], [[['cult_room_set', { p_room: 'S3', p_set: { flip_date: '2026-10-14' } }]], ['23rd Room 3: flip 10/14'], '2026-10-14'], "a date is the room's own flip, with Undo");
  await b.said[0][1](); is(b.sent[1], ['cult_room_set', { p_room: 'S3', p_set: { flip_date: null } }], 'Undo puts back what was there');
  b = open1(nm, []); await b.save('2026-09-20'); is([b.sent.length, b.el('flip-msg').textContent], [0, 'Metrc has these plants in flower from 10/16: pick a day within 3 weeks of it.'], "a day over 3 weeks before Metrc's is refused");
  await b.save('2026-12-10'); is([b.sent, b.said[0][0], b.S.rooms[0].flip_date], [[['cult_run_save', { p_room: 'S3', p_run: { run_key: 'f20261210', flip_on: '2026-12-10' } }]], '23rd Room 3: next flip 12/10', '2026-10-14'], "one over 3 weeks after is the next run's: on its plan, this run's flip kept");
  await b.said[0][1](); is(b.sent[1], ['cult_run_delete', { p_room: 'S3', p_key: 'f20261210' }], 'Undo drops the plan it made');
  b = open1(nm, [{ room_id: 'S3', run_key: 'f20261210', flip_on: '2026-12-12' }]); await b.save('2026-12-10'); await b.said[0][1](); is(b.sent[1], ['cult_run_save', { p_room: 'S3', p_run: { run_key: 'f20261210', flip_on: '2026-12-12' } }], '... or puts back the day it had');
  ok(b.shown().includes("Use Metrc's date instead"), "the room's own date can be cleared for Metrc's");
  await b.clear(); is(b.sent[2], ['cult_room_set', { p_room: 'S3', p_set: { flip_date: null } }], '... which clears it');
  b = open1(nm, [plan('2026-10-15', at('2026-10-15'))]); ok(b.shown().includes("Use the run plan's 10/15 instead"), "... or for the run plan's, named with its day");
  b = open1({ ...nm, flip_date: '2026-11-30' }, [], empty); ok(b.shown().includes('Clear the date'), 'an empty room has only its date to clear');
  b = open1({ ...nm, flip_date: null }, [], P, 'not allowed'); await b.save('2026-10-14'); is([b.el('flip-msg').textContent, b.said.length, b.S.rooms[0].flip_date], ["Couldn't save: not allowed", 0, null], 'a refused save says so and changes nothing');

  // a plan saved with its flip not changed doesn't send the day (it would count as entered today); the run in the room's flip is the room's own
  const pf = (html.match(/function wirePlanForm[\s\S]*?\n\}/) || [''])[0];
  ok(/const planFlip = cur && flip \? plan\.flip_on \|\| null : flip;/.test(pf) && /\.\.\.\(planFlip !== \(plan\.flip_on \|\| null\) \? \{ flip_on: planFlip \} : \{\}\)/.test(pf) && /if \(!error && moved\) \(\{ error \} = await sb\.rpc\('cult_room_set', \{ p_room: V\.room\.id, p_set: \{ flip_date: flip \} \}\)\);/.test(pf)
    && /Math\.abs\(CM\.diff\(mf, flip\)\) > 21\)/.test(pf), "the plan form sends a flip only when it changed, and the run in the room's is the room's own date, within 3 weeks of Metrc's");

  // Needs attention, Alerts and the Schedule
  ok(/if \(setup\) out\.unshift\(\.\.\.flipItem\(x\.V, x\.RN\)\);/.test(html) && /if \(setupMine\(\)\) att\.unshift\(\.\.\.flipItem\(V, RN\)\);/.test(html) && /if \(a\.k === 'flip'\) return S\.me && S\.me\.edit \?/.test(html) && /if \(a\.k === 'empty' \|\| a\.k === 'flip'\) \{ const fe = \$\('flip-edit'\);/.test(html)
    && !/k === 'flip'/.test((html.match(/const CREW_K = [^\n]*/) || [''])[0]), 'Alerts and Needs attention ask those who set up rooms, with a button; it is never emailed to the crew');
  ok(/\(kind === 'flip' && V\.C\.typed !== from\)\) return locked\(/.test(html), "a start that isn't the room's own date isn't moved on the Schedule");
  const rowsOf = new Function('CM', 'tkDay', 'tidy', 'TK_USUAL', html.slice(html.indexOf('function tkCal(was, now, keyOf) {'), html.indexOf('function taskDiff(L) {')) + '\nreturn { tkCalRows, tkSetup };')(CM, d => d || 'none', String, {});
  is([rowsOf.tkCalRows({ before: { flip_date: null }, after: { flip_date: '2026-12-10' } }), rowsOf.tkCalRows({ before: { run_key: 'a', flip_on: '2027-02-06' }, after: { run_key: 'a', flip_on: null } })], [[['Flip date', 'none', '2026-12-10']], [["Run plan's flip", '2027-02-06', 'none']]], 'Schedule history shows a flip change, was and is');
  is(['cal', 'run', 'room', 'note'].map(tbl => rowsOf.tkSetup({ tbl })), [true, true, false, false], '... put back by those who set up rooms');

  // the server
  const [sql, th, sc, ev] = ['cultivation', 'cult-task-history', 'cult-schedule', 'cult-evaluation-schedule'].map(k => readFileSync(new URL(`../supabase/${k}.sql`, import.meta.url), 'utf8'));
  ok(/add column if not exists flip_at timestamptz;/.test(sql) && /set flip_at = updated_at where flip_on is not null and flip_at is null and deleted_at is null;/.test(sql) && /case when v_flip is null then null when p_run \? 'flip_on' then now\(\) else cur\.flip_at end/.test(sql) && /'flip_on',p\.flip_on,'flip_at',p\.flip_at,/.test(ev),
    "the server keeps when a plan's flip was entered: set with the day, kept through other changes, gone with it");
  ok(/case when current_setting\('cult\.schedule_save', true\) = '1' then '\{\}'::text\[\] else array\['flip_date'\] end/.test(sql) && /if current_setting\('cult\.schedule_save', true\) is distinct from '1' then\n    perform public\.cult_task_log\([^;]*'run', null,/.test(sql)
    && (sc.match(/perform set_config\('cult\.schedule_save','1',true\);/g) || []).length === 2 && (sc.match(/perform set_config\('cult\.schedule_save','',true\);\n  return /g) || []).length === 2,
    "every flip change is kept once: the room's and the plans' with the tasks, a date moved on the Schedule in its own history");
  ok(/check \(tbl in \('room', 'note', 'cal', 'run'\)\)/.test(th) && /elsif c\.tbl = 'run' then\n      if not public\.cult_can_edit\(\)/.test(th) && /p\.flip_on is distinct from \(c\.after->>'flip_on'\)::date then raise exception 'It has changed again since/.test(th) && /when v = 'null' and k <> 'flip_date' then '\[\]'/.test(th),
    "a plan's flip is put back by those who set up rooms, only while nothing has changed it since; a flip that was blank goes back to blank");
}

console.log(`cultivation page: ${n} checks passed (TZ ${process.env.TZ})`);
